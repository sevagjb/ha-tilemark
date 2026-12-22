"""The sensors about the whole TileMark server, end to end."""

from __future__ import annotations

import json
from datetime import timedelta
from pathlib import Path
from typing import Any

import pytest
from homeassistant.config_entries import (
    SOURCE_REAUTH,
    SOURCE_RECONFIGURE,
    SOURCE_USER,
    ConfigEntryState,
)
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.setup import async_setup_component
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import async_fire_time_changed
from status_payload import status_payload
from test_integration import (
    KEY,
    NEW_KEY,
    RemoteTileMark,
    _create_entry,
    _entity_entry_for,
    _state_for,
    remote_tilemark,  # noqa: F401 - pytest fixture
)

from custom_components.tilemark.const import (
    CONF_API_KEY,
    CONF_BASE_URL,
    DATA_COORDINATORS,
    DOMAIN,
)
from custom_components.tilemark.coordinator import StatusAccess
from custom_components.tilemark.diagnostics import (
    async_get_config_entry_diagnostics,
)

ALWAYS = {"status_links", "status_broken", "status_last_check", "status_link_check"}
EVERYTHING = ALWAYS | {
    "status_last_backup",
    "status_backup_encryption",
    "status_cloud_onedrive",
    "status_cloud_onedrive_last_upload",
    "status_cloud_google",
    "status_cloud_google_last_upload",
    "status_main_server",
    "status_follows",
    "status_main_server_last_sync",
    "status_follower_3",
}


def _status_keys(hass: HomeAssistant, entry: Any) -> set[str]:
    return {
        key
        for item in er.async_entries_for_config_entry(
            er.async_get(hass), entry.entry_id
        )
        if (key := item.unique_id.removeprefix(f"{entry.entry_id}_")).startswith(
            "status_"
        )
    }


def _status(hass: HomeAssistant, entry: Any) -> Any:
    return hass.data[DATA_COORDINATORS][entry.entry_id].server_status


async def _refresh(hass: HomeAssistant, entry: Any) -> None:
    await _status(hass, entry).async_refresh()
    await hass.async_block_till_done()


async def test_all_server_sensors_on_the_device_of_a_private_entry(
    hass: HomeAssistant,
    remote_tilemark: RemoteTileMark,  # noqa: F811
    hass_admin_user: Any,
) -> None:
    remote_tilemark.status = status_payload()
    entry = await _create_entry(hass, remote_tilemark, hass_admin_user.id)

    # The key of the integration itself (follower 4) is left out.
    assert _status_keys(hass, entry) == EVERYTHING
    expected = {
        "status_links": ("128", "TileMark Server links"),
        "status_broken": ("2", "TileMark Server broken links"),
        "status_last_check": ("2026-12-20T03:10:00+00:00", "TileMark Last link check"),
        "status_last_backup": ("2026-12-21T02:00:00+00:00", "TileMark Last backup"),
        "status_backup_encryption": ("on", "TileMark Backup encryption"),
        "status_cloud_onedrive": ("on", "TileMark OneDrive"),
        "status_cloud_onedrive_last_upload": (
            "2026-12-21T02:01:00+00:00",
            "TileMark OneDrive last upload",
        ),
        "status_cloud_google": ("off", "TileMark Google Drive"),
        "status_cloud_google_last_upload": (
            "unknown",
            "TileMark Google Drive last upload",
        ),
        "status_main_server": ("on", "TileMark Main server"),
        "status_follows": ("links.example.com", "TileMark Follows"),
        "status_main_server_last_sync": (
            "2026-12-21T09:00:00+00:00",
            "TileMark Main server last sync",
        ),
        "status_follower_3": ("on", "TileMark Follower Office Docker"),
        # An old check is not reported as a new event.
        "status_link_check": ("unknown", "TileMark Link check"),
    }
    for key, (value, name) in expected.items():
        state = _state_for(hass, entry, key)
        assert (state.state, state.attributes["friendly_name"]) == (value, name), key
    follower = _state_for(hass, entry, "status_follower_3")
    assert follower.attributes["address"] == "203.0.113.7"

    # The account's own counts still depend on sharing, and Last sync of the
    # integration is another entity than that of the main server.
    assert _entity_entry_for(hass, entry, "links") is None
    assert _entity_entry_for(hass, entry, "last_sync") is not None

    registry = dr.async_get(hass)
    devices = dr.async_entries_for_config_entry(registry, entry.entry_id)
    assert [device.sw_version for device in devices] == ["2.19.0"]


