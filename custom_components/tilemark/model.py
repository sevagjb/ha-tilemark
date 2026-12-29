"""Pure parsing and validation helpers for TileMark sync data.

This module deliberately has no Home Assistant or aiohttp imports so that the
rules below can be tested without a Home Assistant installation. Everything
that arrives from a remote server is untrusted input, including values used in
links, CSS and API paths in the browser.
"""

from __future__ import annotations

import re
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any
from urllib.parse import urlsplit, urlunsplit

from .const import MAX_CLOUDS, MAX_FOLLOWERS, MAX_GROUPS, MAX_LINKS

_COLOR_RE = re.compile(r"#[0-9a-fA-F]{6}")
_THUMB_RE = re.compile(r"[A-Za-z0-9_-]{1,190}\.(?:webp|png)")
_CLOUD_ID_RE = re.compile(r"[a-z0-9_]{1,40}")
_LOGIN_SUFFIX_RE = re.compile(r"/(?:login|save)$")


class SyncFormatError(ValueError):
    """The server response is not a TileMark sync v1 response."""


class SyncUnavailableError(ValueError):
    """The account is a follower and cannot itself be followed."""


@dataclass(frozen=True, slots=True)
class SyncLibrary:
    """The safe, sanitized part of a TileMark account's library."""

    username: str
    install: str
    groups: tuple[dict[str, Any], ...]
    links: tuple[dict[str, Any], ...]


@dataclass(frozen=True, slots=True)
class LinkCheck:
    """The result of the last finished check of all links."""

    finished: datetime
    checked: int
    broken: int
    new_broken: int


@dataclass(frozen=True, slots=True)
class BackupStatus:
    """The daily backups of the whole TileMark server."""

    last: datetime | None
    encrypted: bool


@dataclass(frozen=True, slots=True)
class CloudStatus:
    """One cloud storage that TileMark uploads its backups to."""

    id: str
    name: str
    connected: bool
    last_upload: datetime | None


@dataclass(frozen=True, slots=True)
class FollowingStatus:
    """The main server, when an account on this server is a copy of another."""

    connected: bool
    address: str
    last_sync: datetime | None


@dataclass(frozen=True, slots=True)
class FollowerStatus:
    """One sync key on this server, and whether something still uses it."""

    id: int
    name: str
    connected: bool
    address: str
    this_key: bool


@dataclass(frozen=True, slots=True)
class ServerStatus:
    """What TileMark tells about the whole server; None or empty is not in use."""

    app_version: str
    links: int
    broken: int
    last_check: datetime | None
    link_check: LinkCheck | None
    backup: BackupStatus | None
    clouds: tuple[CloudStatus, ...]
    following: FollowingStatus | None
    followers: tuple[FollowerStatus, ...]

    def cloud(self, cloud_id: str) -> CloudStatus | None:
        """Return one cloud storage, or None when it is not in use."""
        return next((cloud for cloud in self.clouds if cloud.id == cloud_id), None)

    def follower(self, follower_id: int) -> FollowerStatus | None:
        """Return one follower, or None when its sync key was removed."""
        return next((item for item in self.followers if item.id == follower_id), None)


def normalize_base_url(value: Any) -> str:
    """Return a canonical TileMark server base URL or raise ValueError.

    A path prefix is preserved for reverse proxies. Query strings, fragments,
    embedded credentials and non-HTTP schemes are rejected. The value is the
    address the key is sent to, so do not silently reinterpret it.
    """
    if not isinstance(value, str):
        raise TypeError("The address must be text.")
    value = value.strip()
    if not value or len(value) > 2048:
        raise ValueError("The address is empty or too long.")
    if any(ord(char) < 32 or char.isspace() for char in value):
        raise ValueError("The address contains whitespace or control characters.")
    if "\\" in value:
        raise ValueError("The address contains a backslash.")

    try:
        parsed = urlsplit(value)
        _ = parsed.port  # Accessing .port validates it and raises ValueError.
    except ValueError as err:
        raise ValueError("The address is not a valid URL.") from err

    scheme = parsed.scheme.lower()
    if scheme not in ("http", "https"):
        raise ValueError("Only http and https addresses are supported.")
    if not parsed.hostname:
        raise ValueError("The address needs a host name.")
    if parsed.username is not None or parsed.password is not None:
        raise ValueError("Do not put a username or password in the address.")
    if parsed.query or parsed.fragment:
        raise ValueError("Remove the query string and fragment from the address.")

    path = parsed.path.rstrip("/")
    path = _LOGIN_SUFFIX_RE.sub("", path).rstrip("/")
    return urlunsplit((scheme, parsed.netloc, path, "", ""))


