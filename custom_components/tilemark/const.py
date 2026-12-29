"""Constants for the TileMark integration."""

from __future__ import annotations

from datetime import timedelta

DOMAIN = "tilemark"
NAME = "TileMark"

CONF_BASE_URL = "base_url"
CONF_API_KEY = "sync_key"
CONF_ALLOW_ALL_USERS = "allow_all_users"
CONF_OWNER_USER_ID = "owner_user_id"
CONF_SCAN_INTERVAL = "scan_interval_minutes"
CONF_SIDEBAR_TITLE = "sidebar_title"

DATA_COORDINATORS = "tilemark_coordinators"

DEFAULT_SCAN_INTERVAL_MINUTES = 5
MIN_SCAN_INTERVAL_MINUTES = 1
MAX_SCAN_INTERVAL_MINUTES = 24 * 60

DEFAULT_SIDEBAR_TITLE = NAME
MAX_SIDEBAR_TITLE_LENGTH = 50

# Home Assistant's frontend turns a custom panel's title into the translation
# key ``panel.<title>``. These built-in panel keys would therefore replace a
# chosen sidebar name with another label (for example "home" -> "Overview").
RESERVED_SIDEBAR_TITLES = frozenset(
    {
        "apps",
        "calendar",
        "climate",
        "config",
        "demo",
        "energy",
        "history",
        "home",
        "light",
        "logbook",
        "maintenance",
        "map",
        "media_browser",
        "notfound",
        "profile",
        "security",
        "states",
        "todo",
    }
)

MANUAL_REFRESH_COOLDOWN_SECONDS = 30
PAGE_AUTO_POLL_SECONDS = 15

SERVICE_REFRESH = "refresh"
ATTR_ENTRY_ID = "entry_id"

PANEL_ELEMENT = "tilemark-panel"
PANEL_ICON = "tilemark:logo"
ICONSET_ASSET_PATH = "/tilemark_static/tilemark-iconset.js"
PANEL_ASSET_PATH = "/tilemark_static/tilemark-panel.js"
CARD_ASSET_PATH = "/tilemark_static/tilemark-card.js"
PANEL_URL_PREFIX = "tilemark-"

# The most links one dashboard card can ask for.
MAX_CARD_LINKS = 100

UPDATE_INTERVAL = timedelta(minutes=DEFAULT_SCAN_INTERVAL_MINUTES)
# How often to ask again when the server says that this key cannot read the
# server status, or that it does not know that address. That rarely changes.
STATUS_RETRY_INTERVAL = timedelta(hours=1)
REQUEST_TIMEOUT = 30
PICTURE_TIMEOUT = 60

# The same limits as a TileMark that follows another one: a sync response up to
# 100 MiB and a picture up to 20 MiB. MAX_LINKS links fit in it.
MAX_SYNC_BYTES = 100 * 1024 * 1024
MAX_STATUS_BYTES = 1024 * 1024
MAX_PICTURE_BYTES = 20 * 1024 * 1024
MAX_GROUPS = 5_000
MAX_LINKS = 50_000
MAX_CLOUDS = 20
MAX_FOLLOWERS = 500

USER_AGENT = "HomeAssistant-TileMark/0.7.0"


def panel_url_path(entry_id: str) -> str:
    """Return the frontend URL path for a config entry's page."""
    return f"{PANEL_URL_PREFIX}{entry_id}"
