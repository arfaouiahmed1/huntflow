"""FastAPI TestClient tests for background crawl runs (/crawl/start & /crawl/runs/{id})."""

from __future__ import annotations

import sys
import threading
import time
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import server

FIXTURE_SOURCES = {
    "schemaVersion": 2,
    "sources": [
        {
            "id": "fast_board",
            "name": "Fast Board",
            "channel": "aggregator",
            "connector": "arbeitnow",
            "regions": ["global"],
            "capabilities": ["search"],
            "crawlPolicy": "automatic",
            "enabledByDefault": True,
        },
        {
            "id": "slow_board",
            "name": "Slow Board",
            "channel": "aggregator",
            "connector": "arbeitnow",
            "regions": ["global"],
            "capabilities": ["search"],
            "crawlPolicy": "automatic",
            "enabledByDefault": True,
        },
    ],
}


def _client() -> TestClient:
    return TestClient(server.app)


def _wait_for_terminal(client: TestClient, run_id: str, timeout: float = 5.0) -> dict:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        resp = client.get(f"/crawl/runs/{run_id}")
        assert resp.status_code == 200
        body = resp.json()
        if body["status"] != "running":
            return body
        time.sleep(0.02)
    raise AssertionError(f"Run {run_id} did not finish within {timeout}s")


def _cleanup_run(run_id: str) -> None:
    with server._activity_lock:
        server._runs.pop(run_id, None)
        server._active_runs.pop(run_id, None)
        server._crawl_runs.pop(run_id, None)


def test_crawl_start_returns_immediately_and_progresses_to_done() -> None:
    release = threading.Event()
    entered = threading.Event()

    def slow_core(run_id: str, req, tasks, max_workers: int, limit: int):
        entered.set()
        assert release.wait(timeout=5.0)
        return 200, {
            "run_id": run_id,
            "status": "success",
            "jobs": [
                {
                    "id": "job-1",
                    "title": "Python Engineer",
                    "company": "Acme",
                    "location": "Remote",
                    "url": "https://example.com/1",
                    "jobDescription": "Python role",
                }
            ],
            "count": 1,
            "concurrency": max_workers,
            "boards_crawled": len(tasks),
            "source_results": [
                {
                    "id": "fast_board",
                    "name": "Fast Board",
                    "category": "aggregator",
                    "status": "success",
                    "found": 1,
                    "matched": 1,
                    "error": None,
                },
                {
                    "id": "slow_board",
                    "name": "Slow Board",
                    "category": "aggregator",
                    "status": "success",
                    "found": 0,
                    "matched": 0,
                    "error": None,
                },
            ],
        }

    run_id = ""
    try:
        with (
            patch.object(server, "AGENT_TOKEN", ""),
            patch.object(server, "_enabled_overrides", {}),
            patch.object(server, "_load_crawl_sources", return_value=(Path("sources.json"), FIXTURE_SOURCES)),
            patch.object(server, "_run_crawl_core", side_effect=slow_core),
        ):
            client = _client()
            t0 = time.monotonic()
            start_resp = client.post("/crawl/start", json={"category": "all", "keyword": "python", "limit": 10})
            elapsed = time.monotonic() - t0
            assert start_resp.status_code == 202
            assert elapsed < 1.0
            start_body = start_resp.json()
            run_id = start_body["run_id"]
            assert start_body["status"] == "running"
            assert start_body["planned_sources"] == 2

            assert entered.wait(timeout=2.0)
            mid_resp = client.get(f"/crawl/runs/{run_id}")
            assert mid_resp.status_code == 200
            mid_body = mid_resp.json()
            assert mid_body["status"] == "running"
            assert mid_body["jobs"] is None
            assert mid_body["counts"]["planned"] == 2
            assert mid_body["counts"]["completed"] == 0

            release.set()
            done_body = _wait_for_terminal(client, run_id)
            assert done_body["status"] == "success"
            assert done_body["count"] == 1
            assert done_body["boards_crawled"] == 2
            assert len(done_body["jobs"]) == 1
            assert done_body["counts"]["success"] == 2
            assert server._runs[run_id]["status"] == "success"
    finally:
        release.set()
        if run_id:
            _cleanup_run(run_id)