def is_valid_thumbnail_name(value: Any) -> bool:
    """Return whether value is a thumbnail file name TileMark may serve.

    TileMark names files ``<link id>-<milliseconds>-<random>.webp`` or
    ``.png``. Restricting the name to one safe path segment prevents a hostile
    server response from turning the picture proxy into an arbitrary path
    request. The server checks ownership again when the picture is fetched.
    """
    return isinstance(value, str) and bool(_THUMB_RE.fullmatch(value))


def picture_content_type(name: str) -> str:
    """Return the image MIME type for an already validated thumbnail name."""
    if not is_valid_thumbnail_name(name):
        raise ValueError("Invalid thumbnail name")
    return "image/webp" if name.endswith(".webp") else "image/png"


def is_safe_link_url(value: Any) -> bool:
    """Return whether value is an absolute http(s) URL with a host."""
    if not isinstance(value, str):
        return False
    value = value.strip()
    if not value or len(value) > 8192:
        return False
    if any(ord(char) < 32 for char in value):
        return False
    try:
        parsed = urlsplit(value)
        if parsed.scheme.lower() not in ("http", "https") or not parsed.hostname:
            return False
        # Accessing .port validates it (and raises for bad values).
        _ = parsed.port
    except ValueError:
        return False
    return True


def safe_link_url(value: Any) -> str | None:
    """Return a trimmed safe link URL, or None when it may not be opened."""
    if not is_safe_link_url(value):
        return None
    return value.strip()


def _text(value: Any, limit: int) -> str:
    """Return at most limit characters of a text value, or an empty string."""
    return value[:limit] if isinstance(value, str) else ""


def _number(value: Any) -> int:
    """Return a JSON-safe integer, or zero for other values."""
    if isinstance(value, int) and not isinstance(value, bool) and abs(value) < 2**53:
        return value
    return 0


def _flag(value: Any) -> bool:
    """Accept the booleans and 0/1 flags TileMark's JSON uses."""
    return bool(value) if isinstance(value, (bool, int)) else False


