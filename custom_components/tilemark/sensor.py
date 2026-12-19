"""Sensors for a TileMark account."""

from __future__ import annotations

from datetime import UTC, datetime

from homeassistant.components.sensor import (
    SensorDeviceClass,
    SensorEntity,
    SensorStateClass,
)
from homeassistant.config_entries import ConfigEntry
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
    """Create the TileMark count and sync sensors for a config entry."""
    coordinator: TileMarkCoordinator = hass.data[DATA_COORDINATORS][entry.entry_id]
    async_add_entities(
        [
            TileMarkLinkCountSensor(coordinator, entry),
            TileMarkBrokenLinkCountSensor(coordinator, entry),
            TileMarkLastSyncSensor(coordinator, entry),
        ]
    )


class TileMarkLinkCountSensor(TileMarkEntity, SensorEntity):
    """Number of links in this TileMark account's own library."""

    _attr_name = "Links"
    _attr_icon = "mdi:link-variant"
    _attr_state_class = SensorStateClass.MEASUREMENT

    def __init__(self, coordinator: TileMarkCoordinator, entry: ConfigEntry) -> None:
        super().__init__(coordinator, entry)
        self._attr_unique_id = f"{entry.entry_id}_links"

    @property
    def native_value(self) -> int | None:
        """Return the number of links."""
        library = self.coordinator.data
        return len(library.links) if library is not None else None


class TileMarkBrokenLinkCountSensor(TileMarkEntity, SensorEntity):
    """Number of links TileMark marked as broken."""

    _attr_name = "Broken links"
    _attr_icon = "mdi:link-off"
    _attr_state_class = SensorStateClass.MEASUREMENT

    def __init__(self, coordinator: TileMarkCoordinator, entry: ConfigEntry) -> None:
        super().__init__(coordinator, entry)
        self._attr_unique_id = f"{entry.entry_id}_broken_links"

    @property
    def native_value(self) -> int | None:
        """Return the number of links flagged as broken."""
        library = self.coordinator.data
        if library is None:
            return None
        return sum(1 for link in library.links if link["broken"])


class TileMarkLastSyncSensor(TileMarkEntity, SensorEntity):
    """When the TileMark server last answered this integration successfully."""

    _attr_name = "Last sync"
    _attr_icon = "mdi:clock-check-outline"
    _attr_device_class = SensorDeviceClass.TIMESTAMP

    def __init__(self, coordinator: TileMarkCoordinator, entry: ConfigEntry) -> None:
        super().__init__(coordinator, entry)
        self._attr_unique_id = f"{entry.entry_id}_last_sync"

    @property
    def available(self) -> bool:
        """Keep showing the last successful time while the server is down."""
        return self.coordinator.last_success_time is not None

    @property
    def native_value(self) -> datetime | None:
        """Return the last successful sync as a timezone-aware datetime."""
        timestamp = self.coordinator.last_success_time
        if timestamp is None:
            return None
        return datetime.fromtimestamp(timestamp, UTC)
