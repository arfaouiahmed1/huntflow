"""HUNTFLOW Crawler Connectors — Open & Keyed Aggregator Feeds."""

from __future__ import annotations

import logging
import os
import re
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from typing import Any, Optional
import httpx

from connectors.base import (
    ConnectorItem,
    ConnectorPage,
    DiscoveredSource,
    clean_html,
    compute_content_hash,
)

log = logging.getLogger("huntflow-connectors-aggregators")


class ArbeitnowConnector:
    async def discover(self, target: str, client: httpx.AsyncClient) -> list[DiscoveredSource]:
        return []

    async def fetch_page(
        self,
        source: dict[str, Any],
        state: dict[str, Any],
        query: Optional[dict[str, Any]],
        client: httpx.AsyncClient,
    ) -> ConnectorPage:
        cursor = state.get("cursor") or "1"
        url = f"https://www.arbeitnow.com/api/job-board-api?page={cursor}"

        headers = {"Accept": "application/json"}
        if state.get("etag"):
            headers["If-None-Match"] = state["etag"]

        try:
            resp = await client.get(url, headers=headers, timeout=10.0)
        except Exception as e:
            return ConnectorPage(items=[], status="error", error_message=str(e))

        if resp.status_code == 304:
            return ConnectorPage(items=[], status="not_modified", etag=state.get("etag"))

        if resp.status_code != 200:
            return ConnectorPage(items=[], status="error", error_message=f"HTTP {resp.status_code}")

        data = resp.json()
        raw_jobs = data.get("data", []) if isinstance(data, dict) else []
        items: list[ConnectorItem] = []

        for j in raw_jobs:
            ext_id = str(j.get("slug", j.get("id", "")))
            title = j.get("title", "Untitled Role")
            company = j.get("company_name", "Unknown Company")
            loc = j.get("location", "Remote")
            job_url = j.get("url", "")
            desc = clean_html(j.get("description", "")) or f"{title} at {company}"

            tags: list[str] = j.get("tags", []) if isinstance(j.get("tags"), list) else []
            if j.get("remote"):
                tags.append("Remote")
            if j.get("visa_sponsorship"):
                tags.append("Visa Sponsorship")

            items.append(
                ConnectorItem(
                    external_id=ext_id,
                    title=title,
                    company=company,
                    location=loc,
                    url=job_url,
                    description=desc,
                    posted_at=str(j.get("created_at", "")),
                    tags=tags,
                    raw_payload=j,
                )
            )

        links = data.get("links", {}) if isinstance(data, dict) else {}
        next_page = links.get("next")
        next_cursor = None
        if next_page and "page=" in next_page:
            match = re.search(r"page=(\d+)", next_page)
            if match:
                next_cursor = match.group(1)

        return ConnectorPage(
            items=items,
            next_cursor=next_cursor,
            etag=resp.headers.get("ETag"),
            content_hash=compute_content_hash(data),
            is_complete=next_cursor is None,
            status="success",
        )


class JobicyConnector:
    async def discover(self, target: str, client: httpx.AsyncClient) -> list[DiscoveredSource]:
        return []

    async def fetch_page(
        self,
        source: dict[str, Any],
        state: dict[str, Any],
        query: Optional[dict[str, Any]],
        client: httpx.AsyncClient,
    ) -> ConnectorPage:
        count = query.get("limit", 50) if query else 50
        tag = query.get("keyword", "dev") if query and query.get("keyword") else "dev"

        try:
            resp = await client.get(
                "https://jobicy.com/api/v2/remote-jobs",
                params={"count": count, "tag": tag},
                timeout=10.0,
            )
        except Exception as e:
            return ConnectorPage(items=[], status="error", error_message=str(e))

        if resp.status_code != 200:
            return ConnectorPage(items=[], status="error", error_message=f"HTTP {resp.status_code}")

        data = resp.json()
        raw_jobs = data.get("jobs", []) if isinstance(data, dict) else []
        items: list[ConnectorItem] = []

        for j in raw_jobs:
            ext_id = str(j.get("id", ""))
            title = j.get("jobTitle", "Untitled Role")
            company = j.get("companyName", "Unknown Company")
            loc = j.get("jobGeo", "Remote")
            job_url = j.get("url", "")
            desc = clean_html(j.get("jobDescription", "")) or f"{title} at {company}"

            salary = None
            if j.get("annualSalaryMin") or j.get("annualSalaryMax"):
                cur = j.get("salaryCurrency", "USD")
                salary = f"{cur} {j.get('annualSalaryMin', 0)} - {j.get('annualSalaryMax', 0)}"

            tags: list[str] = []
            if j.get("jobIndustry"):
                tags.append(j["jobIndustry"])
            if j.get("jobType"):
                tags.append(j["jobType"])

            items.append(
                ConnectorItem(
                    external_id=ext_id,
                    title=title,
                    company=company,
                    location=loc,
                    url=job_url,
                    description=desc,
                    posted_at=j.get("pubDate"),
                    salary=salary,
                    tags=tags,
                    raw_payload=j,
                )
            )

        return ConnectorPage(
            items=items,
            content_hash=compute_content_hash(data),
            is_complete=True,
            status="success",
        )


