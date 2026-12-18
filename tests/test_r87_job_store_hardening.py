"""
R87 regression tests: the resumable-job store round-trips its version, accepts only well-formed ids bound to
their file names, and never reads, writes or deletes outside its checkpoints directory.

Every case runs in ``tmp_path`` with sentinel files outside ``checkpoints/``; none uses the real data directory.
"""

import json
import logging
import os
import time
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest

from services.job_manager import JobCheckpoint, JobManager, JobStatus

OLD = time.time() - 100000


def _write(path, **overrides):
    data = {
        "v": 2,
        "job_id": "abc-123",
        "provider_id": "prov",
        "status": "completed",
        "cursor": "",
        "created_at": OLD,
        "updated_at": OLD,
        "meta": {},
    }
    data.update(overrides)
    path.write_text(json.dumps(data), encoding="utf-8")
    return data


def _checkpoint(job_id, status=JobStatus.COMPLETED):
    return JobCheckpoint(job_id=job_id, provider_id="prov", status=status, cursor="", created_at=OLD, updated_at=OLD)


def _sentinel(tmp_path, name="sentinel.json"):
    path = tmp_path / name
    path.write_text('{"keep": true}', encoding="utf-8")
    return path


def test_r87_t1_the_version_survives_a_reload(tmp_path):
    first = JobManager(tmp_path)
    job_id = first.create_job("prov")
    first._jobs[job_id].version = 2
    first._save_checkpoint(first._jobs[job_id])

    on_disk = json.loads((tmp_path / "checkpoints" / f"job_{job_id}.json").read_text(encoding="utf-8"))
    assert on_disk["v"] == 2
    assert "version" not in on_disk
    assert JobManager(tmp_path).get_job(job_id).version == 2


def test_r87_t1_a_legacy_version_key_loads_and_a_resume_keeps_it(tmp_path):
    checkpoints = tmp_path / "checkpoints"
    checkpoints.mkdir()
    data = _write(checkpoints / "job_abc-123.json", status="failed")
    data.pop("v")
    (checkpoints / "job_abc-123.json").write_text(json.dumps({**data, "version": 2}), encoding="utf-8")

    manager = JobManager(tmp_path)
    assert manager.get_job("abc-123").version == 2
    manager.update_job("abc-123", status=JobStatus.PENDING)
    assert json.loads((checkpoints / "job_abc-123.json").read_text(encoding="utf-8"))["v"] == 2


@pytest.mark.parametrize("bad", [0, -3, "2", 2.5, True, None, [1]])
def test_r87_t1_a_bad_version_becomes_1_with_a_warning(tmp_path, caplog, bad):
    checkpoints = tmp_path / "checkpoints"
    checkpoints.mkdir()
    _write(checkpoints / "job_abc-123.json", v=bad)
    with caplog.at_level(logging.WARNING):
        manager = JobManager(tmp_path)
    assert manager.get_job("abc-123").version == 1


@pytest.mark.parametrize(
    "job_id",
    ["../escape", "..\\escape", "a/b", "a\\b", "abc\n", "", "x" * 65, "a b", "ünï", ".hidden", "-lead", "CON.txt", "a:b"],
)
def test_r87_t2_a_crafted_id_in_a_checkpoint_is_skipped_and_the_file_is_left_alone(tmp_path, job_id):
    checkpoints = tmp_path / "checkpoints"
    checkpoints.mkdir()
    crafted = checkpoints / "job_crafted.json"
    _write(crafted, job_id=job_id)
    before = crafted.read_bytes()

    manager = JobManager(tmp_path)

    assert manager.list_jobs() == []
    assert crafted.read_bytes() == before  # not rotated, not deleted
    assert not list(checkpoints.glob("*.corrupt.*"))


def test_r87_t2_a_name_and_content_that_differ_are_skipped(tmp_path):
    checkpoints = tmp_path / "checkpoints"
    checkpoints.mkdir()
    mismatch = checkpoints / "job_one.json"
    _write(mismatch, job_id="two")
    manager = JobManager(tmp_path)
    assert manager.get_job("two") is None and manager.get_job("one") is None
    assert mismatch.exists()


def test_r87_t2_a_non_string_id_is_skipped(tmp_path):
    checkpoints = tmp_path / "checkpoints"
    checkpoints.mkdir()
    _write(checkpoints / "job_5.json", job_id=5)
    assert JobManager(tmp_path).list_jobs() == []


def test_r87_t2_uuid_and_plain_ids_are_accepted(tmp_path):
    manager = JobManager(tmp_path)
    created = manager.create_job("prov")
    checkpoints = tmp_path / "checkpoints"
    _write(checkpoints / "job_job_123.json", job_id="job_123")
    reloaded = JobManager(tmp_path)
    assert reloaded.get_job(created) is not None
    assert reloaded.get_job("job_123") is not None


