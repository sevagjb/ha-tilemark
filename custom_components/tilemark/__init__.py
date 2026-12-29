"""Read-only TileMark page for Home Assistant."""

from __future__ import annotations

from functools import partial

import voluptuous as vol
from homeassistant.components import frontend, panel_custom
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant, ServiceCall
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.typing import ConfigType

from .access import user_may_refresh
from .api import TileMarkClient
from .const import (
    ATTR_ENTRY_ID,
    CARD_ASSET_PATH,
    CONF_API_KEY,
    CONF_BASE_URL,
    DATA_COORDINATORS,
    DOMAIN,
    ICONSET_ASSET_PATH,
    PANEL_ASSET_PATH,
    PANEL_ELEMENT,
    PANEL_ICON,
    SERVICE_REFRESH,
    panel_url_path,
)
from .coordinator import TileMarkCoordinator, scan_interval_minutes, sidebar_title
from .http import (
    ICONSET_JS_PATH,
    TileMarkCardAssetView,
    TileMarkCardView,
    TileMarkIconsetAssetView,
    TileMarkPanelAssetView,
    TileMarkPictureView,
    TileMarkRefreshView,
    TileMarkStateView,
    read_card_module,
    read_panel_module,
)
from .server_status import async_track_server_version
from .session import async_create_tilemark_session

# This integration is configured only through config entries. Declaring the
# empty schema removes the "async_setup without CONFIG_SCHEMA" hassfest warning.
CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)

PLATFORMS: tuple[Platform, ...] = (
    Platform.SENSOR,
    Platform.BINARY_SENSOR,
    Platform.BUTTON,
    Platform.EVENT,
)

REFRESH_SERVICE_SCHEMA = vol.Schema({vol.Optional(ATTR_ENTRY_ID): cv.string})


async def _async_handle_refresh(hass: HomeAssistant, call: ServiceCall) -> None:
    """Handle the tilemark.refresh action for one entry or the only entry."""
    entry_id = call.data.get(ATTR_ENTRY_ID)
    if entry_id:
        entry = hass.config_entries.async_get_entry(entry_id)
        if entry is None or entry.domain != DOMAIN:
            raise HomeAssistantError(
                translation_domain=DOMAIN,
                translation_key="entry_not_found",
                translation_placeholders={"entry_id": entry_id},
            )
    else:
        entries = hass.config_entries.async_entries(DOMAIN)
        if not entries:
            raise HomeAssistantError(
                translation_domain=DOMAIN, translation_key="no_entries"
            )
        if len(entries) > 1:
            raise HomeAssistantError(
                translation_domain=DOMAIN, translation_key="several_entries"
            )
        entry = entries[0]

    if not user_may_refresh(entry, call.context.user_id):
        raise HomeAssistantError(
            translation_domain=DOMAIN, translation_key="refresh_not_allowed"
        )

    coordinator = hass.data.get(DATA_COORDINATORS, {}).get(entry.entry_id)
    if coordinator is None:
        raise HomeAssistantError(
            translation_domain=DOMAIN, translation_key="not_loaded"
        )
    retry_after = await coordinator.async_manual_refresh()
    if retry_after:
        raise HomeAssistantError(
            translation_domain=DOMAIN,
            translation_key="refreshed_recently",
            translation_placeholders={"seconds": str(retry_after)},
        )


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """Register HTTP views and the refresh action shared by all entries."""
    # Reading a file from disk in the event loop triggers Home Assistant's
    # blocking-call warning. Load the static module in the executor instead.
    panel_body = await hass.async_add_executor_job(read_panel_module)
    hass.http.register_view(TileMarkPanelAssetView(panel_body))
    # The "tilemark:" icon set must be in the frontend before the sidebar
    # draws, so load it on every page rather than only inside the panel.
    iconset_body = await hass.async_add_executor_job(ICONSET_JS_PATH.read_bytes)
    hass.http.register_view(TileMarkIconsetAssetView(iconset_body))
    frontend.add_extra_js_url(hass, ICONSET_ASSET_PATH)
    # Also on every page: a dashboard must know the card before it draws it.
    card_body = await hass.async_add_executor_job(read_card_module)
    hass.http.register_view(TileMarkCardAssetView(card_body))
    frontend.add_extra_js_url(hass, CARD_ASSET_PATH)
    hass.http.register_view(TileMarkStateView())
    hass.http.register_view(TileMarkCardView())
    hass.http.register_view(TileMarkRefreshView())
    hass.http.register_view(TileMarkPictureView())
    hass.services.async_register(
        DOMAIN,
        SERVICE_REFRESH,
        partial(_async_handle_refresh, hass),
        schema=REFRESH_SERVICE_SCHEMA,
    )
    return True


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Fetch the library and add its read-only sidebar page."""
    client = TileMarkClient(
        async_create_tilemark_session(hass),
        entry.data[CONF_BASE_URL],
        entry.data[CONF_API_KEY],
        interval_seconds=scan_interval_minutes(entry) * 60,
    )
    coordinator = TileMarkCoordinator(hass, entry, client)
    await coordinator.async_config_entry_first_refresh()
    # Never raises: without a server status the page works as usual.
    await coordinator.server_status.async_refresh()

    hass.data.setdefault(DATA_COORDINATORS, {})[entry.entry_id] = coordinator

    # Register a no-op listener so polling starts as soon as the coordinator
    # exists and stays alive independently of the entity platforms. The
    # entities add their own listeners during the next step.
    entry.async_on_unload(coordinator.async_add_listener(lambda: None))

    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    async_track_server_version(hass, entry, coordinator.server_status)

    url_path = panel_url_path(entry.entry_id)
    if frontend.async_panel_exists(hass, url_path):
        frontend.async_remove_panel(hass, url_path, warn_if_unknown=False)

    assert coordinator.data is not None
    await panel_custom.async_register_panel(
        hass,
        frontend_url_path=url_path,
        webcomponent_name=PANEL_ELEMENT,
        sidebar_title=sidebar_title(entry),
        sidebar_icon=PANEL_ICON,
        module_url=PANEL_ASSET_PATH,
        embed_iframe=False,
        trust_external=False,
        require_admin=False,
        config={"entry_id": entry.entry_id},
    )
    return True


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Unload entities, remove the sidebar page and release the coordinator."""
    unload_ok = await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
    if not unload_ok:
        return False
    frontend.async_remove_panel(
        hass, panel_url_path(entry.entry_id), warn_if_unknown=False
    )
    coordinators = hass.data.get(DATA_COORDINATORS, {})
    coordinators.pop(entry.entry_id, None)
    return True
