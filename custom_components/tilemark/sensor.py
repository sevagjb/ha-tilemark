"""Sensors for a TileMark account."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime

from homeassistant.components.sensor import (
    SensorDeviceClass,
    SensorEntity,
    SensorEntityDescription,
    SensorStateClass,
)
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import EntityCategory, Platform
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback
from homeassistant.helpers.recorder import DATA_INSTANCE

from .const import CONF_ALLOW_ALL_USERS, DATA_COORDINATORS, DOMAIN
from .coordinator import TileMarkCoordinator, TileMarkStatusCoordinator
from .entity import TileMarkEntity
from .model import ServerStatus
from .server_status import TileMarkStatusEntity, async_setup_status_entities


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Create the TileMark sync sensor and, when shared, link-count sensors.

    Home Assistant entities are visible to every HA user unless an admin has
    set up custom entity permissions. Link counts are library data, so they
    are only exposed as entities when this entry already shares the library
    with all Home Assistant users. A private library keeps only the generic
    last-check sensor (and the diagnostic connectivity/refresh entities).

    The sensors about the whole server do not depend on that choice: a
    TileMark admin allowed them by making a sync key for that purpose.
    """
    coordinator: TileMarkCoordinator = hass.data[DATA_COORDINATORS][entry.entry_id]
    entities: list[SensorEntity] = [TileMarkLastSyncSensor(coordinator, entry)]
    if entry.data.get(CONF_ALLOW_ALL_USERS, False):
        entities.extend(
            [
                TileMarkLinkCountSensor(coordinator, entry),
                TileMarkBrokenLinkCountSensor(coordinator, entry),
            ]
        )
    else:
        _async_remove_library_sensors(hass, entry)
    async_add_entities(entities)

    def _build(
        status_coordinator: TileMarkStatusCoordinator, status: ServerStatus
    ) -> list[TileMarkStatusEntity]:
        return [
            TileMarkStatusSensor(status_coordinator, entry, description)
            for description in _status_descriptions(status)
        ]

    async_setup_status_entities(
        hass, entry, Platform.SENSOR, async_add_entities, _build
    )


# Unique-ID suffixes of the sensors that expose library data.
LIBRARY_SENSOR_KEYS = ("links", "broken_links")


def _async_remove_library_sensors(hass: HomeAssistant, entry: ConfigEntry) -> None:
    """Delete link-count sensors and statistics left from a shared library.

    Without this, turning "Allow all users" off would leave them in the entity
    registry as "no longer provided", still listed for every Home Assistant
    user. Their long-term statistics must be cleared separately: removing an
    entity registry entry does not erase Home Assistant's recorder tables.
    Raw state history is left to the recorder's normal purge policy.
    """
    registry = er.async_get(hass)
    removed_entity_ids: list[str] = []
    for key in LIBRARY_SENSOR_KEYS:
        entity_id = registry.async_get_entity_id(
            "sensor", DOMAIN, f"{entry.entry_id}_{key}"
        )
        if entity_id is not None:
            removed_entity_ids.append(entity_id)
            registry.async_remove(entity_id)
    if removed_entity_ids and (recorder := hass.data.get(DATA_INSTANCE)) is not None:
        recorder.async_clear_statistics(removed_entity_ids)


class TileMarkLinkCountSensor(TileMarkEntity, SensorEntity):
    """Number of links in this TileMark account's own library."""

    _attr_translation_key = "links"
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

    _attr_translation_key = "broken_links"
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

    _attr_translation_key = "last_sync"
    _attr_icon = "mdi:clock-check-outline"
    _attr_device_class = SensorDeviceClass.TIMESTAMP
    _attr_entity_category = EntityCategory.DIAGNOSTIC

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


@dataclass(frozen=True, kw_only=True)
class StatusSensorDescription(SensorEntityDescription):
    """A sensor about the whole server and where its value comes from."""

    value_fn: Callable[[ServerStatus], int | str | datetime | None]


SERVER_SENSORS: tuple[StatusSensorDescription, ...] = (
    StatusSensorDescription(
        key="links",
        translation_key="server_links",
        icon="mdi:bookmark-multiple",
        native_unit_of_measurement="links",
        state_class=SensorStateClass.MEASUREMENT,
        value_fn=lambda status: status.links,
    ),
    StatusSensorDescription(
        key="broken",
        translation_key="server_broken_links",
        icon="mdi:link-off",
        native_unit_of_measurement="links",
        state_class=SensorStateClass.MEASUREMENT,
        value_fn=lambda status: status.broken,
    ),
    StatusSensorDescription(
        key="last_check",
        translation_key="last_link_check",
        icon="mdi:calendar-check",
        device_class=SensorDeviceClass.TIMESTAMP,
        value_fn=lambda status: status.last_check,
    ),
)

BACKUP_SENSOR = StatusSensorDescription(
    key="last_backup",
    translation_key="last_backup",
    icon="mdi:backup-restore",
    device_class=SensorDeviceClass.TIMESTAMP,
    value_fn=lambda status: status.backup.last if status.backup else None,
)

FOLLOWING_SENSORS: tuple[StatusSensorDescription, ...] = (
    StatusSensorDescription(
        key="follows",
        translation_key="follows",
        icon="mdi:server-network",
        value_fn=lambda status: status.following.address if status.following else None,
    ),
    StatusSensorDescription(
        key="main_server_last_sync",
        translation_key="main_server_last_sync",
        icon="mdi:sync",
        device_class=SensorDeviceClass.TIMESTAMP,
        value_fn=lambda status: (
            status.following.last_sync if status.following else None
        ),
    ),
)


def _cloud_description(cloud_id: str, name: str) -> StatusSensorDescription:
    """Describe the last upload to one cloud storage."""

    def _last_upload(status: ServerStatus) -> datetime | None:
        cloud = status.cloud(cloud_id)
        return cloud.last_upload if cloud else None

    return StatusSensorDescription(
        key=f"cloud_{cloud_id}_last_upload",
        translation_key="cloud_last_upload",
        translation_placeholders={"cloud": name},
        icon="mdi:cloud-upload",
        device_class=SensorDeviceClass.TIMESTAMP,
        value_fn=_last_upload,
    )


def _status_descriptions(status: ServerStatus) -> list[StatusSensorDescription]:
    """Return the sensors for what this server uses."""
    descriptions = [*SERVER_SENSORS]
    if status.backup is not None:
        descriptions.append(BACKUP_SENSOR)
    if status.following is not None:
        descriptions.extend(FOLLOWING_SENSORS)
    descriptions.extend(
        _cloud_description(cloud.id, cloud.name) for cloud in status.clouds
    )
    return descriptions


class TileMarkStatusSensor(TileMarkStatusEntity, SensorEntity):
    """A count, time or address that TileMark reports about its server."""

    entity_description: StatusSensorDescription

    def __init__(
        self,
        coordinator: TileMarkStatusCoordinator,
        entry: ConfigEntry,
        description: StatusSensorDescription,
    ) -> None:
        super().__init__(coordinator, entry, description.key)
        self.entity_description = description

    @property
    def native_value(self) -> int | str | datetime | None:
        """Return the value from the latest server status."""
        status = self.coordinator.data
        return self.entity_description.value_fn(status) if status else None