def parse_sync_payload(payload: Any) -> SyncLibrary:
    """Validate and sanitize a TileMark ``GET /api/sync`` response.

    Raises SyncFormatError for malformed data or SyncUnavailableError when the
    account follows another TileMark (the server answers 409 in that case).
    The caller is responsible for checking the HTTP status before calling this.
    """
    if not isinstance(payload, Mapping):
        raise SyncFormatError("The sync response is not a JSON object.")
    if payload.get("sync") and payload.get("format") != "tilemark-sync":
        raise SyncUnavailableError("This account follows another TileMark.")
    if payload.get("format") != "tilemark-sync" or payload.get("version") != 1:
        raise SyncFormatError("The server does not offer TileMark sync format 1.")

    username = _text(payload.get("username"), 100).strip()
    install = _text(payload.get("install"), 128).strip()
    raw_groups = payload.get("groups")
    raw_links = payload.get("links")
    if not username or not install:
        raise SyncFormatError("The sync response has no account or install identifier.")
    if not isinstance(raw_groups, list) or not isinstance(raw_links, list):
        raise SyncFormatError("The sync response is missing groups or links.")
    if len(raw_groups) > MAX_GROUPS or len(raw_links) > MAX_LINKS:
        raise SyncFormatError("The library has too many groups or links to display.")

    # First collect valid group identifiers. Names and colours are always
    # rendered with textContent / CSSOM, never used as markup.
    valid_group_ids: set[int] = set()
    for raw in raw_groups:
        if not isinstance(raw, Mapping):
            continue
        gid = _number(raw.get("id"))
        name = _text(raw.get("name"), 60).strip()
        if gid > 0 and name and gid not in valid_group_ids:
            valid_group_ids.add(gid)

    # TileMark has one level of subgroups. Only allow a parent that is a valid
    # other group and whose own parent is empty; this also breaks any cycles
    # that a nonstandard server might send.
    parent_candidates: dict[int, int] = {}
    seen_groups: set[int] = set()
    for raw in raw_groups:
        if not isinstance(raw, Mapping):
            continue
        gid = _number(raw.get("id"))
        if gid not in valid_group_ids or gid in seen_groups:
            continue
        seen_groups.add(gid)
        parent = _number(raw.get("parent_id"))
        if parent > 0 and parent != gid and parent in valid_group_ids:
            parent_candidates[gid] = parent
    root_ids = {gid for gid in valid_group_ids if gid not in parent_candidates}

    groups: list[dict[str, Any]] = []
    seen_groups = set()
    for raw in raw_groups:
        if not isinstance(raw, Mapping):
            continue
        gid = _number(raw.get("id"))
        if gid not in valid_group_ids or gid in seen_groups:
            continue
        seen_groups.add(gid)
        name = _text(raw.get("name"), 60).strip()
        color = _text(raw.get("color"), 7)
        parent = parent_candidates.get(gid)
        if parent not in root_ids or parent == gid:
            parent = None
        groups.append(
            {
                "id": gid,
                "parent_id": parent,
                "name": name,
                "color": color if _COLOR_RE.fullmatch(color) else "",
                "position": _number(raw.get("position")),
            }
        )

    links: list[dict[str, Any]] = []
    seen_links: set[int] = set()
    for raw in raw_links:
        if not isinstance(raw, Mapping):
            continue
        lid = _number(raw.get("id"))
        url = safe_link_url(raw.get("url"))
        if lid <= 0 or lid in seen_links or url is None:
            continue
        seen_links.add(lid)

        group_id = _number(raw.get("group_id"))
        if group_id not in valid_group_ids:
            group_id = None
        thumb = _text(raw.get("thumb"), 200)
        if not is_valid_thumbnail_name(thumb):
            thumb = ""
        thumb_kind = "image" if raw.get("thumb_kind") == "image" else "icon"
        links.append(
            {
                "id": lid,
                "url": url,
                "title": _text(raw.get("title"), 300),
                "description": _text(raw.get("description"), 1000),
                "group_id": group_id,
                "created_at": _number(raw.get("created_at")),
                "position": _number(raw.get("position")),
                "pinned": _flag(raw.get("pinned")),
                "note": _text(raw.get("note"), 2000),
                "opened_at": _number(raw.get("opened_at")),
                "broken": _flag(raw.get("broken")),
                "thumb": thumb,
                "thumb_kind": thumb_kind,
            }
        )

    return SyncLibrary(
        username=username,
        install=install,
        groups=tuple(groups),
        links=tuple(links),
    )


