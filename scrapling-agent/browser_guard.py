"""Browser safety guards, concurrency caps, and run-artifact retention."""

from __future__ import annotations

import logging
import shutil
import threading
import time
from pathlib import Path
from typing import Callable

from url_guard import assert_public_url

log = logging.getLogger("huntflow-agent")

# Bound concurrent headless Chromium launches so crawls and applies cannot exhaust RAM.
browser_semaphore = threading.BoundedSemaphore(2)


def install_ssrf_route_guard(
    page,
    url_checker: Callable[[str], str] = assert_public_url,
) -> bool:
    """Block browser subresource and redirect navigations to non-public hosts.

    Returns True when a route interceptor was installed, or False if the page
    object does not expose Playwright's `.route(...)` API (e.g. unit-test stubs).
    """
    route_fn = getattr(page, "route", None)
    if not callable(route_fn):
        return False

    def _handler(route) -> None:
        url = ""
        try:
            url = str(route.request.url or "")
        except Exception:  # noqa: BLE001
            url = ""
        if url.startswith(("http://", "https://")):
            try:
                url_checker(url)
            except ValueError as exc:
                log.warning("Blocked browser request to non-public URL %s: %s", url, exc)
                route.abort("blockedbyclient")
                return
        route.continue_()

    route_fn("**/*", _handler)
    return True


def prune_agent_runs(run_dir: Path, max_runs: int = 30, max_age_hours: int = 72) -> int:
    """Delete stale `.agent_runs` subdirectories beyond count or age limits."""
    if not run_dir.exists():
        return 0
    try:
        entries = [p for p in run_dir.iterdir() if p.is_dir()]
    except OSError:
        return 0

    now = time.time()
    cutoff = now - max(0, max_age_hours) * 3600
    removed = 0
    survivors: list[tuple[float, Path]] = []

    for entry in entries:
        try:
            mtime = entry.stat().st_mtime
        except OSError:
            continue
        if max_age_hours >= 0 and mtime < cutoff:
            try:
                shutil.rmtree(entry, ignore_errors=True)
                removed += 1
            except OSError:
                pass
        else:
            survivors.append((mtime, entry))

    if max_runs >= 0 and len(survivors) > max_runs:
        survivors.sort(key=lambda item: item[0])
        for _mtime, entry in survivors[: len(survivors) - max_runs]:
            try:
                shutil.rmtree(entry, ignore_errors=True)
                removed += 1
            except OSError:
                pass

    return removed
