"""Constants for the TileMark integration."""

from __future__ import annotations

from datetime import timedelta

DOMAIN = "tilemark"
NAME = "TileMark"

CONF_BASE_URL = "base_url"
CONF_API_KEY = "sync_key"
CONF_ALLOW_ALL_USERS = "allow_all_users"
CONF_OWNER_USER_ID = "owner_user_id"

DATA_COORDINATORS = "tilemark_coordinators"

PANEL_ELEMENT = "tilemark-panel"
PANEL_ICON = "mdi:bookmark-multiple"
PANEL_ASSET_PATH = "/tilemark_static/tilemark-panel.js"
PANEL_URL_PREFIX = "tilemark-"

UPDATE_INTERVAL = timedelta(minutes=5)
REQUEST_TIMEOUT = 30
PICTURE_TIMEOUT = 60

# TileMark allows a sync response up to 100 MiB and a picture up to 20 MiB.
# Keep the same picture limit and a smaller metadata limit: a library that
# needs more than this is not useful as a sidebar page.
MAX_SYNC_BYTES = 20 * 1024 * 1024
MAX_PICTURE_BYTES = 20 * 1024 * 1024
MAX_GROUPS = 5_000
MAX_LINKS = 50_000

USER_AGENT = "HomeAssistant-TileMark/0.2.0"


def panel_url_path(entry_id: str) -> str:
    """Return the frontend URL path for a config entry's page."""
    return f"{PANEL_URL_PREFIX}{entry_id}"
