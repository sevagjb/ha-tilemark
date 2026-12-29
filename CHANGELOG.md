# Changelog

## 0.9.0

A clean start page, as in TileMark itself.

### New

- **A start page with the logo.** The page opens without a group, with only the logo, the search and your groups. A search there looks in all links.
- **Click a group again to close it**, back to the start page. This also works for **Favourites**, **All links** and the other lists, and with the Esc key.
- **It opens as you left it.** Closed the group? The page is clean the next time. Left it open? It is still open. There is nothing to set.

### Fixed

- On a page with few links, the background stopped before the bottom of the screen.

### Good to know

- If **All links** was open the last time, you see the start page once after this update. After that, All links is remembered too.
- The Sections layout has no start page, as in TileMark.

## 0.8.0

Your TileMark links on your own dashboards.

### New

- **A dashboard card**, included in this integration. Edit a dashboard, choose **Add card** and search for **TileMark**. It shows your favourites or one group, with or without its subgroups.
- **Three looks:** icons, a list with addresses, or pictures. You choose one for each card, and also its title and how many links it shows.
- **From the card to the page.** The title of the card and **more** open the TileMark page at the same group.

### Good to know

- Reload the browser once after the restart, or use **Reset frontend cache** in the Companion app, so that Home Assistant finds the card.
- The card follows the sharing setting of the library. If only you may see it, other people see a short message on a shared dashboard.

## 0.7.0

Your settings of the TileMark page belong to you, not to the browser.

### New

- **Settings for each Home Assistant user.** Style, light or dark, layout, tile sizes, folded groups and the group you had open are now saved for the person who is signed in. They are the same on your phone, tablet and computer, and two people on one tablet each have their own.
- **A change shows at once** on your other devices where the page is open. The group you are looking at there stays open.

### Good to know

- **Your current settings move along.** The first device on which you open the page after the update gives you its settings. After that, all your devices use those.
- The search still belongs to the browser tab, and is forgotten when you close it. Someone else who signs in on the same tab no longer sees it.

## 0.6.0

The TileMark page speaks your language, and comes back to where you were.

### New

- **Six languages.** English, Nederlands, Deutsch, Français, Español and العربية, with the same words as TileMark itself. The page follows the language in each person's Home Assistant profile, and Arabic is shown from right to left. Any other language shows English.
- **The setup screens, sensor names and messages** are translated too. Sensor names follow the language of Home Assistant itself. The entities you already have keep their entity IDs.
- **Back to the same place.** When you return to the page, the group you had open is still selected and your search is still there. The search is forgotten when you close the browser tab or the app.

## 0.5.3

Fixes from a review of the whole code. The most important one: a proxy that refuses a request no longer stops the integration.

### Fixed

- **A refusal by a proxy is not a wrong key.** When something in front of TileMark, such as Cloudflare or a sign-in page, answered one request with 401 or 403, Home Assistant asked for a new sync key and stopped checking. Now only TileMark itself can say that the key is wrong. Anything else is tried again at the next check, and the setup form says what is going on.
- **Renaming your user in TileMark** no longer makes a later new key end in "belongs to another account". After a reset of the server, a new key for the same username works too.
- **Very large libraries.** The limit is now the same as in TileMark, so 50,000 links fit. Large libraries no longer hold up Home Assistant while they are read.
- **A subgroup shows how many links it has**, also when only the first part of a long group is on the page.
- **Pictures are released from memory** a minute after you leave the page.

### Better

- **Reconfigure keeps your sync key** when you leave that field empty, so you can change the address or the sharing without a new key.
- **A private page can get a new owner** when the Home Assistant user who set it up no longer exists: use **Reconfigure**.
- **TileMark knows how often this integration checks**, so an interval of more than 5 minutes no longer shows as disconnected there. This needs TileMark 2.19.2.

## 0.5.2

The names Home Assistant uses now. The integration itself works exactly as before.

### Better

- **Home Assistant Marketplace.** The Marketplace is part of Home Assistant since 2026.11 (**Settings → Marketplace**). The README and the text under each release now only use that name.
- **TileMark app.** *App* is what Home Assistant calls it since 2026.2, and the README now does too.
- The file `hacs.json` keeps its name, because the Marketplace still reads it.

