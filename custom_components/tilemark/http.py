"""Home Assistant HTTP views for the TileMark sidebar page and dashboard card."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from aiohttp import web
from homeassistant.components.http import KEY_HASS, KEY_HASS_USER, HomeAssistantView
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant

from .access import user_may_view
from .api import TileMarkError, TileMarkInvalidAuth
from .const import (
    CARD_ASSET_PATH,
    CONF_ALLOW_ALL_USERS,
    CONF_BASE_URL,
    CONF_OWNER_USER_ID,
    DATA_COORDINATORS,
    DOMAIN,
    ICONSET_ASSET_PATH,
    MAX_CARD_LINKS,
    PANEL_ASSET_PATH,
)
from .coordinator import TileMarkCoordinator
from .model import (
    favourite_links,
    group_links,
    is_valid_thumbnail_name,
    picture_content_type,
)

PANEL_JS_PATH = Path(__file__).parent / "frontend" / "tilemark-panel.js"
PANEL_LANG_PATH = Path(__file__).parent / "frontend" / "lang"
CARD_JS_PATH = Path(__file__).parent / "frontend" / "tilemark-card.js"
# Apart from those of the page, because the card is loaded with every page of
# Home Assistant and needs only a few texts.
CARD_LANG_PATH = Path(__file__).parent / "frontend" / "card-lang"
ICONSET_JS_PATH = Path(__file__).parent / "frontend" / "tilemark-iconset.js"


def _read_module(script: Path, lang: Path) -> bytes:
    """Return a script with its translations in front (blocking).

    One file, so that it never waits for a language and a new script never runs
    with the texts of an older version.
    """
    translations = {
        path.stem: json.loads(path.read_text(encoding="utf-8"))
        for path in sorted(lang.glob("*.json"))
    }
    data = json.dumps(translations, ensure_ascii=False, separators=(",", ":"))
    return f"const TILEMARK_TRANSLATIONS = {data};\n".encode() + script.read_bytes()


def read_panel_module() -> bytes:
    """Return the script of the sidebar page (blocking)."""
    return _read_module(PANEL_JS_PATH, PANEL_LANG_PATH)


def read_card_module() -> bytes:
    """Return the script of the dashboard card (blocking)."""
    return _read_module(CARD_JS_PATH, CARD_LANG_PATH)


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
    user = request.get(KEY_HASS_USER)
    return user_may_view(entry, str(user.id) if user is not None else None)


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
        "updated_at": coordinator.last_changed_time
        or coordinator.last_success_time
        or 0,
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


class TileMarkIconsetAssetView(TileMarkPanelAssetView):
    """Serve the public script that registers the "tilemark:" icon set.

    Home Assistant loads it on every frontend page (via add_extra_js_url), so
    the sidebar can show "tilemark:logo". It holds only an SVG path.
    """

    url = ICONSET_ASSET_PATH
    name = "tilemark:iconset_asset"


class TileMarkCardAssetView(TileMarkPanelAssetView):
    """Serve the public script of the dashboard card.

    Home Assistant loads it on every frontend page, so nobody has to add a
    dashboard resource by hand.
    """

    url = CARD_ASSET_PATH
    name = "tilemark:card_asset"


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


# What a dashboard card shows of a link.
_CARD_LINK_KEYS = ("id", "url", "title", "group_id", "broken", "thumb", "thumb_kind")


def _query_number(request: web.Request, name: str) -> int | None:
    """Return a positive whole number from the query, or None."""
    value = request.query.get(name, "")
    if not (value.isascii() and value.isdigit() and len(value) <= 16):
        return None
    return int(value) or None


class TileMarkCardView(HomeAssistantView):
    """Return only the links that one dashboard card shows.

    A dashboard can be open all day on a tablet, so it does not get the whole
    library as the page does. ``group`` is a group's id; without it the card
    gets the favourites. ``groups=1`` adds the list of groups for the settings.
    """

    url = "/api/tilemark/card/{entry_id}"
    name = "api:tilemark:card"

    async def get(self, request: web.Request, entry_id: str) -> web.Response:
        found = _entry_and_coordinator(request.app[KEY_HASS], entry_id)
        if found is None:
            return self.json_message(
                "TileMark is not loaded for this card.",
                status_code=404,
                message_code="not_found",
            )
        entry, coordinator = found
        if not _may_view(request, entry):
            return self.json_message(
                "This TileMark library belongs to another Home Assistant user.",
                status_code=403,
                message_code="forbidden",
            )
        library = coordinator.data
        groups = {item["id"]: item for item in library.groups}
        # A subgroup without a colour has that of its parent, as on the page.
        colors = {
            item["id"]: item["color"]
            or groups.get(item["parent_id"], {}).get("color", "")
            for item in library.groups
        }
        limit = min(_query_number(request, "limit") or MAX_CARD_LINKS, MAX_CARD_LINKS)
        group: dict[str, Any] | None = None
        links: list[dict[str, Any]] = []
        if "group" in request.query:
            group = groups.get(_query_number(request, "group"))
            if group is not None:
                links = group_links(
                    library,
                    group["id"],
                    subgroups=request.query.get("subgroups") != "0",
                )
        else:
            links = favourite_links(library)
        data: dict[str, Any] = {
            "group": group
            and {
                "id": group["id"],
                "name": group["name"],
                "color": colors[group["id"]],
            },
            "total": len(links),
            "links": [
                {key: link[key] for key in _CARD_LINK_KEYS}
                | {"color": colors.get(link["group_id"], "")}
                for link in links[:limit]
            ],
            "stale": not coordinator.last_update_success,
            # Only while the server is down: it would change at every check.
            "synced_at": None
            if coordinator.last_update_success
            else coordinator.last_success_time,
        }
        if request.query.get("groups") == "1":
            data["groups"] = [
                {key: item[key] for key in ("id", "parent_id", "name", "position")}
                for item in library.groups
            ]
        return self.json(data, headers={"Cache-Control": "no-store"})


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
