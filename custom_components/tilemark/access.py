"""Access checks shared by the page, actions and entities."""

from __future__ import annotations

from homeassistant.config_entries import ConfigEntry

from .const import CONF_ALLOW_ALL_USERS, CONF_OWNER_USER_ID


def user_may_view(entry: ConfigEntry, user_id: str | None) -> bool:
    """Return whether a signed-in Home Assistant user may view this library.

    An entry shared with all Home Assistant users is readable by any signed-in
    user. A private entry is readable by its owner. Entries made by version
    0.1.0 have no recorded owner; they remain readable by signed-in users until
    reconfigured or recreated, matching the warning shown on the page.
    """
    if entry.data.get(CONF_ALLOW_ALL_USERS, False):
        return True
    if not user_id:
        return False
    owner = str(entry.data.get(CONF_OWNER_USER_ID) or "")
    if not owner:
        return True
    return user_id == owner


def user_may_refresh(entry: ConfigEntry, user_id: str | None) -> bool:
    """Return whether a service caller may refresh this entry.

    A call without a user context comes from Home Assistant itself or a
    scheduled automation, so it is allowed. An interactive call from a
    signed-in user must pass the same owner/sharing check as the page. This
    check is what prevents another HA user from using tilemark.refresh or the
    Refresh button on an entry they cannot view.
    """
    return user_id is None or user_may_view(entry, user_id)
