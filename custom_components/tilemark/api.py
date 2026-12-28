"""Small client for TileMark's read-only sync API."""

from __future__ import annotations

import asyncio
import json
import re
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

import aiohttp

from .const import (
    MAX_PICTURE_BYTES,
    MAX_STATUS_BYTES,
    MAX_SYNC_BYTES,
    PICTURE_TIMEOUT,
    REQUEST_TIMEOUT,
    USER_AGENT,
)
from .model import (
    ServerStatus,
    SyncFormatError,
    SyncLibrary,
    SyncUnavailableError,
    is_valid_thumbnail_name,
    parse_status_payload,
    parse_sync_payload,
    picture_content_type,
)


class TileMarkError(Exception):
    """Base class for errors talking to TileMark."""


class TileMarkCannotConnect(TileMarkError):
    """The configured TileMark server could not be reached or answered badly."""


class TileMarkInvalidAuth(TileMarkError):
    """The sync key was rejected by the TileMark server."""


class TileMarkInvalidResponse(TileMarkError):
    """The server answered, but not with a usable TileMark response."""


class TileMarkSyncUnavailable(TileMarkError):
    """The account is itself a follower and cannot provide a sync library."""


class TileMarkStatusNotPermitted(TileMarkError):
    """The sync key is valid, but it cannot read the status of the server."""


class TileMarkStatusNotSupported(TileMarkError):
    """The server is older than TileMark 2.19 and has no status address."""


class TileMarkBlocked(TileMarkCannotConnect):
    """Something in front of TileMark, such as a proxy, refused the request.

    It says nothing about the sync key, so it is retried like any other
    connection problem and never starts reauthentication.
    """


_ETAG_RE = re.compile(r"[ -~]{1,512}")
_READ_CHUNK_SIZE = 64 * 1024
_MAX_REFUSAL_BYTES = 64 * 1024


async def _async_parse[T](parse: Callable[[Any], T], body: bytes) -> T:
    """Decode and check an answer outside the event loop.

    A large library takes long enough to hold up the rest of Home Assistant.
    """
    return await asyncio.get_running_loop().run_in_executor(
        None, lambda: parse(json.loads(body))
    )


@dataclass(frozen=True, slots=True)
class SyncFetch:
    """The result of one request to /api/sync.

    ``library`` is None only when the server confirmed (304) that the ETag is
    unchanged. In that case the caller keeps its previous library.
    """

    library: SyncLibrary | None
    etag: str
    not_modified: bool = False


@dataclass(frozen=True, slots=True)
class StatusFetch:
    """The result of one request to /api/sync/status; None when unchanged (304)."""

    status: ServerStatus | None
    etag: str


