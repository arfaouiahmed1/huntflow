"""FastAPI TestClient regression tests for honest crawler and agent error reporting."""

from __future__ import annotations

import sys
from pathlib import Path
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import server
from connectors.base import ConnectorItem, ConnectorPage
from connectors.registry import bare_ats_skip_reason

FIXTURE_SOURCES = {
    "schemaVersion": 2,
    "sources": [
        {
            "id": "greenhouse",
            "name": "Greenhouse Public Job Boards",
            "channel": "ats",
            "connector": "greenhouse",
            "regions": ["global", "europe"],
            "capabilities": ["search"],
            "crawlPolicy": "automatic",
            "enabledByDefault": True,
        },
        {
            "id": "lever",
            "name": "Lever Postings Feed",
            "channel": "ats",
            "connector": "lever",
            "regions": ["global"],
            "capabilities": ["search"],
            "crawlPolicy": "automatic",
            "enabledByDefault": True,
        },
        {
            "id": "ashby",
            "name": "Ashby Job Board Feed",
            "channel": "ats",
            "connector": "ashby",
            "regions": ["global"],
            "capabilities": ["search"],
            "crawlPolicy": "automatic",
            "enabledByDefault": True,
        },
        {
            "id": "smartrecruiters",
            "name": "SmartRecruiters Public API",
            "channel": "ats",
            "connector": "smartrecruiters",
            "regions": ["global"],
            "capabilities": ["search"],
            "crawlPolicy": "automatic",
            "enabledByDefault": True,
        },
        {
            "id": "arbeitnow",
            "name": "Arbeitnow Job Board API",
            "channel": "aggregator",
            "connector": "arbeitnow",
            "regions": ["europe", "global"],
            "capabilities": ["search", "structured_remote"],
            "crawlPolicy": "automatic",
            "enabledByDefault": True,
        },
        {
            "id": "hn_who_is_hiring",
            "name": "Hacker News Who Is Hiring",
            "channel": "community",
            "connector": "html_posts",
            "regions": ["americas", "global"],
            "capabilities": ["search"],
            "crawlPolicy": "automatic",
            "enabledByDefault": True,
        },
        {
            "id": "gh_acme",
            "name": "Acme (Greenhouse)",
            "channel": "ats",
            "connector": "greenhouse",
            "regions": ["americas"],
            "capabilities": ["search"],
            "crawlPolicy": "automatic",
            "enabledByDefault": True,
        },
    ],
}


def _make_job(board_id: str, idx: int = 1) -> dict:
    return {
        "id": f"{board_id}_{idx}",
        "title": "Python Backend Engineer",
        "company": "Acme",
        "location": "Remote",
        "salary": "",
        "url": f"https://example.com/{board_id}/{idx}",
        "jobDescription": "Build Python services.",
        "source": board_id,
        "category": "aggregator",
        "board_id": board_id,
    }


def _item(ext_id: str = "1") -> ConnectorItem:
    return ConnectorItem(
        external_id=ext_id,
        title="Backend Engineer",
        company="Acme",
        location="Remote",
        url=f"https://boards.greenhouse.io/acme/jobs/{ext_id}",
        description="Python and FastAPI backend role.",
        tags=["Engineering"],
    )


def _client() -> TestClient:
    return TestClient(server.app)


