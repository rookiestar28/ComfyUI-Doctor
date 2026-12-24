"""What every route answers and logs, recorded so that a move of the route code can be compared with it.

Run on the tree before the move with `A22_SNAPSHOT=<file>` to record, and on the tree after it with
`A22_BASELINE=<file>` to compare. Without either variable it only checks that every case gets an answer.
Values that differ between two runs of the same tree (times, ids, temporary paths, durations) are masked.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import re
from pathlib import Path
from typing import Any, Dict, List

import pytest

pytest.importorskip("aiohttp")

from tests.doctor_route_harness import DoctorRouteHarness, ProviderReply  # noqa: E402
from tests.route_contract_support import PROVIDER_BASE_URL, ROUTE_REQUESTS, seed_history  # noqa: E402

PROJECT_ROOT = Path(__file__).resolve().parent.parent
TOKEN = "A22-SYNTHETIC-ADMIN-TOKEN"  # pragma: allowlist secret
STRICT = {"DOCTOR_ADMIN_TOKEN": TOKEN, "DOCTOR_REQUIRE_ADMIN_TOKEN": "1"}

VOLATILE_KEYS = {
    "duration_ms", "total_time", "report_id", "issue_id", "submission_id", "timestamp", "created_at",
    "updated_at", "event_id", "first_seen", "last_seen", "cache_age_seconds", "trace_id", "elapsed_ms",
}
#: Sections whose values depend on the machine or on what ran before; their keys are still compared.
KEYS_ONLY = {"logger", "system_info", "storage", "ssrf"}

FIX = '```json\n{"fixes": [{"node_id": "3", "widget": "steps", "from": 50, "to": 20, "reason": "lower"}]}\n```'
CHAT = {
    "base_url": PROVIDER_BASE_URL, "api_key": "SYNTHETIC-REQUEST-KEY",  # pragma: allowlist secret
    "model": "gpt-test", "messages": [{"role": "user", "content": "Why did this fail?"}],
}


def _stream(*parts: str):
    chunks = [f"data: {json.dumps({'choices': [{'delta': {'content': p}}]})}\n\n".encode() for p in parts]
    return tuple([*chunks, b"data: [DONE]\n\n"])


def _mask_text(text: str, harness: DoctorRouteHarness) -> str:
    for path, name in ((str(harness.data_root), "<data>"), (str(PROJECT_ROOT), "<root>")):
        for spelled in (path, path.replace("\\", "\\\\"), path.replace("\\", "/")):
            text = text.replace(spelled, name)
    text = re.sub(r"\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:?\d\d)?", "<time>", text)
    text = re.sub(r"\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d", "<time>", text)  # as in the name of the log file
    text = re.sub(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", "<uuid>", text)
    text = re.sub(r"\b[0-9a-f]{16,}\b", "<hex>", text)
    return re.sub(r"\b\d+\.\d+ ?(ms|s)\b", "<duration>", text)


def _mask(value: Any, harness: DoctorRouteHarness, keys_only: bool = False) -> Any:
    if isinstance(value, dict):
        return {
            key: "<volatile>" if key in VOLATILE_KEYS else _mask(item, harness, keys_only or key in KEYS_ONLY)
            for key, item in sorted(value.items())
        }
    if isinstance(value, list):
        return [_mask(item, harness, keys_only) for item in value]
    if keys_only:
        return "<value>"
    return _mask_text(value, harness) if isinstance(value, str) else value


class _Records(logging.Handler):
    def __init__(self) -> None:
        super().__init__(logging.DEBUG)
        self.lines: List[str] = []

    def emit(self, record: logging.LogRecord) -> None:
        # A handler that lost its traceback in a move would otherwise look unchanged.
        traced = f" [exc_info={record.exc_info[0].__name__}]" if record.exc_info and record.exc_info[0] else ""
        self.lines.append(f"{record.levelname} {record.getMessage()}{traced}")


def _cases():
    """(case id, method, path, request keyword arguments, environment, provider reply, stream)."""
    for (method, route), (path, body) in sorted(ROUTE_REQUESTS.items()):
        kwargs = {} if body is None else {"json": body}
        yield f"{method} {route} | plain", method, path, kwargs, {}, None
        yield f"{method} {route} | token required, none sent", method, path, kwargs, STRICT, None
        if method in ("DELETE", "POST", "PUT"):
            raw = {"data": b"not json", "headers": {"Content-Type": "application/json"}}
            yield f"{method} {route} | broken body", method, path, raw, {}, None
    for query in ("statistics?time_range_days=x", "health_history?limit=x", "health_history?limit=1&offset=x"):
        yield f"GET /doctor/{query}", "GET", f"/doctor/{query}", {}, {}, None
    yield "analyze | forbidden destination", "POST", "/doctor/analyze", {
        "json": {"error": "x", "base_url": "http://169.254.169.254/v1"}}, {}, None
    for status in (401, 429, 500):
        yield f"chat | provider {status}", "POST", "/doctor/chat", {"json": CHAT}, {}, ProviderReply(status=status)
        yield f"analyze | provider {status}", "POST", "/doctor/analyze", {
            "json": {"error": "x", **{k: CHAT[k] for k in ("base_url", "api_key", "model")}}}, {}, ProviderReply(
                status=status)
    for stream in (True, False):
        reply = ProviderReply(stream_chunks=_stream("The sampler ran out of memory.\n", FIX))
        yield f"chat | stream={stream}", "POST", "/doctor/chat", {"json": {**CHAT, "stream": stream}}, {}, reply


@pytest.fixture(scope="module")
def snapshot() -> Dict[str, Any]:
    taken: Dict[str, Any] = {}
    records = _Records()
    logger = logging.getLogger("ComfyUI-Doctor-API")
    with DoctorRouteHarness() as harness:
        level = logger.level
        logger.addHandler(records)
        logger.setLevel(logging.DEBUG)
        try:
            for case, method, path, kwargs, env, reply in _cases():
                harness.provider_reply = reply or ProviderReply()
                seed_history(harness)
                records.lines.clear()

                async def scenario(client, method=method, path=path, kwargs=kwargs):
                    response = await client.request(method, path, **kwargs)
                    headers = {
                        key: value for key, value in response.headers.items()
                        if key.lower() in ("content-type", "cache-control") or key.lower().startswith("x-")
                    }
                    return response.status, headers, await response.text()

                with harness.patched_env(**env):
                    status, headers, text = harness.run(scenario)
                try:
                    body: Any = _mask(json.loads(text), harness)
                except ValueError:
                    body = _mask_text(text, harness)
                if "/doctor/ui_text" in case or "/doctor/telemetry/export" in case:
                    body = hashlib.sha256(json.dumps(body, sort_keys=True).encode()).hexdigest()
                taken[case] = {
                    "status": status,
                    "headers": headers,
                    "body": body,
                    "log": [_mask_text(line, harness) for line in records.lines],
                }

            # A client that leaves in the middle of a stream: the server logs what it logged before and goes on.
            harness.provider_reply = ProviderReply(stream_chunks=_stream(*["part "] * 200))
            records.lines.clear()

            async def leaves_early(client):
                response = await client.post("/doctor/chat", json={**CHAT, "stream": True})
                await response.content.readline()
                response.close()
                after = await client.get("/debugger/history")
                return after.status

            status = harness.run(leaves_early)
            taken["chat | client leaves mid-stream"] = {
                "status": status, "log": [_mask_text(line, harness) for line in records.lines],
            }
        finally:
            logger.removeHandler(records)
            logger.setLevel(level)
    return taken


def test_every_case_gets_an_answer(snapshot):
    assert len(snapshot) > len(ROUTE_REQUESTS) * 2
    if os.environ.get("A22_SNAPSHOT"):
        Path(os.environ["A22_SNAPSHOT"]).write_text(
            json.dumps(snapshot, indent=1, sort_keys=True, ensure_ascii=False), encoding="utf-8"
        )


@pytest.mark.skipif(not os.environ.get("A22_BASELINE"), reason="no baseline to compare with")
def test_the_answers_and_logs_equal_the_baseline(snapshot):
    baseline = json.loads(Path(os.environ["A22_BASELINE"]).read_text(encoding="utf-8"))
    current = json.loads(json.dumps(snapshot))

    assert sorted(current) == sorted(baseline)
    differences = {case: (baseline[case], current[case]) for case in baseline if baseline[case] != current[case]}
    assert differences == {}
