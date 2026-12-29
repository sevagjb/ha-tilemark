"""End-to-end tests with a real Home Assistant 2026.12 test instance.

The remote side is a tiny threaded HTTP server speaking TileMark's sync API.
This exercises the actual config flow, dependency setup, sidebar registration,
authenticated HTTP views, thumbnail proxy, ETag refresh, reauth and reconfigure
paths without needing a TileMark installation.
"""

from __future__ import annotations

import hashlib
import json
import threading
from datetime import timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any
from urllib.parse import unquote

import pytest
from homeassistant import config_entries
from homeassistant.auth.const import GROUP_ID_ADMIN
from homeassistant.components import frontend
from homeassistant.config_entries import ConfigEntryState
from homeassistant.const import EntityCategory
from homeassistant.core import Context, HomeAssistant
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import service as service_helper
from homeassistant.helpers.recorder import DATA_INSTANCE
from homeassistant.setup import async_setup_component
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import async_fire_time_changed

from custom_components.tilemark.const import (
    ATTR_ENTRY_ID,
    CARD_ASSET_PATH,
    CONF_ALLOW_ALL_USERS,
    CONF_API_KEY,
    CONF_BASE_URL,
    CONF_OWNER_USER_ID,
    CONF_SCAN_INTERVAL,
    CONF_SIDEBAR_TITLE,
    DATA_COORDINATORS,
    DOMAIN,
    ICONSET_ASSET_PATH,
    MANUAL_REFRESH_COOLDOWN_SECONDS,
    PANEL_ASSET_PATH,
    PANEL_ELEMENT,
    SERVICE_REFRESH,
    panel_url_path,
)
from custom_components.tilemark.diagnostics import (
    async_get_config_entry_diagnostics,
)

BASE_PATH = "/tilemark"
KEY = "tmsync_old-test-key"
NEW_KEY = "tmsync_new-test-key"
WEBP = b"RIFF" + b"\x00" * 4 + b"WEBP" + b"fake-webp-body"
PNG = b"\x89PNG\r\n\x1a\n" + b"fake-png-body"


def library_payload() -> dict[str, Any]:
    return {
        "format": "tilemark-sync",
        "version": 1,
        "install": "0123456789abcdef",
        "username": "Ada",
        "groups": [
            {
                "id": 1,
                "parent_id": None,
                "name": "Home",
                "color": "#4c8bf5",
                "position": 1,
            },
            {
                "id": 2,
                "parent_id": 1,
                "name": "Recipes",
                "color": "#e0a31b",
                "position": 2,
            },
        ],
        "links": [
            {
                "id": 10,
                "url": "https://example.com/recipe",
                "title": "Soup",
                "description": "Dinner",
                "group_id": 2,
                "created_at": 100,
                "position": 2,
                "pinned": 1,
                "note": "Try this",
                "opened_at": 0,
                "broken": 0,
                "thumb": "10-123-abc.webp",
                "thumb_kind": "image",
                "custom_title": 0,
                "final_key": "https://example.com/recipe",
            },
            {
                "id": 11,
                "url": "https://example.org/docs",
                "title": "Docs",
                "description": "Useful docs",
                "group_id": 1,
                "created_at": 101,
                "position": 1,
                "pinned": 0,
                "note": "",
                "opened_at": 0,
                "broken": 0,
                "thumb": "",
                "thumb_kind": "",
                "custom_title": 0,
                "final_key": "",
            },
        ],
    }


class RemoteTileMark:
    """Small remote TileMark stand-in running in a background thread."""

    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.expected_key = KEY
        self.calls: list[dict[str, Any]] = []
        self.pictures: dict[str, tuple[bytes, str]] = {
            "10-123-abc.webp": (WEBP, "image/webp"),
        }
        # None: a server before 2.19. "forbidden": an ordinary sync key.
        self.status: dict[str, Any] | str | None = None
        self._payload = library_payload()
        self._body, self._etag = self._encode()
        self._httpd = ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
        self._httpd.remote = self  # type: ignore[attr-defined]
        self._thread = threading.Thread(target=self._httpd.serve_forever, daemon=True)
        self._thread.start()
        self.base_url = f"http://127.0.0.1:{self._httpd.server_address[1]}{BASE_PATH}"

    def _encode(self) -> tuple[bytes, str]:
        body = json.dumps(self._payload, ensure_ascii=False, sort_keys=True).encode()
        return body, '"' + hashlib.sha256(body).hexdigest()[:32] + '"'

    def set_library(self, payload: dict[str, Any]) -> None:
        with self.lock:
            self._payload = payload
            self._body, self._etag = self._encode()

    @property
    def library_calls(self) -> list[dict[str, Any]]:
        """The requests for anything but the server status."""
        with self.lock:
            return [
                call for call in self.calls if not call["path"].endswith("/sync/status")
            ]

    @property
    def status_calls(self) -> list[dict[str, Any]]:
        with self.lock:
            return [
                call for call in self.calls if call["path"].endswith("/sync/status")
            ]

    def close(self) -> None:
        self._httpd.shutdown()
        self._httpd.server_close()
        self._thread.join(timeout=5)


class _Handler(BaseHTTPRequestHandler):
    server_version = "FakeTileMark/2.18.0"
    server: ThreadingHTTPServer

    def log_message(self, fmt: str, *args: Any) -> None:
        return

    def _send(
        self,
        status: int,
        body: bytes = b"",
        content_type: str = "application/json",
        **headers: str,
    ) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        # A real server may try to set a session cookie. The integration uses
        # a dummy cookie jar, so it must never come back in a Cookie header.
        self.send_header("Set-Cookie", "tilemark_session=should-not-be-stored; Path=/")
        for key, value in headers.items():
            self.send_header(key.replace("_", "-"), value)
        self.end_headers()
        if body:
            self.wfile.write(body)

    def do_GET(self) -> None:
        remote: RemoteTileMark = self.server.remote  # type: ignore[attr-defined]
        path = unquote(self.path)
        auth = self.headers.get("Authorization", "")
        if_none_match = self.headers.get("If-None-Match", "")
        with remote.lock:
            remote.calls.append(
                {
                    "path": path,
                    "authorization": auth,
                    "if_none_match": if_none_match,
                    "cookie": self.headers.get("Cookie", ""),
                }
            )
            expected_key = remote.expected_key
            pictures = dict(remote.pictures)
            body = remote._body
            etag = remote._etag
            status = remote.status

        if path.endswith("/api/sync/status") and status is None:
            self._send(401, b'{"error":"Please sign in.","setup":false}')
            return

        if auth != f"Bearer {expected_key}":
            self._send(401, b'{"error":"This sync key is not valid.","sync":1}')
            return

        if path.endswith("/api/sync/status"):
            if status == "forbidden":
                self._send(403, b'{"error":"No status for this key.","sync":1}')
                return
            if status == "blocked":
                self._send(403, b"<html>Forbidden</html>", "text/html")
                return
            if status == "broken":
                self._send(500, b"oops")
                return
            status_body = json.dumps(status, sort_keys=True).encode()
            status_etag = '"' + hashlib.sha256(status_body).hexdigest()[:32] + '"'
            if if_none_match == status_etag:
                self._send(304, b"", etag=status_etag)
            else:
                self._send(200, status_body, etag=status_etag)
            return

        if "/api/sync/pictures/" in path:
            name = path.rsplit("/", 1)[-1]
            if name in pictures:
                payload, content_type = pictures[name]
                self._send(200, payload, content_type)
            else:
                self._send(404, b'{"error":"Not found","sync":1}')
            return

        if path.endswith("/api/sync"):
            if if_none_match == etag:
                self._send(304, b"", etag=etag)
            else:
                self._send(200, body, etag=etag)
            return

        self._send(404, b'{"error":"Not found"}')


