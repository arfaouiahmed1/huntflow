"""Phase 0 security regression tests for the Scrapling sidecar."""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

from fastapi.testclient import TestClient

import server


def test_trusted_host_rejects_foreign_host() -> None:
    client = TestClient(server.app)
    res = client.get("/health", headers={"host": "evil.example"})
    assert res.status_code == 400


def test_trusted_host_allows_loopback_and_agent_hosts() -> None:
    client = TestClient(server.app)
    for host in ("localhost", "127.0.0.1", "agent", "testserver"):
        res = client.get("/health", headers={"host": host})
        assert res.status_code == 200, host


def test_require_token_enforced_uniformly_when_agent_token_patched(monkeypatch) -> None:
    monkeypatch.setattr(server, "AGENT_TOKEN", "phase0-secret-token")
    client = TestClient(server.app)

    assert client.get("/config").status_code == 401
    assert client.get("/config", headers={"X-Huntflow-Token": "wrong"}).status_code == 401
    assert client.get("/config", headers={"X-Huntflow-Token": "phase0-secret-token"}).status_code == 200

    assert client.post("/scrape", json={"url": "https://example.com"}).status_code == 401
    assert client.post("/linkedin/logout").status_code == 401
    assert client.get("/screenshots/nonexistent.png").status_code == 401
    assert (
        client.get("/screenshots/nonexistent.png", headers={"X-Huntflow-Token": "wrong"}).status_code == 401
    )


def test_blank_crawl_concurrency_env_does_not_crash_import() -> None:
    env = os.environ.copy()
    env["HUNTFLOW_CRAWL_CONCURRENCY"] = ""
    sidecar_dir = str(Path(__file__).resolve().parent.parent)
    proc = subprocess.run(
        [sys.executable, "-c", "import server; assert server.config.max_concurrency == 1"],
        cwd=sidecar_dir,
        env=env,
        capture_output=True,
        text=True,
        timeout=30,
    )
    assert proc.returncode == 0, proc.stderr + proc.stdout


def test_apply_submit_is_paused_to_manual_required(monkeypatch) -> None:
    monkeypatch.setattr(server, "AGENT_TOKEN", "")
    monkeypatch.setattr(server, "require_public_url", lambda _url: None)

    seen: dict[str, object] = {}

    class FakeDynamicFetcher:
        @staticmethod
        def fetch(url, headless=True, network_idle=True, page_action=None, timeout=60000, retries=3):
            seen["retries"] = retries
            assert page_action is not None
            page_action(object())

    def fake_detect_and_fill(page, profile, documents, logs, submit, run_id):
        seen["submit"] = submit
        return ("applied", ["email"])

    import types

    fake_fetchers = types.ModuleType("scrapling.fetchers")
    fake_fetchers.DynamicFetcher = FakeDynamicFetcher  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "scrapling.fetchers", fake_fetchers)
    monkeypatch.setattr(server, "_detect_and_fill", fake_detect_and_fill)

    client = TestClient(server.app)
    res = client.post(
        "/apply",
        json={"url": "https://careers.example.test/job/1", "profile": {}, "submit": True},
    )
    assert res.status_code == 200
    body = res.json()
    assert seen["retries"] == 1
    assert seen["submit"] is False
    assert body["status"] == "manual_required"
    assert any("paused" in entry["message"].lower() for entry in body["logs"])