def _in_order(links: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Sort links as TileMark does: favourites first, then the owner's order."""
    return sorted(
        links, key=lambda link: (not link["pinned"], link["position"], link["id"])
    )


def favourite_links(library: SyncLibrary) -> list[dict[str, Any]]:
    """Return the favourites, in the order of the sidebar page."""
    return _in_order([link for link in library.links if link["pinned"]])


def group_links(
    library: SyncLibrary, group_id: int, *, subgroups: bool
) -> list[dict[str, Any]]:
    """Return a group's links, then those of each subgroup, as on the page."""
    group_ids = [group_id]
    if subgroups:
        children = [group for group in library.groups if group["parent_id"] == group_id]
        children.sort(key=lambda group: (group["position"], group["id"]))
        group_ids += [group["id"] for group in children]
    by_group: dict[int, list[dict[str, Any]]] = {gid: [] for gid in group_ids}
    for link in library.links:
        if link["group_id"] in by_group:
            by_group[link["group_id"]].append(link)
    return [link for gid in group_ids for link in _in_order(by_group[gid])]


def _time(value: Any) -> datetime | None:
    """Return an ISO-8601 time with a time zone as UTC, or None."""
    if not isinstance(value, str) or len(value) > 40:
        return None
    try:
        parsed = datetime.fromisoformat(value)
        return parsed.astimezone(UTC) if parsed.tzinfo is not None else None
    except (ValueError, OverflowError):
        return None


def _parse_clouds(raw_clouds: Any) -> tuple[CloudStatus, ...]:
    """Return the valid cloud storages, each id once."""
    clouds: dict[str, CloudStatus] = {}
    for raw in raw_clouds if isinstance(raw_clouds, list) else ():
        if not isinstance(raw, Mapping) or len(clouds) >= MAX_CLOUDS:
            continue
        cloud_id = _text(raw.get("id"), 41)
        name = _text(raw.get("name"), 60).strip()
        if name and _CLOUD_ID_RE.fullmatch(cloud_id) and cloud_id not in clouds:
            clouds[cloud_id] = CloudStatus(
                id=cloud_id,
                name=name,
                connected=_flag(raw.get("connected")),
                last_upload=_time(raw.get("last_upload")),
            )
    return tuple(clouds.values())


def _parse_followers(raw_followers: Any) -> tuple[FollowerStatus, ...]:
    """Return the valid followers, each id once."""
    followers: dict[int, FollowerStatus] = {}
    for raw in raw_followers if isinstance(raw_followers, list) else ():
        if not isinstance(raw, Mapping) or len(followers) >= MAX_FOLLOWERS:
            continue
        follower_id = _number(raw.get("id"))
        if follower_id > 0 and follower_id not in followers:
            followers[follower_id] = FollowerStatus(
                id=follower_id,
                name=_text(raw.get("name"), 100).strip() or str(follower_id),
                connected=_flag(raw.get("connected")),
                address=_text(raw.get("address"), 250),
                this_key=_flag(raw.get("this_key")),
            )
    return tuple(followers.values())


def parse_status_payload(payload: Any) -> ServerStatus:
    """Validate and sanitize a TileMark ``GET /api/sync/status`` response.

    Raises SyncFormatError when it is not a TileMark status v1 response.
    """
    if not isinstance(payload, Mapping):
        raise SyncFormatError("The status response is not a JSON object.")
    if payload.get("format") != "tilemark-status" or payload.get("version") != 1:
        raise SyncFormatError("The server does not offer TileMark status format 1.")

    app = payload.get("app")
    link_check = None
    raw_check = payload.get("link_check")
    if isinstance(raw_check, Mapping) and (
        finished := _time(raw_check.get("finished"))
    ):
        link_check = LinkCheck(
            finished=finished,
            checked=_number(raw_check.get("checked")),
            broken=_number(raw_check.get("broken")),
            new_broken=_number(raw_check.get("new_broken")),
        )
    backup = None
    raw_backup = payload.get("backup")
    if isinstance(raw_backup, Mapping):
        backup = BackupStatus(
            last=_time(raw_backup.get("last")),
            encrypted=_flag(raw_backup.get("encrypted")),
        )
    following = None
    raw_following = payload.get("following")
    if isinstance(raw_following, Mapping):
        following = FollowingStatus(
            connected=_flag(raw_following.get("connected")),
            address=_text(raw_following.get("address"), 250),
            last_sync=_time(raw_following.get("last_sync")),
        )
    return ServerStatus(
        app_version=_text(app.get("version"), 40) if isinstance(app, Mapping) else "",
        links=_number(payload.get("links")),
        broken=_number(payload.get("broken")),
        last_check=_time(payload.get("last_check")),
        link_check=link_check,
        backup=backup,
        clouds=_parse_clouds(payload.get("clouds")),
        following=following,
        followers=_parse_followers(payload.get("followers")),
    )
