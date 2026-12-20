"""Coordinator that polls one TileMark account's read-only sync API."""

from __future__ import annotations

import logging
import math
from datetime import timedelta
from time import monotonic, time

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
from .const import (
    CONF_SCAN_INTERVAL,
    CONF_SIDEBAR_TITLE,
    DEFAULT_SCAN_INTERVAL_MINUTES,
    DEFAULT_SIDEBAR_TITLE,
    DOMAIN,
    MANUAL_REFRESH_COOLDOWN_SECONDS,
    MAX_SCAN_INTERVAL_MINUTES,
    MAX_SIDEBAR_TITLE_LENGTH,
    MIN_SCAN_INTERVAL_MINUTES,
    RESERVED_SIDEBAR_TITLES,
)
from .model import SyncLibrary

_LOGGER = logging.getLogger(__name__)


class SidebarTitleError(ValueError):
    """A sidebar title that cannot be applied; error_key is a form error key."""

    def __init__(self, error_key: str) -> None:
        super().__init__(error_key)
        self.error_key = error_key


def scan_interval_minutes(entry: ConfigEntry) -> int:
    """Return the configured polling interval in whole minutes."""
    value = entry.options.get(CONF_SCAN_INTERVAL, DEFAULT_SCAN_INTERVAL_MINUTES)
    if isinstance(value, bool) or not isinstance(value, int):
        return DEFAULT_SCAN_INTERVAL_MINUTES
    if not MIN_SCAN_INTERVAL_MINUTES <= value <= MAX_SCAN_INTERVAL_MINUTES:
        return DEFAULT_SCAN_INTERVAL_MINUTES
    return value


def clean_sidebar_title(value: object) -> str:
    """Return a usable sidebar name: trimmed, single-line and not too long.

    An empty or invalid value means the default name. Raises ValueError for a
    name that is longer than MAX_SIDEBAR_TITLE_LENGTH characters.
    """
    if not isinstance(value, str):
        return DEFAULT_SIDEBAR_TITLE
    title = " ".join(value.split())
    if not title:
        return DEFAULT_SIDEBAR_TITLE
    if len(title) > MAX_SIDEBAR_TITLE_LENGTH:
        raise SidebarTitleError("sidebar_title_too_long")
    if title in RESERVED_SIDEBAR_TITLES:
        raise SidebarTitleError("sidebar_title_reserved")
    return title


def sidebar_title(entry: ConfigEntry) -> str:
    """Return the sidebar name chosen in the options, or the default."""
    try:
        return clean_sidebar_title(entry.options.get(CONF_SIDEBAR_TITLE))
    except ValueError:
        return DEFAULT_SIDEBAR_TITLE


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
            update_interval=timedelta(minutes=scan_interval_minutes(entry)),
            # A 304 response returns the same library object, but the
            # last-checked timestamp and entity availability still changed.
            # Notify listeners on every successful refresh so Last sync never
            # freezes until the library itself changes.
            always_update=True,
        )
        self.client = client
        self._etag = ""
        self._last_manual_refresh: float | None = None
        # Last successful request, including an ETag 304 confirmation.
        self.last_success_time: float | None = None
        # Last time the library content actually changed. The sidebar page
        # uses this so unchanged polls do not cause needless redraws.
        self.last_changed_time: float | None = None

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

        now = time()
        if fetched.not_modified:
            if self.data is None:
                raise UpdateFailed("TileMark returned not-modified without a library.")
            self.last_success_time = now
            return self.data
        if fetched.library is None:
            raise UpdateFailed("TileMark returned an empty library unexpectedly.")
        self._etag = fetched.etag
        self.last_success_time = now
        if self.data is None or fetched.library != self.data:
            self.last_changed_time = now
        return fetched.library

    async def async_manual_refresh(self) -> int:
        """Refresh now, throttled to one manual request per cooldown period.

        Returns zero when the refresh ran, otherwise the whole seconds still
        left before another manual refresh is allowed. The timestamp is set
        before awaiting so simultaneous requests cannot both pass the check.
        """
        now = monotonic()
        if self._last_manual_refresh is not None:
            remaining = MANUAL_REFRESH_COOLDOWN_SECONDS - (
                now - self._last_manual_refresh
            )
            if remaining > 0:
                return math.ceil(remaining)
        self._last_manual_refresh = now
        await self.async_refresh()
        return 0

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
