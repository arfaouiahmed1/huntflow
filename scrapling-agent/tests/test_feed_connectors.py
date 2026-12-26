"""Fixture tests for the public-feed connectors. No network."""

from __future__ import annotations

import asyncio
import unittest

import httpx

from connectors.registry import get_connector

REMOTEOK = [
    {"legal": "API Terms of Service: link back"},
    {"id": "1", "position": "Engineer", "company": "CafÃ©", "url": "https://remoteok.com/remote-jobs/1",
     "salary_min": 90000, "salary_max": 120000, "description": "<p>Build &amp; ship</p>", "tags": ["python"]},
]

WWR = """<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><item>
<title>Acme: Backend Developer</title><region>Anywhere in the World</region>
<category>Back-End Programming</category><description>&lt;p&gt;Python&lt;/p&gt;</description>
<pubDate>Thu, 24 Dec 2026 16:00:22 +0000</pubDate>
<link>https://weworkremotely.com/remote-jobs/acme-backend-developer</link>
</item></channel></rss>"""

JOBTECH = {"hits": [{"id": "9", "headline": "Systemutvecklare", "employer": {"name": "Acme AB"},
                     "workplace_address": {"municipality": "Malmö", "country": "Sverige"},
                     "webpage_url": "https://arbetsformedlingen.se/platsbanken/annonser/9",
                     "description": {"text": "C#"}, "publication_date": "2026-12-24T10:00:00"}]}


GETONBOARD = {"data": [{"id": "dev-acme", "attributes": {"title": "Developer", "countries": ["Chile"], "functions": "<p>Build</p>",
              "published_at": 1797924046, "company": {"data": {"attributes": {"name": "Acme"}}}},
              "links": {"public_url": "https://www.getonbrd.com/jobs/dev-acme"}}]}

PINPOINT = {"data": [{"id": "5", "title": "Engineer", "description": "<p>Ship</p>", "workplace_type": "onsite",
            "location": {"city": "London"}, "url": "https://acme.pinpointhq.com/en/postings/5",
            "compensation": "secret", "compensation_visible": False}]}


def fetch(connector_id: str, handler, query=None):
    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            return await get_connector(connector_id).fetch_page({}, {}, query, client)

    return asyncio.run(run())


class FeedConnectorTests(unittest.TestCase):
    def test_getonboard_reads_company_country_and_date(self) -> None:
        [job] = fetch("getonboard", lambda _: httpx.Response(200, json=GETONBOARD)).items
        self.assertEqual((job.company, job.location, job.description), ("Acme", "Chile", "Build"))
        self.assertTrue(job.posted_at.startswith("2026-12-"))

    def test_hn_takes_only_comments_that_open_like_a_job(self) -> None:
        def handler(request: httpx.Request) -> httpx.Response:
            if "search_by_date" in str(request.url):
                return httpx.Response(200, json={"hits": [
                    {"objectID": "2", "title": "Ask HN: Who wants to be hired?"},
                    {"objectID": "1", "title": "Ask HN: Who is hiring?"}]})
            self.assertTrue(str(request.url).endswith("/items/1"))
            return httpx.Response(200, json={"children": [
                {"id": 7, "text": "Acme | Backend Engineer | REMOTE (EU)<p>We build things."},
                {"id": 8, "text": "Is this role still open?"},
                {"id": 9, "text": "Globex | New York, NY | ONSITE"}]})

        job, other = fetch("hn_hiring", handler).items
        self.assertEqual((other.title, other.location), ("Several roles", "ONSITE"))
        self.assertEqual((job.company, job.title, job.location), ("Acme", "Backend Engineer", "REMOTE (EU)"))
        self.assertEqual(job.url, "https://news.ycombinator.com/item?id=7")

    def test_pinpoint_hides_salary_the_company_does_not_show(self) -> None:
        async def run():
            transport = httpx.MockTransport(lambda _: httpx.Response(200, json=PINPOINT))
            async with httpx.AsyncClient(transport=transport) as client:
                return await get_connector("pinpoint").fetch_page({"token": "acme"}, {}, None, client)

        [job] = asyncio.run(run()).items
        self.assertEqual((job.location, job.salary), ("London", None))

    def test_remoteok_skips_the_legal_notice_and_repairs_encoding(self) -> None:
        page = fetch("remoteok", lambda _: httpx.Response(200, json=REMOTEOK))
        self.assertEqual(page.status, "success")
        [job] = page.items
        self.assertEqual((job.company, job.description), ("Café", "Build & ship"))
        self.assertEqual(job.salary, "USD 90,000 - 120,000")
        self.assertTrue(job.url.startswith("https://remoteok.com/"))

    def test_weworkremotely_splits_company_from_title(self) -> None:
        page = fetch("weworkremotely", lambda _: httpx.Response(200, text=WWR))
        [job] = page.items
        self.assertEqual((job.company, job.title), ("Acme", "Backend Developer"))
        self.assertEqual(job.external_id, "acme-backend-developer")
        self.assertEqual(job.posted_at, "2026-12-24T16:00:22+00:00")

    def test_jobtech_sends_the_keyword(self) -> None:
        seen: dict[str, str] = {}

        def handler(request: httpx.Request) -> httpx.Response:
            seen.update(request.url.params)
            return httpx.Response(200, json=JOBTECH)

        [job] = fetch("jobtech", handler, {"keyword": "python"}).items
        self.assertEqual(seen["q"], "python")
        self.assertEqual(job.location, "Malmö, Sverige")

    def test_blocked_or_broken_feed_is_an_error_not_an_empty_success(self) -> None:
        for connector_id in ("remoteok", "weworkremotely", "jobtech"):
            self.assertEqual(fetch(connector_id, lambda _: httpx.Response(403)).status, "error")
            self.assertEqual(fetch(connector_id, lambda _: httpx.Response(200, text="<html>")).status, "error")


if __name__ == "__main__":
    unittest.main()