@pytest.mark.parametrize(
    ("status", "access"),
    [
        (None, StatusAccess.NOT_SUPPORTED),
        ("forbidden", StatusAccess.NOT_PERMITTED),
        ("broken", StatusAccess.UNKNOWN),
        ("blocked", StatusAccess.BLOCKED),
    ],
)
async def test_without_a_server_status_everything_else_works(
    hass: HomeAssistant,
    remote_tilemark: RemoteTileMark,  # noqa: F811
    hass_admin_user: Any,
    status: str | None,
    access: StatusAccess,
) -> None:
    remote_tilemark.status = status
    entry = await _create_entry(
        hass, remote_tilemark, hass_admin_user.id, allow_all=True
    )

    assert entry.state is ConfigEntryState.LOADED
    assert _status(hass, entry).access is access
    assert _status_keys(hass, entry) == set()
    assert _state_for(hass, entry, "server_reachable").state == "on"
    assert _state_for(hass, entry, "links").state == "2"
    assert not list(entry.async_get_active_flows(hass, {SOURCE_REAUTH}))


async def test_unsupported_status_is_asked_hourly_and_appears_later(
    hass: HomeAssistant,
    remote_tilemark: RemoteTileMark,  # noqa: F811
    hass_admin_user: Any,
) -> None:
    entry = await _create_entry(hass, remote_tilemark, hass_admin_user.id)
    # Once by the setup form, and once by the entry itself.
    assert len(remote_tilemark.status_calls) == 2
    remote_tilemark.status = status_payload()

    async_fire_time_changed(hass, dt_util.utcnow() + timedelta(minutes=6))
    await hass.async_block_till_done(wait_background_tasks=True)
    assert len(remote_tilemark.status_calls) == 2

    async_fire_time_changed(hass, dt_util.utcnow() + timedelta(minutes=61))
    await hass.async_block_till_done(wait_background_tasks=True)
    assert len(remote_tilemark.status_calls) == 3
    assert _status_keys(hass, entry) == EVERYTHING
    assert _status(hass, entry).update_interval == timedelta(minutes=5)


async def test_entities_come_and_go_with_what_the_server_uses(
    hass: HomeAssistant,
    remote_tilemark: RemoteTileMark,  # noqa: F811
    hass_admin_user: Any,
) -> None:
    minimal = status_payload() | {
        "last_check": None,
        "link_check": None,
        "backup": None,
        "clouds": [],
        "following": None,
        "followers": [],
    }
    remote_tilemark.status = minimal
    entry = await _create_entry(hass, remote_tilemark, hass_admin_user.id)
    assert _status_keys(hass, entry) == ALWAYS
    assert _state_for(hass, entry, "status_last_check").state == "unknown"

    remote_tilemark.status = status_payload()
    await _refresh(hass, entry)
    assert _status_keys(hass, entry) == EVERYTHING

    # A renamed sync key keeps its entity, and shows the new name.
    renamed = status_payload()
    renamed["followers"][0] |= {"name": "Cabin", "connected": False}
    remote_tilemark.status = renamed
    await _refresh(hass, entry)
    follower = _state_for(hass, entry, "status_follower_3")
    assert follower.state == "off"
    assert follower.attributes["friendly_name"] == "TileMark Follower Cabin"

    remote_tilemark.status = minimal
    await _refresh(hass, entry)
    assert _status_keys(hass, entry) == ALWAYS

    # And what comes back is created again.
    remote_tilemark.status = status_payload()
    await _refresh(hass, entry)
    assert _state_for(hass, entry, "status_cloud_onedrive").state == "on"

    # Something that went away while Home Assistant was not running.
    assert await hass.config_entries.async_unload(entry.entry_id)
    remote_tilemark.status = minimal
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    assert _status_keys(hass, entry) == ALWAYS


