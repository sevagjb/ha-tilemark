"""Shared entity helpers for the TileMark integration."""

from __future__ import annotations

from homeassistant.config_entries import ConfigEntry
from homeassistant.helpers.device_registry import DeviceEntryType, DeviceInfo
from homeassistant.helpers.update_coordinator import CoordinatorEntity

from .const import DOMAIN, NAME
from .coordinator import TileMarkCoordinator


def device_info_for_entry(entry: ConfigEntry) -> DeviceInfo:
    """Return the TileMark account device shared by all its entities."""
    return DeviceInfo(
        identifiers={(DOMAIN, entry.entry_id)},
        manufacturer=NAME,
        # Do not repeat the TileMark username or server address in a device
        # name: Home Assistant entities can be visible to other HA users even
        # when the sidebar page itself is private.
        name=NAME,
        model="TileMark sync account",
        entry_type=DeviceEntryType.SERVICE,
    )


class TileMarkEntity(CoordinatorEntity[TileMarkCoordinator]):
    """Base class for entities belonging to one TileMark config entry."""

    _attr_has_entity_name = True

    def __init__(self, coordinator: TileMarkCoordinator, entry: ConfigEntry) -> None:
        super().__init__(coordinator)
        self._entry = entry

    @property
    def device_info(self) -> DeviceInfo:
        """Return the device this entity belongs to."""
        return device_info_for_entry(self._entry)
