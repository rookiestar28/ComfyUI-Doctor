"""
R20: Job Manager & Checkpoint Persistence.

Manages long-running async jobs (enrichment) with atomic checkpoint persistence.
Supports resume, cancel, status queries, and stale job garbage collection.
Ensures idempotency and recoverability across server restarts.
"""

import copy
import json
import logging
import os
import re
import time
import uuid
from dataclasses import dataclass, field
from enum import Enum
from pathlib import Path
from typing import Any, Dict, List, Optional
try:
    from ..config import CONFIG
except ImportError as import_error:
    from import_compat import ensure_absolute_import_fallback_allowed
    ensure_absolute_import_fallback_allowed(import_error)
    from config import CONFIG


logger = logging.getLogger(__name__)

# R87: the only job ids this store accepts. `create_job` writes `str(uuid.uuid4())`. The pattern cannot
# form a path separator, a drive prefix or `..`, and is matched with `fullmatch` (a `$` anchor would let
# a trailing newline through).
_JOB_ID_PATTERN = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{0,63}")


def is_valid_job_id(job_id: Any) -> bool:
    return isinstance(job_id, str) and _JOB_ID_PATTERN.fullmatch(job_id) is not None


def _log_id(job_id: Any) -> str:
    """An id that is safe to log: the id itself when valid, otherwise only its length."""
    if is_valid_job_id(job_id):
        return job_id
    size = len(job_id) if isinstance(job_id, str) else 0
    return f"<invalid id, {size} chars>"


def _coerce_version(data: Dict[str, Any]) -> int:
    """Schema version of a stored checkpoint: key `v`, else the legacy key `version`, else 1."""
    value = data.get("v", data.get("version", 1))
    # bool is an int subclass; a stored `true` is not a version.
    if isinstance(value, int) and not isinstance(value, bool) and value >= 1:
        return value
    logger.warning("Checkpoint has an invalid schema version; treating it as 1")
    return 1


class JobStatus(str, Enum):
    PENDING = "pending"
    RUNNING = "running"
    COMPLETED = "completed"
    FAILED = "failed"
    CANCELLED = "cancelled"


@dataclass
class JobCheckpoint:
    # Core identity
    job_id: str
    provider_id: str
    
    # State tracking
    status: JobStatus
    cursor: str  # opaque resume token provided by adapter
    
    # Metadata
    created_at: float
    updated_at: float
    meta: Dict[str, Any] = field(default_factory=dict)
    version: int = 1  # R20: Schema versioning


    def to_dict(self) -> Dict:
        return {
            "v": self.version,
            "job_id": self.job_id,
            "provider_id": self.provider_id,
            "status": self.status.value,
            "cursor": self.cursor,
            "created_at": self.created_at,
            "updated_at": self.updated_at,
            "meta": self.meta
        }

    @classmethod
    def from_dict(cls, data: Dict) -> 'JobCheckpoint':
        return cls(
            job_id=data["job_id"],
            provider_id=data["provider_id"],
            status=JobStatus(data["status"]),
            cursor=data.get("cursor", ""),
            created_at=data.get("created_at", 0.0),
            updated_at=data.get("updated_at", 0.0),
            meta=data.get("meta", {}),
            version=_coerce_version(data),
        )


