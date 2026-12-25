"""Phase 3 regression tests for sidecar SSRF route guard, apply engine, connectors, and sources."""

from __future__ import annotations

import asyncio
import json
import os
import time
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

from fastapi.testclient import TestClient

import apply_engine
import browser_guard
import server
from connectors.aggregators import FindworkConnector, JobicyConnector, RemotiveConnector
from connectors.html import PostsHtmlConnector


class _FakeRoute:
    def __init__(self, url: str) -> None:
        self.request = SimpleNamespace(url=url)
        self.aborted: str | None = None
        self.continued = False

    def abort(self, reason: str = "") -> None:
        self.aborted = reason

    def continue_(self) -> None:
        self.continued = True


def test_ssrf_route_guard_blocks_loopback_and_metadata() -> None:
    handlers = []

    class FakePage:
        def route(self, pattern: str, fn) -> None:
            handlers.append((pattern, fn))

    def fake_checker(url: str) -> str:
        if "127.0.0.1" in url or "169.254.169.254" in url:
            raise ValueError("non-public host")
        return url

    assert browser_guard.install_ssrf_route_guard(FakePage(), url_checker=fake_checker) is True
    assert handlers and handlers[0][0] == "**/*"
    handler = handlers[0][1]

    r_loop = _FakeRoute("http://127.0.0.1:3000/api/data")
    handler(r_loop)
    assert r_loop.aborted == "blockedbyclient"
    assert r_loop.continued is False

    r_meta = _FakeRoute("http://169.254.169.254/latest/meta-data")
    handler(r_meta)
    assert r_meta.aborted == "blockedbyclient"

    r_pub = _FakeRoute("https://boards.greenhouse.io/acme/jobs/1")
    handler(r_pub)
    assert r_pub.aborted is None
    assert r_pub.continued is True


def test_posts_html_connector_parses_modern_hn_div_commtext() -> None:
    listing_html = '<a href="item?id=99999">Ask HN: Who is hiring? (May 2026)</a>'
    thread_html = """
    <table>
      <tr class="athing comtr" id="424242">
        <td>
          <div class="comment">
            <div class="commtext c00">Acme | Senior Engineer | Remote<p>Great systems team.</p></div>
          </div>
        </td>
      </tr>
    </table>
    """
    resp_list = MagicMock(status_code=200, text=listing_html)
    resp_thread = MagicMock(status_code=200, text=thread_html)
    client = AsyncMock()
    client.get.side_effect = [resp_list, resp_thread]

    page = asyncio.run(PostsHtmlConnector().fetch_page({"id": "hn_who_is_hiring"}, {}, None, client))
    assert page.status == "success"
    assert len(page.items) == 1
    assert page.items[0].company == "Acme"
    assert page.items[0].title == "Senior Engineer"
    assert page.items[0].location == "Remote"
    assert "Great systems team." in page.items[0].description


def test_aggregator_connectors_pass_keyword_via_params() -> None:
    resp = MagicMock(status_code=200, headers={})
    resp.json.return_value = {"jobs": [], "results": []}
    client = AsyncMock()
    client.get.return_value = resp

    asyncio.run(JobicyConnector().fetch_page({}, {}, {"keyword": "C#"}, client))
    _, j_kwargs = client.get.call_args
    assert j_kwargs["params"]["tag"] == "C#"

    asyncio.run(RemotiveConnector().fetch_page({}, {}, {"keyword": "R&D"}, client))
    _, r_kwargs = client.get.call_args
    assert r_kwargs["params"]["search"] == "R&D"

    asyncio.run(FindworkConnector().fetch_page({"api_key": "tok"}, {}, {"keyword": "C# & R&D"}, client))
    _, f_kwargs = client.get.call_args
    assert f_kwargs["params"]["search"] == "C# & R&D"