@pytest.fixture
def remote_tilemark() -> Any:
    remote = RemoteTileMark()
    yield remote
    remote.close()


async def _create_entry(
    hass: HomeAssistant, remote: RemoteTileMark, user_id: str, allow_all: bool = False
) -> Any:
    flow = await hass.config_entries.flow.async_init(
        DOMAIN,
        context={"source": config_entries.SOURCE_USER, "user_id": user_id},
    )
    assert flow["type"] is FlowResultType.FORM
    result = await hass.config_entries.flow.async_configure(
        flow["flow_id"],
        {
            CONF_BASE_URL: remote.base_url + "/login",
            CONF_API_KEY: KEY,
            CONF_ALLOW_ALL_USERS: allow_all,
        },
    )
    await hass.async_block_till_done()
    assert result["type"] is FlowResultType.CREATE_ENTRY, result
    entries = hass.config_entries.async_entries(DOMAIN)
    assert len(entries) == 1
    assert entries[0].state is ConfigEntryState.LOADED
    return entries[0]


async def _create_entry_via_http(
    hass: HomeAssistant, remote: RemoteTileMark, client: Any, allow_all: bool = False
) -> Any:
    """Create an entry through the real HTTP config-flow views.

    Unlike calling the flow manager directly, this exercises the HTTP request
    context from which the signed-in Home Assistant user has to be captured.
    """
    response = await client.post(
        "/api/config/config_entries/flow", json={"handler": DOMAIN}
    )
    assert response.status == 200, await response.text()
    flow = await response.json()
    assert flow["type"] == FlowResultType.FORM.value, flow
    response = await client.post(
        f"/api/config/config_entries/flow/{flow['flow_id']}",
        json={
            CONF_BASE_URL: remote.base_url + "/login",
            CONF_API_KEY: KEY,
            CONF_ALLOW_ALL_USERS: allow_all,
        },
    )
    assert response.status == 200, await response.text()
    result = await response.json()
    await hass.async_block_till_done()
    assert result["type"] == FlowResultType.CREATE_ENTRY.value, result
    entries = hass.config_entries.async_entries(DOMAIN)
    assert len(entries) == 1
    assert entries[0].state is ConfigEntryState.LOADED
    return entries[0]


def _entity_id_for(hass: HomeAssistant, entry: Any, suffix: str) -> str:
    """Return the entity id for one entry-scoped TileMark entity suffix."""
    entity = _entity_entry_for(hass, entry, suffix)
    if entity is None:
        raise AssertionError(f"No TileMark entity with unique id suffix {suffix!r}")
    return entity.entity_id


def _entity_entry_for(hass: HomeAssistant, entry: Any, suffix: str) -> Any:
    """Return an entry-scoped TileMark entity registry entry, if present."""
    registry = er.async_get(hass)
    for entity in er.async_entries_for_config_entry(registry, entry.entry_id):
        if entity.unique_id == f"{entry.entry_id}_{suffix}":
            return entity
    return None


def _state_for(hass: HomeAssistant, entry: Any, suffix: str) -> Any:
    return hass.states.get(_entity_id_for(hass, entry, suffix))