class RemotiveConnector:
    async def discover(self, target: str, client: httpx.AsyncClient) -> list[DiscoveredSource]:
        return []

    async def fetch_page(
        self,
        source: dict[str, Any],
        state: dict[str, Any],
        query: Optional[dict[str, Any]],
        client: httpx.AsyncClient,
    ) -> ConnectorPage:
        search = query.get("keyword", "software-dev") if query and query.get("keyword") else ""
        params: dict[str, Any] = {"limit": 50, "category": "software-dev"}
        if search:
            params["search"] = search

        headers = {"Accept": "application/json"}
        if state.get("etag"):
            headers["If-None-Match"] = state["etag"]

        try:
            resp = await client.get("https://remotive.com/api/remote-jobs", params=params, headers=headers, timeout=10.0)
        except Exception as e:
            return ConnectorPage(items=[], status="error", error_message=str(e))

        if resp.status_code == 304:
            return ConnectorPage(items=[], status="not_modified", etag=state.get("etag"))

        if resp.status_code != 200:
            return ConnectorPage(items=[], status="error", error_message=f"HTTP {resp.status_code}")

        data = resp.json()
        raw_jobs = data.get("jobs", []) if isinstance(data, dict) else []
        items: list[ConnectorItem] = []

        for j in raw_jobs:
            ext_id = str(j.get("id", ""))
            title = j.get("title", "Untitled Role")
            company = j.get("company_name", "Unknown Company")
            loc = j.get("candidate_required_location", "Remote")
            job_url = j.get("url", "")
            desc = clean_html(j.get("description", "")) or f"{title} at {company}"

            tags: list[str] = j.get("tags", []) if isinstance(j.get("tags"), list) else []

            items.append(
                ConnectorItem(
                    external_id=ext_id,
                    title=title,
                    company=company,
                    location=loc,
                    url=job_url,
                    description=desc,
                    posted_at=j.get("publication_date"),
                    salary=j.get("salary") or None,
                    tags=tags,
                    raw_payload=j,
                )
            )

        return ConnectorPage(
            items=items,
            etag=resp.headers.get("ETag"),
            content_hash=compute_content_hash(data),
            is_complete=True,
            status="success",
        )


