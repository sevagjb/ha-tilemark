"""Private HTTP sessions for talking to TileMark."""

from __future__ import annotations

import aiohttp
from homeassistant.core import HomeAssistant
from homeassistant.helpers.aiohttp_client import async_create_clientsession


def async_create_tilemark_session(
    hass: HomeAssistant, *, auto_cleanup: bool = True
) -> aiohttp.ClientSession:
    """Return a dedicated Home Assistant session that never stores cookies.

    The default Home Assistant web session is shared by integrations. A
    TileMark response could otherwise leave a cookie in that shared jar and
    have it sent on other requests to the same host. This dedicated session
    uses the dummy cookie jar, so Set-Cookie headers are ignored completely.
    """
    return async_create_clientsession(
        hass,
        auto_cleanup=auto_cleanup,
        cookie_jar=aiohttp.DummyCookieJar(),
    )