async def test_config_flow_adds_sidebar_page_and_owner_only_feed(
    hass: HomeAssistant,
    remote_tilemark: RemoteTileMark,
    hass_admin_user: Any,
    hass_client: Any,
    hass_read_only_access_token: str,
) -> None:
    entry = await _create_entry(hass, remote_tilemark, hass_admin_user.id)

    assert entry.title == "TileMark – Ada"
    assert entry.unique_id == "0123456789abcdef:ada"
    assert entry.data[CONF_BASE_URL] == remote_tilemark.base_url
    assert entry.data[CONF_OWNER_USER_ID] == hass_admin_user.id
    assert entry.data[CONF_ALLOW_ALL_USERS] is False

    panels = hass.data[frontend.DATA_PANELS]
    panel = panels[panel_url_path(entry.entry_id)]
    assert panel.component_name == "custom"
    assert panel.sidebar_icon == "tilemark:logo"
    # The icon set that defines "tilemark:logo" loads on every frontend page.
    assert ICONSET_ASSET_PATH in hass.data[frontend.DATA_EXTRA_MODULE_URL].urls
    # The sidebar name no longer repeats the TileMark username by default.
    assert panel.sidebar_title == "TileMark"
    assert panel.require_admin is False
    assert panel.config["entry_id"] == entry.entry_id
    assert panel.config["_panel_custom"]["name"] == PANEL_ELEMENT
    assert panel.config["_panel_custom"]["module_url"] == PANEL_ASSET_PATH
    assert panel.config["_panel_custom"]["embed_iframe"] is False
    assert panel.config["_panel_custom"]["trust_external"] is False

    coordinator = hass.data[DATA_COORDINATORS][entry.entry_id]
    assert coordinator.data is not None
    assert coordinator.data.username == "Ada"
    assert len(coordinator.data.links) == 2

    # A private entry exposes only diagnostics, never library counts: HA
    # entities are visible to all HA users by default. The device name also
    # avoids repeating the TileMark username.
    devices = dr.async_entries_for_config_entry(dr.async_get(hass), entry.entry_id)
    assert len(devices) == 1
    device = devices[0]
    assert device.name == "TileMark"
    assert "Ada" not in device.name
    assert _entity_entry_for(hass, entry, "links") is None
    assert _entity_entry_for(hass, entry, "broken_links") is None
    assert _state_for(hass, entry, "server_reachable").state == "on"
    assert (
        _state_for(hass, entry, "server_reachable").attributes["device_class"]
        == "connectivity"
    )
    last_sync = _state_for(hass, entry, "last_sync")
    assert last_sync.state not in ("unknown", "unavailable")
    assert last_sync.attributes["friendly_name"] == "TileMark Last sync"
    assert last_sync.attributes["device_class"] == "timestamp"
    refresh_entity = _state_for(hass, entry, "refresh")
    assert refresh_entity is not None and refresh_entity.state != "unavailable"
    for suffix in ("last_sync", "server_reachable", "refresh"):
        entity = _entity_entry_for(hass, entry, suffix)
        assert entity is not None
        assert entity.entity_category is EntityCategory.DIAGNOSTIC

    client = await hass_client()
    response = await client.get(f"/api/tilemark/state/{entry.entry_id}")
    assert response.status == 200
    snapshot = await response.json()
    assert snapshot["username"] == "Ada"
    assert snapshot["server_url"] == remote_tilemark.base_url
    assert snapshot["stale"] is False
    assert snapshot["owner_missing"] is False
    assert snapshot["updated_at"] > 0
    assert len(snapshot["groups"]) == 2
    assert len(snapshot["links"]) == 2
    assert snapshot["links"][0]["title"] == "Soup"
    assert snapshot["links"][0]["url"] == "https://example.com/recipe"
    assert snapshot["links"][0]["note"] == "Try this"
    assert snapshot["links"][0]["thumb"] == "10-123-abc.webp"
    # The read-only sync key must never be included in data sent to a browser.
    serialized = json.dumps(snapshot)
    assert KEY not in serialized
    assert CONF_API_KEY not in serialized

    picture = await client.get(
        f"/api/tilemark/picture/{entry.entry_id}/10-123-abc.webp"
    )
    assert picture.status == 200
    assert picture.content_type == "image/webp"
    assert await picture.read() == WEBP
    assert picture.headers["X-Content-Type-Options"] == "nosniff"

    # A picture the library does not reference is not a general-purpose proxy.
    before = len(remote_tilemark.library_calls)
    missing = await client.get(f"/api/tilemark/picture/{entry.entry_id}/secret.webp")
    assert missing.status == 404
    assert len(remote_tilemark.library_calls) == before

    # Another signed-in Home Assistant user cannot load the private library.
    read_only_client = await hass_client(hass_read_only_access_token)
    denied = await read_only_client.get(f"/api/tilemark/state/{entry.entry_id}")
    assert denied.status == 403
    denied_picture = await read_only_client.get(
        f"/api/tilemark/picture/{entry.entry_id}/10-123-abc.webp"
    )
    assert denied_picture.status == 403

    # The JavaScript module is public (it contains no credentials) but is not
    # needed to read the library.
    asset = await client.get(PANEL_ASSET_PATH)
    assert asset.status == 200
    assert asset.content_type == "text/javascript"
    script = await asset.text()
    assert "TILEMARK_ELEMENT" in script
    # The translations of the page are served in front of it.
    first_line = script.partition("\n")[0]
    translations = json.loads(
        first_line.removeprefix("const TILEMARK_TRANSLATIONS = ").removesuffix(";")
    )
    assert set(translations) == {"ar", "de", "es", "fr", "nl"}
    assert translations["nl"]["All links"] == "Alle links"
    iconset = await client.get(ICONSET_ASSET_PATH)
    assert iconset.status == 200
    assert iconset.content_type == "text/javascript"
    iconset_text = await iconset.text()
    assert "window.customIcons.tilemark" in iconset_text
    assert "logo:" in iconset_text

    # The dashboard card comes with the integration, on every page.
    card = await client.get(CARD_ASSET_PATH)
    assert card.status == 200
    assert card.content_type == "text/javascript"
    card_script = await card.text()
    assert card_script.startswith("const TILEMARK_TRANSLATIONS = ")
    assert "Alle links" not in card_script  # only its own few texts
    assert CARD_ASSET_PATH in hass.data[frontend.DATA_EXTRA_MODULE_URL].urls

    card_url = f"/api/tilemark/card/{entry.entry_id}"
    favourites = await (await client.get(card_url)).json()
    assert favourites == {
        "group": None,
        "total": 1,
        "links": [
            {
                "id": 10,
                "url": "https://example.com/recipe",
                "title": "Soup",
                "group_id": 2,
                "broken": False,
                "thumb": "10-123-abc.webp",
                "thumb_kind": "image",
                "color": "#e0a31b",
            }
        ],
        "stale": False,
        "synced_at": None,
    }

    async def card_data(query: str) -> dict[str, Any]:
        response = await client.get(f"{card_url}?{query}")
        assert response.status == 200
        return await response.json()

    # The group's own links come first, then those of its subgroups.
    home = await card_data("group=1&limit=1&groups=1")
    assert home["group"] == {"id": 1, "name": "Home", "color": "#4c8bf5"}
    assert home["total"] == 2
    assert [link["id"] for link in home["links"]] == [11]
    assert [group["name"] for group in home["groups"]] == ["Home", "Recipes"]
    assert (await card_data("group=1&subgroups=0"))["total"] == 1
    for query in ("group=99", "group=", "group=-1", "group=x"):
        unknown = await card_data(query)
        assert unknown["group"] is None
        assert unknown["links"] == []
    assert (await read_only_client.get(card_url)).status == 403
    assert (await client.get("/api/tilemark/card/unknown")).status == 404

    # Every remote call carried the sync key and no Authorization-less call was
    # made for library data.
    assert remote_tilemark.calls
    assert all(
        call["authorization"] == f"Bearer {KEY}" for call in remote_tilemark.calls
    )
    assert all(
        call["path"].startswith(BASE_PATH + "/") for call in remote_tilemark.calls
    )
    assert all(call["cookie"] == "" for call in remote_tilemark.calls)


async def test_http_config_flow_records_the_signed_in_user_as_owner(
    hass: HomeAssistant,
    remote_tilemark: RemoteTileMark,
    hass_admin_user: Any,
    hass_client: Any,
    hass_read_only_access_token: str,
) -> None:
    """Regression test: the normal HTTP flow has no user_id in its context."""
    assert await async_setup_component(hass, DOMAIN, {})
    client = await hass_client()
    entry = await _create_entry_via_http(hass, remote_tilemark, client)

    assert entry.data[CONF_OWNER_USER_ID] == hass_admin_user.id

    allowed = await client.get(f"/api/tilemark/state/{entry.entry_id}")
    assert allowed.status == 200
    assert (await allowed.json())["username"] == "Ada"

    read_only_client = await hass_client(hass_read_only_access_token)
    denied = await read_only_client.get(f"/api/tilemark/state/{entry.entry_id}")
    assert denied.status == 403


async def test_legacy_ownerless_entry_is_not_locked_out_and_can_be_claimed(
    hass: HomeAssistant,
    remote_tilemark: RemoteTileMark,
    hass_admin_user: Any,
    hass_client: Any,
    hass_read_only_access_token: str,
) -> None:
    """An entry made by 0.1.0 has no owner; it must remain usable after upgrade."""
    flow = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": config_entries.SOURCE_USER}
    )
    result = await hass.config_entries.flow.async_configure(
        flow["flow_id"],
        {
            CONF_BASE_URL: remote_tilemark.base_url,
            CONF_API_KEY: KEY,
            CONF_ALLOW_ALL_USERS: False,
        },
    )
    await hass.async_block_till_done()
    assert result["type"] is FlowResultType.CREATE_ENTRY
    entry = hass.config_entries.async_entries(DOMAIN)[0]
    assert entry.data[CONF_OWNER_USER_ID] == ""

    client = await hass_client()
    ownerless = await client.get(f"/api/tilemark/state/{entry.entry_id}")
    assert ownerless.status == 200
    assert (await ownerless.json())["owner_missing"] is True

    read_only_client = await hass_client(hass_read_only_access_token)
    assert (
        await read_only_client.get(f"/api/tilemark/state/{entry.entry_id}")
    ).status == 200

    # Reconfiguring through a real HTTP request records the acting user as the
    # owner, restoring the default owner-only restriction for this old entry.
    response = await client.post(
        "/api/config/config_entries/flow",
        json={"handler": DOMAIN, "entry_id": entry.entry_id},
    )
    reconfigure = await response.json()
    assert reconfigure["type"] == FlowResultType.FORM.value, reconfigure
    response = await client.post(
        f"/api/config/config_entries/flow/{reconfigure['flow_id']}",
        json={
            CONF_BASE_URL: remote_tilemark.base_url,
            CONF_API_KEY: KEY,
            CONF_ALLOW_ALL_USERS: False,
        },
    )
    result = await response.json()
    await hass.async_block_till_done()
    assert result["type"] == FlowResultType.ABORT.value, result
    assert result["reason"] == "reconfigure_successful"
    entry = hass.config_entries.async_entries(DOMAIN)[0]
    assert entry.data[CONF_OWNER_USER_ID] == hass_admin_user.id
    claimed = await client.get(f"/api/tilemark/state/{entry.entry_id}")
    assert claimed.status == 200
    assert (await claimed.json())["owner_missing"] is False
    assert (
        await read_only_client.get(f"/api/tilemark/state/{entry.entry_id}")
    ).status == 403