async def test_losing_access_keeps_entities_and_never_asks_to_sign_in(
    hass: HomeAssistant,
    remote_tilemark: RemoteTileMark,  # noqa: F811
    hass_admin_user: Any,
) -> None:
    remote_tilemark.status = status_payload()
    entry = await _create_entry(hass, remote_tilemark, hass_admin_user.id)

    for problem in ("broken", "forbidden", None):
        remote_tilemark.status = problem
        await _refresh(hass, entry)
        assert _status_keys(hass, entry) == EVERYTHING
        assert _state_for(hass, entry, "status_links").state == "unavailable"
        assert _state_for(hass, entry, "server_reachable").state == "on"
    assert not list(entry.async_get_active_flows(hass, {SOURCE_REAUTH}))

    remote_tilemark.status = status_payload()
    await _refresh(hass, entry)
    assert _state_for(hass, entry, "status_links").state == "128"

    # A key that is really rejected is still reported, by the library.
    remote_tilemark.expected_key = NEW_KEY
    await _refresh(hass, entry)
    assert not list(entry.async_get_active_flows(hass, {SOURCE_REAUTH}))
    await hass.data[DATA_COORDINATORS][entry.entry_id].async_refresh()
    await hass.async_block_till_done()
    assert len(list(entry.async_get_active_flows(hass, {SOURCE_REAUTH}))) == 1


async def test_unchanged_status_uses_its_own_etag(
    hass: HomeAssistant,
    remote_tilemark: RemoteTileMark,  # noqa: F811
    hass_admin_user: Any,
) -> None:
    remote_tilemark.status = status_payload()
    entry = await _create_entry(hass, remote_tilemark, hass_admin_user.id)
    before = _status(hass, entry).data
    await _refresh(hass, entry)
    first, second = remote_tilemark.status_calls[-2:]
    assert first["if_none_match"] == ""
    assert second["if_none_match"]
    assert second["if_none_match"] != remote_tilemark._etag
    assert _status(hass, entry).data is before


async def test_link_check_event_fires_once_per_check_and_runs_the_readme_automation(
    hass: HomeAssistant,
    remote_tilemark: RemoteTileMark,  # noqa: F811
    hass_admin_user: Any,
    tmp_path: Path,
) -> None:
    remote_tilemark.status = status_payload()
    entry = await _create_entry(hass, remote_tilemark, hass_admin_user.id)
    event_id = _entity_entry_for(hass, entry, "status_link_check").entity_id
    assert event_id == "event.tilemark_link_check"
    messages: list[int] = []
    hass.services.async_register(
        "notify", "phone", lambda call: messages.append(call.data["message"])
    )
    # The automation integration writes example blueprints to the config folder.
    hass.config.config_dir = str(tmp_path)
    assert await async_setup_component(
        hass,
        "automation",
        {
            "automation": {
                "triggers": {
                    "trigger": "event.received",
                    "target": {"entity_id": event_id},
                    "options": {"event_type": ["finished"]},
                },
                "conditions": {
                    "condition": "template",
                    "value_template": (
                        "{{ state_attr('event.tilemark_link_check', 'new_broken')"
                        " | int(0) > 0 }}"
                    ),
                },
                "actions": {
                    "action": "notify.phone",
                    "data": {
                        "message": (
                            "{{ state_attr('event.tilemark_link_check', 'new_broken') }}"
                        )
                    },
                },
            }
        },
    )
    await hass.async_block_till_done()

    def check(finished: str, new_broken: int) -> dict[str, Any]:
        return status_payload() | {
            "link_check": {
                "finished": finished,
                "checked": 130,
                "broken": 5,
                "new_broken": new_broken,
            }
        }

    remote_tilemark.status = check("2026-12-27T03:10:00Z", 3)
    await _refresh(hass, entry)
    fired = hass.states.get(event_id)
    assert fired.state != "unknown"
    assert fired.attributes["event_type"] == "finished"
    assert fired.attributes["checked"] == 130
    assert fired.attributes["broken"] == 5
    assert fired.attributes["new_broken"] == 3
    assert messages == [3]

    # Another value that changes, an outage or a reload is not a new check.
    remote_tilemark.status = check("2026-12-27T03:10:00Z", 3) | {"links": 131}
    await _refresh(hass, entry)
    remote_tilemark.status = "broken"
    await _refresh(hass, entry)
    remote_tilemark.status = check("2026-12-27T03:10:00Z", 3)
    await _refresh(hass, entry)
    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    assert hass.states.get(event_id).state == fired.state
    assert messages == [3]

    # A check that finished during an outage is reported after it.
    remote_tilemark.status = "broken"
    await _refresh(hass, entry)
    remote_tilemark.status = check("2027-01-03T03:10:00Z", 4)
    await _refresh(hass, entry)
    assert messages == [3, 4]

    # So is one that finished while the entry was not loaded.
    assert await hass.config_entries.async_unload(entry.entry_id)
    remote_tilemark.status = check("2027-01-10T03:10:00Z", 0)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    assert hass.states.get(event_id).attributes["new_broken"] == 0