class HimalayasConnector:
    async def discover(self, target: str, client: httpx.AsyncClient) -> list[DiscoveredSource]:
        return []

    async def fetch_page(
        self,
        source: dict[str, Any],
        state: dict[str, Any],
        query: Optional[dict[str, Any]],
        client: httpx.AsyncClient,
    ) -> ConnectorPage:
        offset = state.get("cursor") or "0"
        url = f"https://himalayas.app/jobs/api?limit=50&offset={offset}"

        try:
            resp = await client.get(url, timeout=10.0)
        except Exception as e:
            return ConnectorPage(items=[], status="error", error_message=str(e))

        if resp.status_code != 200:
            return ConnectorPage(items=[], status="error", error_message=f"HTTP {resp.status_code}")

        data = resp.json()
        raw_jobs = data.get("data", data.get("jobs", [])) if isinstance(data, dict) else []
        items: list[ConnectorItem] = []

        for j in raw_jobs:
            ext_id = str(j.get("id", j.get("slug", "")))
            title = j.get("title", "Untitled Role")
            company = j.get("companyName", j.get("company", {}).get("name", "Unknown Company"))
            loc = j.get("location", "Remote")
            job_url = j.get("applicationUrl", j.get("url", ""))
            desc = clean_html(j.get("description", "")) or f"{title} at {company}"

            salary = None
            if j.get("minSalary") and j.get("maxSalary"):
                cur = j.get("currency", "USD")
                salary = f"{cur} {j['minSalary']:,} - {j['maxSalary']:,}"

            tags: list[str] = j.get("skills", []) if isinstance(j.get("skills"), list) else []

            items.append(
                ConnectorItem(
                    external_id=ext_id,
                    title=title,
                    company=company,
                    location=loc,
                    url=job_url,
                    description=desc,
                    posted_at=j.get("publishedAt"),
                    salary=salary,
                    tags=tags,
                    raw_payload=j,
                )
            )

        next_offset = str(int(offset) + len(items)) if len(items) >= 50 else None

        return ConnectorPage(
            items=items,
            next_cursor=next_offset,
            content_hash=compute_content_hash(data),
            is_complete=next_offset is None,
            status="success",
        )


class ReliefWebConnector:
    async def discover(self, target: str, client: httpx.AsyncClient) -> list[DiscoveredSource]:
        return []

    async def fetch_page(
        self,
        source: dict[str, Any],
        state: dict[str, Any],
        query: Optional[dict[str, Any]],
        client: httpx.AsyncClient,
    ) -> ConnectorPage:
        offset = state.get("cursor") or "0"
        url = f"https://api.reliefweb.int/v1/jobs?appname=huntflow&limit=50&offset={offset}&profile=full"

        headers = {"Accept": "application/json"}
        if state.get("etag"):
            headers["If-None-Match"] = state["etag"]

        try:
            resp = await client.get(url, headers=headers, timeout=10.0)
        except Exception as e:
            return ConnectorPage(items=[], status="error", error_message=str(e))

        if resp.status_code == 304:
            return ConnectorPage(items=[], status="not_modified", etag=state.get("etag"))

        if resp.status_code != 200:
            return ConnectorPage(items=[], status="error", error_message=f"HTTP {resp.status_code}")

        data = resp.json()
        raw_data = data.get("data", []) if isinstance(data, dict) else []
        items: list[ConnectorItem] = []

        for entry in raw_data:
            fields = entry.get("fields", {})
            ext_id = str(entry.get("id", ""))
            title = fields.get("title", "Untitled Role")
            source_org = fields.get("source", [{}])
            company = source_org[0].get("name", "International Organization") if source_org else "International Organization"
            country_list = fields.get("country", [{}])
            loc = country_list[0].get("name", "Global") if country_list else "Global"
            job_url = fields.get("url", f"https://reliefweb.int/job/{ext_id}")
            desc = clean_html(fields.get("body", "")) or f"{title} at {company}"

            items.append(
                ConnectorItem(
                    external_id=ext_id,
                    title=title,
                    company=company,
                    location=loc,
                    url=job_url,
                    description=desc,
                    posted_at=fields.get("date", {}).get("created"),
                    tags=[t.get("name", "") for t in fields.get("type", []) if t.get("name")],
                    raw_payload=entry,
                )
            )

        total_count = data.get("totalCount", 0)
        next_offset = str(int(offset) + len(items)) if int(offset) + len(items) < total_count else None

        return ConnectorPage(
            items=items,
            next_cursor=next_offset,
            etag=resp.headers.get("ETag"),
            content_hash=compute_content_hash(data),
            is_complete=next_offset is None,
            status="success",
        )


