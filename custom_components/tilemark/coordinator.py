"""Coordinator that polls one TileMark account's read-only sync API."""

from __future__ import annotations

import logging
from time import time

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ConfigEntryAuthFailed
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator, UpdateFailed

from .api import (
    TileMarkCannotConnect,
    TileMarkClient,
    TileMarkInvalidAuth,
    TileMarkInvalidResponse,
    TileMarkSyncUnavailable,
)
from .const import DOMAIN, UPDATE_INTERVAL
from .model import SyncLibrary

_LOGGER = logging.getLogger(__name__)


class TileMarkCoordinator(DataUpdateCoordinator[SyncLibrary]):
    """Hold the latest sanitized library from a single TileMark server."""

    def __init__(
        self, hass: HomeAssistant, entry: ConfigEntry, client: TileMarkClient
    ) -> None:
        super().__init__(
            hass,
            _LOGGER,
            config_entry=entry,
            name=f"{DOMAIN} ({entry.title})",
            update_interval=UPDATE_INTERVAL,
            always_update=False,
        )
        self.client = client
        self._etag = ""
        self.last_success_time: float | None = None

    async def _async_update_data(self) -> SyncLibrary:
        """Fetch changes when the ETag differs; keep the old data on failure."""
        try:
            fetched = await self.client.async_fetch_library(self._etag)
        except TileMarkInvalidAuth as err:
            raise ConfigEntryAuthFailed(
                "TileMark rejected the sync key; create a new key and reauthenticate"
            ) from err
        except (
            TileMarkCannotConnect,
            TileMarkInvalidResponse,
            TileMarkSyncUnavailable,
        ) as err:
            # Do not include the key in any log message: these exception
            # strings never contain it.
            raise UpdateFailed(str(err)) from err

        self.last_success_time = time()
        if fetched.not_modified:
            if self.data is None:
                raise UpdateFailed("TileMark returned not-modified without a library.")
            return self.data
        if fetched.library is None:
            raise UpdateFailed("TileMark returned an empty library unexpectedly.")
        self._etag = fetched.etag
        return fetched.library

    @property
    def thumbnail_names(self) -> frozenset[str]:
        """Names of pictures referenced by the current sanitized library."""
        if self.data is None:
            return frozenset()
        return frozenset(link["thumb"] for link in self.data.links if link["thumb"])

    async def async_fetch_picture(self, name: str) -> bytes:
        """Fetch a picture only if the current library references it."""
        if name not in self.thumbnail_names:
            raise TileMarkInvalidResponse("The thumbnail is not part of this library.")
        return await self.client.async_fetch_picture(name)