async def test_refresh_uses_etag_and_updates_the_page(
    hass: HomeAssistant,
    remote_tilemark: RemoteTileMark,
    hass_admin_user: Any,
    hass_client: Any,
) -> None:
    entry = await _create_entry(
        hass, remote_tilemark, hass_admin_user.id, allow_all=True
    )
    client = await hass_client()
    first = await client.get(f"/api/tilemark/state/{entry.entry_id}")
    assert first.status == 200

    # No change: conditional GET gets 304 and the old library stays.
    calls_before = len(remote_tilemark.library_calls)
    cached = await client.post(f"/api/tilemark/refresh/{entry.entry_id}")
    assert cached.status == 200
    cached_data = await cached.json()
    assert len(cached_data["links"]) == 2
    assert len(remote_tilemark.library_calls) == calls_before + 1
    assert (
        remote_tilemark.library_calls[-1]["if_none_match"]
        == '"'
        + hashlib.sha256(
            json.dumps(library_payload(), ensure_ascii=False, sort_keys=True).encode()
        ).hexdigest()[:32]
        + '"'
    )

    # A second manual refresh immediately afterwards is throttled, and does
    # not reach the remote TileMark server.
    coordinator = hass.data[DATA_COORDINATORS][entry.entry_id]
    calls_after_first = len(remote_tilemark.library_calls)
    throttled = await client.post(f"/api/tilemark/refresh/{entry.entry_id}")
    assert throttled.status == 429
    retry_header = throttled.headers["Retry-After"]
    assert int(retry_header) == (await throttled.json())["retry_after"]
    assert 1 <= int(retry_header) <= MANUAL_REFRESH_COOLDOWN_SECONDS
    assert len(remote_tilemark.library_calls) == calls_after_first

    # Pretend the cooldown elapsed. A changed library now does a full GET.
    coordinator._last_manual_refresh = None
    changed = library_payload()
    changed["links"].append(
        {
            "id": 12,
            "url": "https://example.net/new",
            "title": "New link",
            "group_id": 1,
            "position": 3,
            "thumb_kind": "icon",
        }
    )
    remote_tilemark.set_library(changed)
    updated = await client.post(f"/api/tilemark/refresh/{entry.entry_id}")
    assert updated.status == 200
    updated_data = await updated.json()
    assert len(updated_data["links"]) == 3
    assert updated_data["links"][-1]["title"] == "New link"
    assert remote_tilemark.library_calls[-1]["path"].endswith("/api/sync")
    assert remote_tilemark.library_calls[-1]["authorization"] == f"Bearer {KEY}"
    await hass.async_block_till_done()
    assert _state_for(hass, entry, "links").state == "3"