def test_crawl_run_reports_per_source_progress_while_running() -> None:
    fast_done = threading.Event()
    release_slow = threading.Event()

    def fetch_board(board: dict, keyword: str):
        if board["id"] == "fast_board":
            fast_done.set()
            return [
                {
                    "id": "fast_1",
                    "title": "Python Dev",
                    "company": "FastCo",
                    "location": "Remote",
                    "url": "https://example.com/fast/1",
                    "jobDescription": "Python",
                    "source": "Fast Board",
                    "category": "aggregator",
                    "board_id": "fast_board",
                }
            ]
        assert release_slow.wait(timeout=5.0)
        raise RuntimeError("upstream timeout")

    run_id = ""
    try:
        with (
            patch.object(server, "AGENT_TOKEN", ""),
            patch.object(server, "_enabled_overrides", {}),
            patch.object(server, "_load_crawl_sources", return_value=(Path("sources.json"), FIXTURE_SOURCES)),
            patch.object(server, "_fetch_connector_jobs", side_effect=fetch_board),
        ):
            client = _client()
            resp = client.post("/crawl/start", json={"category": "all", "keyword": "python", "concurrency": 2})
            assert resp.status_code == 202
            run_id = resp.json()["run_id"]

            assert fast_done.wait(timeout=2.0)
            deadline = time.monotonic() + 2.0
            mid_body: dict = {}
            while time.monotonic() < deadline:
                mid_body = client.get(f"/crawl/runs/{run_id}").json()
                if mid_body["counts"]["completed"] >= 1:
                    break
                time.sleep(0.02)

            assert mid_body["status"] == "running"
            assert mid_body["jobs"] is None
            assert [r["id"] for r in mid_body["source_results"]] == ["fast_board"]
            assert mid_body["counts"]["success"] == 1

            release_slow.set()
            done_body = _wait_for_terminal(client, run_id)
            assert done_body["status"] == "partial"
            assert done_body["counts"]["success"] == 1
            assert done_body["counts"]["failed"] == 1
            assert len(done_body["jobs"]) == 1
            errors = {r["id"]: r["error"] for r in done_body["source_results"]}
            assert errors["slow_board"] == "upstream timeout"
    finally:
        release_slow.set()
        if run_id:
            _cleanup_run(run_id)


def test_crawl_start_and_status_enforce_token_auth_and_404() -> None:
    with patch.object(server, "AGENT_TOKEN", "secret-token"):
        client = _client()
        assert client.post("/crawl/start", json={"category": "all"}).status_code == 401
        assert client.get("/crawl/runs/missing").status_code == 401
        missing = client.get("/crawl/runs/missing", headers={"X-Huntflow-Token": "secret-token"})
        assert missing.status_code == 404
        assert "missing" in missing.json()["error"]


def test_crawl_start_load_failure_returns_500() -> None:
    with (
        patch.object(server, "AGENT_TOKEN", ""),
        patch.object(server, "_load_crawl_sources", side_effect=FileNotFoundError("sources.json not found")),
    ):
        resp = _client().post("/crawl/start", json={"category": "all", "keyword": "python"})
    assert resp.status_code == 500
    body = resp.json()
    assert body["status"] == "failed"
    assert "sources.json not found" in body["error"]
    _cleanup_run(body["run_id"])


def test_background_crawl_crash_marks_run_failed() -> None:
    run_id = ""
    try:
        with (
            patch.object(server, "AGENT_TOKEN", ""),
            patch.object(server, "_enabled_overrides", {}),
            patch.object(server, "_load_crawl_sources", return_value=(Path("sources.json"), FIXTURE_SOURCES)),
            patch.object(server, "_run_crawl_core", side_effect=RuntimeError("unexpected boom")),
        ):
            client = _client()
            resp = client.post("/crawl/start", json={"category": "all", "keyword": "python"})
            assert resp.status_code == 202
            run_id = resp.json()["run_id"]
            done_body = _wait_for_terminal(client, run_id)
            assert done_body["status"] == "failed"
            assert done_body["error"] == "unexpected boom"
            assert done_body["jobs"] == []
            assert server._runs[run_id]["status"] == "failed"
    finally:
        if run_id:
            _cleanup_run(run_id)


def test_evict_finished_runs_uses_numeric_timestamp_and_keeps_running() -> None:
    orig_runs = dict(server._runs)
    orig_active = dict(server._active_runs)
    orig_crawl = dict(server._crawl_runs)
    try:
        with server._activity_lock:
            server._runs.clear()
            server._active_runs.clear()
            server._crawl_runs.clear()

            # Oldest run happened at 23:59:55 (smaller numeric ts, larger HH:MM:SS string).
            server._runs["old_before_midnight"] = {
                "run_id": "old_before_midnight",
                "started": "23:59:55",
                "started_ts": 1000.0,
                "finished_ts": 1005.0,
                "status": "success",
            }
            server._crawl_runs["old_before_midnight"] = {"run_id": "old_before_midnight"}

            # Active run is even older numerically, but must not be evicted while running.
            server._runs["still_running"] = {
                "run_id": "still_running",
                "started": "23:50:00",
                "started_ts": 500.0,
                "finished_ts": None,
                "status": "running",
            }
            server._active_runs["still_running"] = server._runs["still_running"]
            server._crawl_runs["still_running"] = {"run_id": "still_running"}

            # Fill 39 newer runs after midnight ("00:00:xx" < "23:59:55" as strings).
            for i in range(39):
                rid = f"after_midnight_{i:02d}"
                server._runs[rid] = {
                    "run_id": rid,
                    "started": f"00:00:{i:02d}",
                    "started_ts": 2000.0 + i,
                    "finished_ts": 2001.0 + i,
                    "status": "success",
                }
                server._crawl_runs[rid] = {"run_id": rid}

            server._evict_finished_runs_locked()
            assert "old_before_midnight" not in server._runs
            assert "old_before_midnight" not in server._crawl_runs
            assert "still_running" in server._runs
            assert "still_running" in server._crawl_runs
            assert "after_midnight_00" in server._runs
            assert len(server._runs) == 40
    finally:
        with server._activity_lock:
            server._runs.clear()
            server._runs.update(orig_runs)
            server._active_runs.clear()
            server._active_runs.update(orig_active)
            server._crawl_runs.clear()
            server._crawl_runs.update(orig_crawl)