def test_crawl_category_filters_boards() -> None:
    called_ids: list[str] = []

    def fake_fetch(board: dict, keyword: str):
        called_ids.append(board["id"])
        return [_make_job(board["id"])]

    with (
        patch.object(server, "AGENT_TOKEN", ""),
        patch.object(server, "_enabled_overrides", {}),
        patch.object(server, "_load_crawl_sources", return_value=(Path("sources.json"), FIXTURE_SOURCES)),
        patch.object(server, "_fetch_connector_jobs", side_effect=fake_fetch),
    ):
        client = _client()
        resp = client.post("/crawl", json={"category": "community", "keyword": "python", "limit": 10})
        assert resp.status_code == 200
        assert called_ids == ["hn_who_is_hiring"]

        called_ids.clear()
        resp = client.post("/crawl", json={"category": "aggregator", "keyword": "python", "limit": 10})
        assert resp.status_code == 200
        assert called_ids == ["arbeitnow"]

        called_ids.clear()
        resp = client.post("/crawl", json={"category": "posts", "keyword": "python", "limit": 10})
        assert resp.status_code == 200
        assert called_ids == ["hn_who_is_hiring"]

        called_ids.clear()
        resp = client.post("/crawl", json={"category": "remote", "keyword": "python", "limit": 10})
        assert resp.status_code == 200
        assert called_ids == ["arbeitnow"]

        called_ids.clear()
        resp = client.post("/crawl", json={"category": "europe", "keyword": "python", "limit": 10})
        assert resp.status_code == 200
        assert called_ids == ["arbeitnow"]
        skipped = [r for r in resp.json()["source_results"] if r["status"] == "skipped"]
        assert [r["id"] for r in skipped] == ["greenhouse"]

        called_ids.clear()
        resp = client.post("/crawl", json={"category": "nonexistent", "keyword": "python", "limit": 10})
        assert resp.status_code == 200
        body = resp.json()
        assert body["boards_crawled"] == 0
        assert body["jobs"] == []
        assert called_ids == []


def test_crawl_sources_load_failure_returns_500() -> None:
    with (
        patch.object(server, "AGENT_TOKEN", ""),
        patch.object(server, "_load_crawl_sources", side_effect=FileNotFoundError("sources.json not found")),
    ):
        resp = _client().post("/crawl", json={"category": "all", "keyword": "python"})
    assert resp.status_code == 500
    body = resp.json()
    assert body["status"] == "failed"
    assert "sources.json not found" in body["error"]
    assert body["detail"] == body["error"]
    assert body["jobs"] == []
    assert body["run_id"]


def test_crawl_all_boards_fail_returns_502_and_failed_status() -> None:
    def boom(board: dict, keyword: str):
        raise RuntimeError(f"{board['id']} upstream 503")

    with (
        patch.object(server, "AGENT_TOKEN", ""),
        patch.object(server, "_enabled_overrides", {}),
        patch.object(server, "_load_crawl_sources", return_value=(Path("sources.json"), FIXTURE_SOURCES)),
        patch.object(server, "_fetch_connector_jobs", side_effect=boom),
    ):
        resp = _client().post("/crawl", json={"category": "all", "keyword": "python", "source_ids": ["arbeitnow", "hn_who_is_hiring"]})

    assert resp.status_code == 502
    body = resp.json()
    assert body["status"] == "failed"
    assert body["boards_crawled"] == 2
    assert body["jobs"] == []
    assert "upstream 503" in body["error"]
    assert {r["id"] for r in body["source_results"]} == {"arbeitnow", "hn_who_is_hiring"}
    assert all(r["status"] == "failed" and r["name"] for r in body["source_results"])
    assert server._runs[body["run_id"]]["status"] == "failed"


def test_crawl_partial_failure_returns_200_partial() -> None:
    def mixed(board: dict, keyword: str):
        if board["id"] == "hn_who_is_hiring":
            raise RuntimeError("rate limited")
        return [_make_job(board["id"])]

    with (
        patch.object(server, "AGENT_TOKEN", ""),
        patch.object(server, "_enabled_overrides", {}),
        patch.object(server, "_load_crawl_sources", return_value=(Path("sources.json"), FIXTURE_SOURCES)),
        patch.object(server, "_fetch_connector_jobs", side_effect=mixed),
    ):
        resp = _client().post("/crawl", json={"category": "all", "keyword": "python", "source_ids": ["arbeitnow", "hn_who_is_hiring"]})

    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "partial"
    assert body["boards_crawled"] == 2
    assert body["count"] == 1
    statuses = {r["id"]: r["status"] for r in body["source_results"]}
    assert statuses == {"arbeitnow": "success", "hn_who_is_hiring": "failed"}