class JobManager:
    def __init__(self, data_dir: Path):
        self.checkpoint_dir = data_dir / "checkpoints"
        self._jobs: Dict[str, JobCheckpoint] = {}
        self._ensure_dir()
        self._load_checkpoints()

    def _ensure_dir(self):
        try:
            self.checkpoint_dir.mkdir(parents=True, exist_ok=True)
        except Exception as e:
            logger.error(f"Failed to create checkpoint dir: {e}")

    def _load_checkpoints(self):
        """Load all valid checkpoints from disk on startup."""
        if not self.checkpoint_dir.exists():
            return
            
        for f in self.checkpoint_dir.glob("job_*.json"):
            try:
                # IMPORTANT (R87): never read a checkpoint that resolves outside the directory (a symlink
                # planted there), and leave every rejected file untouched; only unparsable JSON is rotated.
                if not self._is_inside(f):
                    logger.warning("Skipped checkpoint outside the checkpoint directory: %s", f.name)
                    continue
                content = f.read_text(encoding="utf-8")
                if not content.strip():
                    continue
                    
                try:
                    data = json.loads(content)
                    # Basic validation
                    if isinstance(data, dict) and "job_id" in data and "provider_id" in data:
                        # IMPORTANT (R87): the id must be well formed and equal the file name, or a
                        # crafted file could make later writes and deletes address another path.
                        file_job_id = data["job_id"]
                        if not is_valid_job_id(file_job_id) or f.name != f"job_{file_job_id}.json":
                            logger.warning("Skipped checkpoint %s: its job id is invalid or does not match the file name", f.name)
                            continue
                        # Deserialize
                        job = JobCheckpoint.from_dict(data)
                        self._jobs[job.job_id] = job
                except Exception as e:
                    logger.error(f"Failed to load checkpoint {f}: {e}")
                    self._rotate_and_rebuild(f)

            except Exception as e:
                logger.error(f"Failed to access checkpoint {f}: {e}")

    def create_job(self, provider_id: str, meta: Optional[Dict[str, Any]] = None) -> str:
        """Create a new job and persist initial checkpoint."""
        job_id = str(uuid.uuid4())
        now = time.time()
        
        checkpoint = JobCheckpoint(
            job_id=job_id,
            provider_id=provider_id,
            status=JobStatus.PENDING,
            cursor="",
            created_at=now,
            updated_at=now,
            meta=meta or {}
        )
        
        self._save_checkpoint(checkpoint)
        self._jobs[job_id] = checkpoint
        logger.info(f"Created job {job_id} for provider {provider_id}")
        return job_id

    def update_job(
        self, 
        job_id: str, 
        status: Optional[JobStatus] = None, 
        cursor: Optional[str] = None, 
        meta_update: Optional[Dict[str, Any]] = None
    ) -> bool:
        """Update job state and persist changes atomically."""
        if not is_valid_job_id(job_id) or job_id not in self._jobs:
            logger.warning("Update failed: Job %s not found", _log_id(job_id))
            return False
        
        # Modify in-place
        checkpoint = self._jobs[job_id]
        changed = False

        if status and status != checkpoint.status:
            checkpoint.status = status
            changed = True
            
        if cursor is not None and cursor != checkpoint.cursor:
            checkpoint.cursor = cursor
            changed = True
            
        if meta_update:
            checkpoint.meta.update(meta_update)
            changed = True
        
        if changed:
            checkpoint.updated_at = time.time()
            self._save_checkpoint(checkpoint)
            
        return True

    def get_job(self, job_id: str) -> Optional[JobCheckpoint]:
        """Get job state (read-only view)."""
        if job_id in self._jobs:
            return copy.deepcopy(self._jobs[job_id])
        return None

    def list_jobs(self, limit: int = 50) -> List[JobCheckpoint]:
        """List recent jobs."""
        sorted_jobs = sorted(self._jobs.values(), key=lambda x: x.updated_at, reverse=True)
        # Copies, like get_job: a caller must not be able to change a stored job in place.
        return [copy.deepcopy(job) for job in sorted_jobs[:limit]]

    def _is_inside(self, path: Path) -> bool:
        """True when `path` resolves to a file directly inside the resolved checkpoint directory."""
        try:
            return path.resolve().parent == self.checkpoint_dir.resolve()
        except OSError:
            return False

    def _checkpoint_path(self, job_id: Any) -> Optional[Path]:
        """
        The one place a checkpoint file name is built.

        IMPORTANT (R87): every read, write and delete goes through here. It returns None for an id that is
        not well formed and for a path that resolves outside the checkpoint directory (for example a
        symlinked file). Building `job_<id>.json` directly from an id is the path-escape this guards.
        """
        if not is_valid_job_id(job_id):
            return None
        path = self.checkpoint_dir / f"job_{job_id}.json"
        return path if self._is_inside(path) else None

    def _save_checkpoint(self, checkpoint: JobCheckpoint):
        """Atomic write: write to temp file then rename."""
        file_path = self._checkpoint_path(checkpoint.job_id)
        if file_path is None:
            logger.error("Refused to save a checkpoint with an invalid id: %s", _log_id(checkpoint.job_id))
            return
        temp_path = file_path.with_suffix(".tmp")
        
        try:
            # Prepare data (to_dict writes the schema version under `v`, the key from_dict reads)
            data = checkpoint.to_dict()
            
            # Write to temp
            with open(temp_path, "w", encoding="utf-8") as f:
                json.dump(data, f, indent=2, ensure_ascii=False)
                f.flush()
                # Ensure disk sync (best effort)
                try:
                    os.fsync(f.fileno())
                except OSError:
                    pass
                
            # Atomic rename (replace() overwrites an existing file on Windows too)
            temp_path.replace(file_path)
            
        except Exception as e:
            logger.error("Failed to save checkpoint %s: %s", _log_id(checkpoint.job_id), e)
            if temp_path.exists():
                try:
                    temp_path.unlink()
                except OSError:
                    pass

    def _rotate_and_rebuild(self, file_path: Path):
        """
        R20: Handle corrupt checkpoint by rotating it and ensuring specific cleanup.
        We cannot 'rebuild' strictly without source of truth, but we isolate the bad file.
        """
        try:
            timestamp = int(time.time())
            new_name = file_path.name + f".corrupt.{timestamp}"
            new_path = file_path.parent / new_name
            file_path.rename(new_path)
            logger.warning(f"Rotated corrupt checkpoint to {new_name}")
        except Exception as e:
            logger.error(f"Failed to rotate corrupt checkpoint {file_path}: {e}")

    def cleanup_stale_jobs(self, max_age_seconds: int = 0) -> int:
        """Remove old terminated jobs. Returns count of removed jobs."""
        if max_age_seconds <= 0:
            max_age_seconds = CONFIG.guardrails.MAX_JOB_RETENTION_SECONDS
            
        now = time.time()
        to_delete = []
        
        for job_id, cp in self._jobs.items():
            if cp.status in (JobStatus.COMPLETED, JobStatus.FAILED, JobStatus.CANCELLED):
                if now - cp.updated_at > max_age_seconds:
                    to_delete.append(job_id)
        
        count = 0
        for job_id in to_delete:
            if self._delete_checkpoint(job_id):
                count += 1
        return count
            
    def _delete_checkpoint(self, job_id: str) -> bool:
        file_path = self._checkpoint_path(job_id)
        if file_path is None:
            logger.warning("Refused to delete a checkpoint with an invalid id: %s", _log_id(job_id))
            return False
        try:
            if file_path.exists():
                file_path.unlink()
            if job_id in self._jobs:
                del self._jobs[job_id]
            logger.info("Deleted stale job %s", _log_id(job_id))
            return True
        except Exception as e:
            logger.error("Failed to delete checkpoint %s: %s", _log_id(job_id), e)
            return False


def get_job_manager():
    """
    Singleton accessor for JobManager.
    Lazy-loads to verify server instance availability.
    """
    try:
        import server
        if not hasattr(server.PromptServer.instance, "_doctor_job_manager"):
            # Avoid circular import if possible, but we need doctor_paths
            from .doctor_paths import get_doctor_data_dir
            server.PromptServer.instance._doctor_job_manager = JobManager(Path(get_doctor_data_dir()))
        return server.PromptServer.instance._doctor_job_manager
    except ImportError:
        # Fallback for testing/standalone
        if not hasattr(get_job_manager, "_instance"):
            from .doctor_paths import get_doctor_data_dir
            get_job_manager._instance = JobManager(Path(get_doctor_data_dir()))
        return get_job_manager._instance
