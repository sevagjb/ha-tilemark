"""Event for a finished check of all links on the TileMark server."""

from __future__ import annotations

from datetime import datetime

from homeassistant.components.event import EventEntity, EventEntityDescription
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback
from homeassistant.util import dt as dt_util

from .coordinator import TileMarkStatusCoordinator
from .model import ServerStatus
from .server_status import TileMarkStatusEntity, async_setup_status_entities

EVENT_FINISHED = "finished"
ATTR_FINISHED = "finished"


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Create the link check event when the sync key can read the server status."""

    def _build(
        coordinator: TileMarkStatusCoordinator, status: ServerStatus
    ) -> list[TileMarkStatusEntity]:
        return [TileMarkLinkCheckEvent(coordinator, entry, "link_check")]

    async_setup_status_entities(hass, entry, Platform.EVENT, async_add_entities, _build)


class TileMarkLinkCheckEvent(TileMarkStatusEntity, EventEntity):
    """Fires when TileMark finished checking all links."""

    entity_description = EventEntityDescription(
        key="link_check",
        translation_key="link_check",
        icon="mdi:link-variant",
        event_types=[EVENT_FINISHED],
    )
    _last_finished: datetime | None = None

    @property
    def available(self) -> bool:
        """Stay available during an outage.

        Home Assistant's event trigger ignores a change from unavailable, so a
        check that finished during a short outage would otherwise be missed.
        """
        return self.coordinator.data is not None

    async def async_added_to_hass(self) -> None:
        """Find out which check was already reported before a restart or reload."""
        await super().async_added_to_hass()
        stored = await self.async_get_last_event_data()
        attributes = (stored.last_event_attributes if stored else None) or {}
        if isinstance(finished := attributes.get(ATTR_FINISHED), str):
            self._last_finished = dt_util.parse_datetime(finished)
        if self._last_finished is None:
            # Seen for the first time: an old check is not news.
            self._last_finished = (
                self._current_finished() or dt_util.utc_from_timestamp(0)
            )
        self._async_report_new_check()

    def _current_finished(self) -> datetime | None:
        """Return when the last check of all links finished."""
        status = self.coordinator.data
        if status is None or status.link_check is None:
            return None
        return status.link_check.finished

    @callback
    def _async_report_new_check(self) -> None:
        """Trigger the event once for a check that was not reported yet."""
        finished = self._current_finished()
        if (
            finished is None
            or self._last_finished is None
            or finished <= self._last_finished
        ):
            return
        self._last_finished = finished
        check = self.coordinator.data.link_check
        self._trigger_event(
            EVENT_FINISHED,
            {
                "checked": check.checked,
                "broken": check.broken,
                "new_broken": check.new_broken,
                ATTR_FINISHED: finished.isoformat(),
            },
        )

    @callback
    def _handle_coordinator_update(self) -> None:
        """Report a new check and write the state."""
        self._async_report_new_check()
        super()._handle_coordinator_update()
