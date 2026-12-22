"""An example of TileMark's GET /api/sync/status, as in its own guide."""

from __future__ import annotations

from typing import Any


def status_payload() -> dict[str, Any]:
    """Return the status of a server that uses everything."""
    return {
        "format": "tilemark-status",
        "version": 1,
        "install": "0123456789abcdef",
        "app": {"version": "2.19.0", "model": "Docker"},
        "links": 128,
        "broken": 2,
        "last_check": "2026-12-20T03:10:00Z",
        "link_check": {
            "finished": "2026-12-20T03:10:00Z",
            "checked": 128,
            "broken": 2,
            "new_broken": 1,
        },
        "backup": {"last": "2026-12-21T02:00:00Z", "encrypted": True},
        "clouds": [
            {
                "id": "onedrive",
                "name": "OneDrive",
                "connected": True,
                "last_upload": "2026-12-21T02:01:00Z",
            },
            {
                "id": "google",
                "name": "Google Drive",
                "connected": False,
                "last_upload": None,
            },
        ],
        "following": {
            "connected": True,
            "address": "links.example.com",
            "last_sync": "2026-12-21T09:00:00Z",
        },
        "followers": [
            {
                "id": 3,
                "name": "Office Docker",
                "connected": True,
                "address": "203.0.113.7",
                "this_key": False,
            },
            {
                "id": 4,
                "name": "Home Assistant integration",
                "connected": True,
                "address": "203.0.113.8",
                "this_key": True,
            },
        ],
    }
