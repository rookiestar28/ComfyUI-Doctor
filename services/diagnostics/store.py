"""
F14 Proactive Diagnostics - History Store

Persists diagnostic reports with retention policies.
Follows existing history patterns in ComfyUI-Doctor.
"""

import json
import logging
import os
import time
from datetime import datetime, timedelta
from pathlib import Path
from typing import Dict, Any, List, Optional
from threading import Lock

from .models import (
    HealthReport,
    HealthIssue,
    IssueStatus,
    ReportMetadata,
)
from ..doctor_paths import get_doctor_data_dir
from ..storage_errors import StateNotSavedError
from ..time_utils import UTC_MIN, parse_utc_timestamp, utc_isoformat, utc_now

logger = logging.getLogger("comfyui-doctor.diagnostics.store")


class DiagnosticsStore:
    """
    Persistent storage for diagnostic reports.

    Features:
    - Stores report metadata + issues (no raw logs, no secrets)
    - Configurable retention (default: 100 reports, 30 days)
    - Thread-safe operations
    - Issue status updates (ack/ignore/resolve)
    """

    # Configuration
    DEFAULT_MAX_REPORTS = 100
    DEFAULT_RETENTION_DAYS = 30
    STORE_FILENAME = "diagnostics_history.json"

    def __init__(self, storage_dir: Optional[str] = None, max_reports: int = DEFAULT_MAX_REPORTS, retention_days: int = DEFAULT_RETENTION_DAYS):
        """
        Initialize the diagnostics store.

        Args:
            storage_dir: Directory for persistence (default: user data dir)
            max_reports: Maximum number of reports to retain
            retention_days: Maximum age of reports in days
        """
        self.max_reports = max_reports
        self.retention_days = retention_days
        self._lock = Lock()

        # Determine storage directory
        if storage_dir:
            self.storage_dir = Path(storage_dir)
        else:
            # Use ComfyUI user directory if available
            self.storage_dir = self._get_default_storage_dir()

        self.storage_dir.mkdir(parents=True, exist_ok=True)
        self.store_path = self.storage_dir / self.STORE_FILENAME

        # In-memory cache
        self._reports: Dict[str, Dict[str, Any]] = {}  # report_id -> report dict
        self._issue_status: Dict[str, IssueStatus] = {}  # issue_id -> status

        # Load existing data
        self._load()

    def _get_default_storage_dir(self) -> Path:
        """Get default storage directory."""
        # R18: All persistence should hang off the canonical Doctor data dir.
        return Path(get_doctor_data_dir()) / "diagnostics"

    def _load(self):
        """Load store from disk."""
        if not self.store_path.exists():
            logger.debug("No existing diagnostics store found")
            return

        try:
            with open(self.store_path, "r", encoding="utf-8") as f:
                data = json.load(f)

            self._reports = data.get("reports", {})
            self._issue_status = {}
            for issue_id, raw_status in data.get("issue_status", {}).items():
                # One unreadable value must not discard every report and status. Older versions also
                # stored an `open` entry for every issue ever seen; open means absent, so drop them.
                try:
                    status = IssueStatus(raw_status)
                except ValueError:
                    continue
                if status is not IssueStatus.OPEN:
                    self._issue_status[issue_id] = status

            logger.info(f"Loaded {len(self._reports)} diagnostic reports from store")

            # Apply retention on load
            self._apply_retention()
            self._prune_issue_status()

        except Exception as e:
            logger.error(f"Failed to load diagnostics store: {e}")
            self._reports = {}
            self._issue_status = {}

    def _save(self) -> bool:
        """Save store to disk. Returns False if the file could not be written."""
        try:
            data = {
                "reports": self._reports,
                "issue_status": {k: v.value for k, v in self._issue_status.items()},
                "updated_at": utc_isoformat(),
            }

            # Atomic write
            temp_path = self.store_path.with_suffix(".tmp")
            # IMPORTANT: report text can hold a lone surrogate; written strictly it would block every later save.
            with open(temp_path, "w", encoding="utf-8", errors="backslashreplace") as f:
                json.dump(data, f, indent=2, ensure_ascii=False)
            temp_path.replace(self.store_path)

            logger.debug(f"Saved {len(self._reports)} diagnostic reports to store")
            return True

        except Exception as e:
            logger.error(f"Failed to save diagnostics store ({type(e).__name__})")
            return False

    def _apply_retention(self):
        """Apply retention policies (max count, max age)."""
        if not self._reports:
            return

        now = utc_now()
        cutoff = now - timedelta(days=self.retention_days)

        # Filter by age
        valid_reports = {
            k: v for k, v in self._reports.items()
            if self._parse_timestamp(v.get("timestamp", "")) > cutoff
        }

        # Sort by timestamp and keep newest
        if len(valid_reports) > self.max_reports:
            sorted_reports = sorted(
                valid_reports.items(),
                key=lambda x: self._parse_timestamp(x[1].get("timestamp", "")),
                reverse=True,
            )
            valid_reports = dict(sorted_reports[:self.max_reports])

        removed = len(self._reports) - len(valid_reports)
        if removed > 0:
            logger.info(f"Retention policy removed {removed} old reports")
            self._reports = valid_reports

    def _prune_issue_status(self):
        """Forget statuses of issues that no retained report mentions.

        IMPORTANT (R82): the status map is keyed by issue id and used to be seeded with every id ever
        seen and never pruned, so it grew without bound while its reports aged out. It must follow
        retention: an id leaves the map when the last report that contains it is dropped.
        """
        if not self._issue_status:
            return
        live_ids = {
            issue.get("issue_id")
            for report in self._reports.values()
            for issue in report.get("issues", [])
        }
        for issue_id in [k for k in self._issue_status if k not in live_ids]:
            del self._issue_status[issue_id]

    def _parse_timestamp(self, ts: str) -> datetime:
        """Parse ISO timestamp, return UTC minimum on failure."""
        return parse_utc_timestamp(ts) or UTC_MIN

    def save_report(self, report: HealthReport):
        """
        Save a diagnostic report.

        Args:
            report: The HealthReport to save
        """
        with self._lock:
            # Convert to dict (strips sensitive data already in models)
            report_dict = report.to_dict()

            # Store
            self._reports[report.report_id] = report_dict

            # A finding the user marked `resolved` that this run detects again is not resolved: drop
            # its status so it re-opens (ignored and acknowledged are deliberate choices and stay).
            for issue in report.issues:
                if self._issue_status.get(issue.issue_id) is IssueStatus.RESOLVED:
                    del self._issue_status[issue.issue_id]

            # Apply retention
            self._apply_retention()
            self._prune_issue_status()

            # Persist
            self._save()

            logger.debug(f"Saved report {report.report_id}")

    def get_report(self, report_id: str) -> Optional[Dict[str, Any]]:
        """
        Get a report by ID.

        Args:
            report_id: The report ID

        Returns:
            Report dict or None if not found
        """
        with self._lock:
            report = self._reports.get(report_id)
            if report:
                # Merge current issue statuses
                report = self._merged(report)
            return report

    def merge_report(self, report: Dict[str, Any]) -> Dict[str, Any]:
        """A report dict with the current statuses applied and its score and counts recomputed."""
        with self._lock:
            return self._merged(report)

    def get_history(self, limit: int = 50, offset: int = 0) -> List[Dict[str, Any]]:
        """
        Get report metadata history.

        Args:
            limit: Maximum number of reports to return
            offset: Number of reports to skip

        Returns:
            List of report metadata dicts (lightweight, no full issues)
        """
        with self._lock:
            # Sort by timestamp descending
            sorted_reports = sorted(
                self._reports.items(),
                key=lambda x: self._parse_timestamp(x[1].get("timestamp", "")),
                reverse=True,
            )

            # Apply pagination
            paginated = sorted_reports[offset:offset + limit]

            # Return metadata only; score and counts are recomputed from the current statuses
            history = []
            for _, stored in paginated:
                merged = self._merged(stored)
                history.append({
                    "report_id": merged.get("report_id"),
                    "timestamp": merged.get("timestamp"),
                    "scope": merged.get("scope"),
                    "workflow_hash": merged.get("workflow_hash"),
                    "health_score": merged.get("health_score"),
                    "counts": merged.get("counts"),
                    "status_counts": merged.get("status_counts"),
                })
            return history

    def update_issue_status(self, report_id: str, issue_id: str, status: IssueStatus) -> bool:
        """
        Update the status of an issue.

        Args:
            report_id: The report ID containing the issue
            issue_id: The issue ID to update
            status: New status

        Returns:
            True if updated, False if not found

        Raises:
            StateNotSavedError: the issue was found, but the store file could not be written. The new
                status holds in memory only.
        """
        with self._lock:
            if report_id not in self._reports:
                return False

            report = self._reports[report_id]
            found = any(issue.get("issue_id") == issue_id for issue in report.get("issues", []))

            if found:
                # The map is the single source of truth for statuses; open means absent.
                if status is IssueStatus.OPEN:
                    self._issue_status.pop(issue_id, None)
                else:
                    self._issue_status[issue_id] = status
                if self._save() is False:
                    raise StateNotSavedError("the issue status was not written to the diagnostics store")
                logger.info(f"Updated issue {issue_id} status to {status.value}")

            return found

    def _merged(self, report: Dict[str, Any]) -> Dict[str, Any]:
        """Apply the current statuses to a report dict and recompute what depends on them.

        IMPORTANT (R82): every path that hands a report to a client goes through here (the run
        response, the last-report route, a stored report, the history rows). The stored copy keeps the
        score of the run that produced it, which goes stale the moment the user ignores an issue, so a
        client must never be given a stored score. Callers hold ``self._lock``.
        """
        merged = dict(report)
        issues = []
        for issue in report.get("issues", []):
            issue = dict(issue)
            issue["status"] = self._issue_status.get(issue.get("issue_id"), IssueStatus.OPEN).value
            issues.append(issue)
        merged["issues"] = issues
        # A report stored by an earlier version has neither field; it ran every check, so it is complete.
        stored_incomplete = report.get("incomplete_checks")
        incomplete = [dict(entry) for entry in stored_incomplete if isinstance(entry, dict)] if isinstance(
            stored_incomplete, list
        ) else []
        merged["incomplete_checks"] = incomplete
        merged["partial"] = bool(incomplete)
        score, counts, status_counts = HealthReport.summarize(
            (issue.get("severity", ""), issue["status"]) for issue in issues
        )
        merged["health_score"] = score
        merged["counts"] = counts.to_dict()
        merged["status_counts"] = status_counts
        return merged

    def get_issue_status(self, issue_id: str) -> Optional[IssueStatus]:
        """Get the current status of an issue."""
        with self._lock:
            return self._issue_status.get(issue_id)

    def clear(self) -> bool:
        """Clear all stored data. Returns False if the file still holds the old data."""
        with self._lock:
            self._reports.clear()
            self._issue_status.clear()
            saved = self._save()
            logger.info("Cleared diagnostics store")
            return saved


# Global instance
_store: Optional[DiagnosticsStore] = None


def get_diagnostics_store() -> DiagnosticsStore:
    """Get or create the global DiagnosticsStore instance."""
    global _store
    if _store is None:
        _store = DiagnosticsStore()
    return _store
