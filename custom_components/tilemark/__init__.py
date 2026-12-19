"""Read-only TileMark page for Home Assistant."""

from __future__ import annotations

from homeassistant.components import frontend, panel_custom
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.typing import ConfigType

from .api import TileMarkClient
from .const import (
    CONF_API_KEY,
    CONF_BASE_URL,
    DATA_COORDINATORS,
    DOMAIN,
    NAME,
    PANEL_ASSET_PATH,
    PANEL_ELEMENT,
    PANEL_ICON,
    panel_url_path,
)
from .coordinator import TileMarkCoordinator
from .http import (
    PANEL_JS_PATH,
    TileMarkPanelAssetView,
    TileMarkPictureView,
    TileMarkRefreshView,
    TileMarkStateView,
)

# This integration is configured only through config entries. Declaring the
# empty schema removes the "async_setup without CONFIG_SCHEMA" hassfest warning.
CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """Register HTTP views shared by all TileMark config entries."""
    # Reading a file from disk in the event loop triggers Home Assistant's
    # blocking-call warning. Load the static module in the executor instead.
    panel_body = await hass.async_add_executor_job(PANEL_JS_PATH.read_bytes)
    hass.http.register_view(TileMarkPanelAssetView(panel_body))
    hass.http.register_view(TileMarkStateView())
    hass.http.register_view(TileMarkRefreshView())
    hass.http.register_view(TileMarkPictureView())
    return True


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Fetch the library and add its read-only sidebar page."""
    client = TileMarkClient(
        async_get_clientsession(hass),
        entry.data[CONF_BASE_URL],
        entry.data[CONF_API_KEY],
    )
    coordinator = TileMarkCoordinator(hass, entry, client)
    await coordinator.async_config_entry_first_refresh()

    hass.data.setdefault(DATA_COORDINATORS, {})[entry.entry_id] = coordinator

    # DataUpdateCoordinator only schedules its interval while at least one
    # listener exists. This integration has no entities, so register a no-op
    # listener to keep the five-minute polling alive. Its unsubscriber is
    # called automatically when the config entry unloads.
    entry.async_on_unload(coordinator.async_add_listener(lambda: None))

    url_path = panel_url_path(entry.entry_id)
    if frontend.async_panel_exists(hass, url_path):
        frontend.async_remove_panel(hass, url_path, warn_if_unknown=False)

    assert coordinator.data is not None
    await panel_custom.async_register_panel(
        hass,
        frontend_url_path=url_path,
        webcomponent_name=PANEL_ELEMENT,
        sidebar_title=f"{NAME} – {coordinator.data.username}",
        sidebar_icon=PANEL_ICON,
        module_url=PANEL_ASSET_PATH,
        embed_iframe=False,
        trust_external=False,
        require_admin=False,
        config={"entry_id": entry.entry_id},
    )
    return True


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Remove the sidebar page; the coordinator shuts itself down on unload."""
    frontend.async_remove_panel(
        hass, panel_url_path(entry.entry_id), warn_if_unknown=False
    )
    coordinators = hass.data.get(DATA_COORDINATORS, {})
    coordinators.pop(entry.entry_id, None)
    return True
