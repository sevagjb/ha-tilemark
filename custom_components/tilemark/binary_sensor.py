"""Connectivity and on/off sensors for a TileMark account and its server."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from homeassistant.components.binary_sensor import (
    BinarySensorDeviceClass,
    BinarySensorEntity,
    BinarySensorEntityDescription,
)
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import EntityCategory, Platform
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from .const import DATA_COORDINATORS
from .coordinator import TileMarkCoordinator, TileMarkStatusCoordinator
from .entity import TileMarkEntity
from .model import FollowerStatus, ServerStatus
from .server_status import TileMarkStatusEntity, async_setup_status_entities


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Create the reachability sensor and those the server reports."""
    coordinator: TileMarkCoordinator = hass.data[DATA_COORDINATORS][entry.entry_id]
    async_add_entities([TileMarkReachableSensor(coordinator, entry)])

    def _build(
        status_coordinator: TileMarkStatusCoordinator, status: ServerStatus
    ) -> list[TileMarkStatusEntity]:
        return [
            *(
                TileMarkStatusBinarySensor(status_coordinator, entry, description)
                for description in _status_descriptions(status)
            ),
            # The key of this integration itself is left out: Server reachable
            # already says whether that connection works.
            *(
                TileMarkFollowerSensor(status_coordinator, entry, follower)
                for follower in status.followers
                if not follower.this_key
            ),
        ]

    async_setup_status_entities(
        hass, entry, Platform.BINARY_SENSOR, async_add_entities, _build
    )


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


@dataclass(frozen=True, kw_only=True)
class StatusBinarySensorDescription(BinarySensorEntityDescription):
    """An on/off sensor about the server and where its value comes from."""

    value_fn: Callable[[ServerStatus], bool | None]


BACKUP_ENCRYPTION = StatusBinarySensorDescription(
    key="backup_encryption",
    translation_key="backup_encryption",
    icon="mdi:shield-lock",
    value_fn=lambda status: status.backup.encrypted if status.backup else None,
)

MAIN_SERVER = StatusBinarySensorDescription(
    key="main_server",
    translation_key="main_server",
    device_class=BinarySensorDeviceClass.CONNECTIVITY,
    value_fn=lambda status: status.following.connected if status.following else None,
)


def _cloud_description(cloud_id: str, name: str) -> StatusBinarySensorDescription:
    """Describe the connection to one cloud storage; its name is a brand."""

    def _connected(status: ServerStatus) -> bool | None:
        cloud = status.cloud(cloud_id)
        return cloud.connected if cloud else None

    return StatusBinarySensorDescription(
        key=f"cloud_{cloud_id}",
        name=name,
        device_class=BinarySensorDeviceClass.CONNECTIVITY,
        value_fn=_connected,
    )


def _status_descriptions(status: ServerStatus) -> list[StatusBinarySensorDescription]:
    """Return the on/off sensors for what this server uses."""
    descriptions: list[StatusBinarySensorDescription] = []
    if status.backup is not None:
        descriptions.append(BACKUP_ENCRYPTION)
    if status.following is not None:
        descriptions.append(MAIN_SERVER)
    descriptions.extend(
        _cloud_description(cloud.id, cloud.name) for cloud in status.clouds
    )
    return descriptions


class TileMarkStatusBinarySensor(TileMarkStatusEntity, BinarySensorEntity):
    """An on/off state that TileMark reports about its server."""

    entity_description: StatusBinarySensorDescription

    def __init__(
        self,
        coordinator: TileMarkStatusCoordinator,
        entry: ConfigEntry,
        description: StatusBinarySensorDescription,
    ) -> None:
        super().__init__(coordinator, entry, description.key)
        self.entity_description = description

    @property
    def is_on(self) -> bool | None:
        """Return the state from the latest server status."""
        status = self.coordinator.data
        return self.entity_description.value_fn(status) if status else None


class TileMarkFollowerSensor(TileMarkStatusEntity, BinarySensorEntity):
    """Whether what uses one of the server's sync keys still asks for changes."""

    _attr_translation_key = "follower"
    _attr_device_class = BinarySensorDeviceClass.CONNECTIVITY

    def __init__(
        self,
        coordinator: TileMarkStatusCoordinator,
        entry: ConfigEntry,
        follower: FollowerStatus,
    ) -> None:
        super().__init__(coordinator, entry, f"follower_{follower.id}")
        self._follower_id = follower.id
        self._attr_translation_placeholders = {"name": follower.name}

    @property
    def _follower(self) -> FollowerStatus | None:
        status = self.coordinator.data
        return status.follower(self._follower_id) if status else None

    @property
    def is_on(self) -> bool | None:
        """Return whether this follower is connected."""
        return follower.connected if (follower := self._follower) else None

    @property
    def extra_state_attributes(self) -> dict[str, Any] | None:
        """Return the network address it last asked from."""
        return {"address": follower.address} if (follower := self._follower) else None

    @callback
    def _handle_coordinator_update(self) -> None:
        """Take over a new name of the sync key, and write the state."""
        if (follower := self._follower) is not None:
            self._attr_translation_placeholders = {"name": follower.name}
            # Home Assistant caches the name made from these placeholders.
            self.__dict__.pop("name", None)
        super()._handle_coordinator_update()
