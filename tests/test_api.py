"""Tests for the sync client using an in-memory fake aiohttp transport."""

from __future__ import annotations

import json
from typing import Any, Self

import pytest
from status_payload import status_payload

from custom_components.tilemark.api import (
    TileMarkBlocked,
    TileMarkCannotConnect,
    TileMarkClient,
    TileMarkInvalidAuth,
    TileMarkInvalidResponse,
    TileMarkStatusNotPermitted,
    TileMarkStatusNotSupported,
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
    def __init__(self, body: bytes, chunk_size: int | None = None) -> None:
        self._body = body
        self._offset = 0
        self._chunk_size = chunk_size

    async def read(self, size: int = -1) -> bytes:
        if self._offset >= len(self._body):
            return b""
        remaining = len(self._body) - self._offset
        amount = remaining if size < 0 else min(size, remaining)
        if self._chunk_size is not None:
            amount = min(amount, self._chunk_size)
        chunk = self._body[self._offset : self._offset + amount]
        self._offset += len(chunk)
        return chunk


class _Response:
    def __init__(
        self,
        status: int = 200,
        *,
        body: bytes = b"",
        headers: dict[str, str] | None = None,
        content_length: int | None = None,
        chunk_size: int | None = None,
    ) -> None:
        self.status = status
        self.headers = headers or {}
        self.content = _Content(body, chunk_size)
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
async def test_fetch_library_reads_a_chunked_response_to_eof() -> None:
    """aiohttp StreamReader.read(n) can return part of a chunked body.

    Cloudflare/TileMark can send large sync responses with chunked zstd/gzip
    encoding. One read must not be mistaken for the complete JSON document.
    """
    body = json.dumps(_payload()).encode()
    session = _Session(
        _Response(200, body=body, headers={"ETag": '"chunked"'}, chunk_size=7),
    )
    client = TileMarkClient(session, BASE, KEY)  # type: ignore[arg-type]

    fetched = await client.async_fetch_library()

    assert fetched.library is not None
    assert fetched.library.username == "Ada"
    assert fetched.etag == '"chunked"'


@pytest.mark.asyncio
async def test_fetch_library_enforces_size_limit_on_a_chunked_response(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from custom_components.tilemark import api as api_module

    monkeypatch.setattr(api_module, "MAX_SYNC_BYTES", 10)
    body = json.dumps(_payload()).encode()
    client = TileMarkClient(  # type: ignore[arg-type]
        _Session(_Response(200, body=body, chunk_size=3)), BASE, KEY
    )
    with pytest.raises(TileMarkInvalidResponse, match="too large"):
        await client.async_fetch_library()


REFUSED = b'{"error":"This sync key is not valid.","sync":1}'


@pytest.mark.asyncio
async def test_a_rejected_key_is_known_by_the_mark_of_tilemark() -> None:
    session = _Session(_Response(401, body=REFUSED), _Response(401, body=REFUSED))
    client = TileMarkClient(session, BASE, KEY)  # type: ignore[arg-type]
    with pytest.raises(TileMarkInvalidAuth):
        await client.async_fetch_library()
    with pytest.raises(TileMarkInvalidAuth):
        await client.async_fetch_picture("10-123-abc.webp")


@pytest.mark.asyncio
@pytest.mark.parametrize("status", [401, 403])
@pytest.mark.parametrize(
    "body", [b"", b"<html>Forbidden</html>", b'{"error":"x"}', b"[]", b"x" * 100_000]
)
async def test_a_refusal_by_a_proxy_says_nothing_about_the_key(
    status: int, body: bytes
) -> None:
    session = _Session(_Response(status, body=body), _Response(status, body=body))
    client = TileMarkClient(session, BASE, KEY)  # type: ignore[arg-type]
    with pytest.raises(TileMarkBlocked, match="proxy"):
        await client.async_fetch_library()
    with pytest.raises(TileMarkBlocked, match="proxy"):
        await client.async_fetch_picture("10-123-abc.webp")


@pytest.mark.asyncio
async def test_the_server_is_told_how_often_it_is_asked() -> None:
    session = _Session(_Response(304), _Response(304))
    await TileMarkClient(session, BASE, KEY, 3600).async_fetch_library('"a"')  # type: ignore[arg-type]
    await TileMarkClient(session, BASE, KEY).async_fetch_library('"a"')  # type: ignore[arg-type]
    assert session.calls[0]["headers"]["X-TileMark-Interval"] == "3600"
    assert "X-TileMark-Interval" not in session.calls[1]["headers"]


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
async def test_picture_fetch_reads_a_chunked_response_to_eof() -> None:
    webp = b"RIFF" + b"\x00" * 4 + b"WEBP" + b"rest"
    client = TileMarkClient(  # type: ignore[arg-type]
        _Session(_Response(200, body=webp, chunk_size=4)), BASE, KEY
    )

    assert await client.async_fetch_picture("10-123-abc.webp") == webp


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
async def test_fetch_status_uses_its_own_address_and_etag() -> None:
    session = _Session(
        _Response(
            200, body=json.dumps(status_payload()).encode(), headers={"ETag": '"s1"'}
        ),
        _Response(304),
    )
    client = TileMarkClient(session, BASE, KEY)  # type: ignore[arg-type]
    fetched = await client.async_fetch_status()
    assert fetched.etag == '"s1"'
    assert fetched.status is not None
    assert fetched.status.links == 128
    assert (await client.async_fetch_status('"s1"')).status is None

    first, second = session.calls
    assert first["url"] == BASE + "/api/sync/status"
    assert first["headers"]["Authorization"] == f"Bearer {KEY}"
    # TileMark refuses a client that calls itself TileMark/x as a mirror.
    assert first["headers"]["User-Agent"].startswith("HomeAssistant-TileMark/")
    assert first["allow_redirects"] is False
    assert second["headers"]["If-None-Match"] == '"s1"'


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("status", "body", "error"),
    [
        (403, b'{"error":"x","sync":1}', TileMarkStatusNotPermitted),
        (403, b"<html>Forbidden</html>", TileMarkBlocked),
        (403, b'{"error":"x"}', TileMarkBlocked),
        (401, b'{"error":"x","sync":1}', TileMarkInvalidAuth),
        (401, b'{"error":"Please sign in.","setup":false}', TileMarkStatusNotSupported),
        (404, b"", TileMarkStatusNotSupported),
        (401, b"<html>", TileMarkInvalidResponse),
        (200, b"<html>", TileMarkInvalidResponse),
        (200, b"{}", TileMarkInvalidResponse),
        (302, b"", TileMarkCannotConnect),
        (304, b"", TileMarkCannotConnect),
        (500, b"", TileMarkCannotConnect),
    ],
)
async def test_fetch_status_maps_failures(
    status: int, body: bytes, error: type[Exception]
) -> None:
    session = _Session(_Response(status, body=body))
    client = TileMarkClient(session, BASE, KEY)  # type: ignore[arg-type]
    with pytest.raises(error):
        await client.async_fetch_status()
