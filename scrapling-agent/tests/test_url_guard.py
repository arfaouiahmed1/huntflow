"""SSRF guard: IP literals, obfuscated forms, resolved hostnames, and the endpoint wiring."""

from __future__ import annotations

import socket
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from fastapi import HTTPException  # noqa: E402
from server import require_public_url  # noqa: E402
from url_guard import assert_public_url  # noqa: E402


def addrinfo(*addresses: str):
    return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (a, 443)) for a in addresses]


class UrlGuardTests(unittest.TestCase):
    def test_blocks_non_public_literals(self) -> None:
        for url in (
            "http://127.0.0.1/",
            "http://10.0.0.1/",
            "http://172.16.5.5/",
            "http://192.168.1.1/",
            "http://169.254.169.254/latest/meta-data",
            "http://100.64.0.1/",
            "http://0.0.0.0/",
            "http://[::1]/",
            "http://[fd00::1]/",
            "http://[fe80::1]/",
            "http://[::ffff:127.0.0.1]/",
            "http://[::ffff:169.254.169.254]/",
            "http://localhost/",
            "http://localhost./",
            "http://app.localhost/",
            "file:///etc/passwd",
            "ftp://example.com/",
        ):
            with self.subTest(url=url), self.assertRaises(ValueError):
                assert_public_url(url)

    def test_blocks_hostname_resolving_to_private(self) -> None:
        with patch("url_guard.socket.getaddrinfo", return_value=addrinfo("93.184.216.34", "10.0.0.5")):
            with self.assertRaises(ValueError):
                assert_public_url("https://sneaky.example/")

    def test_allows_public(self) -> None:
        with patch("url_guard.socket.getaddrinfo", return_value=addrinfo("93.184.216.34")):
            self.assertEqual("https://example.com/job", assert_public_url("https://example.com/job"))
        self.assertEqual("http://8.8.8.8/", assert_public_url("http://8.8.8.8/"))

    def test_endpoint_helper_maps_to_400(self) -> None:
        with self.assertRaises(HTTPException) as ctx:
            require_public_url("http://127.0.0.1:8001/config")
        self.assertEqual(400, ctx.exception.status_code)


if __name__ == "__main__":
    unittest.main()