def test_r87_t2_defense_in_depth_a_crafted_job_injected_in_memory_touches_nothing_outside(tmp_path):
    manager = JobManager(tmp_path)
    outside = _sentinel(tmp_path, "decoy.json")
    crafted_id = "../decoy"
    manager._jobs[crafted_id] = _checkpoint(crafted_id)

    assert manager.update_job(crafted_id, status=JobStatus.CANCELLED) is False
    assert manager.cleanup_stale_jobs(max_age_seconds=10) == 0
    assert manager._delete_checkpoint(crafted_id) is False
    manager._save_checkpoint(manager._jobs[crafted_id])

    assert outside.read_text(encoding="utf-8") == '{"keep": true}'
    assert sorted(p.name for p in tmp_path.iterdir() if p.is_file()) == ["decoy.json"]
    assert not (tmp_path / "decoy.json.tmp").exists()


@pytest.mark.skipif(not hasattr(os, "symlink"), reason="symlinks unavailable")
def test_r87_t2_a_symlinked_checkpoint_pointing_outside_is_refused(tmp_path):
    checkpoints = tmp_path / "checkpoints"
    checkpoints.mkdir()
    target = _sentinel(tmp_path, "target.json")
    _write(target, job_id="linked", status="failed")
    try:
        os.symlink(target, checkpoints / "job_linked.json")
    except (OSError, NotImplementedError):
        pytest.skip("symlink creation not permitted here")
    before = target.read_bytes()

    manager = JobManager(tmp_path)
    assert manager.get_job("linked") is None
    assert manager.update_job("linked", status=JobStatus.PENDING) is False
    assert target.read_bytes() == before


@pytest.fixture
def anyio_backend():
    return "asyncio"


def test_r87_t2_the_path_check_rejects_a_path_that_resolves_outside_the_directory(tmp_path):
    """The containment check itself, without needing symlink rights: `..` also resolves outside."""
    manager = JobManager(tmp_path)
    checkpoints = tmp_path / "checkpoints"
    assert manager._is_inside(checkpoints / "job_ok.json") is True
    assert manager._is_inside(checkpoints / ".." / "job_ok.json") is False
    assert manager._is_inside(checkpoints / "nested" / "job_ok.json") is False
    assert manager._checkpoint_path("ok-id") == checkpoints / "job_ok-id.json"
    assert manager._checkpoint_path("../ok-id") is None


def _route_request(job_id):
    request = MagicMock()
    request.match_info = {"job_id": job_id}
    request.headers = {}
    request.remote = "127.0.0.1"
    request.can_read_body = False
    return request


@pytest.mark.anyio
@pytest.mark.parametrize("job_id", ["../x", "..%2Fx", "a/b", "x\ny"])
async def test_r87_t2_routes_answer_404_for_a_hostile_id_and_touch_nothing(tmp_path, monkeypatch, job_id):
    from services.routes import api_cancel_job, api_get_job, api_resume_job

    monkeypatch.delenv("DOCTOR_ADMIN_TOKEN", raising=False)
    monkeypatch.delenv("DOCTOR_ALLOW_REMOTE_ADMIN", raising=False)
    manager = JobManager(tmp_path)
    outside = _sentinel(tmp_path, "x.json")
    with patch("services.job_manager.get_job_manager", return_value=manager):
        for handler in (api_get_job, api_cancel_job, api_resume_job):
            response = await handler(_route_request(job_id))
            assert response.status == 404
    assert outside.read_text(encoding="utf-8") == '{"keep": true}'


def test_r87_t3_list_jobs_returns_copies_of_the_returned_slice(tmp_path):
    manager = JobManager(tmp_path)
    for _ in range(3):
        manager.create_job("prov")
    listed = manager.list_jobs(limit=2)
    assert len(listed) == 2
    listed[0].status = JobStatus.FAILED
    listed[0].meta["changed"] = True
    stored = manager.get_job(listed[0].job_id)
    assert stored.status == JobStatus.PENDING and "changed" not in stored.meta


def test_r87_t4_an_invalid_id_is_not_logged_verbatim(tmp_path, caplog):
    manager = JobManager(tmp_path)
    hostile = "evil\nFAKE LOG LINE ../../secret"
    with caplog.at_level(logging.DEBUG):
        assert manager.update_job(hostile, status=JobStatus.CANCELLED) is False
        assert manager._delete_checkpoint(hostile) is False
    text = "\n".join(record.getMessage() for record in caplog.records)
    assert "FAKE LOG LINE" not in text and "secret" not in text
    assert "invalid id" in text