## 0.5.1

Home Assistant now tells you when a sync key can't read the sensors of the server.

### Better

- **A clear message instead of missing sensors.** When you add TileMark, use **Reconfigure** or replace a key, and the server has sensors that this key can't read, the last screen says so and how to make the right key. The key still works for your links, as before.
- **A proxy that blocks the sensors is no longer mistaken for a wrong key.** When something in front of TileMark refuses the request, the Home Assistant log says so, and the diagnostics show `blocked`.
- The README has a list of what to check when the sensors don't show up.

## 0.5.0

The sensors of your TileMark server in Home Assistant, on the same device and without MQTT.

### New

- **Sensors of the server.** Everything TileMark can send over MQTT now also comes through sync: **Server links**, **Server broken links**, **Last link check**, **Last backup**, **Backup encryption**, **OneDrive** and **Google Drive** with their last upload, **Main server**, **Follows**, **Main server last sync**, and a **Follower** for each other sync key. They appear and disappear with what your server uses.
- **Link check event.** It fires when TileMark finished checking all links, with how many are broken and how many of those are new. The README has an automation that sends this to your phone.
- **The TileMark version** of the server is shown on the device page.

### To get the sensors

They need **TileMark 2.19 or newer** and a new sync key. As an admin on the server, tick **For the Home Assistant integration, with the sensors of this server** before you press **Create sync key**, then enter that key with **Reconfigure**. Without this, nothing changes: your key and an older server work as before.

### Good to know

- The sensors are about the whole server, and every Home Assistant user can see them, also when your library is private. That includes the names and network addresses of the followers.
- The MQTT sensors keep working. Both can run side by side while you change your dashboards and automations to the new entities; the README explains how to move.
- Downloaded diagnostics say whether the key can read the sensors, without names or addresses.

## 0.4.8

Publishes the 0.4.7 documentation and TileMark 2.18.1 naming updates with correct version metadata.

### Fixed

- **Version metadata is correct again.** The 0.4.7 release was published outside the Release workflow, so its `manifest.json`, `const.py`, `package.json` and `package-lock.json` still said 0.4.6. Starting with 0.4.8, the version files, annotated tag and release are created together by the Release workflow. Install 0.4.8 to replace the mislabelled 0.4.7 installation.

### Changed

- **TileMark 2.18.1 sync menu names.** The setup text and README now use **Your account → Sync with another TileMark**, **Let others sync from this one**, and **Settings → Connections**.
- **Updated README.** Install instructions now use the Home Assistant Marketplace wording and the My Home Assistant integration badge, and the release instructions include the corrected version examples.

## 0.4.6

Brings two more original TileMark page behaviors to the sidebar.

### New

- **Folding subfolders in the Side panel layout.** A parent group with subgroups gets a chevron. Subgroups start folded; opening a parent shows them, and the opened state is remembered per config entry in this browser. Selecting a subgroup keeps its parent branch open. Folded sections in the Sections layout are remembered too.
- **A tile size for each group.** Group headers (and subgroup headings in the Side panel) now have XS, S, M and L size controls. A subgroup without its own size inherits its parent group's size; a main group without one uses the page-wide tile size. Click the active size again to remove the group-specific size. Choices are remembered separately per config entry in this browser and are not sent to the TileMark server.

### Development

- Sidebar tests cover folding a subfolder, selecting groups, per-group size inheritance, clearing an override, Sections grids and persistence across a fresh page. The Settings note and README explain where the new controls are and that these preferences stay browser-local.

## 0.4.5

Fixes two Configure edge cases from the 0.4.4 title handling.

### Fixed

- **Changing only the check interval no longer clears a manual sidebar title.** Home Assistant's **Edit sidebar** title is now cleared only when the **Sidebar name** field actually changes. Saving unrelated options leaves that title in place.
- **The title cleanup cannot break Configure on a future Home Assistant.** The cleanup now checks that the frontend constants, storage object and event still exist and skips itself when they do not. The options are saved normally, and a manually chosen sidebar title remains in effect until the integration option is changed again.

## 0.4.4