class TheMuseConnector:
    async def discover(self, target: str, client: httpx.AsyncClient) -> list[DiscoveredSource]:
        return []

    async def fetch_page(
        self,
        source: dict[str, Any],
        state: dict[str, Any],
        query: Optional[dict[str, Any]],
        client: httpx.AsyncClient,
    ) -> ConnectorPage:
        api_key = source.get("api_key") or source.get("config", {}).get("api_key") or os.environ.get("THEMUSE_API_KEY")
        page = state.get("cursor") or "1"
        url = f"https://www.themuse.com/api/public/jobs?page={page}"
        if api_key:
            url += f"&api_key={api_key}"

        try:
            resp = await client.get(url, timeout=10.0)
        except Exception as e:
            return ConnectorPage(items=[], status="error", error_message=str(e))

        if resp.status_code == 403 or resp.status_code == 401:
            return ConnectorPage(items=[], status="not_configured", error_message="The Muse API key invalid or required")

        if resp.status_code != 200:
            return ConnectorPage(items=[], status="error", error_message=f"HTTP {resp.status_code}")

        data = resp.json()
        raw_results = data.get("results", []) if isinstance(data, dict) else []
        items: list[ConnectorItem] = []

        for j in raw_results:
            ext_id = str(j.get("id", ""))
            title = j.get("name", "Untitled Role")
            company = j.get("company", {}).get("name", "Unknown Company")
            locs = [loc.get("name", "") for loc in j.get("locations", []) if loc.get("name")]
            loc = ", ".join(locs) if locs else "Remote"
            job_url = j.get("refs", {}).get("landing_page", "")
            desc = clean_html(j.get("contents", "")) or f"{title} at {company}"

            levels = [lvl.get("name", "") for lvl in j.get("levels", []) if lvl.get("name")]

            items.append(
                ConnectorItem(
                    external_id=ext_id,
                    title=title,
                    company=company,
                    location=loc,
                    url=job_url,
                    description=desc,
                    posted_at=j.get("publication_date"),
                    tags=levels,
                    raw_payload=j,
                )
            )

        page_count = data.get("page_count", 1)
        curr_page = int(page)
        next_page = str(curr_page + 1) if curr_page < page_count else None

        return ConnectorPage(
            items=items,
            next_cursor=next_page,
            content_hash=compute_content_hash(data),
            is_complete=next_page is None,
            status="success",
        )


class AdzunaConnector:
    async def discover(self, target: str, client: httpx.AsyncClient) -> list[DiscoveredSource]:
        return []

    async def fetch_page(
        self,
        source: dict[str, Any],
        state: dict[str, Any],
        query: Optional[dict[str, Any]],
        client: httpx.AsyncClient,
    ) -> ConnectorPage:
        app_id = source.get("app_id") or source.get("config", {}).get("app_id") or os.environ.get("ADZUNA_APP_ID")
        app_key = source.get("app_key") or source.get("config", {}).get("app_key") or os.environ.get("ADZUNA_APP_KEY")
        if not app_id or not app_key:
            return ConnectorPage(items=[], status="not_configured", error_message="Adzuna app_id/app_key not configured")

        country = source.get("country_code", "gb").lower()
        page = state.get("cursor") or "1"
        search = query.get("keyword", "developer") if query and query.get("keyword") else "developer"
        url = f"https://api.adzuna.com/v1/api/jobs/{country}/search/{page}"

        try:
            resp = await client.get(
                url,
                params={"app_id": app_id, "app_key": app_key, "what": search, "results_per_page": 50},
                timeout=10.0,
            )
        except Exception as e:
            return ConnectorPage(items=[], status="error", error_message=str(e))

        if resp.status_code != 200:
            return ConnectorPage(items=[], status="error", error_message=f"HTTP {resp.status_code}")

        data = resp.json()
        raw_results = data.get("results", []) if isinstance(data, dict) else []
        items: list[ConnectorItem] = []

        for j in raw_results:
            ext_id = str(j.get("id", ""))
            title = j.get("title", "Untitled Role")
            company = j.get("company", {}).get("display_name", "Unknown Company")
            loc = j.get("location", {}).get("display_name", "Remote")
            job_url = j.get("redirect_url", "")
            desc = clean_html(j.get("description", "")) or f"{title} at {company}"

            salary = None
            if j.get("salary_min") and j.get("salary_max"):
                salary = f"{j.get('salary_min'):,} - {j.get('salary_max'):,}"

            items.append(
                ConnectorItem(
                    external_id=ext_id,
                    title=title,
                    company=company,
                    location=loc,
                    url=job_url,
                    description=desc,
                    posted_at=j.get("created"),
                    salary=salary,
                    tags=[j.get("category", {}).get("label", "")] if j.get("category") else [],
                    raw_payload=j,
                )
            )

        return ConnectorPage(items=items, content_hash=compute_content_hash(data), status="success")


