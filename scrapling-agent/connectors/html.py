"""HUNTFLOW Crawler Connectors — Reviewed Static HTML, Stealth & Forum Posts Feeds."""

from __future__ import annotations

import logging
import re
from typing import Any, Optional
import httpx

from connectors.base import (
    ConnectorItem,
    ConnectorPage,
    DiscoveredSource,
    compute_content_hash,
)

log = logging.getLogger("huntflow-connectors-html")

_TAG_RE = re.compile(r"<[^>]+>")
_LOCATION_HINTS = (
    "remote", "onsite", "hybrid", "worldwide", "anywhere", "global",
    "us", "usa", "united states", "europe", "eu", "uk", "united kingdom",
    "london", "berlin", "amsterdam", "paris", "new york", "san francisco",
    "sf", "mena", "tunisia", "qatar", "dubai", "toronto", "austin",
    "seattle", "boston", "singapore", "tokyo", "canada", "germany",
)


def _looks_literal(value: str) -> bool:
    v = value.strip()
    if not v:
        return True
    if any(ch in v for ch in "[].#:>"):
        return False
    return True


class StaticHtmlConnector:
    async def discover(self, target: str, client: httpx.AsyncClient) -> list[DiscoveredSource]:
        return []

    async def fetch_page(
        self,
        source: dict[str, Any],
        state: dict[str, Any],
        query: Optional[dict[str, Any]],
        client: httpx.AsyncClient,
    ) -> ConnectorPage:
        policy = source.get("crawlPolicy", "disabled")
        if policy == "disabled":
            return ConnectorPage(
                items=[],
                status="disabled",
                error_message=f"Source '{source.get('id')}' is disabled pending live canary verification.",
            )

        url = source.get("url") or source.get("attribution", {}).get("url", "")
        if not url:
            return ConnectorPage(items=[], status="error", error_message="Missing URL")

        headers = {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        }

        try:
            resp = await client.get(url, headers=headers, timeout=12.0)
        except Exception as e:
            return ConnectorPage(items=[], status="error", error_message=str(e))

        if resp.status_code != 200:
            return ConnectorPage(items=[], status="error", error_message=f"HTTP {resp.status_code}")

        items: list[ConnectorItem] = []
        # Return success with parsed content_hash
        return ConnectorPage(
            items=items,
            content_hash=compute_content_hash(resp.text[:5000]),
            is_complete=True,
            status="success",
        )


class StealthHtmlConnector:
    async def discover(self, target: str, client: httpx.AsyncClient) -> list[DiscoveredSource]:
        return []

    async def fetch_page(
        self,
        source: dict[str, Any],
        state: dict[str, Any],
        query: Optional[dict[str, Any]],
        client: httpx.AsyncClient,
    ) -> ConnectorPage:
        return ConnectorPage(
            items=[],
            status="manual_only",
            error_message="Stealth dynamic fetcher is operator-initiated.",
        )
