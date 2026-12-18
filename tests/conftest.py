"""Shared pytest configuration for the TileMark tests."""

from __future__ import annotations

import pytest


@pytest.fixture(autouse=True)
def allow_local_sockets(socket_enabled: None) -> None:
    """Let Home Assistant's test event loop and the local fake server work.

    Home Assistant's pytest plugin installs socket blocking. Its own ``hass``
    fixture explicitly enables sockets; synchronous unit tests also get a
    runner from pytest-asyncio, so enable them for the whole suite.
    """