class JoobleConnector:
    async def discover(self, target: str, client: httpx.AsyncClient) -> list[DiscoveredSource]:
        return []

    async def fetch_page(
        self,
        source: dict[str, Any],
        state: dict[str, Any],
        query: Optional[dict[str, Any]],
        client: httpx.AsyncClient,
    ) -> ConnectorPage:
        api_key = source.get("api_key") or source.get("config", {}).get("api_key") or os.environ.get("JOOBLE_API_KEY")
        if not api_key:
            return ConnectorPage(items=[], status="not_configured", error_message="Jooble API key not configured")

        url = f"https://jooble.org/api/{api_key}"
        keywords = query.get("keyword", "developer") if query and query.get("keyword") else "developer"
        payload = {"keywords": keywords, "page": int(state.get("cursor") or 1)}

        try:
            resp = await client.post(url, json=payload, timeout=10.0)
        except Exception as e:
            return ConnectorPage(items=[], status="error", error_message=str(e))

        if resp.status_code != 200:
            return ConnectorPage(items=[], status="error", error_message=f"HTTP {resp.status_code}")

        data = resp.json()
        raw_jobs = data.get("jobs", []) if isinstance(data, dict) else []
        items: list[ConnectorItem] = []

        for j in raw_jobs:
            ext_id = str(j.get("id", ""))
            title = j.get("title", "Untitled Role")
            company = j.get("company", "Unknown Company")
            loc = j.get("location", "Remote")
            job_url = j.get("link", "")
            desc = clean_html(j.get("snippet", "")) or f"{title} at {company}"

            items.append(
                ConnectorItem(
                    external_id=ext_id,
                    title=title,
                    company=company,
                    location=loc,
                    url=job_url,
                    description=desc,
                    posted_at=j.get("updated"),
                    salary=j.get("salary") or None,
                    raw_payload=j,
                )
            )

        return ConnectorPage(items=items, content_hash=compute_content_hash(data), status="success")


class FindworkConnector:
    async def discover(self, target: str, client: httpx.AsyncClient) -> list[DiscoveredSource]:
        return []

    async def fetch_page(
        self,
        source: dict[str, Any],
        state: dict[str, Any],
        query: Optional[dict[str, Any]],
        client: httpx.AsyncClient,
    ) -> ConnectorPage:
        api_key = source.get("api_key") or source.get("config", {}).get("api_key") or os.environ.get("FINDWORK_API_KEY")
        if not api_key:
            return ConnectorPage(items=[], status="not_configured", error_message="Findwork.dev API token not configured")

        headers = {"Authorization": f"Token {api_key}"}
        search = query.get("keyword", "python") if query and query.get("keyword") else "python"

        try:
            resp = await client.get(
                "https://findwork.dev/api/jobs/",
                params={"search": search},
                headers=headers,
                timeout=10.0,
            )
        except Exception as e:
            return ConnectorPage(items=[], status="error", error_message=str(e))

        if resp.status_code != 200:
            return ConnectorPage(items=[], status="error", error_message=f"HTTP {resp.status_code}")

        data = resp.json()
        raw_results = data.get("results", []) if isinstance(data, dict) else []
        items: list[ConnectorItem] = []

        for j in raw_results:
            ext_id = str(j.get("id", ""))
            title = j.get("role", "Untitled Role")
            company = j.get("company_name", "Unknown Company")
            loc = j.get("location", "Remote")
            job_url = j.get("url", "")
            desc = clean_html(j.get("text", "")) or f"{title} at {company}"

            items.append(
                ConnectorItem(
                    external_id=ext_id,
                    title=title,
                    company=company,
                    location=loc,
                    url=job_url,
                    description=desc,
                    posted_at=j.get("date_posted"),
                    tags=j.get("keywords", []),
                    raw_payload=j,
                )
            )

        return ConnectorPage(items=items, content_hash=compute_content_hash(data), status="success")