Fixes the release metadata for 0.4.2/0.4.3 and follows up the review of those releases.

### Fixed

- **Version metadata is correct again.** The 0.4.2 and 0.4.3 releases were created outside the Release workflow, so their `manifest.json`, `const.py`, `package.json` and `package-lock.json` still said 0.4.1. Starting with 0.4.4, the version files, annotated tag and release are created together by the Release workflow. Install 0.4.4 to replace the mislabelled 0.4.3 installation.
- **Turning sharing off clears long-term statistics.** Removing the **Links** and **Broken links** sensors from the entity registry left their recorder statistics behind indefinitely. With the recorder running, those two statistic IDs are now cleared as well. Raw state history follows the recorder's normal purge policy (10 days by default), and dashboards or automations that use the removed sensors stop working until sharing is enabled again.
- **Sidebar names that Home Assistant would translate are rejected.** Names such as `home`, `config`, `logbook`, `map` or `energy` collide with Home Assistant's `panel.*` translations. They now show a form error instead of silently displaying another label.
- **The Sidebar name option wins over an older Edit sidebar title.** Saving the TileMark options now clears a previously stored title override for this panel while keeping other Edit sidebar settings (icon, visibility, admin requirement). This only touches this entry's panel, not any other Home Assistant page.
- **The menu button is hidden in kiosk mode.** Kiosk mode is meant to hide Home Assistant's navigation affordances; the custom ☰ button no longer appears there.

### Development

- The new code is formatted and lint-clean again, including import ordering and the options-flow tests.
- The README documents the recorder-history behaviour and warns that releases must go through the Release workflow, never through GitHub's manual Releases page or a manually pushed tag.

## 0.4.3

Choose the sidebar name, and the TileMark sidebar icon no longer stays blank.

### New

- **Sidebar name.** **Configure** has a new **Sidebar name** field. The page is now called **TileMark** by default instead of **TileMark – username**; type any name up to 50 characters, such as **TileMark Apps**. Each account can have its own name. The entry's title on the integrations page does not change.

### Fixed

- **Blank sidebar icon.** Home Assistant loads the `tilemark:logo` icon script next to the app. When the sidebar was drawn first, Home Assistant gave up on the icon and left an empty space. The script now redraws the TileMark icon once it has loaded.

## 0.4.2

A TileMark icon in the sidebar, a menu button on every narrow screen, and tidier entities.

### New

- **TileMark sidebar icon.** The sidebar now shows a monochrome TileMark icon (the tile grid with the bookmark ribbon) instead of the generic bookmark icon. It is registered as `tilemark:logo` and follows the Home Assistant theme colour; it can also be used in dashboards.
- **Sharper brand icon.** `icon@2x.png` and `logo@2x.png` (512 px) for high-resolution screens on the integrations page and in the Marketplace.

### Fixed

- **The ☰ menu button appears whenever Home Assistant hides its sidebar.** It used a fixed 760 px width, so tablets and split windows between 761 and 870 px wide, and wide screens with the sidebar set to always hidden, had no way to open the navigation drawer. It now follows Home Assistant's own narrow and sidebar settings.
- **Turning sharing off removes the link-count sensors.** **Links** and **Broken links** used to stay behind as "no longer provided" entities that every Home Assistant user could still see. They are now deleted from the entity list when an entry is private.

### Changed

- The README explains how to rename the generic **TileMark** device when you add several accounts.

## 0.4.1

Fixes adding a new TileMark entry or refreshing a larger library when TileMark is behind a proxy that sends a chunked compressed response (for example Cloudflare with zstd).

### Fixed

- **Read the entire chunked response.** The sync and picture clients called `StreamReader.read(limit)` once and assumed the result contained the whole body. For chunked zstd/gzip responses aiohttp can return only part of the decoded body, so a large library failed JSON parsing with **"That server did not return a TileMark 2.17+ sync library"** even though the address and sync key were correct and the server showed the key as connected. Both clients now keep reading chunks until EOF while still stopping at the size limit.
- **Large responses no longer look like an invalid server.** This affected both adding an integration entry (config-flow validation) and later refreshes of an existing entry.

## 0.4.0

Stabilises automatic updates, tightens privacy around entities and refresh actions, and adds phone and Home Assistant theme support.

