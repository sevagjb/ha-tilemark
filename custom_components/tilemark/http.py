"""Home Assistant HTTP views for the TileMark sidebar page."""

from __future__ import annotations

from pathlib import Path

from aiohttp import web
from homeassistant.components.http import KEY_HASS, KEY_HASS_USER, HomeAssistantView
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant

from .api import TileMarkError, TileMarkInvalidAuth
from .const import (
    CONF_ALLOW_ALL_USERS,
    CONF_BASE_URL,
    CONF_OWNER_USER_ID,
    DATA_COORDINATORS,
    DOMAIN,
    PANEL_ASSET_PATH,
)
from .coordinator import TileMarkCoordinator
from .model import is_valid_thumbnail_name, picture_content_type

PANEL_JS_PATH = Path(__file__).parent / "frontend" / "tilemark-panel.js"


def _entry_and_coordinator(
    hass: HomeAssistant, entry_id: str
) -> tuple[ConfigEntry, TileMarkCoordinator] | None:
    """Return the loaded TileMark entry and its coordinator, if present."""
    entry = hass.config_entries.async_get_entry(entry_id)
    if entry is None or entry.domain != DOMAIN:
        return None
    coordinator = hass.data.get(DATA_COORDINATORS, {}).get(entry_id)
    if coordinator is None or coordinator.data is None:
        return None
    return entry, coordinator


def _may_view(request: web.Request, entry: ConfigEntry) -> bool:
    """Only the Home Assistant user who added the entry may view it by default."""
    if entry.data.get(CONF_ALLOW_ALL_USERS, False):
        return True
    user = request.get(KEY_HASS_USER)
    if user is None:
        return False
    owner = str(entry.data.get(CONF_OWNER_USER_ID) or "")
    if not owner:
        # Version 0.1.0 read the user from the config-flow context, which Home
        # Assistant does not populate for a normal user flow. Existing entries
        # have no owner, so locking them out would make the page unusable after
        # upgrading. They stay readable by signed-in Home Assistant users until
        # the entry is reconfigured (which records an owner) or recreated.
        return True
    return getattr(user, "id", None) == owner


def _snapshot(
    entry: ConfigEntry, coordinator: TileMarkCoordinator
) -> dict[str, object]:
    """Build the JSON sent to the page. The sync key is never included."""
    library = coordinator.data
    assert library is not None
    return {
        "username": library.username,
        "groups": list(library.groups),
        "links": list(library.links),
        "server_url": entry.data[CONF_BASE_URL],
        "updated_at": coordinator.last_success_time or 0,
        "stale": not coordinator.last_update_success,
        "owner_missing": (
            not bool(entry.data.get(CONF_OWNER_USER_ID))
            and not bool(entry.data.get(CONF_ALLOW_ALL_USERS, False))
        ),
    }


class TileMarkPanelAssetView(HomeAssistantView):
    """Serve the public JavaScript module for the sidebar page.

    It contains no configuration or credentials, so it does not require auth.
    """

    url = PANEL_ASSET_PATH
    name = "tilemark:panel_asset"
    requires_auth = False

    def __init__(self, body: bytes) -> None:
        self._body = body

    async def get(self, request: web.Request) -> web.Response:
        return web.Response(
            body=self._body,
            content_type="text/javascript",
            headers={
                "Cache-Control": "no-cache",
                "X-Content-Type-Options": "nosniff",
            },
        )


class TileMarkStateView(HomeAssistantView):
    """Return the cached, sanitized snapshot for one sidebar page."""

    url = "/api/tilemark/state/{entry_id}"
    name = "api:tilemark:state"

    async def get(self, request: web.Request, entry_id: str) -> web.Response:
        found = _entry_and_coordinator(request.app[KEY_HASS], entry_id)
        if found is None:
            return self.json_message(
                "TileMark is not loaded for this page.",
                status_code=404,
                message_code="not_found",
            )
        entry, coordinator = found
        if not _may_view(request, entry):
            return self.json_message(
                "This TileMark page belongs to another Home Assistant user.",
                status_code=403,
                message_code="forbidden",
            )
        return self.json(
            _snapshot(entry, coordinator), headers={"Cache-Control": "no-store"}
        )


class TileMarkRefreshView(HomeAssistantView):
    """Ask the coordinator to fetch now, without writing anything to TileMark."""

    url = "/api/tilemark/refresh/{entry_id}"
    name = "api:tilemark:refresh"

    async def post(self, request: web.Request, entry_id: str) -> web.Response:
        found = _entry_and_coordinator(request.app[KEY_HASS], entry_id)
        if found is None:
            return self.json_message(
                "TileMark is not loaded for this page.",
                status_code=404,
                message_code="not_found",
            )
        entry, coordinator = found
        if not _may_view(request, entry):
            return self.json_message(
                "This TileMark page belongs to another Home Assistant user.",
                status_code=403,
                message_code="forbidden",
            )
        retry_after = await coordinator.async_manual_refresh()
        if retry_after:
            return self.json(
                {
                    "message": "TileMark was refreshed recently.",
                    "code": "refresh_rate_limited",
                    "retry_after": retry_after,
                },
                status_code=429,
                headers={
                    "Cache-Control": "no-store",
                    "Retry-After": str(retry_after),
                },
            )
        return self.json(
            _snapshot(entry, coordinator), headers={"Cache-Control": "no-store"}
        )


class TileMarkPictureView(HomeAssistantView):
    """Proxy one picture from the remote server so the key stays in the backend."""

    url = "/api/tilemark/picture/{entry_id}/{name}"
    name = "api:tilemark:picture"

    async def get(self, request: web.Request, entry_id: str, name: str) -> web.Response:
        found = _entry_and_coordinator(request.app[KEY_HASS], entry_id)
        if found is None:
            return self.json_message(
                "Not found.", status_code=404, message_code="not_found"
            )
        entry, coordinator = found
        if not _may_view(request, entry):
            return self.json_message(
                "This TileMark page belongs to another Home Assistant user.",
                status_code=403,
                message_code="forbidden",
            )
        if not is_valid_thumbnail_name(name) or name not in coordinator.thumbnail_names:
            return self.json_message(
                "That picture is not part of this TileMark library.",
                status_code=404,
                message_code="not_found",
            )
        try:
            body = await coordinator.async_fetch_picture(name)
        except TileMarkInvalidAuth:
            entry.async_start_reauth(request.app[KEY_HASS])
            return self.json_message(
                "TileMark rejected the sync key.",
                status_code=502,
                message_code="upstream_auth",
            )
        except TileMarkError:
            return self.json_message(
                "The picture could not be fetched from TileMark.",
                status_code=502,
                message_code="upstream_error",
            )
        return web.Response(
            body=body,
            content_type=picture_content_type(name),
            headers={
                "Cache-Control": "private, max-age=300",
                "X-Content-Type-Options": "nosniff",
            },
        )