def test_apply_engine_prefers_real_form_and_requires_post_verification() -> None:
    apply_engine.reset_submission_cache()

    class FakeLocator:
        def __init__(self, count_val=1, role="", schema=None, items=None) -> None:
            self._count = count_val
            self._role = role
            self._schema = schema or []
            self._items = items or []
            self.filled: list[str] = []
            self.clicked = False

        def count(self) -> int:
            return self._count

        def nth(self, i: int):
            return self._items[i] if i < len(self._items) else self

        @property
        def first(self):
            return self

        def get_attribute(self, name: str) -> str:
            return self._role if name == "role" else ""

        def locator(self, selector: str):
            if selector == "input, textarea, select":
                return FakeLocator(count_val=len(self._schema), schema=self._schema, items=[self])
            if "button" in selector or "submit" in selector:
                return FakeLocator(count_val=1)
            return FakeLocator(count_val=1)

        def evaluate_all(self, _js: str):
            return self._schema

        def fill(self, value: str, timeout: int = 4000) -> None:
            self.filled.append(value)

        def click(self) -> None:
            self.clicked = True

    search_schema = [{"tag": "input", "type": "search", "name": "q", "id": "q", "placeholder": "Search", "labelText": "", "ariaLabel": "", "ariaLabelledBy": "", "disabled": False}]
    app_schema = [
        {"tag": "input", "type": "email", "name": "contact_x", "id": "field_1", "placeholder": "", "labelText": "Email Address", "ariaLabel": "", "ariaLabelledBy": "", "disabled": False},
        {"tag": "input", "type": "file", "name": "cv", "id": "field_2", "placeholder": "", "labelText": "Resume Upload", "ariaLabel": "", "ariaLabelledBy": "", "disabled": False},
    ]
    search_form = FakeLocator(count_val=1, role="search", schema=search_schema)
    app_form = FakeLocator(count_val=1, role="", schema=app_schema)
    all_forms = FakeLocator(count_val=2, items=[search_form, app_form])

    class FakePage:
        url = "https://careers.example.test/apply"
        frames = []

        def locator(self, selector: str):
            if selector == "form":
                return all_forms
            # Naive "thank you" confirmation is visible even with NO HTTP POST
            return FakeLocator(count_val=1)

        def on(self, _event: str, _handler) -> None:
            return None

        def remove_listener(self, _event: str, _handler) -> None:
            return None

        def wait_for_timeout(self, _ms: int) -> None:
            return None

    logs: list[dict[str, str]] = []
    status, filled = apply_engine.detect_and_fill(
        FakePage(),
        {"email": "dana@example.com"},
        {},
        logs,
        submit=True,
        run_id="run_test",
    )
    assert status == "manual_required"
    assert filled == ["contact_x"]


def test_prune_agent_runs_trims_oldest(tmp_path: Path) -> None:
    now = time.time()
    for idx in range(5):
        d = tmp_path / f"run_{idx}"
        d.mkdir()
        mtime = now - (5 - idx) * 10
        os.utime(d, (mtime, mtime))

    removed = browser_guard.prune_agent_runs(tmp_path, max_runs=2, max_age_hours=72)
    assert removed == 3
    remaining = sorted(p.name for p in tmp_path.iterdir() if p.is_dir())
    assert remaining == ["run_3", "run_4"]


def test_reliefweb_is_disabled_in_sources_json() -> None:
    sources_path = Path(__file__).resolve().parent.parent / "sources.json"
    data = json.loads(sources_path.read_text(encoding="utf-8"))
    entry = next(s for s in data["sources"] if s["id"] == "reliefweb")
    assert entry["enabledByDefault"] is False
    assert entry["crawlPolicy"] == "disabled"


def test_crawl_accepts_and_echoes_custom_run_id(monkeypatch) -> None:
    monkeypatch.setattr(server, "AGENT_TOKEN", "")
    client = TestClient(server.app)
    res = client.post(
        "/crawl",
        json={"category": "ats", "source_ids": ["nonexistent_board"], "run_id": "run_custom_12345"},
    )
    assert res.status_code == 200
    assert res.json()["run_id"] == "run_custom_12345"
