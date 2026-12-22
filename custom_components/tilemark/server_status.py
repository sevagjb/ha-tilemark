"""Entities about the whole TileMark server, read through its sync API.

They exist only with a sync key that a TileMark admin made for this
integration. Which ones there are follows what the server uses: a cloud
storage or a follower that is added or removed there appears or goes here.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.device_registry import DeviceInfo
from homeassistant.helpers.entity import Entity
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback
from homeassistant.helpers.update_coordinator import CoordinatorEntity

from .const import DATA_COORDINATORS, DOMAIN
from .coordinator import TileMarkStatusCoordinator
from .entity import device_info_for_entry
from .model import ServerStatus


def _unique_id_prefix(entry: ConfigEntry) -> str:
    """Return the start of the unique ID of every server status entity."""
    return f"{entry.entry_id}_status_"


class TileMarkStatusEntity(CoordinatorEntity[TileMarkStatusCoordinator]):
    """Base class for an entity about the whole TileMark server."""

    _attr_has_entity_name = True

    def __init__(
        self, coordinator: TileMarkStatusCoordinator, entry: ConfigEntry, key: str
    ) -> None:
        super().__init__(coordinator)
        self.key = key
        self._entry = entry
        self._attr_unique_id = f"{_unique_id_prefix(entry)}{key}"

    @property
    def device_info(self) -> DeviceInfo:
        """Return the same device as the other entities of this entry."""
        return device_info_for_entry(self._entry)

    @property
    def available(self) -> bool:
        """Return whether the server still tells its status."""
        return super().available and self.coordinator.data is not None


@callback
def async_setup_status_entities(
    hass: HomeAssistant,
    entry: ConfigEntry,
    platform: str,
    async_add_entities: AddConfigEntryEntitiesCallback,
    build: Callable[
        [TileMarkStatusCoordinator, ServerStatus], Iterable[TileMarkStatusEntity]
    ],
) -> None:
    """Keep the entities of one platform equal to what the server reports.

    Entities are removed only when the server itself says that something is no
    longer there. When the status cannot be read at all they stay registered
    as unavailable, so a repaired key brings back the same entity IDs.
    """
    coordinator: TileMarkStatusCoordinator = hass.data[DATA_COORDINATORS][
        entry.entry_id
    ].server_status
    prefix = _unique_id_prefix(entry)
    added: set[str] = set()

    @callback
    def _async_update_entities() -> None:
        status = coordinator.data
        if status is None or not coordinator.last_update_success:
            return
        current = {entity.key: entity for entity in build(coordinator, status)}
        registry = er.async_get(hass)
        for item in er.async_entries_for_config_entry(registry, entry.entry_id):
            if (
                item.domain == platform
                and item.platform == DOMAIN
                and item.unique_id.startswith(prefix)
                and item.unique_id.removeprefix(prefix) not in current
            ):
                registry.async_remove(item.entity_id)
        new: list[Entity] = [
            entity for key, entity in current.items() if key not in added
        ]
        added.clear()
        added.update(current)
        if new:
            async_add_entities(new)

    _async_update_entities()
    entry.async_on_unload(coordinator.async_add_listener(_async_update_entities))


@callback
def async_track_server_version(
    hass: HomeAssistant, entry: ConfigEntry, coordinator: TileMarkStatusCoordinator
) -> None:
    """Show the TileMark version on the device page and keep it current."""

    @callback
    def _async_update_version() -> None:
        if coordinator.data is None or not coordinator.data.app_version:
            return
        registry = dr.async_get(hass)
        device = registry.async_get_device_by_identifier(
            (DOMAIN, entry.entry_id), entry.entry_id
        )
        if device is not None and device.sw_version != coordinator.data.app_version:
            registry.async_update_device(
                device.id, sw_version=coordinator.data.app_version
            )

    _async_update_version()
    entry.async_on_unload(coordinator.async_add_listener(_async_update_version))
