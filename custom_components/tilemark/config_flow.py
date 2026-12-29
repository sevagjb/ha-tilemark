"""Config, reauthentication and reconfigure flows for TileMark."""

from __future__ import annotations

import logging
from collections.abc import Mapping
from typing import Any

import voluptuous as vol
from homeassistant import const as ha_const
from homeassistant.components import frontend
from homeassistant.components.http import KEY_HASS_USER
from homeassistant.config_entries import (
    ConfigEntry,
    ConfigFlow,
    ConfigFlowResult,
    OptionsFlowWithReload,
)
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.http import current_request
from homeassistant.helpers.selector import (
    BooleanSelector,
    NumberSelector,
    NumberSelectorConfig,
    NumberSelectorMode,
    TextSelector,
    TextSelectorConfig,
    TextSelectorType,
)

from .api import (
    TileMarkBlocked,
    TileMarkCannotConnect,
    TileMarkClient,
    TileMarkError,
    TileMarkInvalidAuth,
    TileMarkInvalidResponse,
    TileMarkStatusNotPermitted,
    TileMarkSyncUnavailable,
)
from .const import (
    CONF_ALLOW_ALL_USERS,
    CONF_API_KEY,
    CONF_BASE_URL,
    CONF_OWNER_USER_ID,
    CONF_SCAN_INTERVAL,
    CONF_SIDEBAR_TITLE,
    DOMAIN,
    MAX_SCAN_INTERVAL_MINUTES,
    MIN_SCAN_INTERVAL_MINUTES,
    NAME,
    panel_url_path,
)
from .coordinator import (
    SidebarTitleError,
    clean_sidebar_title,
    library_unique_id,
    scan_interval_minutes,
    sidebar_title,
)
from .model import SyncLibrary, normalize_base_url
from .session import async_create_tilemark_session

_LOGGER = logging.getLogger(__name__)


def _clear_panel_title_override(hass: HomeAssistant, entry_id: str) -> None:
    """Remove a title saved by Home Assistant's Edit sidebar dialog, if supported.

    The frontend applies that stored override after the title supplied by
    ``panel_custom``. This cleanup is best-effort because it uses frontend
    storage details that are not a public API; if Home Assistant renames or
    removes them, Configure must still save the options. Other per-panel
    overrides (icon, visibility, admin requirement) are left intact.
    """
    config_key = getattr(frontend, "DATA_PANELS_CONFIG", None)
    store_key = getattr(frontend, "DATA_PANELS_STORE", None)
    save_delay = getattr(frontend, "PANELS_SAVE_DELAY", None)
    event_type = getattr(ha_const, "EVENT_PANELS_UPDATED", None)
    if any(value is None for value in (config_key, store_key, save_delay, event_type)):
        _LOGGER.debug(
            "Skipping sidebar title override cleanup: Home Assistant "
            "frontend internals are unavailable"
        )
        return
    panels_config = hass.data.get(config_key)
    store = hass.data.get(store_key)
    if not isinstance(panels_config, dict) or not hasattr(store, "async_delay_save"):
        return
    url_path = panel_url_path(entry_id)
    override = panels_config.get(url_path)
    if not override or "title" not in override:
        return
    updated = dict(override)
    updated.pop("title", None)
    if updated:
        panels_config[url_path] = updated
    else:
        panels_config.pop(url_path, None)
    store.async_delay_save(lambda: panels_config, save_delay)
    hass.bus.async_fire(event_type)


class InvalidBaseUrl(ValueError):
    """The address entered is not a usable TileMark base URL."""


def _request_user_id() -> str:
    """Return the Home Assistant user making the current HTTP flow request.

    Config-flow context does not include the signed-in Home Assistant user for
    a normal user flow, so it cannot be used to record page ownership. The
    HTTP request that drives the flow is available through Home Assistant's
    request context while a step runs. Background flows (reauth) have no
    request and intentionally return an empty string.
    """
    request = current_request.get()
    if request is None:
        return ""
    user = request.get(KEY_HASS_USER)
    return str(user.id) if user is not None else ""


async def _async_validate(
    hass: HomeAssistant, raw_base_url: Any, raw_key: Any
) -> tuple[str, SyncLibrary, bool]:
    """Normalize the address and verify the key with read-only requests.

    The last value is True when the server has sensors that this key cannot
    read. That is no error, but the person has to know why they are missing.
    """
    try:
        base_url = normalize_base_url(raw_base_url)
    except (TypeError, ValueError) as err:
        raise InvalidBaseUrl(str(err)) from err

    api_key = raw_key.strip() if isinstance(raw_key, str) else ""
    if not api_key:
        raise TileMarkInvalidAuth("The sync key is empty.")
    if len(api_key) > 1024:
        raise TileMarkInvalidAuth("The sync key is too long.")

    session = async_create_tilemark_session(hass, auto_cleanup=False)
    try:
        client = TileMarkClient(session, base_url, api_key)
        fetched = await client.async_fetch_library()
        if fetched.library is None:
            raise TileMarkInvalidResponse("TileMark returned no library.")
        return base_url, fetched.library, await _async_lacks_sensors(client)
    finally:
        # A flow has no config entry to own this session yet. Detach the
        # Home Assistant connector so no per-flow session is left behind.
        session.detach()


