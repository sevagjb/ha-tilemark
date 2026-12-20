"""Connectivity sensor for a TileMark account."""

from __future__ import annotations

from homeassistant.components.binary_sensor import (
    BinarySensorDeviceClass,
    BinarySensorEntity,
)
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import EntityCategory
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from .const import DATA_COORDINATORS
from .coordinator import TileMarkCoordinator
from .entity import TileMarkEntity


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Create the server reachability sensor."""
    coordinator: TileMarkCoordinator = hass.data[DATA_COORDINATORS][entry.entry_id]
    async_add_entities([TileMarkReachableSensor(coordinator, entry)])


class TileMarkReachableSensor(TileMarkEntity, BinarySensorEntity):
    """Whether the last request to the TileMark server succeeded."""

    _attr_translation_key = "server_reachable"
    _attr_device_class = BinarySensorDeviceClass.CONNECTIVITY
    _attr_entity_category = EntityCategory.DIAGNOSTIC

    def __init__(self, coordinator: TileMarkCoordinator, entry: ConfigEntry) -> None:
        super().__init__(coordinator, entry)
        self._attr_unique_id = f"{entry.entry_id}_server_reachable"

    @property
    def available(self) -> bool:
        """Stay available so a failed request can report 'Disconnected'."""
        return True

    @property
    def is_on(self) -> bool:
        """Return True when the last coordinator update succeeded."""
        return self.coordinator.last_update_success
