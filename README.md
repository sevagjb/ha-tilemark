# TileMark for Home Assistant

This is the Home Assistant companion for **[TileMark](https://github.com/sevagjb/TileMark)**, the self-hosted bookmark manager. The original project, server and apps live in the [TileMark repository](https://github.com/sevagjb/TileMark). This repository contains only the read-only sidebar integration; it does not run a TileMark server, copy its database, or replace the TileMark app for Home Assistant.

See [CHANGELOG.md](CHANGELOG.md) for what changed in each version.

![TileMark sidebar page with sample links](docs/sidebar-preview.png)

*The default **Side panel** layout with sample data. In Home Assistant it appears inside the normal sidebar and top bar.*

| Classic, dark | Workshop, Sections |
| --- | --- |
| ![Classic dark sidebar page](docs/sidebar-dark-preview.png) | ![Workshop sections layout](docs/workshop-sections-preview.png) |

## What it does

- Adds one sidebar page per configured TileMark account, named **TileMark** by default. You can rename it under **Configure** (for example **TileMark Apps**).
- Follows TileMark's original look: the same **Classic** and **Workshop** colour styles, **Auto/Light/Dark** modes, **Side panel** and **Sections** layouts, and **Extra small / Small / Medium / Large** tile sizes.
- Shows that account's own groups, subgroups, links, titles, notes, descriptions, pinned state, broken-link label and pictures.
- Has TileMark's side-panel group list with counts, foldable subgroups, **Broken links**, **Favourites** and **All links** views.
- Lets every group have its own **XS / S / M / L** tile size; a subgroup inherits its parent's size until it gets one of its own.
- Searches across titles, addresses, notes, descriptions and group names; filters by group.
- Defaults to the original TileMark setup — Classic style, Auto mode following Home Assistant, Side panel layout and Medium tiles — rather than the large tile grid from earlier releases.
- Loads pictures through the Home Assistant backend, so the sync key never reaches the browser.
- Checks the server on a configurable interval (default **5 minutes**, set from **1 minute to 24 hours**) with a conditional `ETag` request, plus a throttled **Refresh** button.
- Updates an open sidebar page **automatically** every 15 seconds while the tab is visible. No manual Refresh is needed when the backend receives new links.
- Creates diagnostic **Last sync**, **Server reachable** and **Refresh** entities, plus **Links** and **Broken links** sensors when the library is shared, and a `tilemark.refresh` action for automations.
- Can show the **sensors of your TileMark server** on the same device, without MQTT: links and broken links of all accounts, link checks, backups, cloud storage, the main server and the followers. This needs TileMark 2.19 and a [key made for it](#with-the-sensors-of-the-server).
- Adds a **☰ menu button** to the page header whenever Home Assistant hides its own sidebar (phones, tablets, narrow windows, or the sidebar set to always hidden), so the page can open Home Assistant's navigation drawer.
- Adds a **[dashboard card](#dashboard-card)** with your favourites or one group, as icons, a list or pictures.
- Speaks **English, Dutch, German, French, Spanish and Arabic**, following each person's [Home Assistant language](#language).
- Starts on a **clean page with the logo**, as TileMark itself. Click a group to open it, and click it again to close it.
- Comes back **as you left it**: the same group open or everything closed, and the same search.
- Uses its own monochrome **`tilemark:logo`** sidebar icon, which follows the Home Assistant theme like the built-in icons.
- Keeps the last loaded metadata in memory and marks it as stale if the server is unavailable.
- Has an **Open server** button so adding and editing links stays on the TileMark server.

### What it does not do

This is deliberately a **viewer**, not a full copy of the TileMark editor. You cannot add, edit, delete, reorder or mark links as broken from inside Home Assistant. It does not create one entity per link, does not need MQTT, and does not change the sensors TileMark sends over MQTT; see [Moving from the MQTT sensors](#moving-from-the-mqtt-sensors). It shows only the links belonging to the account whose sync key you enter; groups that other people shared with that account are not part of TileMark's sync API.

A full interactive TileMark page embedded in Home Assistant would be a different design: it would need cross-site cookies or a server-side reverse proxy, and TileMark's strict frame and cross-site rules make that unreliable across browsers. This integration avoids those problems by using TileMark's purpose-built read-only sync API.

## Requirements

- A running external TileMark server, version **2.17 or newer** (the sync v1 API). The [sensors of the server](#sensors-of-the-server) need TileMark **2.19 or newer**; on an older server everything else works as before.
- Home Assistant **2026.12.0 or newer** with custom integrations (Home Assistant OS, Supervised, Container or Core all work). The options screen needs current config-entry APIs, so `hacs.json` declares this minimum. Tested against **Home Assistant 2026.12.2**. Install it through the **Home Assistant Marketplace**, which is part of Home Assistant.
- The TileMark server must be reachable from Home Assistant itself, not just from your browser.
- Use the server's **https** address where possible. Plain `http` works on a trusted network but sends the sync key unencrypted. A self-signed certificate, a login page in front of TileMark (Cloudflare Access and similar), or an HTTP-to-HTTPS redirect is not handled; use the final https address and a valid certificate.

## Install

[![Open your Home Assistant instance and open a repository in the Marketplace.](https://my.home-assistant.io/badges/marketplace_repository.svg)](https://my.home-assistant.io/redirect/marketplace_repository/?owner=sevagjb&repository=ha-tilemark&category=integration)

Click the button to open **TileMark** in your Home Assistant Marketplace. If the Marketplace does not know this repository yet, Home Assistant offers to add it as a custom repository first. This is the integration link for `ha-tilemark`; the app repository button in the [TileMark project](https://github.com/sevagjb/TileMark) is for the separate TileMark server app.

### Marketplace (recommended)

1. Open **Settings → Marketplace**.
2. Open the custom-repositories option and add `https://github.com/sevagjb/ha-tilemark` with category **Integration**.
3. Install **TileMark**, then restart Home Assistant.
4. Go to **Settings → Devices & services → Add integration → TileMark**.

If your GitHub repository has a different owner or name, use that repository URL instead. The manifest currently names `sevagjb/ha-tilemark` as its documentation and issue tracker.

### Manual

Copy `custom_components/tilemark` from this repository into your Home Assistant configuration's `custom_components` folder, restart Home Assistant, then add **TileMark** under **Settings → Devices & services**.

## Get a sync key from your TileMark server

On the external TileMark server, signed in as the account you want to display:

1. Open **👤 Your account → Sync with another TileMark**.
2. Under **Let others sync from this one**, choose **Create sync key** and name it something like *Home Assistant integration*.
3. Copy the key shown once. It starts with `tmsync_`.

A sync key can read that one account's links, notes and pictures and nothing else. It cannot change anything or sign in. Treat it like a password. Create a separate key per TileMark consumer so you can remove one without affecting the other. The same screen lets you remove the key later.

If the account already follows another TileMark, TileMark refuses to provide its library for another follower. Use an account that does not follow another TileMark, or configure the original server instead.

### With the sensors of the server

To also get the [sensors of the server](#sensors-of-the-server), the key must be made for that. On a TileMark **2.19 or newer**, signed in as an **admin**:

1. Under **Let others sync from this one**, tick **For the Home Assistant integration, with the sensors of this server**.
2. Press **Create sync key** and copy the key.
3. **New here?** Enter it when you add the integration. **Do you use the integration already?** Open its entry's menu → **Reconfigure** and enter the new key. Then remove the old key on the server.

Good to know:

- An existing key can't get the sensors later. The choice is made when the key is created.
- Give this key to Home Assistant only. TileMark refuses another TileMark that tries to follow with it.
- If the person who made the key is no longer an admin, the sensors become unavailable. The page keeps working.

## Add the integration

Enter:

| Field | Value |
| --- | --- |
| TileMark server address | The external server's base address, for example `https://links.example.com`. A reverse-proxy path prefix is kept. Do not include `/api/sync`, a query string, a fragment, or a username/password. `/login` and `/save` at the end are removed automatically. |
| Sync key | The `tmsync_...` key created above. |
| Allow all Home Assistant users to view this library | **Off by default.** |

The integration checks the address and key with one read-only `GET /api/sync` request. On success the sidebar page appears immediately as **TileMark**; you do not need to recreate the TileMark account or touch the TileMark app.

### Who can see it

- **Off (default):** only the Home Assistant user who added the config entry can load its data or pictures. Other Home Assistant users who can see the sidebar item get a "This page is private" message.
- **On:** every Home Assistant user who can open the sidebar item can see that TileMark library. They still cannot change anything on the server.

The config entry is owned by the Home Assistant user who created it. Turning the option on or off does not transfer ownership.

**Upgrading from 0.1.0:** version 0.1.0 looked for the setup user in a place Home Assistant does not populate, so its new entries had no recorded owner and could show the "private" page even to their creator. Version 0.1.1 records the signed-in user from the actual setup request. Existing ownerless entries are deliberately left readable by signed-in Home Assistant users after the upgrade so they are not locked out. To restore the default owner-only access for an old entry, open its menu → **Reconfigure** (re-enter the sync key and save), or remove and add the entry again. Reconfiguring records the acting Home Assistant user as owner.

Home Assistant panels are visible to all users or, with a separate setting, only to admins; they cannot be shown to one named non-admin user at a time. The integration therefore enforces privacy at the data endpoints: hiding the page is not the security boundary. Other users may still see the sidebar item even when access is denied. If you need one private library per household member, each person can add their own TileMark account and entry, but each configured page remains in the shared sidebar. If that clutter matters, use one shared TileMark account/library for the household and leave the option on.

### Updating the address, account or sharing option

Open the TileMark integration entry's menu → **Reconfigure**. You can change the server address, the sync key and **Allow all Home Assistant users**. Leave the sync key empty to keep the current one. When the Home Assistant user who set up a private entry no longer exists, the person who saves Reconfigure becomes its owner. Reconfiguring to an account on another server updates the page's identity and title. Going back to an already configured server/account aborts with "already configured".

### Key removed or account no longer readable

If TileMark says that the key is not valid, Home Assistant starts a **reauthentication** flow. Create a new sync key on the same TileMark account and enter it there. This also works when the server was reset and has an account with the same username again. A key for a different account/server is rejected in that flow; use **Reconfigure** to move the entry instead. Renaming the user in TileMark needs nothing: the entry takes over the new name.

A **401 or 403 from something in front of TileMark**, such as a proxy, a firewall or a sign-in page, is not about the key. The page is then marked stale, the log says that the request was refused but not by TileMark, and the integration keeps trying at every check.

This is only about a key that TileMark doesn't accept at all. A valid key that can't read the sensors of the server never starts it.

## Dashboard card

![The three looks of the card: icons, list and pictures](docs/dashboard-card.png)

The card comes with the integration, so there is nothing else to install. After updating, restart Home Assistant and reload the browser once. Then edit a dashboard, choose **Add card** and search for **TileMark**.

| Setting | What it does |
| --- | --- |
| **Library** | Which TileMark page to use. Only there when you have more than one |
| **Show** | **Favourites**, or **One group** that you choose |
| **Include subgroups** | Also show the links of the group's subgroups. On by default |
| **Look** | **Icons** (the most links in the least space), **List** (full names and addresses) or **Pictures** |
| **Title** | Your own title instead of "Favourites" or the group's name |
| **Links to show at most** | Empty means 7 icons, 5 rows or 4 pictures. The highest is 50 |

- A link opens the site in a new tab. The title and **more** open the same group on the TileMark page.
- The links are in the same order as on the TileMark page, and a visible card picks up changes within about 15 seconds of Home Assistant getting them.
- The card uses the colours of your Home Assistant theme, and the language of your profile.
- When TileMark can't be reached, the card keeps the last links and says from when they are.
- The card follows [who can see the library](#who-can-see-it). On a shared dashboard, other users see "This library is private" unless you allow all users.

In YAML:

```yaml
type: custom:tilemark-card
show: group        # or favourites
group: 12          # the group's number; choosing it in the settings fills it in
subgroups: true
look: list         # icons, list or pictures
title: Home lab
limit: 5
```

With more than one TileMark page, `library` is the entry ID of the one to use. The settings fill that in too.

## Entities, refresh action and automations

Each TileMark config entry creates a generic **TileMark** device with the entities below. With a [key made for it](#with-the-sensors-of-the-server), the [sensors of the server](#sensors-of-the-server) are on the same device.

| Entity | Type | Meaning |
| --- | --- | --- |
| **Links** | Sensor | Number of links in this account's own library. Created only while the library is shared with all HA users |
| **Broken links** | Sensor | Number of links TileMark marked as broken. Created only while the library is shared |
| **Last sync** | Diagnostic timestamp sensor | Last successful check of the TileMark server, including an `ETag` not-modified answer. It advances on every successful check, even when the library itself did not change, and keeps its timestamp while the server is down |
| **Server reachable** | Diagnostic connectivity binary sensor | On after a successful check; off when the latest check failed |
| **Refresh** | Diagnostic button | Fetch the latest links and pictures now |

**Why the link-count sensors depend on sharing:** Home Assistant entity states are visible to every Home Assistant user unless an administrator has set up entity permissions. So a private TileMark entry creates only the three diagnostic entities of this table, which do not contain library contents. Turn on **Allow all Home Assistant users to view this library** (or reconfigure it) to opt into the **Links** and **Broken links** sensors as well. Turning sharing off again deletes those two sensors from the entity list instead of leaving them as "no longer provided". When the recorder is running, their long-term statistics are cleared as well. Raw state history remains in the recorder until its normal purge (10 days by default); use `recorder.purge_entities` if you want it removed sooner. Dashboards or automations that reference the deleted count sensors stop working until sharing is enabled again. The page itself stays owner-only while sharing is off. The device name is generic and the entity names come from translation files, so neither repeats the TileMark username.

The usual entity IDs are `sensor.tilemark_last_sync`, `binary_sensor.tilemark_server_reachable`, `button.tilemark_refresh`, `sensor.tilemark_links` and `sensor.tilemark_broken_links` (Home Assistant adds a suffix for additional entries). Existing entries keep any entity IDs that Home Assistant already generated. Find actual IDs under **Settings → Devices & services → TileMark → TileMark**.

**Several TileMark accounts:** every entry's device is called **TileMark**, so a second account gets IDs such as `sensor.tilemark_last_sync_2`. To tell them apart, open each device and rename it (for example **TileMark Ada**); Home Assistant offers to rename the entity IDs to match. The name stays local to your Home Assistant.

While the server is unreachable, the link-count sensors become unavailable when present, **Last sync** keeps the last good timestamp, and **Server reachable** stays available as "off". The Refresh button also stays available so you can retry it.

### Sensors of the server

These are the sensors TileMark can also send over MQTT, read through sync instead. They are about the **whole server**, all accounts together, and not only about the account of this entry.

| Entity | Type | Shows |
| --- | --- | --- |
| **Server links** | Sensor | The number of links of all accounts together |
| **Server broken links** | Sensor | How many of them the last check couldn't reach |
| **Last link check** | Timestamp sensor | When all links were last checked |
| **Link check** | Event | Fires when a check of all links finished, with `checked`, `broken`, `new_broken` and `finished` |
| **Last backup** | Timestamp sensor | When the newest daily backup was made. Only while TileMark makes daily backups, or has some |
| **Backup encryption** | Binary sensor | On when the daily backups are encrypted. There together with **Last backup** |
| **OneDrive**, **Google Drive** | Connectivity binary sensor | Whether the cloud backup is connected. Only while you use it |
| **OneDrive last upload**, **Google Drive last upload** | Timestamp sensor | When the last backup was uploaded |
| **Main server** | Connectivity binary sensor | Whether the connection to the main server works. Only while an account on this server syncs from another TileMark |
| **Follows** | Sensor | The address of that main server |
| **Main server last sync** | Timestamp sensor | When that copy was last up to date, in whole hours |
| **Follower …** | Connectivity binary sensor | One for each other sync key on the server, with the key's name. Its `address` attribute says where it last asked from |

- **Who sees them:** every Home Assistant user, also when the library is private, because Home Assistant entities are visible to all users. That includes the names of your sync keys, the network addresses they are used from and the address of a main server. No link, title or note is part of them. If you don't want this, use an ordinary sync key.
- **They come and go with the server.** A cloud storage, follower or backup that you add or remove in TileMark gets or loses its entities at the next check.
- **When the server can't be reached,** they become unavailable, except **Link check**, which keeps showing the last check. The same happens when the key can't read them any more. They keep their entity IDs for when it works again. If you changed to an ordinary key on purpose, delete them on the device page.
- **This integration's own key** has no **Follower** entity, because **Server reachable** already says whether that connection works.
- **How often:** with every normal check (5 minutes by default) and with **Refresh**. When the server is too old or the key can't read the sensors, Home Assistant asks only once an hour.
- **The TileMark version** of the server is shown on the device page.

**No sensors?** Check these:

1. On the TileMark server, the key you entered says **With sensors** in **👤 Your account → Sync with another TileMark**. If it doesn't, it was made without the tick. That can't be changed: [make a new key](#with-the-sensors-of-the-server) and enter it with **Reconfigure**. From version 0.5.1, Home Assistant also tells you this when you enter such a key.
2. The person who made the key is still an admin on that server.
3. The server runs TileMark 2.19 or newer.
4. In the [diagnostics](#diagnostics), `access` under `server_status` says what the server answered: `available`, `not_permitted` (points 1 and 2), `not_supported` (point 3), or from version 0.5.1 `blocked`: a proxy or firewall in front of TileMark refused `/api/sync/status`. Allow that address there.

A message on your phone when a check finds newly broken links; replace the notify action with your phone:

```yaml
alias: TileMark broken links
triggers:
  - trigger: event.received
    target:
      entity_id: event.tilemark_link_check
    options:
      event_type:
        - finished
conditions:
  - condition: template
    value_template: "{{ state_attr('event.tilemark_link_check', 'new_broken') | int(0) > 0 }}"
actions:
  - action: notify.mobile_app_your_phone
    data:
      title: TileMark
      message: >-
        Found {{ state_attr('event.tilemark_link_check', 'new_broken') }} new broken links
        ({{ state_attr('event.tilemark_link_check', 'broken') }} in total).
```

A check that finishes while Home Assistant restarts is shown afterwards, but may not start this automation.

### Moving from the MQTT sensors

Both can run side by side, so you can move at your own pace:

1. Get the sensors here with a [key made for it](#with-the-sensors-of-the-server).
2. Change your dashboards and automations to the new entities. They have other entity IDs, and their history starts fresh. Three have another name: **Links** is **Server links**, **Broken links** is **Server broken links**, and **Last sync** is **Main server last sync**, because the integration already uses those names for its own account.
3. On that TileMark server, turn off **Send to Home Assistant over MQTT** in **⚙ Settings → Home Assistant sensors**. Its MQTT device disappears.

The integration replaces only the sensors of the server it connects to. If you also run the TileMark app in Home Assistant, that one's own sensors stay on MQTT.

### Refresh from an automation

Use the button:

```yaml
actions:
  - action: button.press
    target:
      entity_id: button.tilemark_refresh
```

Or use the integration's own action. The UI shows a list of configured TileMark entries for `entry_id`; it may be omitted when only one TileMark entry exists:

```yaml
actions:
  - action: tilemark.refresh
    data:
      entry_id: YOUR_CONFIG_ENTRY_ID
```

The sidebar's **Refresh**, the button and `tilemark.refresh` share one **30-second cooldown per entry**. A too-soon request is rejected; on the page the button and a countdown explain the wait. Automatic server checks and the 15-second page poll are not affected. Interactive calls from a signed-in Home Assistant user must have the same owner/sharing access as the page; another user cannot refresh an entry they cannot view. An automation or internal call without a user context is allowed.

### Options: sidebar name and check interval

Open **Settings → Devices & services → TileMark → Configure** and set **Sidebar name** to choose how this page is called in the sidebar, up to 50 characters. Leave it empty for **TileMark**. With several TileMark accounts, give each page its own name. The integration entry itself keeps its **TileMark – username** title on the integrations page.

Changing the **Sidebar name** to a different value also replaces any title set separately through Home Assistant's **Edit sidebar** dialog. Changing only the check interval leaves that manually chosen title untouched. The cleanup uses Home Assistant frontend internals; if a future Home Assistant removes them, it is skipped rather than failing Configure. Home Assistant's own panel names (`home`, `config`, `logbook`, `map`, `energy`, and similar keys) are rejected, because Home Assistant would display its translated label for those instead of the chosen name.

In the same screen, set **Check interval** in minutes. It accepts **1–1440 minutes**, defaults to **5**, and reloads the entry after saving. A shorter interval checks the TileMark server more often; the open page itself polls Home Assistant every 15 seconds, so it will show new data shortly after the coordinator gets it. The page does not ask the server directly.

### Diagnostics

Open **TileMark → ⋮ → Download diagnostics** to save a JSON file containing whether a sync key is present (not the key), owner and sharing flags, check interval, coordinator success/error type, last successful time and library counts. For the sensors of the server it says whether the key can read them, the TileMark version, and how many clouds and followers there are. It deliberately excludes the server address, the entry title/username, the sync key the names and addresses of followers and main servers, and all link titles, URLs, descriptions, notes and pictures.

### Owner notice for old entries

If an entry made by version 0.1.0 has no recorded owner, its page shows a yellow notice explaining that every signed-in Home Assistant user can currently view it. Open the integration's menu → **Reconfigure** and save to record yourself as owner, or remove and add the entry again. New entries record their owner automatically. The notice is also returned as `owner_missing` by the state API for this page.

## How it works

```
TileMark server
  GET /api/sync               (Authorization: Bearer <sync key>, ETag)
  GET /api/sync/status        (same key, own ETag; TileMark 2.19+, key made for it)
  GET /api/sync/pictures/<n>  (same key)
          ▲
          │  server-side only
Home Assistant custom integration
  config flow / reauth / reconfigure / options
  DataUpdateCoordinator, default every 5 minutes (1–1440 configured)
  diagnostic entities: last-check sensor, connectivity binary sensor, refresh button
  link-count sensors: added only when the library is shared with all HA users
  server sensors: own coordinator, so a problem there never affects the page
  service: tilemark.refresh
  diagnostics download
  sanitizes every server field
  /api/tilemark/state/<entry>     (HA user auth + owner check)
  /api/tilemark/refresh/<entry>   (HA user auth + owner check, POST)
  /api/tilemark/picture/<entry>/<name>
  /api/tilemark/card/<entry>      (HA user auth + owner check, only the links of one card)
  /tilemark_static/tilemark-panel.js (public static module, no secrets)
  /tilemark_static/tilemark-card.js  (the same, loaded on every Home Assistant page)
          ▲
          │  signed-in Home Assistant user (hass.fetchWithAuth)
TileMark custom sidebar page
  vanilla JavaScript custom element, shadow DOM, no build step
  polls Home Assistant's cached state every 15 seconds while visible
```

Security details:

- The sync key is stored in the Home Assistant config entry (in Home Assistant's normal config-entry storage) and is only sent to the address you configured. It is never included in JSON sent to the page or in logs.
- TileMark requests use a dedicated Home Assistant `aiohttp` session with a dummy cookie jar. Cookies a server sends are ignored and never stored, sent back, or left in Home Assistant's shared web-client cookie jar.
- Remote requests never follow redirects. The JSON and picture responses have size limits. Every remote field is validated before it reaches the browser.
- Link addresses are accepted only with `http`/`https`. Pictures are accepted only when the current library references them, must have TileMark's safe file name shape, and must actually be WebP/PNG data.
- Titles, notes, descriptions and group names are inserted into the page as text, never as HTML.
- The thumbnail proxy and data endpoints require a signed-in Home Assistant user and apply the owner/sharing check. The publicly readable JavaScript module contains no per-user configuration.
- Interactive `tilemark.refresh` and Refresh button calls apply that same access check. Private entries do not create the two count sensors of the account, because Home Assistant entity states are visible to all HA users unless entity permissions are configured separately.
- The page's appearance controls are viewer preferences that Home Assistant keeps for each of its users. TileMark's sync API does not include the server's own theme, tile size or layout preferences, so those server settings are not mirrored in Home Assistant.

## Icons

- **Sidebar:** the integration registers a small icon set, `tilemark`, in the Home Assistant frontend. Its one icon, `tilemark:logo`, is the TileMark tile grid with the bookmark ribbon as a single monochrome shape, so it takes the sidebar's theme colour like any `mdi:` icon. You can also use `tilemark:logo` as an icon in dashboards. The script (`/tilemark_static/tilemark-iconset.js`) is public and contains only that shape. Home Assistant loads it alongside the app; if the sidebar is drawn before it arrives, the script redraws the TileMark icon itself. After updating, restart Home Assistant and reload the browser (Ctrl+Shift+R, or **Reset frontend cache** in the Companion app) so the page picks up the script. The source drawing is in [`docs/tilemark-mono-icon.svg`](docs/tilemark-mono-icon.svg).
- **Integrations page, Marketplace and devices:** the colour icon ships in `custom_components/tilemark/brand/` (`icon.png`/`logo.png` at 256 px and `icon@2x.png`/`logo@2x.png` at 512 px). Home Assistant 2026.3 and newer read these directly; nothing needs to be registered in the Home Assistant brands repository. The source drawing is in [`docs/tilemark-icon.svg`](docs/tilemark-icon.svg).

## Appearance

Open the **settings gear** in the page header to choose the same options as TileMark:

| Option | Choices |
| --- | --- |
| **Style** | **Classic** — cool blue/grey, the original default. **Workshop** — cream and warm charcoal, orange buttons, teal selection |
| **Mode** | **Auto** (follows Home Assistant's light/dark mode), **Light**, or **Dark** |
| **Layout** | **Side panel** — the original default, with a clean start page, foldable subgroups on the left, slim link rows and subgroup blocks. **Sections** — groups as collapsible sections with picture-card grids |
| **Tile size** | **XS** — TileMark's slim list rows or dense icon tiles. **S / M / L** — progressively larger picture cards. The default is **M**. This is the fallback for groups without their own size |
| **Compact spacing** | Less space around cards and rows without shrinking the text |
| **Full width** | Use the whole Home Assistant width instead of the centred 1500 px page |

Home Assistant keeps these preferences **for each of its users**. They are the same on your phone, tablet and computer, and someone else who signs in to Home Assistant has their own, also on the same tablet. A change shows at once on your other devices where the page is open. They apply to the TileMark pages in Home Assistant only and do not change the original TileMark server. For a new user they start at TileMark's own defaults: Classic, Auto mode, Side panel, Medium tiles, not compact, not full width. Auto uses Home Assistant's resolved appearance, so it follows the profile setting in the Companion app too; the browser's `prefers-color-scheme` is not used. They do not use the Home Assistant theme colours because the goal is to look like TileMark itself.

In the **Side panel** layout the page starts clean, with the logo and no group open. Click a group or a list to open it; click it again, or press <kbd>Esc</kbd>, to close it. A search on the start page looks in all links.

The page also remembers **where you were**: the open group, or that everything was closed. It is kept for your Home Assistant user, separately for every TileMark page, so you can continue on another device; if the group no longer exists, you see the start page. A page that is already open stays on its own group. The search stays in the browser tab. It is kept until you clear it or close the browser tab or the app, so an old search doesn't hide your links the next day.

**Subfolders and group sizes** follow the original TileMark behavior. In **Side panel**, a parent group with subgroups has a chevron; subgroups start folded and the chevron remembers which parents are open. Opening the parent group shows its subgroups, and selecting a subgroup keeps its parent branch open. In **Sections**, a group's folded state is remembered too.

Each group header has **XS, S, M and L** buttons. Use them to give that group its own tile size; click the lit size again to go back to inheriting the parent group's size (or the page's tile size for a main group). Hover or focus a header on a computer to reveal the choices; touch screens use the current-size button to open them. Group sizes and folded states are kept for your Home Assistant user too, separately for each TileMark page. They are not sent to the TileMark server.

Home Assistant stores all of this in its own user data (`.storage/frontend.user_data_<user-id>`, under `tilemark_settings` and `tilemark_groups_<entry-id>`), so it is part of your Home Assistant backup. Before 0.7.0 it was kept in the browser. The first user without saved settings who opens the page in that browser gets those settings.

### Language

The page follows the language in each person's Home Assistant **profile**, so two people can see the same page in their own language. It has the six languages of TileMark: **English, Nederlands, Deutsch, Français, Español** and **العربية**, which is shown from right to left. Any other language shows English. Your own titles, notes and group names are never translated.

The setup screens follow your profile in the same way. The names of the **sensors** follow the language of Home Assistant itself (**Settings → System → General**), as with every integration. Entities you already have keep their entity IDs. On a new installation, Home Assistant makes the IDs from the names in its own language, so they can differ from the English ones in this README.

## Limitations and notes

- **Read-only.** Use **Open server** for edits. The sensors TileMark sends over MQTT, if you use them, are separate and are not modified by this integration.
- **Freshness.** The page shows the last server snapshot and marks it stale after a failed update. The backend checks on the configured interval; an open, visible page picks up new data within about 15 seconds of it arriving. **Refresh** asks for an immediate check, limited to once per 30 seconds. Clicking a link does not write an "opened" record back to the server.
- **Stable updates.** The page redraws only when the library content, stale state or owner notice actually changes; an unchanged check does not rebuild the list. When a redraw is needed, it preserves the page scroll position and restores keyboard focus to the same link, group, section or control.
- **Refresh limit.** The page button, the Refresh button entity and the `tilemark.refresh` action share the 30-second limit per config entry. Automatic polling is not rate-limited by it.
- **Pictures** are fetched on demand for cards near the viewport, at most four at a time. They are held as per-tab blob URLs and are released a minute after you leave the page. If a picture fails, the card shows a coloured initial instead.
- **Large libraries.** The page renders 120 cards at a time and loads more on demand. The integration accepts up to 100 MiB of sync metadata, the same as TileMark itself, 5,000 groups and 50,000 links.
- **Both can coexist.** Installing this integration does not install, update, disable or remove the TileMark app or server. You may see both sidebar items; use the one you prefer and remove the other separately if you no longer want it. Removing this integration removes its page and config entry; it never deletes data on the TileMark server.
- **Backups.** As with other integration credentials, your Home Assistant backups contain the config entry and therefore the sync key. Protect and encrypt Home Assistant backups accordingly. Revoke the key on the server if a backup is exposed.

## Remove it

1. Go to **Settings → Devices & services → TileMark → ⋮ → Delete**. Its sidebar page disappears and no TileMark server data is changed.
2. If installed manually, also remove `custom_components/tilemark`.
3. Revoke the *Home Assistant integration* sync key on the TileMark server under **Your account → Sync with another TileMark** (or **Settings → Connections**).

Removing the TileMark app is a separate choice; this integration never does it for you.

## Repository and identifier

- Integration manifest domain and config-entry domain: **`tilemark`**
- Integration/display name: **TileMark**
- GitHub repository: **`sevagjb/ha-tilemark`**
- Marketplace category: **Integration**
- Integration files live under **`custom_components/tilemark`**.

GitHub assigns a numeric repository ID automatically and it is not needed for Home Assistant or its Marketplace. The values you add are the repository URL above (as a custom repository) and the domain `tilemark` (already declared in `manifest.json`).

## Releasing an update

Home Assistant does not accept a push from GitHub. The Marketplace checks for a new **published GitHub release**, shows it to the user, and the user or an automation installs it. A restart is then needed to load the new files. The `Release` GitHub Actions workflow handles the GitHub side:

1. Put a `## X.Y.Z` section with the release notes on top of [CHANGELOG.md](CHANGELOG.md), in the pull request itself. Don't change the version anywhere else.
2. Merge the pull request into `main`. That starts the release: the workflow checks that all version strings agree and that the version is newer, updates it in `manifest.json`, `const.py`, `package.json` and `package-lock.json`, runs all tests, commits the bump as `Release vX.Y.Z`, creates the annotated tag, pushes both atomically, and publishes a GitHub Release whose notes combine that changelog section with GitHub's generated notes.
3. Without a new version on top of the changelog nothing is released. To merge now and release later, write `## X.Y.Z (unreleased)`; the release comes when a later change takes that mark away. If a run stopped halfway, open **Actions → Release → Run workflow** on **main** to try again.
4. Home Assistant sees the release on its next check:
   - A repository added as a **custom repository by link** is refreshed through GitHub's API about every **48 hours**, at startup, and when you use **Update information** on it.
   - A repository in the official Marketplace catalog is read through the catalog, which is updated about every **4 hours** and checked about every **6 hours**.
5. To refresh immediately, open **Settings → Marketplace → TileMark → ⋮ → Update information**. Then install the offered update from **Settings → Updates** and restart Home Assistant.

**Do not use GitHub's Releases page to create a release, or push a tag manually.** That publishes a tag but skips the version bump, so Home Assistant still sees the previous version. Versions 0.4.2 and 0.4.3 were published that way and still identified the code as 0.4.1; 0.4.7 was published that way and still identified the code as 0.4.6. If a release happens this way, release a new patch version through the changelog instead of moving the published tag.

The release workflow uses the repository's `GITHUB_TOKEN` with `contents: write` and only runs on `main`. When it runs, the tag and the `version` in `custom_components/tilemark/manifest.json` are kept identical by `scripts/versioning.py`. Do not edit one without the other.

For hands-off installation in Home Assistant, an automation can call the standard `update.install` action for the TileMark update entity whenever it shows an update. Plan for Home Assistant's restart afterward; silently restarting it is usually not desirable. The Marketplace itself does not force automatic restarts.

The repository also runs **Marketplace validation** and **Hassfest** on pushes and pull requests. The Marketplace still reads the file `hacs.json` and is checked with the action `hacs/action`; those two names are fixed, so they stay. Manual checks:

```bash
python scripts/versioning.py check
python scripts/versioning.py check --tag v0.4.8   # for the current release
python scripts/versioning.py set 0.5.2           # local bump, normally done by the workflow
python scripts/changelog.py newest               # the version a merge releases
python scripts/changelog.py check 0.5.2          # is there a section for this version
python scripts/changelog.py section 0.4.8        # notes used in the GitHub release
```

## Development and tests

The repository has no runtime Python packages of its own; Home Assistant already supplies `aiohttp`, `voluptuous` and `yarl`.

```bash
# Python tests: real Home Assistant 2026.12.2 test instance + fake remote server
pip install -r requirements_test.txt
ruff check custom_components tests
ruff format --check custom_components tests
pytest -q

# Sidebar page and card JavaScript tests: jsdom, no browser needed
npm ci
npm run test:js
```

A new or changed text needs a translation in every language; the tests fail when one is missing. Use the words of TileMark's [glossary](https://github.com/sevagjb/TileMark/blob/main/docs/glossary.md#names-in-each-language).

The suite covers URL and sync-response sanitization, sync key handling, `ETag`/304 refresh, config flow, reauthentication, reconfiguration, sidebar registration, owner-only and all-user access, picture proxying, stale/error states, the sensors of the server, search, group filtering, escaping and safe link URLs. The remote TileMark used in the tests is a small local stand-in that speaks sync v1; it does not replace a final check against your own server.

Repository layout:

```
CHANGELOG.md                   version history and release notes
custom_components/tilemark/   integration code
  frontend/tilemark-panel.js   sidebar custom element
  frontend/lang/              the page in other languages (the English text is the key)
  frontend/tilemark-card.js    dashboard card and its settings
  frontend/card-lang/         the card in other languages
  strings.json, translations/ setup screens, sensor names and messages
tests/                        pytest + node:test suites
scripts/versioning.py         version consistency + release bump helper
scripts/changelog.py          checks release notes exist and extracts them
docs/                         preview screenshots
.github/workflows/tests.yml   test workflow
.github/workflows/release.yml release after a merge
.github/workflows/validate.yml Marketplace + Hassfest checks
```

## License

MIT — see [LICENSE](LICENSE). TileMark itself is a separate MIT project by its own authors at <https://github.com/sevagjb/TileMark>.
