"""HUNTFLOW Crawler Connectors — Registry and Dispatcher."""

from __future__ import annotations

from typing import Any, Optional
from connectors.base import Connector
from connectors.ats import (
    GreenhouseConnector,
    LeverConnector,
    AshbyConnector,
    SmartRecruitersConnector,
    PersonioConnector,
    RecruiteeConnector,
    WorkableConnector,
    TeamtailorConnector,
    WorkdayConnector,
    BambooHRConnector,
    PinpointConnector,
)
from connectors.aggregators import (
    ArbeitnowConnector,
    JobicyConnector,
    RemotiveConnector,
    HimalayasConnector,
    ReliefWebConnector,
    TheMuseConnector,
    AdzunaConnector,
    JoobleConnector,
    FindworkConnector,
    USAJobsConnector,
    RemoteOKConnector,
    WeWorkRemotelyConnector,
    JobTechConnector,
    GetOnBoardConnector,
    HackerNewsHiringConnector,
)
from connectors.html import (
    StaticHtmlConnector,
    StealthHtmlConnector,
)
from connectors.directory import (
    CareerPanelsDirectoryConnector,
    JobBoardSearchDirectoryConnector,
)

_CONNECTORS: dict[str, Connector] = {
    # ATS
    "greenhouse": GreenhouseConnector(),
    "lever": LeverConnector(),
    "ashby": AshbyConnector(),
    "smartrecruiters": SmartRecruitersConnector(),
    "personio": PersonioConnector(),
    "recruitee": RecruiteeConnector(),
    "workable": WorkableConnector(),
    "teamtailor": TeamtailorConnector(),
    "workday": WorkdayConnector(),
    "bamboohr": BambooHRConnector(),
    "pinpoint": PinpointConnector(),
    # Aggregators
    "arbeitnow": ArbeitnowConnector(),
    "jobicy": JobicyConnector(),
    "remotive": RemotiveConnector(),
    "himalayas": HimalayasConnector(),
    "reliefweb": ReliefWebConnector(),
    "themuse": TheMuseConnector(),
    "adzuna": AdzunaConnector(),
    "jooble": JoobleConnector(),
    "findwork": FindworkConnector(),
    "usajobs": USAJobsConnector(),
    "remoteok": RemoteOKConnector(),
    "weworkremotely": WeWorkRemotelyConnector(),
    "jobtech": JobTechConnector(),
    "getonboard": GetOnBoardConnector(),
    "hn_hiring": HackerNewsHiringConnector(),
    # HTML / Regional
    "html_static": StaticHtmlConnector(),
    "html_stealth": StealthHtmlConnector(),
    # Directory
    "directory_careerpanels": CareerPanelsDirectoryConnector(),
    "directory_jobboardsearch": JobBoardSearchDirectoryConnector(),
}


def get_connector(connector_id: str) -> Optional[Connector]:
    """Retrieve connector instance by id, falling back to static HTML if unknown."""
    if connector_id in _CONNECTORS:
        return _CONNECTORS[connector_id]
    if "greenhouse" in connector_id:
        return _CONNECTORS["greenhouse"]
    if "lever" in connector_id:
        return _CONNECTORS["lever"]
    if "ashby" in connector_id:
        return _CONNECTORS["ashby"]
    return _CONNECTORS.get("html_static")


TOKEN_REQUIRED_ATS_CONNECTORS = frozenset({
    "greenhouse",
    "lever",
    "ashby",
    "smartrecruiters",
    "personio",
    "recruitee",
    "workable",
    "pinpoint",
})

_ATS_TOKEN_PREFIXES: dict[str, tuple[str, ...]] = {
    "greenhouse": ("gh_", "greenhouse_"),
    "lever": ("lever_",),
    "ashby": ("ashby_",),
    "smartrecruiters": ("sr_", "smartrecruiters_"),
    "personio": ("personio_",),
    "recruitee": ("recruitee_",),
    "workable": ("workable_",),
    "pinpoint": ("pinpoint_",),
}


def bare_ats_skip_reason(source: dict[str, Any]) -> Optional[str]:
    """Return a skip reason when an ATS catalog entry lacks a company board token."""
    connector_id = str(source.get("connector") or source.get("id") or "").strip().lower()
    if connector_id not in TOKEN_REQUIRED_ATS_CONNECTORS:
        return None
    config = source.get("config")
    explicit = source.get("token") or (config.get("token") if isinstance(config, dict) else None)
    if isinstance(explicit, str) and explicit.strip():
        return None
    source_id = str(source.get("id") or "").strip().lower()
    # Discovered boards encode the company slug as "<prefix>_<token>" (e.g. gh_stripe).
    if source_id and source_id != connector_id:
        prefixes = _ATS_TOKEN_PREFIXES.get(connector_id, ())
        if any(source_id.startswith(p) and len(source_id) > len(p) for p in prefixes):
            return None
    return "requires a company token"


def list_connectors() -> list[str]:
    """List all registered connector identifiers."""
    return sorted(_CONNECTORS.keys())