async def test_refresh_button_also_refreshes_the_server_status(
    hass: HomeAssistant,
    remote_tilemark: RemoteTileMark,  # noqa: F811
    hass_admin_user: Any,
) -> None:
    remote_tilemark.status = status_payload()
    entry = await _create_entry(hass, remote_tilemark, hass_admin_user.id)
    remote_tilemark.status = status_payload() | {"links": 129}
    await hass.services.async_call(DOMAIN, "refresh", {}, blocking=True)
    await hass.async_block_till_done()
    assert _state_for(hass, entry, "status_links").state == "129"


async def test_diagnostics_have_no_names_or_addresses_of_the_server(
    hass: HomeAssistant,
    remote_tilemark: RemoteTileMark,  # noqa: F811
    hass_admin_user: Any,
) -> None:
    remote_tilemark.status = status_payload()
    entry = await _create_entry(hass, remote_tilemark, hass_admin_user.id)
    diagnostics = await async_get_config_entry_diagnostics(hass, entry)
    assert diagnostics["server_status"] == {
        "access": "available",
        "last_update_success": True,
        "server_version": "2.19.0",
        "backup": True,
        "following": True,
        "cloud_count": 2,
        "follower_count": 2,
    }
    serialized = json.dumps(diagnostics)
    for private in (KEY, "Office Docker", "203.0.113.7", "links.example.com"):
        assert private not in serialized


@pytest.mark.parametrize(
    ("status", "suffix"),
    [
        ("forbidden", "_no_sensors"),
        (None, ""),
        ("broken", ""),
        ("blocked", ""),
        (status_payload(), ""),
    ],
)
async def test_flows_say_when_the_key_cannot_read_the_sensors(
    hass: HomeAssistant,
    remote_tilemark: RemoteTileMark,  # noqa: F811
    status: dict[str, Any] | str | None,
    suffix: str,
) -> None:
    """Only a refused key gets the message, and it is accepted all the same."""
    remote_tilemark.status = status
    key = {CONF_API_KEY: KEY}
    full = key | {CONF_BASE_URL: remote_tilemark.base_url}
    flows = hass.config_entries.flow

    flow = await flows.async_init(DOMAIN, context={"source": SOURCE_USER})
    created = await flows.async_configure(flow["flow_id"], full)
    await hass.async_block_till_done()
    assert created["description"] == ("no_sensors" if suffix else None)
    entry = created["result"]
    assert entry.state is ConfigEntryState.LOADED

    for source, reason, data in (
        (SOURCE_RECONFIGURE, "reconfigure_successful", full),
        (SOURCE_REAUTH, "reauth_successful", key),
    ):
        flow = await flows.async_init(
            DOMAIN,
            context={"source": source, "entry_id": entry.entry_id},
            data=entry.data if source == SOURCE_REAUTH else None,
        )
        result = await flows.async_configure(flow["flow_id"], data)
        await hass.async_block_till_done()
        assert result["reason"] == reason + suffix
    strings = json.loads(
        Path("custom_components/tilemark/translations/en.json").read_text()
    )["config"]
    assert "no_sensors" in strings["create_entry"]
    assert f"reconfigure_successful{suffix}" in strings["abort"]
    assert f"reauth_successful{suffix}" in strings["abort"]