def test_bare_ats_sources_in_real_catalog_are_skipped_without_fetching() -> None:
    bare_ids = ["greenhouse", "lever", "ashby", "smartrecruiters", "personio", "recruitee", "workable"]
    called_ids: list[str] = []

    def fail_if_called(board: dict, keyword: str):
        called_ids.append(board["id"])
        raise AssertionError(f"Bare ATS source {board['id']} must not be queried")

    with (
        patch.object(server, "AGENT_TOKEN", ""),
        patch.object(server, "_enabled_overrides", {}),
        patch.object(server, "_fetch_connector_jobs", side_effect=fail_if_called),
    ):
        resp = _client().post("/crawl", json={"category": "ats", "keyword": "python"})

    assert resp.status_code == 200
    body = resp.json()
    assert called_ids == []
    assert body["status"] == "skipped"
    assert body["boards_crawled"] == 0
    results_by_id = {r["id"]: r for r in body["source_results"]}
    for source_id in bare_ids:
        assert results_by_id[source_id]["status"] == "skipped"
        assert results_by_id[source_id]["error"] == "requires a company token"
        assert results_by_id[source_id]["name"]


def test_bare_ats_skip_reason_allows_explicit_token_and_discovered_prefix() -> None:
    assert bare_ats_skip_reason({"id": "greenhouse", "connector": "greenhouse"}) == "requires a company token"
    assert bare_ats_skip_reason({"id": "gh_", "connector": "greenhouse"}) == "requires a company token"
    assert bare_ats_skip_reason({"id": "gh_acme", "connector": "greenhouse"}) is None
    assert bare_ats_skip_reason({"id": "acme", "connector": "greenhouse", "token": "acme"}) is None
    assert bare_ats_skip_reason({"id": "acme", "connector": "greenhouse", "config": {"token": "acme"}}) is None
    assert bare_ats_skip_reason({"id": "arbeitnow", "connector": "arbeitnow"}) is None


def test_crawl_mixed_bare_ats_and_failing_board_returns_502() -> None:
    def boom(board: dict, keyword: str):
        assert board["id"] == "gh_acme"
        raise RuntimeError("HTTP 404")

    with (
        patch.object(server, "AGENT_TOKEN", ""),
        patch.object(server, "_enabled_overrides", {}),
        patch.object(server, "_load_crawl_sources", return_value=(Path("sources.json"), FIXTURE_SOURCES)),
        patch.object(server, "_fetch_connector_jobs", side_effect=boom),
    ):
        resp = _client().post("/crawl", json={"category": "ats", "keyword": "python"})

    assert resp.status_code == 502
    body = resp.json()
    assert body["status"] == "failed"
    assert body["boards_crawled"] == 1
    statuses = {r["id"]: r["status"] for r in body["source_results"]}
    assert statuses["greenhouse"] == "skipped"
    assert statuses["gh_acme"] == "failed"


def test_ats_crawl_reports_connector_errors_and_partial_status() -> None:
    err_conn = AsyncMock()
    err_conn.fetch_page.return_value = ConnectorPage(items=[], status="error", error_message="HTTP 404")

    with (
        patch.object(server, "AGENT_TOKEN", ""),
        patch.object(server, "get_connector", return_value=err_conn),
    ):
        resp = _client().post(
            "/ats/crawl",
            json={"boards": [{"provider": "greenhouse", "token": "missing-co", "company_name": "Missing Co"}]},
        )

    assert resp.status_code == 502
    body = resp.json()
    assert body["ok"] is False
    assert body["status"] == "failed"
    assert body["runId"]
    assert body["error"] == "HTTP 404"
    assert body["source_results"] == [
        {
            "id": "missing-co",
            "name": "Missing Co",
            "category": "ats",
            "status": "failed",
            "found": 0,
            "matched": 0,
            "error": "HTTP 404",
        }
    ]

    ok_conn = AsyncMock()
    ok_conn.fetch_page.return_value = ConnectorPage(items=[_item("42")], status="success")

    def pick_conn(provider: str):
        return err_conn if provider == "lever" else ok_conn

    with (
        patch.object(server, "AGENT_TOKEN", ""),
        patch.object(server, "get_connector", side_effect=pick_conn),
    ):
        resp = _client().post(
            "/ats/crawl",
            json={
                "boards": [
                    {"provider": "greenhouse", "token": "acme", "company_name": "Acme"},
                    {"provider": "lever", "token": "missing", "company_name": "Missing"},
                ]
            },
        )

    assert resp.status_code == 200
    body = resp.json()
    assert body["ok"] is True
    assert body["status"] == "partial"
    assert body["count"] == 1
    assert body["runId"]
    statuses = {r["id"]: r["status"] for r in body["source_results"]}
    assert statuses == {"acme": "success", "missing": "failed"}


