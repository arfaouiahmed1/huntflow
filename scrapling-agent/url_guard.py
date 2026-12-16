"""SSRF guard: only http(s) URLs whose host resolves exclusively to public addresses."""

from __future__ import annotations

import ipaddress
import socket
from urllib.parse import urlsplit


def _blocked(ip: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    if isinstance(ip, ipaddress.IPv6Address):
        embedded = ip.ipv4_mapped
        if embedded is None and ip in ipaddress.ip_network("64:ff9b::/96"):
            embedded = ipaddress.IPv4Address(int(ip) & 0xFFFFFFFF)
        if embedded is None and ip.sixtofour is not None:
            embedded = ip.sixtofour
        if embedded is not None:
            return _blocked(embedded)
    return (
        not ip.is_global  # private, loopback, link-local, CGNAT, reserved, unspecified
        or ip.is_multicast
    )


def assert_public_url(raw: str) -> str:
    """Return the URL if safe to fetch; raise ValueError otherwise."""
    parts = urlsplit(raw.strip())
    if parts.scheme not in ("http", "https"):
        raise ValueError("Only http(s) URLs are supported")
    host = (parts.hostname or "").rstrip(".").lower()
    if not host:
        raise ValueError("Invalid URL")
    if host == "localhost" or host.endswith(".localhost"):
        raise ValueError("Local addresses are not allowed")

    try:
        addresses = [ipaddress.ip_address(host)]
    except ValueError:
        try:
            infos = socket.getaddrinfo(host, parts.port or 443, proto=socket.IPPROTO_TCP)
        except socket.gaierror as exc:
            raise ValueError(f"Host did not resolve: {host}") from exc
        addresses = [ipaddress.ip_address(info[4][0].split("%")[0]) for info in infos]

    if not addresses or any(_blocked(a) for a in addresses):
        raise ValueError("Private/reserved addresses are not allowed")
    return raw