### Fixed

- **Last sync now means last checked.** It advances after every successful server check, including an `ETag` 304 "not modified" answer. The page's **Updated** time still changes only when the library content actually changes.
- **No redraw on unchanged checks.** The page compares the raw server snapshot before local rendering mutates it, so a 304 check no longer rebuilds the DOM. When the library does change, the page restores its scroll position and keyboard focus to the same link, group, section or control.
- **Auto mode follows Home Assistant.** The mode previously called Device used the browser's colour-scheme preference. It is now **Auto**, follows `hass.themes.darkMode`, and updates when the Home Assistant theme changes.

### Added

- **Phone navigation menu.** A ☰ button appears in the page header at phone widths and fires Home Assistant's standard `hass-toggle-menu` event, opening the navigation drawer.
- **Entity names in translations.** Sensor, binary-sensor and button names now live in `strings.json` and `translations/en.json`.
- **A refresh-entry picker.** The `tilemark.refresh` action uses Home Assistant's config-entry selector, so the UI lists configured TileMark entries instead of asking for a typed ID.
- **Minimum Home Assistant version.** `hacs.json` now requires Home Assistant **2026.12.0** or newer, since the options flow needs current config-entry APIs.

### Changed

- **Diagnostic entities.** **Last sync**, **Server reachable** and **Refresh** are marked as diagnostic entities.
- **Generic device name.** The TileMark device no longer repeats the account username, and the entity names come from translations. Existing Home Assistant entity IDs are not renamed automatically; rename them in the entity settings if an old ID contains the username.

### Security and privacy

- **Private entries no longer expose library counts as entities.** Home Assistant entities are visible to all HA users unless entity permissions are configured. The **Links** and **Broken links** count sensors are now created only when **Allow all Home Assistant users to view this library** is on. Private entries create only the three diagnostic entities.
- **Refresh actions check access.** Interactive calls to the Refresh button or `tilemark.refresh` must have the same owner/sharing access as the page. Another Home Assistant admin can no longer refresh an entry they cannot view. System and scheduled automation calls without a user context are still allowed.
- **No shared cookie jar.** TileMark requests use dedicated `aiohttp` sessions with a dummy cookie jar, including during config-flow validation. Cookies sent by a server are ignored and never stored in Home Assistant's shared web client.
- **Diagnostics omit the server address.** The downloaded file also no longer includes the entry title or TileMark username.

### Documentation