class USAJobsConnector:
    async def discover(self, target: str, client: httpx.AsyncClient) -> list[DiscoveredSource]:
        return []

    async def fetch_page(
        self,
        source: dict[str, Any],
        state: dict[str, Any],
        query: Optional[dict[str, Any]],
        client: httpx.AsyncClient,
    ) -> ConnectorPage:
        auth_key = source.get("auth_key") or source.get("config", {}).get("auth_key") or os.environ.get("USAJOBS_AUTH_KEY")
        user_agent = source.get("user_agent") or source.get("config", {}).get("user_agent") or os.environ.get("USAJOBS_USER_AGENT") or "huntflow@example.com"
        if not auth_key:
            return ConnectorPage(items=[], status="not_configured", error_message="USAJobs Authorization-Key not configured")

        headers = {
            "User-Agent": user_agent,
            "Authorization-Key": auth_key,
            "Host": "data.usajobs.gov",
        }
        keyword = query.get("keyword", "technology") if query and query.get("keyword") else "technology"

        try:
            resp = await client.get(
                "https://data.usajobs.gov/api/search",
                params={"Keyword": keyword, "ResultsPerPage": 50},
                headers=headers,
                timeout=10.0,
            )
        except Exception as e:
            return ConnectorPage(items=[], status="error", error_message=str(e))

        if resp.status_code != 200:
            return ConnectorPage(items=[], status="error", error_message=f"HTTP {resp.status_code}")

        data = resp.json()
        search_result = data.get("SearchResult", {})
        raw_items = search_result.get("SearchResultItems", [])
        items: list[ConnectorItem] = []

        for item in raw_items:
            matched = item.get("MatchedObjectDescriptor", {})
            ext_id = str(matched.get("PositionID", item.get("MatchedObjectId", "")))
            title = matched.get("PositionTitle", "Untitled Role")
            company = matched.get("OrganizationName", "US Federal Government")
            loc_list = matched.get("PositionLocation", [])
            loc = loc_list[0].get("LocationName", "United States") if loc_list else "United States"
            job_url = matched.get("PositionURI", "")
            desc = clean_html(matched.get("UserArea", {}).get("Details", {}).get("JobSummary", "")) or f"{title} at {company}"

            remun = matched.get("PositionRemuneration", [{}])
            salary = None
            if remun and remun[0].get("MinimumRange") and remun[0].get("MaximumRange"):
                salary = f"USD {remun[0]['MinimumRange']} - {remun[0]['MaximumRange']} ({remun[0].get('Description', 'Per Year')})"

            items.append(
                ConnectorItem(
                    external_id=ext_id,
                    title=title,
                    company=company,
                    location=loc,
                    url=job_url,
                    description=desc,
                    posted_at=matched.get("PublicationStartDate"),
                    salary=salary,
                    tags=[matched.get("DepartmentName", "")] if matched.get("DepartmentName") else [],
                    raw_payload=item,
                )
            )

        return ConnectorPage(items=items, content_hash=compute_content_hash(data), status="success")


def _repair_mojibake(text: str) -> str:
    """Undo UTF-8 that was decoded as Latin-1 upstream; leave healthy text alone."""
    try:
        return text.encode("latin-1").decode("utf-8")
    except (UnicodeEncodeError, UnicodeDecodeError):
        return text