async def _async_lacks_sensors(client: TileMarkClient) -> bool:
    """Return whether the server refuses its status to this valid key."""
    try:
        await client.async_fetch_status()
    except TileMarkStatusNotPermitted:
        return True
    except TileMarkError:
        # An older server, or a passing problem: the key is still fine.
        return False
    return False


def _error_for(err: Exception) -> str:
    """Map validation failures to translation keys in strings.json."""
    if isinstance(err, InvalidBaseUrl):
        return "invalid_url"
    if isinstance(err, TileMarkInvalidAuth):
        return "invalid_auth"
    if isinstance(err, TileMarkInvalidResponse):
        return "invalid_response"
    if isinstance(err, TileMarkSyncUnavailable):
        return "sync_unavailable"
    if isinstance(err, TileMarkBlocked):
        return "blocked"
    if isinstance(err, TileMarkCannotConnect):
        return "cannot_connect"
    return "unknown"


class TileMarkConfigFlow(ConfigFlow, domain=DOMAIN):
    """Connect to an existing TileMark server with a sync key."""

    VERSION = 1

    @staticmethod
    @callback
    def async_get_options_flow(config_entry: ConfigEntry) -> TileMarkOptionsFlow:
        """Return the options flow for the polling interval."""
        return TileMarkOptionsFlow()

    async def async_step_user(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Ask for the server address and a read-only sync key."""
        errors: dict[str, str] = {}
        if user_input is not None:
            try:
                base_url, library, no_sensors = await _async_validate(
                    self.hass, user_input[CONF_BASE_URL], user_input[CONF_API_KEY]
                )
            except (
                InvalidBaseUrl,
                TileMarkInvalidAuth,
                TileMarkInvalidResponse,
                TileMarkSyncUnavailable,
                TileMarkCannotConnect,
            ) as err:
                errors["base"] = _error_for(err)
            except Exception:
                _LOGGER.exception("Unexpected error while validating a TileMark server")
                errors["base"] = "unknown"
            else:
                await self.async_set_unique_id(library_unique_id(library))
                self._abort_if_unique_id_configured()
                return self.async_create_entry(
                    title=f"{NAME} – {library.username}",
                    description="no_sensors" if no_sensors else None,
                    data={
                        CONF_BASE_URL: base_url,
                        CONF_API_KEY: user_input[CONF_API_KEY].strip(),
                        CONF_ALLOW_ALL_USERS: bool(
                            user_input.get(CONF_ALLOW_ALL_USERS, False)
                        ),
                        CONF_OWNER_USER_ID: _request_user_id()
                        or str(self.context.get("user_id") or ""),
                    },
                )

        return self.async_show_form(
            step_id="user",
            data_schema=vol.Schema(
                {
                    vol.Required(CONF_BASE_URL): TextSelector(
                        TextSelectorConfig(type=TextSelectorType.URL)
                    ),
                    vol.Required(CONF_API_KEY): TextSelector(
                        TextSelectorConfig(type=TextSelectorType.PASSWORD)
                    ),
                    vol.Optional(
                        CONF_ALLOW_ALL_USERS, default=False
                    ): BooleanSelector(),
                }
            ),
            errors=errors,
        )

    async def async_step_reauth(
        self, entry_data: Mapping[str, Any]
    ) -> ConfigFlowResult:
        """Start reauthentication after the sync key stops working."""
        return await self.async_step_reauth_confirm()

    async def async_step_reauth_confirm(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Ask for a replacement sync key for the same server and account."""
        entry = self._get_reauth_entry()
        errors: dict[str, str] = {}
        if user_input is not None:
            try:
                _base_url, library, no_sensors = await _async_validate(
                    self.hass,
                    entry.data[CONF_BASE_URL],
                    user_input[CONF_API_KEY],
                )
            except (
                InvalidBaseUrl,
                TileMarkInvalidAuth,
                TileMarkInvalidResponse,
                TileMarkSyncUnavailable,
                TileMarkCannotConnect,
            ) as err:
                errors["base"] = _error_for(err)
            except Exception:
                _LOGGER.exception("Unexpected error while validating a TileMark server")
                errors["base"] = "unknown"
            else:
                unique_id = library_unique_id(library)
                if unique_id != entry.unique_id:
                    # The same username at the same address on another
                    # installation: the server was reset or set up again.
                    old_username = (entry.unique_id or "").partition(":")[2]
                    if (
                        library.username.casefold() != old_username
                        or self.hass.config_entries.async_entry_for_domain_unique_id(
                            DOMAIN, unique_id
                        )
                    ):
                        return self.async_abort(reason="wrong_account")
                return self.async_update_reload_and_abort(
                    entry,
                    unique_id=unique_id,
                    data_updates={CONF_API_KEY: user_input[CONF_API_KEY].strip()},
                    reason=(
                        "reauth_successful_no_sensors"
                        if no_sensors
                        else "reauth_successful"
                    ),
                )

        return self.async_show_form(
            step_id="reauth_confirm",
            data_schema=vol.Schema(
                {
                    vol.Required(CONF_API_KEY): TextSelector(
                        TextSelectorConfig(type=TextSelectorType.PASSWORD)
                    )
                }
            ),
            errors=errors,
            description_placeholders={"server": entry.data[CONF_BASE_URL]},
        )

    async def async_step_reconfigure(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Move to another server or account, or change who may view the page."""
        entry = self._get_reconfigure_entry()
        errors: dict[str, str] = {}
        if user_input is not None:
            # TileMark shows a key only once, so an empty field keeps it.
            api_key = (user_input.get(CONF_API_KEY) or "").strip() or entry.data[
                CONF_API_KEY
            ]
            try:
                base_url, library, no_sensors = await _async_validate(
                    self.hass, user_input[CONF_BASE_URL], api_key
                )
            except (
                InvalidBaseUrl,
                TileMarkInvalidAuth,
                TileMarkInvalidResponse,
                TileMarkSyncUnavailable,
                TileMarkCannotConnect,
            ) as err:
                errors["base"] = _error_for(err)
            except Exception:
                _LOGGER.exception("Unexpected error while validating a TileMark server")
                errors["base"] = "unknown"
            else:
                unique_id = library_unique_id(library)
                existing = self.hass.config_entries.async_entry_for_domain_unique_id(
                    DOMAIN, unique_id
                )
                if existing is not None and existing.entry_id != entry.entry_id:
                    return self.async_abort(reason="already_configured")
                data_updates: dict[str, Any] = {
                    CONF_BASE_URL: base_url,
                    CONF_API_KEY: api_key,
                    CONF_ALLOW_ALL_USERS: bool(
                        user_input.get(CONF_ALLOW_ALL_USERS, False)
                    ),
                }
                # Entries made by version 0.1.0 have no recorded owner because
                # the real Home Assistant flow context has no user_id. Let the
                # user who reconfigures such an entry claim ownership again.
                # The same goes for an owner who is no longer a user here:
                # nobody could open the page otherwise.
                current_user_id = _request_user_id()
                owner = entry.data.get(CONF_OWNER_USER_ID)
                if current_user_id and (
                    not owner or await self.hass.auth.async_get_user(owner) is None
                ):
                    data_updates[CONF_OWNER_USER_ID] = current_user_id
                return self.async_update_reload_and_abort(
                    entry,
                    unique_id=unique_id,
                    title=f"{NAME} – {library.username}",
                    data_updates=data_updates,
                    reason=(
                        "reconfigure_successful_no_sensors"
                        if no_sensors
                        else "reconfigure_successful"
                    ),
                )

        return self.async_show_form(
            step_id="reconfigure",
            data_schema=vol.Schema(
                {
                    vol.Required(
                        CONF_BASE_URL, default=entry.data[CONF_BASE_URL]
                    ): TextSelector(TextSelectorConfig(type=TextSelectorType.URL)),
                    vol.Optional(CONF_API_KEY): TextSelector(
                        TextSelectorConfig(type=TextSelectorType.PASSWORD)
                    ),
                    vol.Optional(
                        CONF_ALLOW_ALL_USERS,
                        default=bool(entry.data.get(CONF_ALLOW_ALL_USERS, False)),
                    ): BooleanSelector(),
                }
            ),
            errors=errors,
        )


class TileMarkOptionsFlow(OptionsFlowWithReload):
    """Change the sidebar name and how often TileMark is checked."""

    async def async_step_init(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Show and save the sidebar name and the check interval."""
        errors: dict[str, str] = {}
        if user_input is not None:
            try:
                title = clean_sidebar_title(user_input.get(CONF_SIDEBAR_TITLE, ""))
            except SidebarTitleError as err:
                errors[CONF_SIDEBAR_TITLE] = err.error_key
            else:
                if title != sidebar_title(self.config_entry):
                    _clear_panel_title_override(self.hass, self.config_entry.entry_id)
                return self.async_create_entry(
                    data={
                        CONF_SIDEBAR_TITLE: title,
                        CONF_SCAN_INTERVAL: int(user_input[CONF_SCAN_INTERVAL]),
                    }
                )

        current = user_input or {}
        return self.async_show_form(
            step_id="init",
            data_schema=vol.Schema(
                {
                    vol.Optional(
                        CONF_SIDEBAR_TITLE,
                        default=current.get(
                            CONF_SIDEBAR_TITLE, sidebar_title(self.config_entry)
                        ),
                    ): TextSelector(),
                    vol.Required(
                        CONF_SCAN_INTERVAL,
                        default=current.get(
                            CONF_SCAN_INTERVAL,
                            scan_interval_minutes(self.config_entry),
                        ),
                    ): NumberSelector(
                        NumberSelectorConfig(
                            min=MIN_SCAN_INTERVAL_MINUTES,
                            max=MAX_SCAN_INTERVAL_MINUTES,
                            step=1,
                            mode=NumberSelectorMode.BOX,
                            unit_of_measurement="minutes",
                            translation_key="scan_interval",
                        )
                    ),
                }
            ),
            errors=errors,
        )
