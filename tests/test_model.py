"""Pure tests for URL, library and picture-name sanitization."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

import pytest
from status_payload import status_payload

from custom_components.tilemark.model import (
    SyncFormatError,
    SyncUnavailableError,
    is_safe_link_url,
    is_valid_thumbnail_name,
    normalize_base_url,
    parse_status_payload,
    parse_sync_payload,
    picture_content_type,
)


def _payload() -> dict:
    return {
        "format": "tilemark-sync",
        "version": 1,
        "install": "0123456789abcdef",
        "username": "Ada",
        "groups": [
            {
                "id": 2,
                "parent_id": 1,
                "name": "Recipes",
                "color": "#e0a31b",
                "position": 3,
            },
            {
                "id": 1,
                "parent_id": None,
                "name": "Home",
                "color": "#4c8bf5",
                "position": 1,
            },
        ],
        "links": [
            {
                "id": 10,
                "url": "https://example.com/recipe",
                "title": "Soup",
                "description": "Dinner",
                "group_id": 2,
                "created_at": 100,
                "position": 2,
                "pinned": 1,
                "note": "Try this",
                "opened_at": 0,
                "broken": 0,
                "thumb": "10-123456-abcdef.webp",
                "thumb_kind": "image",
                "custom_title": 0,
                "final_key": "https://example.com/recipe",
            }
        ],
    }


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("https://links.example.com/", "https://links.example.com"),
        ("HTTPS://Links.Example.com/tilemark/", "https://Links.Example.com/tilemark"),
        ("http://192.168.1.20:8080", "http://192.168.1.20:8080"),
        ("https://example.com/tilemark/login", "https://example.com/tilemark"),
        ("https://example.com/save/", "https://example.com"),
        ("  https://example.com/prefix/  ", "https://example.com/prefix"),
    ],
)
def test_normalize_base_url_accepts_server_addresses(raw: str, expected: str) -> None:
    assert normalize_base_url(raw) == expected


@pytest.mark.parametrize(
    "raw",
    [
        "",
        "links.example.com",
        "ftp://example.com",
        "javascript:alert(1)",
        "https://user:pass@example.com",
        "https://example.com/?next=x",
        "https://example.com/#x",
        "https://example.com\\@evil.example",
        "https://example.com/a b",
        "https:///no-host",
        "https://[bad-ipv6",
    ],
)
def test_normalize_base_url_rejects_unsafe_or_incomplete_values(raw: str) -> None:
    with pytest.raises(ValueError):
        normalize_base_url(raw)


@pytest.mark.parametrize(
    "name",
    [
        "10-1712345678901-abcdef.webp",
        "10-1712345678901-abcdef.png",
        "cover_2.png",
    ],
)
def test_valid_thumbnail_names(name: str) -> None:
    assert is_valid_thumbnail_name(name)


@pytest.mark.parametrize(
    "name",
    [
        "",
        "../secret.webp",
        "sub/secret.webp",
        "sub\\secret.webp",
        "secret.svg",
        "secret.webp.html",
        ".hidden.png",
        "has space.png",
        "x" * 191 + ".png",
        None,
        42,
    ],
)
def test_invalid_thumbnail_names(name: object) -> None:
    assert not is_valid_thumbnail_name(name)


def test_picture_type_is_derived_from_validated_extension() -> None:
    assert picture_content_type("a-1.png") == "image/png"
    assert picture_content_type("a-1.webp") == "image/webp"
    with pytest.raises(ValueError):
        picture_content_type("../a.webp")


@pytest.mark.parametrize(
    "url",
    [
        "https://example.com/path?x=1#top",
        "http://example.com",
        "http://192.168.1.2:8080/",
        "  https://example.com/a  ",
    ],
)
def test_safe_link_urls(url: str) -> None:
    assert is_safe_link_url(url)


@pytest.mark.parametrize(
    "url",
    [
        "",
        "/relative",
        "javascript:alert(1)",
        "data:text/html,hello",
        "file:///etc/passwd",
        "https:///missing-host",
        "http://example.com/\nnext",
        "http://example.com/\x00",
        None,
        1,
    ],
)
def test_unsafe_link_urls(url: object) -> None:
    assert not is_safe_link_url(url)


def test_parse_sync_payload_returns_sanitized_library() -> None:
    library = parse_sync_payload(_payload())

    assert library.username == "Ada"
    assert library.install == "0123456789abcdef"
    assert library.groups == (
        {
            "id": 2,
            "parent_id": 1,
            "name": "Recipes",
            "color": "#e0a31b",
            "position": 3,
        },
        {
            "id": 1,
            "parent_id": None,
            "name": "Home",
            "color": "#4c8bf5",
            "position": 1,
        },
    )
    assert library.links == (
        {
            "id": 10,
            "url": "https://example.com/recipe",
            "title": "Soup",
            "description": "Dinner",
            "group_id": 2,
            "created_at": 100,
            "position": 2,
            "pinned": True,
            "note": "Try this",
            "opened_at": 0,
            "broken": False,
            "thumb": "10-123456-abcdef.webp",
            "thumb_kind": "image",
        },
    )


def test_parse_sync_payload_sanitizes_hostile_fields() -> None:
    payload = _payload()
    payload["groups"] = [
        {
            "id": 1,
            "parent_id": None,
            "name": "<b>Home</b>",
            "color": "red; position: fixed",
            "position": 0,
        },
        {"id": 2, "parent_id": 3, "name": "A", "color": "#abcdef", "position": 0},
        {"id": 3, "parent_id": 2, "name": "B", "color": "", "position": 0},
        {"id": 4, "parent_id": 99, "name": "", "color": "#000000", "position": 0},
        {
            "id": 1,
            "parent_id": None,
            "name": "Duplicate",
            "color": "#000000",
            "position": 0,
        },
    ]
    payload["links"] = [
        {
            "id": 1,
            "url": "javascript:alert(document.cookie)",
            "title": "Bad link",
            "thumb": "../../secret.webp",
            "thumb_kind": "image",
        },
        {
            "id": 2,
            "url": "https://example.com/ok",
            "title": "<img src=x onerror=alert(1)>",
            "description": "line one\n<script>alert(1)</script>",
            "group_id": 99,
            "thumb": "../../secret.webp",
            "thumb_kind": "huge",
            "pinned": "yes",
            "broken": "1",
        },
        {"id": 2, "url": "https://example.com/duplicate", "title": "Duplicate"},
        {"id": "3", "url": "https://example.com/string-id", "title": "String id"},
    ]

    library = parse_sync_payload(payload)

    groups = {group["id"]: group for group in library.groups}
    assert set(groups) == {1, 2, 3}
    assert groups[1]["name"] == "<b>Home</b>"  # stored as text, never interpreted
    assert groups[1]["color"] == ""  # invalid CSS is discarded
    assert groups[2]["parent_id"] is None  # A/B cycle is broken
    assert groups[3]["parent_id"] is None
    assert len(library.links) == 1
    link = library.links[0]
    assert link["url"] == "https://example.com/ok"
    assert link["title"].startswith("<img")  # remains text for textContent
    assert link["group_id"] is None
    assert link["thumb"] == ""
    assert link["thumb_kind"] == "icon"
    assert link["pinned"] is False
    assert link["broken"] is False


def test_parse_sync_payload_flattens_more_than_one_subgroup_level() -> None:
    payload = _payload()
    payload["groups"] = [
        {"id": 1, "parent_id": None, "name": "Root", "color": "#111111", "position": 0},
        {"id": 2, "parent_id": 1, "name": "Child", "color": "#222222", "position": 0},
        {
            "id": 3,
            "parent_id": 2,
            "name": "Grandchild",
            "color": "#333333",
            "position": 0,
        },
    ]
    library = parse_sync_payload(payload)
    groups = {group["id"]: group for group in library.groups}
    assert groups[1]["parent_id"] is None
    assert groups[2]["parent_id"] == 1
    assert groups[3]["parent_id"] is None


@pytest.mark.parametrize(
    "payload",
    [
        None,
        [],
        {},
        {
            "format": "tilemark-sync",
            "version": 2,
            "install": "x",
            "username": "u",
            "groups": [],
            "links": [],
        },
        {
            "format": "other",
            "version": 1,
            "install": "x",
            "username": "u",
            "groups": [],
            "links": [],
        },
        {
            "format": "tilemark-sync",
            "version": 1,
            "install": "",
            "username": "u",
            "groups": [],
            "links": [],
        },
        {
            "format": "tilemark-sync",
            "version": 1,
            "install": "x",
            "username": "",
            "groups": [],
            "links": [],
        },
        {
            "format": "tilemark-sync",
            "version": 1,
            "install": "x",
            "username": "u",
            "groups": {},
            "links": [],
        },
    ],
)
def test_parse_sync_payload_rejects_malformed_responses(payload: object) -> None:
    with pytest.raises(SyncFormatError):
        parse_sync_payload(payload)


def test_parse_sync_payload_reports_follower_conflict() -> None:
    with pytest.raises(SyncUnavailableError):
        parse_sync_payload(
            {
                "sync": 1,
                "error": "That account is itself a copy of another TileMark. Follow the original.",
            }
        )


def test_status_payload_is_parsed() -> None:
    status = parse_status_payload(status_payload())
    assert status.app_version == "2.19.0"
    assert (status.links, status.broken) == (128, 2)
    assert status.link_check is not None
    assert status.link_check.finished == datetime(2026, 12, 20, 3, 10, tzinfo=UTC)
    assert [cloud.id for cloud in status.clouds] == ["onedrive", "google"]
    assert status.cloud("onedrive") is status.clouds[0]
    assert status.cloud("dropbox") is None
    assert status.follower(4) is status.followers[1]
    assert status.follower(5) is None


def test_status_payload_tolerates_bad_values() -> None:
    status = parse_status_payload(
        {
            "format": "tilemark-status",
            "version": 1,
            "app": "2.19",
            "links": "many",
            "last_check": "yesterday",
            "link_check": {"finished": "2026-12-20T03:10:00"},
            "backup": [],
            "clouds": [
                {"id": "../x", "name": "Bad id"},
                {"id": "onedrive"},
                "text",
                {"id": "google", "name": "Google Drive", "last_upload": 5},
                {"id": "google", "name": "Twice"},
            ],
            "following": "links.example.com",
            "followers": [{"id": 0}, {"id": 7, "name": " "}, {"id": 7, "name": "b"}],
        }
    )
    assert status.app_version == ""
    assert status.links == 0
    assert status.last_check is None
    assert status.link_check is None
    assert status.backup is None
    assert status.following is None
    assert [(cloud.name, cloud.last_upload) for cloud in status.clouds] == [
        ("Google Drive", None)
    ]
    assert [(item.id, item.name) for item in status.followers] == [(7, "7")]


@pytest.mark.parametrize(
    "payload", [None, [], {}, {"format": "tilemark-status", "version": 2}]
)
def test_status_payload_rejects_other_formats(payload: Any) -> None:
    with pytest.raises(SyncFormatError):
        parse_status_payload(payload)
