"""Refresh button for a TileMark account."""

from __future__ import annotations

from homeassistant.components.button import ButtonEntity
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import EntityCategory
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from .access import user_may_refresh
from .const import DATA_COORDINATORS, DOMAIN
from .coordinator import TileMarkCoordinator
from .entity import TileMarkEntity


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Create the refresh button."""
    coordinator: TileMarkCoordinator = hass.data[DATA_COORDINATORS][entry.entry_id]
    async_add_entities([TileMarkRefreshButton(coordinator, entry)])


class TileMarkRefreshButton(TileMarkEntity, ButtonEntity):
    """Fetch the TileMark library now (throttled by the coordinator)."""

    _attr_translation_key = "refresh"
    _attr_icon = "mdi:refresh"
    _attr_entity_category = EntityCategory.DIAGNOSTIC

    def __init__(self, coordinator: TileMarkCoordinator, entry: ConfigEntry) -> None:
        super().__init__(coordinator, entry)
        self._attr_unique_id = f"{entry.entry_id}_refresh"

    @property
    def available(self) -> bool:
        """Allow pressing Refresh while the server is unreachable."""
        return True

    async def async_press(self) -> None:
        """Refresh the library unless the manual-refresh cooldown is active."""
        context = self._context
        if context is not None and not user_may_refresh(self._entry, context.user_id):
            raise HomeAssistantError(
                translation_domain=DOMAIN, translation_key="refresh_not_allowed"
            )
        remaining = await self.coordinator.async_manual_refresh()
        if remaining:
            raise HomeAssistantError(
                translation_domain=DOMAIN,
                translation_key="refreshed_recently",
                translation_placeholders={"seconds": str(remaining)},
            )