class TileMarkClient:
    """Fetch one TileMark account's library using a sync key.

    The key is only ever placed in an Authorization header sent to the exact
    base URL the user configured. Redirects are never followed, so a redirect
    cannot carry the key to another host. The caller supplies a dedicated
    session with a dummy cookie jar, so cookies are never stored or sent.
    """

    def __init__(
        self,
        session: aiohttp.ClientSession,
        base_url: str,
        api_key: str,
        interval_seconds: int = 0,
    ) -> None:
        self._session = session
        self._base_url = base_url.rstrip("/")
        self._api_key = api_key
        self._interval_seconds = interval_seconds

    def _headers(self, accept: str, etag: str = "") -> dict[str, str]:
        headers = {
            "Accept": accept,
            "Authorization": f"Bearer {self._api_key}",
            "User-Agent": USER_AGENT,
        }
        if self._interval_seconds:
            # Lets the server know when it may call this integration
            # disconnected. A server before TileMark 2.19.2 ignores it.
            headers["X-TileMark-Interval"] = str(self._interval_seconds)
        if etag:
            headers["If-None-Match"] = etag
        return headers

    async def _refusal(self, response: aiohttp.ClientResponse) -> TileMarkError:
        """Return what a 401 or 403 means.

        TileMark marks its own refusals with "sync". Anything else comes from
        something in front of it, such as a proxy, a firewall or a sign-in
        page, and may be gone at the next check.
        """
        try:
            payload = json.loads(
                await self._read_limited(response.content, _MAX_REFUSAL_BYTES, "")
            )
        except (TileMarkInvalidResponse, ValueError):
            payload = None
        if isinstance(payload, dict) and payload.get("sync"):
            return TileMarkInvalidAuth("TileMark rejected the sync key.")
        return TileMarkBlocked(
            f"The request was refused with HTTP {response.status}, but not by "
            "TileMark. Check the proxy or firewall in front of it."
        )

    @staticmethod
    async def _read_limited(
        content: aiohttp.StreamReader, limit: int, too_large_message: str
    ) -> bytes:
        """Read a chunked body fully, stopping after limit bytes.

        ``StreamReader.read(n)`` may return a partial decoded chunk before the
        end of the body (Cloudflare/TileMark can use chunked compression such
        as zstd). Calling it once and assuming the result is the whole JSON
        document truncates larger libraries. Keep reading until EOF, but stop
        as soon as the size limit is crossed.
        """
        chunks: list[bytes] = []
        total = 0
        while total <= limit:
            chunk = await content.read(min(_READ_CHUNK_SIZE, limit + 1 - total))
            if not chunk:
                break
            chunks.append(chunk)
            total += len(chunk)
            if total > limit:
                raise TileMarkInvalidResponse(too_large_message)
        return b"".join(chunks)

    async def async_fetch_library(self, etag: str = "") -> SyncFetch:
        """Fetch metadata and links, or confirm they did not change."""
        timeout = aiohttp.ClientTimeout(total=REQUEST_TIMEOUT)
        try:
            async with self._session.get(
                f"{self._base_url}/api/sync",
                headers=self._headers("application/json", etag),
                allow_redirects=False,
                timeout=timeout,
            ) as response:
                status = response.status
                if status == 304:
                    return SyncFetch(None, etag, not_modified=True)
                if status in (401, 403):
                    raise await self._refusal(response)
                if status == 409:
                    raise TileMarkSyncUnavailable(
                        "This account is a follower and cannot itself be followed."
                    )
                if status in (301, 302, 303, 307, 308):
                    raise TileMarkCannotConnect(
                        "TileMark redirected the request. Use its final http(s) address."
                    )
                if status != 200:
                    raise TileMarkCannotConnect(f"TileMark returned HTTP {status}.")

                body = await self._read_limited(
                    response.content,
                    MAX_SYNC_BYTES,
                    "The TileMark library is too large to display.",
                )
                response_etag = response.headers.get("ETag", "")
                if not _ETAG_RE.fullmatch(response_etag):
                    response_etag = ""
        except TileMarkError:
            raise
        except TimeoutError as err:
            raise TileMarkCannotConnect("The TileMark server timed out.") from err
        except aiohttp.ClientError as err:
            raise TileMarkCannotConnect(
                "The TileMark server could not be reached."
            ) from err

        try:
            library = await _async_parse(parse_sync_payload, body)
        except SyncUnavailableError as err:
            raise TileMarkSyncUnavailable(str(err)) from err
        except SyncFormatError as err:
            raise TileMarkInvalidResponse(str(err)) from err
        except ValueError as err:
            raise TileMarkInvalidResponse(
                "The TileMark server did not return JSON."
            ) from err
        return SyncFetch(library, response_etag)

    async def async_fetch_status(self, etag: str = "") -> StatusFetch:
        """Fetch the status of the whole server, or confirm it did not change.

        Only a sync key that a TileMark admin made for this integration can
        read it. Any other valid key gets 403, which says nothing about the
        library: it must never be treated as a rejected key. A 403 without
        TileMark's own "sync" mark comes from something in front of it.
        """
        try:
            async with self._session.get(
                f"{self._base_url}/api/sync/status",
                headers=self._headers("application/json", etag),
                allow_redirects=False,
                timeout=aiohttp.ClientTimeout(total=REQUEST_TIMEOUT),
            ) as response:
                status = response.status
                if status == 304 and etag:
                    return StatusFetch(None, etag)
                if status == 404:
                    raise TileMarkStatusNotSupported(
                        "This TileMark server does not offer its status."
                    )
                if status not in (200, 401, 403):
                    raise TileMarkCannotConnect(
                        f"TileMark returned HTTP {status} for the server status."
                    )
                body = await self._read_limited(
                    response.content,
                    MAX_STATUS_BYTES,
                    "The TileMark server status is too large.",
                )
                response_etag = response.headers.get("ETag", "")
                if not _ETAG_RE.fullmatch(response_etag):
                    response_etag = ""
        except TileMarkError:
            raise
        except TimeoutError as err:
            raise TileMarkCannotConnect("The TileMark server timed out.") from err
        except aiohttp.ClientError as err:
            raise TileMarkCannotConnect(
                "The TileMark server could not be reached."
            ) from err

        try:
            payload: Any = json.loads(body)
        except (UnicodeDecodeError, ValueError) as err:
            if status == 403:
                payload = None
            else:
                raise TileMarkInvalidResponse(
                    "The TileMark server did not return JSON for its status."
                ) from err
        if status == 403:
            if isinstance(payload, dict) and payload.get("sync"):
                raise TileMarkStatusNotPermitted(
                    "This sync key cannot read the server status."
                )
            raise TileMarkBlocked(
                "The request for the server status (/api/sync/status) was refused, "
                "but not by TileMark. Check the proxy or firewall in front of it."
            )
        if status == 401:
            # TileMark's sync addresses mark their answers with "sync". A server
            # before 2.19 does not know this address and only asks to sign in.
            if isinstance(payload, dict) and payload.get("sync"):
                raise TileMarkInvalidAuth("TileMark rejected the sync key.")
            raise TileMarkStatusNotSupported(
                "This TileMark server is older than 2.19 and has no status address."
            )
        try:
            return StatusFetch(parse_status_payload(payload), response_etag)
        except SyncFormatError as err:
            raise TileMarkInvalidResponse(str(err)) from err

    async def async_fetch_picture(self, name: str) -> bytes:
        """Fetch one thumbnail that belongs to this account's library."""
        if not is_valid_thumbnail_name(name):
            raise TileMarkInvalidResponse("Invalid thumbnail name.")
        expected_type = picture_content_type(name)
        timeout = aiohttp.ClientTimeout(total=PICTURE_TIMEOUT)
        try:
            async with self._session.get(
                f"{self._base_url}/api/sync/pictures/{name}",
                headers=self._headers(expected_type),
                allow_redirects=False,
                timeout=timeout,
            ) as response:
                status = response.status
                if status in (401, 403):
                    raise await self._refusal(response)
                if status == 404:
                    raise TileMarkInvalidResponse(
                        "The thumbnail is no longer available."
                    )
                if status in (301, 302, 303, 307, 308):
                    raise TileMarkCannotConnect(
                        "TileMark redirected the picture request."
                    )
                if status != 200:
                    raise TileMarkCannotConnect(
                        f"TileMark returned HTTP {status} for a picture."
                    )
                if (response.content_length or 0) > MAX_PICTURE_BYTES:
                    raise TileMarkInvalidResponse("The thumbnail is too large.")
                body = await self._read_limited(
                    response.content,
                    MAX_PICTURE_BYTES,
                    "The thumbnail is too large.",
                )
        except TileMarkError:
            raise
        except TimeoutError as err:
            raise TileMarkCannotConnect(
                "The TileMark picture request timed out."
            ) from err
        except aiohttp.ClientError as err:
            raise TileMarkCannotConnect(
                "The TileMark picture could not be reached."
            ) from err

        if expected_type == "image/webp":
            valid_image = (
                len(body) >= 12 and body[:4] == b"RIFF" and body[8:12] == b"WEBP"
            )
        else:
            valid_image = body.startswith(b"\x89PNG\r\n\x1a\n")
        if not valid_image:
            raise TileMarkInvalidResponse(
                "The picture is not the expected image format."
            )
        return body
