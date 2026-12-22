"""Diagnostics for the TileMark integration."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant

from .const import (
    CONF_ALLOW_ALL_USERS,
    CONF_API_KEY,
    CONF_OWNER_USER_ID,
    DATA_COORDINATORS,
    MANUAL_REFRESH_COOLDOWN_SECONDS,
)
from .coordinator import TileMarkCoordinator, scan_interval_minutes


def _iso_time(timestamp: float | None) -> str | None:
    """Return an ISO-8601 timestamp or None."""
    if timestamp is None:
        return None
    return datetime.fromtimestamp(timestamp, UTC).isoformat()


async def async_get_config_entry_diagnostics(
    hass: HomeAssistant, entry: ConfigEntry
) -> dict[str, Any]:
    """Return safe settings and sync status without the key or library contents."""
    coordinator: TileMarkCoordinator | None = hass.data.get(DATA_COORDINATORS, {}).get(
        entry.entry_id
    )
    library = coordinator.data if coordinator is not None else None
    server = coordinator.server_status if coordinator is not None else None
    status = server.data if server is not None else None
    links = list(library.links) if library is not None else []
    groups = list(library.groups) if library is not None else []

    return {
        "entry": {
            # No title (it contains the TileMark username) and no base_url:
            # diagnostics are meant to be shareable for troubleshooting.
            "entry_id": entry.entry_id,
            "state": str(entry.state),
            "sync_key_present": bool(entry.data.get(CONF_API_KEY)),
            "allow_all_users": bool(entry.data.get(CONF_ALLOW_ALL_USERS, False)),
            "owner_recorded": bool(entry.data.get(CONF_OWNER_USER_ID)),
            "scan_interval_minutes": scan_interval_minutes(entry),
            "options_keys": sorted(str(key) for key in entry.options),
        },
        "coordinator": {
            "loaded": coordinator is not None,
            "last_update_success": (
                bool(coordinator.last_update_success) if coordinator else False
            ),
            "last_success_time": _iso_time(
                coordinator.last_success_time if coordinator else None
            ),
            "last_exception_type": (
                type(coordinator.last_exception).__name__
                if coordinator is not None and coordinator.last_exception is not None
                else None
            ),
            "update_interval_seconds": (
                coordinator.update_interval.total_seconds()
                if coordinator is not None and coordinator.update_interval is not None
                else None
            ),
            "manual_refresh_cooldown_seconds": MANUAL_REFRESH_COOLDOWN_SECONDS,
            "link_count": len(links),
            "broken_link_count": sum(1 for link in links if link["broken"]),
            "pinned_link_count": sum(1 for link in links if link["pinned"]),
            "group_count": len(groups),
            "picture_count": len({link["thumb"] for link in links if link["thumb"]}),
        },
        # No names or network addresses of followers, clouds or main servers.
        "server_status": {
            "access": str(server.access) if server is not None else None,
            "last_update_success": (
                bool(server.last_update_success) if server is not None else False
            ),
            "server_version": status.app_version if status is not None else None,
            "backup": status is not None and status.backup is not None,
            "following": status is not None and status.following is not None,
            "cloud_count": len(status.clouds) if status is not None else 0,
            "follower_count": len(status.followers) if status is not None else 0,
        },
    }
