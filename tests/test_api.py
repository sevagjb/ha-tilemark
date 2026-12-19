"""Tests for the sync client using an in-memory fake aiohttp transport."""

from __future__ import annotations

import json
from typing import Any, Self

import pytest

from custom_components.tilemark.api import (
    TileMarkCannotConnect,
    TileMarkClient,
    TileMarkInvalidAuth,
    TileMarkInvalidResponse,
    TileMarkSyncUnavailable,
)

BASE = "https://links.example.com/tilemark"
KEY = "tmsync_this-is-a-test-key"


def _payload() -> dict[str, Any]:
    return {
        "format": "tilemark-sync",
        "version": 1,
        "install": "0123456789abcdef",
        "username": "Ada",
        "groups": [],
        "links": [],
    }


class _Content:
    def __init__(self, body: bytes) -> None:
        self._body = body

    async def read(self, size: int = -1) -> bytes:
        if size < 0:
            return self._body
        return self._body[:size]


class _Response:
    def __init__(
        self,
        status: int = 200,
        *,
        body: bytes = b"",
        headers: dict[str, str] | None = None,
        content_length: int | None = None,
    ) -> None:
        self.status = status
        self.headers = headers or {}
        self.content = _Content(body)
        self.content_length = content_length

    async def __aenter__(self) -> Self:
        return self

    async def __aexit__(self, *args: object) -> bool:
        return False


class _Session:
    def __init__(self, *responses: _Response) -> None:
        self._responses = list(responses)
        self.calls: list[dict[str, Any]] = []

    def get(self, url: str, **kwargs: Any) -> _Response:
        self.calls.append({"url": url, **kwargs})
        return self._responses.pop(0)


@pytest.mark.asyncio
async def test_fetch_library_sends_bearer_key_and_conditional_request() -> None:
    body = json.dumps(_payload()).encode()
    session = _Session(
        _Response(200, body=body, headers={"ETag": '"abc123"'}),
    )
    client = TileMarkClient(session, BASE + "/", KEY)  # type: ignore[arg-type]

    fetched = await client.async_fetch_library('"old"')

    assert fetched.not_modified is False
    assert fetched.etag == '"abc123"'
    assert fetched.library is not None
    assert fetched.library.username == "Ada"
    call = session.calls[0]
    assert call["url"] == BASE + "/api/sync"
    assert call["headers"]["Authorization"] == f"Bearer {KEY}"
    assert call["headers"]["If-None-Match"] == '"old"'
    assert call["headers"]["Accept"] == "application/json"
    assert call["allow_redirects"] is False
    assert call["timeout"].total == 30


@pytest.mark.asyncio
async def test_fetch_library_returns_not_modified_without_a_library() -> None:
    session = _Session(_Response(304))
    client = TileMarkClient(session, BASE, KEY)  # type: ignore[arg-type]

    fetched = await client.async_fetch_library('"abc"')

    assert fetched.not_modified is True
    assert fetched.library is None
    assert fetched.etag == '"abc"'


@pytest.mark.asyncio
@pytest.mark.parametrize("status", [401, 403])
async def test_fetch_library_maps_rejected_key_to_invalid_auth(status: int) -> None:
    client = TileMarkClient(_Session(_Response(status)), BASE, KEY)  # type: ignore[arg-type]
    with pytest.raises(TileMarkInvalidAuth):
        await client.async_fetch_library()


@pytest.mark.asyncio
async def test_fetch_library_maps_follower_conflict() -> None:
    client = TileMarkClient(_Session(_Response(409)), BASE, KEY)  # type: ignore[arg-type]
    with pytest.raises(TileMarkSyncUnavailable):
        await client.async_fetch_library()


@pytest.mark.asyncio
@pytest.mark.parametrize("status", [301, 302, 307, 308])
async def test_fetch_library_never_follows_redirects(status: int) -> None:
    session = _Session(
        _Response(
            status,
            headers={"Location": "https://attacker.example/steal"},
        )
    )
    client = TileMarkClient(session, BASE, KEY)  # type: ignore[arg-type]
    with pytest.raises(TileMarkCannotConnect, match="redirected"):
        await client.async_fetch_library()
    assert len(session.calls) == 1
    assert session.calls[0]["allow_redirects"] is False


@pytest.mark.asyncio
@pytest.mark.parametrize("status", [404, 429, 500, 503])
async def test_fetch_library_maps_other_http_failures(status: int) -> None:
    client = TileMarkClient(_Session(_Response(status)), BASE, KEY)  # type: ignore[arg-type]
    with pytest.raises(TileMarkCannotConnect):
        await client.async_fetch_library()


@pytest.mark.asyncio
@pytest.mark.parametrize("body", [b"", b"not json", b"[]", b"null"])
async def test_fetch_library_rejects_non_library_json(body: bytes) -> None:
    client = TileMarkClient(_Session(_Response(200, body=body)), BASE, KEY)  # type: ignore[arg-type]
    with pytest.raises(TileMarkInvalidResponse):
        await client.async_fetch_library()


@pytest.mark.asyncio
async def test_fetch_library_discards_untrusted_etag_header() -> None:
    body = json.dumps(_payload()).encode()
    client = TileMarkClient(  # type: ignore[arg-type]
        _Session(_Response(200, body=body, headers={"ETag": "bad\nheader"})),
        BASE,
        KEY,
    )
    fetched = await client.async_fetch_library()
    assert fetched.etag == ""


@pytest.mark.asyncio
async def test_picture_fetch_uses_sync_picture_endpoint_and_checks_signature() -> None:
    webp = b"RIFF" + b"\x00" * 4 + b"WEBP" + b"rest"
    session = _Session(_Response(200, body=webp))
    client = TileMarkClient(session, BASE, KEY)  # type: ignore[arg-type]

    assert await client.async_fetch_picture("10-123-abc.webp") == webp
    call = session.calls[0]
    assert call["url"] == BASE + "/api/sync/pictures/10-123-abc.webp"
    assert call["headers"]["Authorization"] == f"Bearer {KEY}"
    assert call["headers"]["Accept"] == "image/webp"
    assert call["allow_redirects"] is False


@pytest.mark.asyncio
async def test_picture_fetch_rejects_bad_name_before_network_access() -> None:
    session = _Session()
    client = TileMarkClient(session, BASE, KEY)  # type: ignore[arg-type]
    with pytest.raises(TileMarkInvalidResponse):
        await client.async_fetch_picture("../../secret.webp")
    assert session.calls == []


@pytest.mark.asyncio
async def test_picture_fetch_rejects_html_disguised_as_png() -> None:
    client = TileMarkClient(  # type: ignore[arg-type]
        _Session(_Response(200, body=b"<html>not a png</html>")), BASE, KEY
    )
    with pytest.raises(TileMarkInvalidResponse):
        await client.async_fetch_picture("10-123-abc.png")


@pytest.mark.asyncio
async def test_picture_fetch_maps_404_to_invalid_response() -> None:
    client = TileMarkClient(_Session(_Response(404)), BASE, KEY)  # type: ignore[arg-type]
    with pytest.raises(TileMarkInvalidResponse):
        await client.async_fetch_picture("10-123-abc.png")


@pytest.mark.asyncio
async def test_picture_fetch_maps_rejected_key_to_invalid_auth() -> None:
    client = TileMarkClient(_Session(_Response(401)), BASE, KEY)  # type: ignore[arg-type]
    with pytest.raises(TileMarkInvalidAuth):
        await client.async_fetch_picture("10-123-abc.png")