class _FeedConnector:
    """One GET of a public feed, with ETag reuse. Subclasses only parse the body."""

    url: str

    async def discover(self, target: str, client: httpx.AsyncClient) -> list[DiscoveredSource]:
        return []

    def params(self, query: Optional[dict[str, Any]]) -> dict[str, Any]:
        return {}

    def parse(self, resp: httpx.Response) -> list[ConnectorItem]:
        raise NotImplementedError

    async def fetch_page(
        self,
        source: dict[str, Any],
        state: dict[str, Any],
        query: Optional[dict[str, Any]],
        client: httpx.AsyncClient,
    ) -> ConnectorPage:
        headers = {"User-Agent": "huntflow-job-feed"}
        if state.get("etag"):
            headers["If-None-Match"] = state["etag"]
        try:
            resp = await client.get(self.url, params=self.params(query), headers=headers, timeout=15.0)
            if resp.status_code == 304:
                return ConnectorPage(items=[], status="not_modified", etag=state.get("etag"))
            if resp.status_code != 200:
                return ConnectorPage(items=[], status="error", error_message=f"HTTP {resp.status_code}")
            items = self.parse(resp)
        except Exception as e:
            return ConnectorPage(items=[], status="error", error_message=str(e))
        return ConnectorPage(
            items=items,
            etag=resp.headers.get("ETag"),
            content_hash=compute_content_hash([i.external_id for i in items]),
            is_complete=True,
            status="success",
        )


class RemoteOKConnector(_FeedConnector):
    """https://remoteok.com/api. Terms: link to the job on Remote OK and name it as the source."""

    url = "https://remoteok.com/api"

    def parse(self, resp: httpx.Response) -> list[ConnectorItem]:
        items: list[ConnectorItem] = []
        for j in resp.json():
            # The first element is the legal notice, not a job.
            if not isinstance(j, dict) or not j.get("id") or not j.get("position"):
                continue
            title = _repair_mojibake(j["position"])
            company = _repair_mojibake(j.get("company") or "Unknown Company")
            low, high = j.get("salary_min"), j.get("salary_max")
            items.append(
                ConnectorItem(
                    external_id=str(j["id"]),
                    title=title,
                    company=company,
                    location=_repair_mojibake(j.get("location") or "Remote"),
                    url=j.get("url", ""),
                    description=clean_html(_repair_mojibake(j.get("description", ""))) or f"{title} at {company}",
                    posted_at=j.get("date"),
                    salary=f"USD {low:,} - {high:,}" if low and high else None,
                    tags=j.get("tags") or [],
                )
            )
        return items


class WeWorkRemotelyConnector(_FeedConnector):
    """Public RSS feed. Terms: attribute the links back to We Work Remotely."""

    url = "https://weworkremotely.com/remote-jobs.rss"

    def parse(self, resp: httpx.Response) -> list[ConnectorItem]:
        items: list[ConnectorItem] = []
        for node in ET.fromstring(resp.content).iter("item"):
            link = (node.findtext("link") or "").strip()
            heading = (node.findtext("title") or "").strip()
            if not link or not heading:
                continue
            company, sep, title = heading.partition(": ")
            if not sep:
                company, title = "Unknown Company", heading
            published = node.findtext("pubDate")
            items.append(
                ConnectorItem(
                    external_id=link.rstrip("/").rsplit("/", 1)[-1],
                    title=title,
                    company=company,
                    location=(node.findtext("region") or "Remote").strip(),
                    url=link,
                    description=clean_html(node.findtext("description") or "") or heading,
                    posted_at=parsedate_to_datetime(published).isoformat() if published else None,
                    tags=[t for t in [node.findtext("category")] if t],
                )
            )
        return items


class JobTechConnector(_FeedConnector):
    """Sweden's Public Employment Service (Platsbanken), an open government API."""

    url = "https://jobsearch.api.jobtechdev.se/search"

    def params(self, query: Optional[dict[str, Any]]) -> dict[str, Any]:
        keyword = (query or {}).get("keyword") or "developer"
        return {"q": keyword, "limit": 100, "sort": "pubdate-desc"}

    def parse(self, resp: httpx.Response) -> list[ConnectorItem]:
        items: list[ConnectorItem] = []
        for j in resp.json().get("hits", []):
            title = j.get("headline") or "Untitled Role"
            company = (j.get("employer") or {}).get("name") or "Unknown Company"
            address = j.get("workplace_address") or {}
            place = ", ".join(p for p in (address.get("municipality"), address.get("country")) if p)
            items.append(
                ConnectorItem(
                    external_id=str(j.get("id", "")),
                    title=title,
                    company=company,
                    location=place or "Sweden",
                    url=j.get("webpage_url", ""),
                    description=clean_html((j.get("description") or {}).get("text", "")) or f"{title} at {company}",
                    posted_at=j.get("publication_date"),
                )
            )
        return items