- The [original TileMark project](https://github.com/sevagjb/TileMark) is now linked at the top of the README and in the GitHub repository description and homepage, alongside the explanation of this integration's relationship to it.
- README sections cover the sharing-dependent count sensors, access checks, cookie isolation and the new phone menu and Auto theme behaviour.

## 0.3.1

Adds the missing changelog to the repository and makes a changelog entry part of every future release.

### Added

- **Repository changelog.** The history of versions 0.1.0 through 0.3.1 is now in this file.
- **A release check.** The Release workflow refuses to start when `CHANGELOG.md` has no `## X.Y.Z` section for the requested version, and uses that section in the GitHub Release notes.

### Changed

- The README links to the changelog and explains that new release notes go in it before running the Release workflow.

## 0.3.0

The sidebar now updates by itself, and TileMark's status is available to Home Assistant automations.

### New

- **A page that keeps itself up to date.** An open, visible page asks Home Assistant for its cached state every 15 seconds and redraws when new library data has arrived. A hidden tab stops polling and checks again as soon as it becomes visible. No Refresh press is needed; the server's check interval still decides when TileMark itself is contacted.
- **Status entities.** Every TileMark entry now creates a device with **Links**, **Broken links**, **Last sync**, **Server reachable** and **Refresh** entities. While the server is unreachable, the link counts become unavailable, **Server reachable** shows off, **Last sync** keeps its last successful timestamp, and Refresh stays usable for a retry.
- **A refresh action for automations.** `button.press` on the new Refresh button works, as does the new `tilemark.refresh` action with an optional `entry_id`. Only one entry means `entry_id` can be left out.
- **Check interval options.** **Settings → Devices & services → TileMark → Configure** sets how often the TileMark server is checked: 1 to 1440 minutes, default 5. Saving reloads the entry.
- **Diagnostics download.** **TileMark → ⋮ → Download diagnostics** reports settings, check interval, coordinator state, last error type and link/group/picture counts. The sync key and all link titles, URLs, notes, descriptions and pictures are excluded.
- **An ownerless-entry notice.** An entry made before 0.1.1 has no recorded owner. Its page now explains that every signed-in Home Assistant user can view it and how to claim it with **Reconfigure**. New entries record their owner automatically.

### Fixed

- **Refresh can no longer be pressed non-stop.** The page button, Refresh button entity and `tilemark.refresh` share a 30-second cooldown per entry. The HTTP endpoint answers 429 with `Retry-After`, the page disables the button and shows the wait, and the action raises a clear error. Automatic checks and the page's 15-second state poll are not affected.

## 0.2.0

The sidebar page now follows the original TileMark design instead of showing a grid of large cards.

### New

- **The original looks.** **Classic** and **Workshop** styles with light, dark and follow-device modes use TileMark's own colours and accents.
- **The original layouts.** **Side panel** puts the group list on the left and slim thumbnail rows beside it; **Sections** shows collapsible groups with picture cards.
- **Tile sizes.** **XS**, **S**, **M** and **L** sizes, including TileMark's slim extra-small list and dense small-tile grid, plus **Compact spacing** and **Full width**.
- **The TileMark side panel.** Counts, coloured dots, indented subgroups, and **Favourites**, **Broken links**, **Ungrouped** and **All links** views.
- **Settings in the page.** The header's settings gear controls style, mode, layout, tile size, compact spacing and width. Choices are saved per browser under `tilemark.viewerPrefs.v1`.
- **A release workflow.** Manually run **Actions → Release**, enter a version, and the workflow checks versions, runs tests, commits the bump, pushes the tag and publishes the GitHub Release. It also validates version strings and runs Marketplace and Hassfest checks.

### Changed

- **Original defaults.** A fresh page opens in Classic style, follows the device's light/dark mode and uses the Side panel layout with Medium tiles — no more oversized card grid.
- **Closer card details.** Original logo, typography, shadows, rounded corners, pinned star in the title, note bar, broken-link label and group tags.
- **README and screenshots.** Installation, options and security notes rewritten for the hosted Marketplace flow with new desktop and mobile preview images.

### Fixed

- **Hassfest findings.** Added the empty config-entry schema, removed URLs from translation strings and resized the local brand images to 256 px.

## 0.1.1

Fixes the "This page is private" screen that could appear immediately after setup.

### Fixed

- **The page owner is now recorded.** The integration reads the signed-in Home Assistant user from the actual setup request instead of the config-flow context, which has no `user_id`. New entries open for their creator.
- **Existing 0.1.0 entries are not locked out.** Entries with no recorded owner remain readable after the upgrade. **Reconfigure** records the acting user as owner; removing and adding the entry also fixes it.
- **Blocking file read removed.** The sidebar JavaScript is read in Home Assistant's executor instead of the event loop, removing the warning in the log.

## 0.1.0

First release: a read-only TileMark page for the Home Assistant sidebar.

### New

- **Connect with a TileMark sync key.** Setup validates the external server's address and read-only sync key. Reauthentication and reconfiguration cover a replaced key or a moved server.
- **Read-only library view.** The page loads the account's groups, subgroups, links, titles, notes, descriptions, pinned state, broken-link labels and pictures.
- **Search and group filtering.** Filter by group and search titles, addresses, notes, descriptions and group names.
- **Original appearance.** TileMark's own Classic/Workshop styles, modes, side-panel/sections layouts and tile sizes are available in the page's settings gear.
- **Private by default.** Only the Home Assistant user who added the entry can view it; **Allow all Home Assistant users** shares a library deliberately. The sync key stays in the Home Assistant backend and picture requests are proxied.
- **Five-minute ETag polling.** The backend checks for changes with a conditional request and keeps the last library in memory, marked stale after a failed update.
- **Security checks.** Remote fields are validated, redirects are not followed, link URLs must be HTTP(S), and picture names and file contents are checked before they reach the browser.