async def test_last_sync_advances_on_unchanged_check_but_page_content_time_does_not(
    hass: HomeAssistant,
    remote_tilemark: RemoteTileMark,
    hass_admin_user: Any,
    hass_client: Any,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A 304 check must update Last sync without redrawing the page."""
    from custom_components.tilemark import coordinator as coordinator_module

    clock = [1_700_000_000.0]
    monkeypatch.setattr(coordinator_module, "time", lambda: clock[0])
    entry = await _create_entry(hass, remote_tilemark, hass_admin_user.id)
    coordinator = hass.data[DATA_COORDINATORS][entry.entry_id]
    client = await hass_client()

    first = await client.get(f"/api/tilemark/state/{entry.entry_id}")
    first_snapshot = await first.json()
    first_sync = _state_for(hass, entry, "last_sync").state
    assert coordinator.last_success_time == clock[0]
    assert coordinator.last_changed_time == clock[0]
    assert first_snapshot["updated_at"] == clock[0]
    calls_before = len(remote_tilemark.library_calls)

    # The server answers 304: no library change, but a successful new check.
    clock[0] += 60
    await coordinator.async_refresh()
    await hass.async_block_till_done()
    assert len(remote_tilemark.library_calls) == calls_before + 1
    assert coordinator.last_success_time == clock[0]
    assert coordinator.last_changed_time == 1_700_000_000.0
    second = await client.get(f"/api/tilemark/state/{entry.entry_id}")
    assert (await second.json())["updated_at"] == first_snapshot["updated_at"]
    assert _state_for(hass, entry, "last_sync").state != first_sync

    # A real library change advances both the entity and the page timestamp.
    clock[0] += 60
    changed = library_payload()
    changed["links"].append(
        {
            "id": 12,
            "url": "https://example.net/later",
            "title": "Later link",
            "group_id": 1,
            "position": 3,
        }
    )
    remote_tilemark.set_library(changed)
    await coordinator.async_refresh()
    await hass.async_block_till_done()
    assert coordinator.last_success_time == clock[0]
    assert coordinator.last_changed_time == clock[0]
    third = await client.get(f"/api/tilemark/state/{entry.entry_id}")
    assert (await third.json())["updated_at"] == clock[0]


async def test_another_home_assistant_admin_cannot_refresh_a_private_entry(
    hass: HomeAssistant,
    remote_tilemark: RemoteTileMark,
    hass_admin_user: Any,
) -> None:
    entry = await _create_entry(hass, remote_tilemark, hass_admin_user.id)
    other_admin = await hass.auth.async_create_user(
        "Other Admin", group_ids=[GROUP_ID_ADMIN]
    )
    context = Context(user_id=other_admin.id)
    calls_before = len(remote_tilemark.library_calls)

    # The service action is not an authorisation bypass for a non-owner admin.
    with pytest.raises(HomeAssistantError, match="do not have permission"):
        await hass.services.async_call(
            DOMAIN, SERVICE_REFRESH, {}, blocking=True, context=context
        )
    assert len(remote_tilemark.library_calls) == calls_before

    # The Refresh button applies the same check even though HA's admin group
    # technically lets another admin control the button entity.
    with pytest.raises(HomeAssistantError, match="do not have permission"):
        await hass.services.async_call(
            "button",
            "press",
            {"entity_id": _entity_id_for(hass, entry, "refresh")},
            blocking=True,
            context=context,
        )
    assert len(remote_tilemark.library_calls) == calls_before

    # Owner and automation/internal calls still work.
    await hass.services.async_call(DOMAIN, SERVICE_REFRESH, {}, blocking=True)
    assert len(remote_tilemark.library_calls) == calls_before + 1


async def test_coordinator_polls_without_entities(
    hass: HomeAssistant,
    remote_tilemark: RemoteTileMark,
    hass_admin_user: Any,
) -> None:
    """The no-op listener must keep the five-minute refresh alive."""
    entry = await _create_entry(hass, remote_tilemark, hass_admin_user.id)
    coordinator = hass.data[DATA_COORDINATORS][entry.entry_id]
    assert coordinator._unsub_refresh is not None

    changed = library_payload()
    changed["links"].append(
        {
            "id": 12,
            "url": "https://example.net/polled",
            "title": "Arrived by polling",
            "group_id": 1,
            "position": 3,
        }
    )
    remote_tilemark.set_library(changed)
    async_fire_time_changed(hass, dt_util.utcnow() + timedelta(minutes=5, seconds=1))
    await hass.async_block_till_done(wait_background_tasks=True)

    assert coordinator.data is not None
    assert len(coordinator.data.links) == 3
    assert coordinator.data.links[-1]["title"] == "Arrived by polling"


async def test_options_flow_changes_polling_interval(
    hass: HomeAssistant,
    remote_tilemark: RemoteTileMark,
    hass_admin_user: Any,
) -> None:
    entry = await _create_entry(hass, remote_tilemark, hass_admin_user.id)
    old_coordinator = hass.data[DATA_COORDINATORS][entry.entry_id]
    assert old_coordinator.update_interval == timedelta(minutes=5)

    result = await hass.config_entries.options.async_init(entry.entry_id)
    assert result["type"] is FlowResultType.FORM
    assert result["step_id"] == "init"
    result = await hass.config_entries.options.async_configure(
        result["flow_id"], {CONF_SCAN_INTERVAL: 17}
    )
    await hass.async_block_till_done(wait_background_tasks=True)

    assert result["type"] is FlowResultType.CREATE_ENTRY
    entry = hass.config_entries.async_get_entry(entry.entry_id)
    assert entry is not None
    assert entry.options[CONF_SCAN_INTERVAL] == 17
    assert entry.options[CONF_SIDEBAR_TITLE] == "TileMark"
    assert entry.state is ConfigEntryState.LOADED
    coordinator = hass.data[DATA_COORDINATORS][entry.entry_id]
    assert coordinator is not old_coordinator
    assert coordinator.update_interval == timedelta(minutes=17)
    # Entities are recreated against the reloaded coordinator.
    assert _state_for(hass, entry, "last_sync").state != "unavailable"


async def test_refresh_action_button_rate_limit_and_reachability_sensor(
    hass: HomeAssistant,
    remote_tilemark: RemoteTileMark,
    hass_admin_user: Any,
) -> None:
    entry = await _create_entry(
        hass, remote_tilemark, hass_admin_user.id, allow_all=True
    )
    coordinator = hass.data[DATA_COORDINATORS][entry.entry_id]
    descriptions = await service_helper.async_get_all_descriptions(hass)
    entry_field = descriptions[DOMAIN][SERVICE_REFRESH]["fields"][ATTR_ENTRY_ID]
    assert entry_field["selector"] == {"config_entry": {"integration": DOMAIN}}

    # tilemark.refresh works without entry_id when exactly one entry exists.
    remote_calls = len(remote_tilemark.library_calls)
    await hass.services.async_call(DOMAIN, SERVICE_REFRESH, {}, blocking=True)
    assert len(remote_tilemark.library_calls) == remote_calls + 1

    # The service shares the 30-second cooldown with the page and button.
    with pytest.raises(HomeAssistantError, match="Try again in"):
        await hass.services.async_call(DOMAIN, SERVICE_REFRESH, {}, blocking=True)
    assert len(remote_tilemark.library_calls) == remote_calls + 1

    # The button entity is the automatable one-click refresh action.
    coordinator._last_manual_refresh = None
    refresh_entity_id = _entity_id_for(hass, entry, "refresh")
    await hass.services.async_call(
        "button", "press", {"entity_id": refresh_entity_id}, blocking=True
    )
    assert len(remote_tilemark.library_calls) == remote_calls + 2
    with pytest.raises(HomeAssistantError, match="Try again in"):
        await hass.services.async_call(
            "button", "press", {"entity_id": refresh_entity_id}, blocking=True
        )

    # An explicit entry_id is also accepted by the refresh action.
    coordinator._last_manual_refresh = None
    await hass.services.async_call(
        DOMAIN,
        SERVICE_REFRESH,
        {ATTR_ENTRY_ID: entry.entry_id},
        blocking=True,
    )
    assert len(remote_tilemark.library_calls) == remote_calls + 3
    with pytest.raises(HomeAssistantError, match="No TileMark entry"):
        await hass.services.async_call(
            DOMAIN,
            SERVICE_REFRESH,
            {ATTR_ENTRY_ID: "not-a-real-entry"},
            blocking=True,
        )

    # A failed server check flips the connectivity sensor and marks data
    # entities unavailable, while the Refresh button stays pressable.
    coordinator.async_set_update_error(RuntimeError("simulated outage"))
    await hass.async_block_till_done()
    assert _state_for(hass, entry, "server_reachable").state == "off"
    assert _state_for(hass, entry, "links").state == "unavailable"
    assert _state_for(hass, entry, "refresh").state != "unavailable"
    assert _state_for(hass, entry, "last_sync").state != "unavailable"

    await coordinator.async_refresh()
    await hass.async_block_till_done()
    assert _state_for(hass, entry, "server_reachable").state == "on"
    assert _state_for(hass, entry, "links").state == "2"


async def test_diagnostics_never_include_the_key_or_link_contents(
    hass: HomeAssistant,
    remote_tilemark: RemoteTileMark,
    hass_admin_user: Any,
) -> None:
    entry = await _create_entry(hass, remote_tilemark, hass_admin_user.id)
    diagnostics = await async_get_config_entry_diagnostics(hass, entry)
    serialized = json.dumps(diagnostics)

    assert KEY not in serialized
    assert "Soup" not in serialized
    assert "https://example.com/recipe" not in serialized
    assert remote_tilemark.base_url not in serialized
    assert "TileMark – Ada" not in serialized
    assert "base_url" not in diagnostics["entry"]
    assert "title" not in diagnostics["entry"]
    assert "Ada" not in serialized
    assert diagnostics["entry"]["sync_key_present"] is True
    assert diagnostics["entry"]["owner_recorded"] is True
    assert diagnostics["entry"]["scan_interval_minutes"] == 5
    assert diagnostics["coordinator"]["loaded"] is True
    assert diagnostics["coordinator"]["last_update_success"] is True
    assert diagnostics["coordinator"]["link_count"] == 2
    assert diagnostics["coordinator"]["broken_link_count"] == 0
    assert diagnostics["coordinator"]["group_count"] == 2
    assert diagnostics["coordinator"]["picture_count"] == 1
    assert diagnostics["coordinator"]["last_success_time"] is not None
    assert diagnostics["coordinator"]["manual_refresh_cooldown_seconds"] == 30


async def test_allow_all_users_and_reconfigure(
    hass: HomeAssistant,
    remote_tilemark: RemoteTileMark,
    hass_admin_user: Any,
    hass_client: Any,
    hass_read_only_access_token: str,
) -> None:
    entry = await _create_entry(hass, remote_tilemark, hass_admin_user.id)
    read_only_client = await hass_client(hass_read_only_access_token)

    denied = await read_only_client.get(f"/api/tilemark/state/{entry.entry_id}")
    assert denied.status == 403

    flow = await hass.config_entries.flow.async_init(
        DOMAIN,
        context={
            "source": config_entries.SOURCE_RECONFIGURE,
            "entry_id": entry.entry_id,
            "user_id": hass_admin_user.id,
        },
    )
    assert flow["type"] is FlowResultType.FORM
    result = await hass.config_entries.flow.async_configure(
        flow["flow_id"],
        {
            CONF_BASE_URL: remote_tilemark.base_url,
            CONF_API_KEY: KEY,
            CONF_ALLOW_ALL_USERS: True,
        },
    )
    await hass.async_block_till_done()
    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == "reconfigure_successful"

    entries = hass.config_entries.async_entries(DOMAIN)
    assert len(entries) == 1
    entry = entries[0]
    assert entry.state is ConfigEntryState.LOADED
    assert entry.data[CONF_ALLOW_ALL_USERS] is True
    assert panel_url_path(entry.entry_id) in hass.data[frontend.DATA_PANELS]

    # Sharing the page with all HA users is also what opts the library-count
    # entities in, because HA entity states are visible to all HA users by
    # default. The counts are regular sensors, not diagnostics.
    assert _state_for(hass, entry, "links").state == "2"
    assert (
        _state_for(hass, entry, "links").attributes["friendly_name"] == "TileMark Links"
    )
    assert _state_for(hass, entry, "broken_links").state == "0"
    assert _entity_entry_for(hass, entry, "links").entity_category is None

    allowed = await read_only_client.get(f"/api/tilemark/state/{entry.entry_id}")
    assert allowed.status == 200
    allowed_picture = await read_only_client.get(
        f"/api/tilemark/picture/{entry.entry_id}/10-123-abc.webp"
    )
    assert allowed_picture.status == 200
    shared_admin = await hass.auth.async_create_user(
        "Shared Admin", group_ids=[GROUP_ID_ADMIN]
    )
    calls_before = len(remote_tilemark.library_calls)
    await hass.services.async_call(
        DOMAIN,
        SERVICE_REFRESH,
        {ATTR_ENTRY_ID: entry.entry_id},
        blocking=True,
        context=Context(user_id=shared_admin.id),
    )
    assert len(remote_tilemark.library_calls) == calls_before + 1

    # Turning sharing off again removes access and stops exposing library
    # counts as entities.
    flow = await hass.config_entries.flow.async_init(
        DOMAIN,
        context={
            "source": config_entries.SOURCE_RECONFIGURE,
            "entry_id": entry.entry_id,
            "user_id": hass_admin_user.id,
        },
    )
    result = await hass.config_entries.flow.async_configure(
        flow["flow_id"],
        {
            CONF_BASE_URL: remote_tilemark.base_url,
            CONF_API_KEY: KEY,
            CONF_ALLOW_ALL_USERS: False,
        },
    )
    await hass.async_block_till_done()
    assert result["reason"] == "reconfigure_successful"
    entry = hass.config_entries.async_entries(DOMAIN)[0]
    assert entry.state is ConfigEntryState.LOADED
    denied_again = await read_only_client.get(f"/api/tilemark/state/{entry.entry_id}")
    assert denied_again.status == 403
    links_entity = _entity_entry_for(hass, entry, "links")
    if links_entity is not None:
        links_state = hass.states.get(links_entity.entity_id)
        assert links_state is None or links_state.state == "unavailable"


async def test_reauth_replaces_a_rejected_key(
    hass: HomeAssistant,
    remote_tilemark: RemoteTileMark,
    hass_admin_user: Any,
    hass_client: Any,
) -> None:
    entry = await _create_entry(hass, remote_tilemark, hass_admin_user.id)
    remote_tilemark.expected_key = NEW_KEY

    entry.async_start_reauth(hass)
    await hass.async_block_till_done()
    flows = [
        flow
        for flow in hass.config_entries.flow.async_progress_by_handler(DOMAIN)
        if flow["context"].get("entry_id") == entry.entry_id
        and flow["context"].get("source") == config_entries.SOURCE_REAUTH
    ]
    assert len(flows) == 1
    result = await hass.config_entries.flow.async_configure(
        flows[0]["flow_id"], {CONF_API_KEY: NEW_KEY}
    )
    await hass.async_block_till_done()
    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == "reauth_successful"

    entry = hass.config_entries.async_entries(DOMAIN)[0]
    assert entry.state is ConfigEntryState.LOADED
    assert entry.data[CONF_API_KEY] == NEW_KEY
    coordinator = hass.data[DATA_COORDINATORS][entry.entry_id]
    assert coordinator.data is not None

    client = await hass_client()
    state = await client.get(f"/api/tilemark/state/{entry.entry_id}")
    assert state.status == 200
    assert remote_tilemark.library_calls[-1]["authorization"] == f"Bearer {NEW_KEY}"


async def test_rejected_key_shows_invalid_auth_and_duplicate_aborts(
    hass: HomeAssistant,
    remote_tilemark: RemoteTileMark,
    hass_admin_user: Any,
) -> None:
    remote_tilemark.expected_key = "tmsync_something-else"
    flow = await hass.config_entries.flow.async_init(
        DOMAIN,
        context={"source": config_entries.SOURCE_USER, "user_id": hass_admin_user.id},
    )
    bad = await hass.config_entries.flow.async_configure(
        flow["flow_id"],
        {CONF_BASE_URL: remote_tilemark.base_url, CONF_API_KEY: KEY},
    )
    assert bad["type"] is FlowResultType.FORM
    assert bad["errors"] == {"base": "invalid_auth"}
    assert hass.config_entries.async_entries(DOMAIN) == []

    remote_tilemark.expected_key = KEY
    created = await hass.config_entries.flow.async_configure(
        flow["flow_id"],
        {CONF_BASE_URL: remote_tilemark.base_url, CONF_API_KEY: KEY},
    )
    await hass.async_block_till_done()
    assert created["type"] is FlowResultType.CREATE_ENTRY

    duplicate_flow = await hass.config_entries.flow.async_init(
        DOMAIN,
        context={"source": config_entries.SOURCE_USER, "user_id": hass_admin_user.id},
    )
    duplicate = await hass.config_entries.flow.async_configure(
        duplicate_flow["flow_id"],
        {CONF_BASE_URL: remote_tilemark.base_url, CONF_API_KEY: KEY},
    )
    assert duplicate["type"] is FlowResultType.ABORT
    assert duplicate["reason"] == "already_configured"
    assert len(hass.config_entries.async_entries(DOMAIN)) == 1


async def test_unload_removes_the_sidebar_page(
    hass: HomeAssistant,
    remote_tilemark: RemoteTileMark,
    hass_admin_user: Any,
) -> None:
    entry = await _create_entry(hass, remote_tilemark, hass_admin_user.id)
    path = panel_url_path(entry.entry_id)
    assert path in hass.data[frontend.DATA_PANELS]
    assert entry.entry_id in hass.data[DATA_COORDINATORS]

    await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()
    assert entry.state is ConfigEntryState.NOT_LOADED
    assert path not in hass.data[frontend.DATA_PANELS]
    assert entry.entry_id not in hass.data[DATA_COORDINATORS]


async def test_turning_sharing_off_removes_link_count_sensors(
    hass: HomeAssistant,
    remote_tilemark: RemoteTileMark,
    hass_admin_user: Any,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    entry = await _create_entry(
        hass, remote_tilemark, hass_admin_user.id, allow_all=True
    )
    assert _entity_entry_for(hass, entry, "links") is not None
    assert _entity_entry_for(hass, entry, "broken_links") is not None
    links_entity_id = _entity_id_for(hass, entry, "links")
    broken_links_entity_id = _entity_id_for(hass, entry, "broken_links")

    class FakeRecorder:
        """Capture the statistics cleanup requested from the recorder."""

        def __init__(self) -> None:
            self.cleared: list[list[str]] = []

        def async_clear_statistics(self, statistic_ids: list[str]) -> None:
            self.cleared.append(list(statistic_ids))

    recorder = FakeRecorder()
    monkeypatch.setitem(hass.data, DATA_INSTANCE, recorder)

    hass.config_entries.async_update_entry(
        entry, data={**entry.data, CONF_ALLOW_ALL_USERS: False}
    )
    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()

    # No orphaned "no longer provided" library sensors stay behind.
    assert _entity_entry_for(hass, entry, "links") is None
    assert _entity_entry_for(hass, entry, "broken_links") is None
    assert _entity_entry_for(hass, entry, "last_sync") is not None
    assert recorder.cleared == [[links_entity_id, broken_links_entity_id]]


async def test_options_flow_sets_the_sidebar_name(
    hass: HomeAssistant,
    remote_tilemark: RemoteTileMark,
    hass_admin_user: Any,
) -> None:
    entry = await _create_entry(hass, remote_tilemark, hass_admin_user.id)
    panels = hass.data[frontend.DATA_PANELS]
    panel_path = panel_url_path(entry.entry_id)
    assert panels[panel_path].sidebar_title == "TileMark"
    # A title set through Home Assistant's Edit sidebar dialog is stored
    # separately and would otherwise override the panel's title forever.
    panels_config = hass.data[frontend.DATA_PANELS_CONFIG]
    panels_config[panel_path] = {
        "title": "Old manual sidebar title",
        "show_in_sidebar": True,
    }

    # Too long: the form comes back with an error and nothing is saved.
    result = await hass.config_entries.options.async_init(entry.entry_id)
    result = await hass.config_entries.options.async_configure(
        result["flow_id"], {CONF_SIDEBAR_TITLE: "x" * 51, CONF_SCAN_INTERVAL: 5}
    )
    assert result["type"] is FlowResultType.FORM
    assert result["errors"] == {CONF_SIDEBAR_TITLE: "sidebar_title_too_long"}
    assert panels_config[panel_path]["title"] == "Old manual sidebar title"

    # A built-in Home Assistant panel name would be translated to its label.
    result = await hass.config_entries.options.async_configure(
        result["flow_id"], {CONF_SIDEBAR_TITLE: "home", CONF_SCAN_INTERVAL: 5}
    )
    assert result["type"] is FlowResultType.FORM
    assert result["errors"] == {CONF_SIDEBAR_TITLE: "sidebar_title_reserved"}
    assert panels_config[panel_path]["title"] == "Old manual sidebar title"

    # Extra spaces are tidied and the page is renamed after the reload.
    result = await hass.config_entries.options.async_configure(
        result["flow_id"],
        {CONF_SIDEBAR_TITLE: "  TileMark   Apps ", CONF_SCAN_INTERVAL: 5},
    )
    await hass.async_block_till_done(wait_background_tasks=True)
    assert result["type"] is FlowResultType.CREATE_ENTRY
    assert entry.options[CONF_SIDEBAR_TITLE] == "TileMark Apps"
    panels = hass.data[frontend.DATA_PANELS]
    assert panels[panel_path].sidebar_title == "TileMark Apps"
    # Saving the Sidebar name clears only the old title override; other
    # customisations made in the same dialog stay in place.
    assert panels_config[panel_path] == {"show_in_sidebar": True}
    # The entry's own title (integrations page) is unchanged.
    assert entry.title == "TileMark – Ada"

    # Changing only the interval must not discard a title chosen manually in
    # Home Assistant's own Edit sidebar dialog.
    panels_config[panel_path] = {
        "title": "Manual title chosen after TileMark options",
        "show_in_sidebar": True,
    }
    result = await hass.config_entries.options.async_init(entry.entry_id)
    result = await hass.config_entries.options.async_configure(
        result["flow_id"], {CONF_SIDEBAR_TITLE: "TileMark Apps", CONF_SCAN_INTERVAL: 7}
    )
    await hass.async_block_till_done(wait_background_tasks=True)
    assert result["type"] is FlowResultType.CREATE_ENTRY
    assert entry.options[CONF_SCAN_INTERVAL] == 7
    assert (
        panels_config[panel_path]["title"]
        == "Manual title chosen after TileMark options"
    )

    # An empty name goes back to the default.
    result = await hass.config_entries.options.async_init(entry.entry_id)
    result = await hass.config_entries.options.async_configure(
        result["flow_id"], {CONF_SIDEBAR_TITLE: "   ", CONF_SCAN_INTERVAL: 5}
    )
    await hass.async_block_till_done(wait_background_tasks=True)
    panels = hass.data[frontend.DATA_PANELS]
    assert panels[panel_path].sidebar_title == "TileMark"
    # The title is now changed, so a manual override is cleared; the unrelated
    # visibility override is still kept.
    assert panels_config[panel_path] == {"show_in_sidebar": True}


async def test_options_flow_survives_missing_frontend_internals(
    hass: HomeAssistant,
    remote_tilemark: RemoteTileMark,
    hass_admin_user: Any,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The best-effort title override cleanup must never break Configure."""
    from types import SimpleNamespace

    from custom_components.tilemark import config_flow as config_flow_module

    entry = await _create_entry(hass, remote_tilemark, hass_admin_user.id)
    panel_path = panel_url_path(entry.entry_id)
    panels_config = hass.data[frontend.DATA_PANELS_CONFIG]
    panels_config[panel_path] = {"title": "Manual title", "show_in_sidebar": True}

    # Simulate a future Home Assistant where the private frontend attributes
    # used by the optional cleanup have been renamed or removed.
    monkeypatch.setattr(config_flow_module, "frontend", SimpleNamespace())
    monkeypatch.setattr(config_flow_module, "ha_const", SimpleNamespace())

    result = await hass.config_entries.options.async_init(entry.entry_id)
    result = await hass.config_entries.options.async_configure(
        result["flow_id"], {CONF_SIDEBAR_TITLE: "TileMark Safe", CONF_SCAN_INTERVAL: 5}
    )
    await hass.async_block_till_done(wait_background_tasks=True)

    assert result["type"] is FlowResultType.CREATE_ENTRY
    assert entry.options[CONF_SIDEBAR_TITLE] == "TileMark Safe"
    assert panels_config[panel_path]["title"] == "Manual title"


async def test_a_refusal_by_a_proxy_is_retried_and_never_asks_for_a_key(
    hass: HomeAssistant,
    remote_tilemark: RemoteTileMark,
    hass_admin_user: Any,
    hass_client: Any,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    entry = await _create_entry(hass, remote_tilemark, hass_admin_user.id)
    coordinator = hass.data[DATA_COORDINATORS][entry.entry_id]
    client = await hass_client()

    with monkeypatch.context() as blocked:
        blocked.setattr(
            _Handler,
            "do_GET",
            lambda self: self._send(403, b"<html>Forbidden</html>", "text/html"),
        )
        async_fire_time_changed(
            hass, dt_util.utcnow() + timedelta(minutes=5, seconds=1)
        )
        await hass.async_block_till_done(wait_background_tasks=True)
        picture = await client.get(
            f"/api/tilemark/picture/{entry.entry_id}/10-123-abc.webp"
        )
        assert picture.status == 502
        flow = await hass.config_entries.flow.async_init(
            DOMAIN, context={"source": config_entries.SOURCE_USER}
        )
        result = await hass.config_entries.flow.async_configure(
            flow["flow_id"],
            {CONF_BASE_URL: remote_tilemark.base_url, CONF_API_KEY: KEY},
        )
        assert result["errors"] == {"base": "blocked"}
        hass.config_entries.flow.async_abort(flow["flow_id"])
    assert coordinator.last_update_success is False
    assert hass.config_entries.flow.async_progress_by_handler(DOMAIN) == []

    async_fire_time_changed(hass, dt_util.utcnow() + timedelta(minutes=11))
    await hass.async_block_till_done(wait_background_tasks=True)
    assert coordinator.last_update_success is True


async def test_a_renamed_tilemark_user_stays_the_same_account(
    hass: HomeAssistant, remote_tilemark: RemoteTileMark, hass_admin_user: Any
) -> None:
    entry = await _create_entry(hass, remote_tilemark, hass_admin_user.id)
    coordinator = hass.data[DATA_COORDINATORS][entry.entry_id]
    remote_tilemark.set_library({**library_payload(), "username": "Grace"})
    await coordinator.async_refresh()
    await hass.async_block_till_done()
    assert entry.unique_id == "0123456789abcdef:grace"
    assert entry.title == "TileMark – Grace"

    # A title chosen in Home Assistant stays.
    hass.config_entries.async_update_entry(entry, title="Ours")
    remote_tilemark.set_library({**library_payload(), "username": "Ada"})
    await coordinator.async_refresh()
    assert (entry.unique_id, entry.title) == ("0123456789abcdef:ada", "Ours")


@pytest.mark.parametrize(
    ("change", "reason"),
    [
        ({"install": "fedcba9876543210"}, "reauth_successful"),
        ({"username": "Grace"}, "wrong_account"),
    ],
)
async def test_reauth_after_a_server_reset(
    hass: HomeAssistant,
    remote_tilemark: RemoteTileMark,
    hass_admin_user: Any,
    change: dict[str, str],
    reason: str,
) -> None:
    entry = await _create_entry(hass, remote_tilemark, hass_admin_user.id)
    remote_tilemark.set_library({**library_payload(), **change})
    remote_tilemark.expected_key = NEW_KEY
    await hass.data[DATA_COORDINATORS][entry.entry_id].async_refresh()
    await hass.async_block_till_done()
    (flow,) = hass.config_entries.flow.async_progress_by_handler(DOMAIN)
    result = await hass.config_entries.flow.async_configure(
        flow["flow_id"], {CONF_API_KEY: NEW_KEY}
    )
    await hass.async_block_till_done()
    assert result["reason"] == reason
    if reason == "reauth_successful":
        assert entry.unique_id == "fedcba9876543210:ada"
        assert entry.state is ConfigEntryState.LOADED


async def test_reconfigure_keeps_the_key_and_takes_over_from_a_deleted_owner(
    hass: HomeAssistant,
    remote_tilemark: RemoteTileMark,
    hass_admin_user: Any,
    hass_client: Any,
) -> None:
    owner = await hass.auth.async_create_user("Owner", group_ids=[GROUP_ID_ADMIN])
    entry = await _create_entry(hass, remote_tilemark, owner.id)
    hass.config_entries.async_update_entry(
        entry, data={**entry.data, CONF_OWNER_USER_ID: owner.id}
    )
    client = await hass_client()

    async def reconfigure() -> None:
        response = await client.post(
            "/api/config/config_entries/flow",
            json={"handler": DOMAIN, "entry_id": entry.entry_id},
        )
        flow = await response.json()
        response = await client.post(
            f"/api/config/config_entries/flow/{flow['flow_id']}",
            json={
                CONF_BASE_URL: remote_tilemark.base_url,
                CONF_ALLOW_ALL_USERS: False,
            },
        )
        assert (await response.json())["reason"] == "reconfigure_successful"
        await hass.async_block_till_done()

    await reconfigure()
    assert entry.data[CONF_API_KEY] == KEY
    assert entry.data[CONF_OWNER_USER_ID] == owner.id  # not while the owner exists

    await hass.auth.async_remove_user(owner)
    await reconfigure()
    assert entry.data[CONF_OWNER_USER_ID] == hass_admin_user.id
    page = await client.get(f"/api/tilemark/state/{entry.entry_id}")
    assert page.status == 200


async def test_home_assistant_keeps_the_settings_of_the_page_for_each_user(
    hass: HomeAssistant,
    remote_tilemark: RemoteTileMark,
    hass_admin_user: Any,
    hass_ws_client: Any,
    hass_read_only_access_token: str,
) -> None:
    """The page relies on these two commands of Home Assistant's frontend."""
    await _create_entry(hass, remote_tilemark, hass_admin_user.id)
    phone = await hass_ws_client(hass)
    computer = await hass_ws_client(hass)
    other = await hass_ws_client(hass, hass_read_only_access_token)

    async def subscribe(client: Any) -> Any:
        await client.send_json_auto_id(
            {"type": "frontend/subscribe_user_data", "key": "tilemark_settings"}
        )
        messages = [await client.receive_json(), await client.receive_json()]
        return next(m["event"]["value"] for m in messages if m["type"] == "event")

    assert await subscribe(computer) is None
    settings = {"style": "workshop", "compact": True}
    await phone.send_json_auto_id(
        {
            "type": "frontend/set_user_data",
            "key": "tilemark_settings",
            "value": settings,
        }
    )
    assert (await phone.receive_json())["success"]
    assert (await computer.receive_json())["event"]["value"] == settings
    assert await subscribe(other) is None