def test_ats_crawl_rejects_blank_token() -> None:
    with patch.object(server, "AGENT_TOKEN", ""):
        resp = _client().post(
            "/ats/crawl",
            json={"boards": [{"provider": "greenhouse", "token": "   ", "company_name": "Blank"}]},
        )
    assert resp.status_code == 502
    body = resp.json()
    assert body["ok"] is False
    assert body["error"] == "requires a company token"


def test_ats_discover_reports_connector_status_and_errors() -> None:
    conn = AsyncMock()
    conn.fetch_page.return_value = ConnectorPage(items=[], status="error", error_message="HTTP 404")

    with (
        patch.object(server, "AGENT_TOKEN", ""),
        patch.object(server, "detect_ats_provider", return_value=("greenhouse", "nope")),
        patch.object(server, "get_connector", return_value=conn),
    ):
        resp = _client().post("/ats/discover", json={"query": "nope"})

    assert resp.status_code == 502
    body = resp.json()
    assert body["ok"] is False
    assert body["error"] == "HTTP 404"
    assert body["detail"] == "HTTP 404"

    conn.fetch_page.return_value = ConnectorPage(
        items=[], status="not_configured", error_message="API key missing"
    )
    with (
        patch.object(server, "AGENT_TOKEN", ""),
        patch.object(server, "detect_ats_provider", return_value=("teamtailor", "acme")),
        patch.object(server, "get_connector", return_value=conn),
    ):
        resp = _client().post("/ats/discover", json={"query": "acme"})

    assert resp.status_code == 400
    assert resp.json()["status"] == "not_configured"
    assert resp.json()["error"] == "API key missing"

    conn.fetch_page.side_effect = ValueError("Invalid Greenhouse token")
    with (
        patch.object(server, "AGENT_TOKEN", ""),
        patch.object(server, "detect_ats_provider", return_value=("greenhouse", "bad!")),
        patch.object(server, "get_connector", return_value=conn),
    ):
        resp = _client().post("/ats/discover", json={"query": "bad!"})

    assert resp.status_code == 400
    assert resp.json()["error"] == "Invalid Greenhouse token"

    conn.fetch_page.side_effect = None
    conn.fetch_page.return_value = ConnectorPage(items=[_item("99")], status="success")
    with (
        patch.object(server, "AGENT_TOKEN", ""),
        patch.object(server, "detect_ats_provider", return_value=("greenhouse", "acme")),
        patch.object(server, "get_connector", return_value=conn),
    ):
        resp = _client().post("/ats/discover", json={"query": "acme"})

    assert resp.status_code == 200
    body = resp.json()
    assert body["ok"] is True
    assert body["activeJobsCount"] == 1
    assert len(body["sampleJobs"]) == 1


def test_apply_maps_expected_failures_to_json_http_errors() -> None:
    cases = [
        (ValueError("bad profile"), 400),
        (RuntimeError("No <form> element found on the page."), 422),
        (RuntimeError("browser crashed"), 502),
        (ImportError("scrapling not installed"), 503),
        (TimeoutError("navigation timed out"), 504),
        (KeyError("unexpected"), 500),
    ]
    for exc, expected_status in cases:
        with (
            patch.object(server, "AGENT_TOKEN", ""),
            patch.object(server, "assert_public_url", side_effect=lambda url: url),
            patch("scrapling.fetchers.DynamicFetcher.fetch", side_effect=exc),
        ):
            resp = _client().post(
                "/apply",
                json={"url": "https://example.com/jobs/1", "profile": {}, "documents": {}, "submit": False},
            )
        assert resp.status_code == expected_status, f"{exc!r} -> {resp.status_code}"
        body = resp.json()
        assert body["status"] == "failed"
        assert body["error"]
        assert body["detail"] == body["error"]
        assert body["fields"] == []
        assert isinstance(body["logs"], list)
