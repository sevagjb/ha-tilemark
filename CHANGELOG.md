# Changelog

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
- **A release workflow.** Manually run **Actions → Release**, enter a version, and the workflow checks versions, runs tests, commits the bump, pushes the tag and publishes the GitHub Release. It also validates version strings and runs HACS and Hassfest checks.

### Changed

- **Original defaults.** A fresh page opens in Classic style, follows the device's light/dark mode and uses the Side panel layout with Medium tiles — no more oversized card grid.
- **Closer card details.** Original logo, typography, shadows, rounded corners, pinned star in the title, note bar, broken-link label and group tags.
- **README and screenshots.** Installation, options and security notes rewritten for the hosted Marketplace/HACS flow with new desktop and mobile preview images.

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