class GetOnBoardConnector(_FeedConnector):
    """Latin America. Free public API; terms: name Get on Board and send applicants to its page."""

    url = "https://www.getonbrd.com/api/v0/search/jobs"

    def params(self, query: Optional[dict[str, Any]]) -> dict[str, Any]:
        keyword = (query or {}).get("keyword") or "developer"
        return {"query": keyword, "per_page": 100, "expand": '["company"]'}

    def parse(self, resp: httpx.Response) -> list[ConnectorItem]:
        items: list[ConnectorItem] = []
        for j in resp.json().get("data", []):
            a = j.get("attributes") or {}
            title = a.get("title") or "Untitled Role"
            company = (((a.get("company") or {}).get("data") or {}).get("attributes") or {}).get("name") or "Unknown Company"
            body = " ".join(a.get(k) or "" for k in ("projects", "functions", "description", "desirable"))
            published = a.get("published_at")
            items.append(
                ConnectorItem(
                    external_id=str(j.get("id", "")),
                    title=title,
                    company=company,
                    location=", ".join(a.get("countries") or []) or "Latin America",
                    url=(j.get("links") or {}).get("public_url", ""),
                    description=clean_html(body) or f"{title} at {company}",
                    posted_at=datetime.fromtimestamp(published, tz=timezone.utc).isoformat() if published else None,
                    tags=[a["category_name"]] if a.get("category_name") else [],
                )
            )
        return items


_ROLE_WORDS = re.compile(
    r"engineer|developer|designer|manager|scientist|analyst|architect|researcher|founding|lead\b|devops|sre\b|roles?\b|positions?\b",
    re.I,
)


class HackerNewsHiringConnector:
    """The monthly "Who is hiring?" thread, read through the public Algolia HN API.

    Posters are asked to open with "Company | Role | Location", so only comments that do are jobs.
    """

    search = "https://hn.algolia.com/api/v1/search_by_date"
    item = "https://hn.algolia.com/api/v1/items/{id}"

    async def discover(self, target: str, client: httpx.AsyncClient) -> list[DiscoveredSource]:
        return []

    async def fetch_page(
        self,
        source: dict[str, Any],
        state: dict[str, Any],
        query: Optional[dict[str, Any]],
        client: httpx.AsyncClient,
    ) -> ConnectorPage:
        try:
            found = await client.get(self.search, params={"tags": "story,author_whoishiring", "hitsPerPage": 6}, timeout=15.0)
            found.raise_for_status()
            story = next(h["objectID"] for h in found.json()["hits"] if "who is hiring" in h["title"].lower())
            thread = await client.get(self.item.format(id=story), timeout=30.0)
            thread.raise_for_status()
            items = [job for c in thread.json().get("children", []) if (job := self._job(c))]
        except Exception as e:
            return ConnectorPage(items=[], status="error", error_message=str(e) or type(e).__name__)
        return ConnectorPage(
            items=items,
            content_hash=compute_content_hash([i.external_id for i in items]),
            is_complete=True,
            status="success",
        )

    @staticmethod
    def _job(comment: dict[str, Any]) -> Optional[ConnectorItem]:
        text = comment.get("text") or ""
        heading = clean_html(text.split("<p>", 1)[0])
        parts = [p.strip() for p in heading.split("|") if p.strip()]
        if len(parts) < 2:
            return None
        place = next((p for p in parts[1:] if re.search(r"remote|on-?site|hybrid", p, re.I)), "")
        # Some posters put only places after the company; a place must not become the title.
        role = next((p for p in parts[1:] if _ROLE_WORDS.search(p)), "Several roles")
        return ConnectorItem(
            external_id=str(comment["id"]),
            title=role[:200],
            company=parts[0][:120],
            location=place or (parts[2] if len(parts) > 2 else "Not stated"),
            url=f"https://news.ycombinator.com/item?id={comment['id']}",
            description=clean_html(text),
            posted_at=comment.get("created_at"),
        )
