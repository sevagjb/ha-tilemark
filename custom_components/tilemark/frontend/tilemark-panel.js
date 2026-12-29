/* TileMark sidebar page for Home Assistant.
 *
 * This module is loaded by Home Assistant's panel_custom component. It is
 * vanilla JavaScript with no build step and does not import frontend internals.
 * The TileMark sync key never reaches this file: the integration's backend
 * talks to the server, and this component fetches the sanitized result from
 * Home Assistant using the signed-in user's token.
 *
 * The look follows the original TileMark project: the same Classic and
 * Workshop palettes, the same side-panel/sections split, and the same
 * Extra-small/Small/Medium/Large tile sizes.
 */

const TILEMARK_ELEMENT = "tilemark-panel";
const PAGE_SIZE = 120;
const PICTURE_CONCURRENCY = 4;
const PICTURE_KEEP_MS = 60 * 1000;
// Kept by Home Assistant for each of its users.
const USER_SETTINGS_KEY = "tilemark_settings";
const USER_GROUPS_PREFIX = "tilemark_groups_";
// How long the page waits for them before it shows itself with the defaults.
const USER_DATA_WAIT_MS = 2000;
// Where versions before 0.7.0 kept them, in the browser.
const OLD_SETTINGS_KEY = "tilemark.viewerPrefs.v1";
const OLD_GROUPS_PREFIX = "tilemark.groupState.v1.";
const SEARCH_PREFIX = "tilemark.search.v2.";
const AUTO_POLL_MS = 15000;
const MANUAL_REFRESH_COOLDOWN_MS = 30000;

const DEFAULT_PREFS = Object.freeze({
  style: "classic",
  theme: "system",
  layout: "panel",
  size: "m",
  compact: false,
  wide: false,
});

const PREF_VALUES = {
  style: ["classic", "workshop"],
  theme: ["system", "light", "dark"],
  layout: ["panel", "sections"],
  size: ["xs", "s", "m", "l"],
};

const SIZE_SHORT = { xs: "XS", s: "S", m: "M", l: "L" };
const LIST_VIEWS = ["favorites", "broken", "ungrouped"];
// The start page: no group is open.
const HOME_VIEW = "home";
// Goes with what is saved for the groups. Before 2, "all" could also mean that nobody
// had chosen a group yet.
const GROUP_STATE_VERSION = 2;

// The integration puts the files in frontend/lang in front of this script as
// TILEMARK_TRANSLATIONS. As in TileMark itself, the English text is the key, and
// a text without a translation is shown in English.
const TRANSLATIONS = typeof TILEMARK_TRANSLATIONS === "undefined" ? {} : TILEMARK_TRANSLATIONS;
const RTL_LANGUAGES = ["ar"];
// Arabic with the digits 0-9, as in TileMark.
const DATE_LOCALES = { ar: "ar-u-nu-latn" };

// One value that Home Assistant keeps for the signed-in user, on all their devices.
// Home Assistant sends it at once and again after every change, also from another device.
class UserValue {
  constructor(key, onValue) {
    this.key = key;
    this.ready = Promise.resolve();
    this._onValue = onValue;
    this._connection = null;
    this._stop = null;
    this._known = false;
    this._saving = 0;
    this._waiting = null;
  }

  start(connection) {
    if (this._stop) return;
    this._connection = connection;
    this._waiting = null;
    let first = true;
    let stopped = false;
    let unsubscribe = null;
    const end = () => Promise.resolve(unsubscribe()).catch(() => {});
    this.ready = new Promise((resolve) => {
      this._stop = () => {
        stopped = true;
        if (unsubscribe) end();
        resolve();
      };
      const receive = (message) => {
        if (stopped) return;
        this._known = true;
        this._receive(message.value, first);
        first = false;
        resolve();
      };
      Promise.resolve()
        .then(() => connection.subscribeMessage(receive, { type: "frontend/subscribe_user_data", key: this.key }))
        .then((result) => {
          unsubscribe = result;
          if (stopped) end();
        })
        // The page also works without saved settings.
        .catch(resolve);
    });
  }

  get started() {
    return Boolean(this._stop);
  }

  stop() {
    if (this._stop) this._stop();
    this._stop = null;
    this._waiting = null;
  }

  // While a change is on its way, Home Assistant can still send the value from
  // before it. Wait for the last one, so that the page does not jump back.
  _receive(value, first) {
    if (this._saving) {
      this._waiting = { value, first: first || Boolean(this._waiting && this._waiting.first) };
      return;
    }
    this._onValue(value, first);
  }

  // Returns whether it was saved. Before the saved value is known, saving would
  // replace it with the defaults.
  async save(value) {
    if (!this._known) return false;
    this._saving += 1;
    try {
      await this._connection.sendMessagePromise({ type: "frontend/set_user_data", key: this.key, value });
      return true;
    } catch (_) {
      // The current view still works when Home Assistant cannot be reached.
      return false;
    } finally {
      this._saving -= 1;
      if (!this._saving && this._waiting) {
        const { value: latest, first } = this._waiting;
        this._waiting = null;
        this._onValue(latest, first);
      }
    }
  }
}

const STYLES = `
  :host { display: block; height: 100%; min-height: 0; }
  * { box-sizing: border-box; }
  [hidden] { display: none !important; }
  button, input, a { font: inherit; color: inherit; }
  button { cursor: pointer; }
  .page {
    --bg: #f3f4f7; --panel: #ffffff; --line: #dfe2e8; --text: #1b1f27; --muted: #667085;
    --accent: #2f6fe4; --danger: #d6453d;
    --shadow: 0 1px 2px rgba(20,25,40,.06), 0 6px 18px rgba(20,25,40,.06);
    --on-accent: #fff; --ring: var(--accent);
    --maxw: 1500px; --hdr: 64px;
    color-scheme: light;
    /* Home Assistant gives a panel no height of its own, so a short page would end halfway. */
    height: 100%; min-height: calc(100dvh - var(--safe-area-inset-top, 0px) - var(--safe-area-inset-bottom, 0px)); overflow: auto;
    background: var(--bg); color: var(--text);
    font: 15px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    -webkit-font-smoothing: antialiased;
    scrollbar-width: thin;
    scrollbar-color: color-mix(in srgb, var(--muted) 45%, transparent) transparent;
  }
  .page[data-waiting="true"] { visibility: hidden; }
  .page[data-theme="dark"] {
    --bg: #14161b; --panel: #1d2028; --line: #2c313c; --text: #e8eaf0; --muted: #98a1b3;
    --accent: #6ea0ff; --danger: #f0736b;
    --shadow: 0 1px 2px rgba(0,0,0,.3), 0 8px 22px rgba(0,0,0,.25);
    color-scheme: dark;
  }
  .page[data-style="workshop"] {
    --bg: #edebe4; --panel: #faf9f5; --line: #d9d4c7; --text: #2a2622; --muted: #6e675d;
    --accent: #ef791b; --on-accent: #2a2622; --ring: #2cc1b2; --sel: #2cc1b2; --danger: #c8412f;
    --shadow: 0 1px 2px rgba(60,45,25,.07), 0 6px 18px rgba(60,45,25,.07);
    color-scheme: light;
  }
  .page[data-style="workshop"][data-theme="dark"] {
    --bg: #1b1a17; --panel: #25231f; --line: #3a362f; --text: #eeeae0; --muted: #a39c8f;
    --danger: #f0736b;
    --shadow: 0 1px 2px rgba(0,0,0,.3), 0 8px 22px rgba(0,0,0,.25);
    color-scheme: dark;
  }
  .page[data-wide="true"] { --maxw: none; }
  .top {
    position: sticky; top: 0; z-index: 10;
    background: color-mix(in srgb, var(--bg) 88%, transparent);
    backdrop-filter: blur(10px); border-bottom: 1px solid var(--line);
    padding: 12px 20px 10px;
  }
  .bar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; max-width: var(--maxw); margin: 0 auto; }
  .brand { display: flex; align-items: center; gap: 9px; font-weight: 700; font-size: 18px; letter-spacing: -.01em; margin-inline-end: 6px; flex: none; }
  .brand .logo { width: 28px; height: 28px; flex: 0 0 28px; display: block; }
  .brand .logo svg { width: 100%; height: 100%; display: block; border-radius: 7px; }
  .brand .bname { display: flex; flex-direction: column; line-height: 1.05; min-width: 0; }
  h1 { margin: 0; font-size: 18px; font-weight: 700; letter-spacing: -.01em; }
  .subtitle { margin: 3px 0 0; font-size: 11px; font-weight: 500; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 240px; }
  .search-wrap { flex: 1 1 260px; min-width: 160px; max-width: 600px; position: relative; display: block; }
  .search-wrap > svg { position: absolute; inset-inline-start: 12px; top: 50%; width: 18px; height: 18px; transform: translateY(-50%); color: var(--muted); pointer-events: none; }
  #search {
    width: 100%; height: 40px; padding-block: 0; padding-inline: 38px 40px;
    background: var(--panel); color: var(--text);
    border: 1px solid var(--line); border-radius: 10px; outline: none; font-size: 14px;
    transition: border-color .12s, box-shadow .12s;
  }
  #search::placeholder { color: var(--muted); opacity: .95; }
  #search:focus { border-color: var(--ring); box-shadow: 0 0 0 3px color-mix(in srgb, var(--ring) 22%, transparent); }
  .key-hint { position: absolute; inset-inline-end: 10px; top: 50%; transform: translateY(-50%); font: 11.5px ui-monospace, Consolas, monospace; border: 1px solid var(--line); border-radius: 5px; padding: 1px 6px; color: var(--muted); background: var(--bg); pointer-events: none; }
  #search:focus + .key-hint, #search:not(:placeholder-shown) + .key-hint { display: none; }
  .actions { display: flex; align-items: center; gap: 8px; flex: none; margin-inline-start: auto; }
  .btn {
    display: inline-flex; align-items: center; justify-content: center; gap: 6px;
    min-height: 40px; padding: 8px 13px; background: var(--panel); color: var(--text);
    border: 1px solid var(--line); border-radius: 10px; text-decoration: none;
    font-size: 14px; line-height: 1.2; white-space: nowrap;
    transition: border-color .12s, background .12s, color .12s;
  }
  .btn:hover:not(:disabled) { border-color: var(--muted); }
  .btn.primary { background: var(--accent); border-color: var(--accent); color: var(--on-accent); font-weight: 600; }
  .btn.primary:hover { filter: brightness(1.04); color: var(--on-accent); }
  .btn:disabled { opacity: .5; cursor: default; }
  .btn svg { width: 17px; height: 17px; flex: 0 0 auto; }
  .btn.icon-btn { width: 40px; min-width: 40px; padding: 0; }
  .phone-menu { display: none; }
  .page[data-menu="true"] .phone-menu { display: inline-flex; }
  .btn.spinning svg { animation: tm-spin .9s linear infinite; }
  .btn:focus-visible, .gitem:focus-visible, .card:focus-visible, .seg button:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
  @keyframes tm-spin { to { transform: rotate(360deg); } }
  .banner-wrap { display: flex; flex-direction: column; gap: 8px; max-width: var(--maxw); margin: 12px auto 0; padding: 0 20px; }
  .banner { display: flex; align-items: flex-start; gap: 8px; padding: 10px 12px; border: 1px solid color-mix(in srgb, var(--accent) 40%, var(--line)); background: color-mix(in srgb, var(--accent) 9%, var(--panel)); border-radius: 10px; font-size: 13px; line-height: 1.45; color: var(--text); }
  .banner.error { border-color: color-mix(in srgb, var(--danger) 40%, var(--line)); background: color-mix(in srgb, var(--danger) 9%, var(--panel)); }
  .banner > span { display: inline-flex; color: var(--muted); flex: none; padding-top: 1px; }
  .banner svg { width: 17px; height: 17px; }
  main { max-width: var(--maxw); margin: 0 auto; padding: 18px 20px 60px; }
  .panel-layout { display: grid; grid-template-columns: 250px minmax(0, 1fr); gap: 24px; align-items: start; }
  .side { position: sticky; top: calc(var(--hdr) + 16px); max-height: calc(100vh - var(--hdr) - 36px); overflow-y: auto; display: flex; flex-direction: column; gap: 4px; padding-block: 2px; padding-inline: 2px 4px; }
  .gitem {
    display: flex; align-items: center; gap: 9px; width: 100%;
    padding: 8px 10px; border-radius: 9px; border: 1px solid transparent;
    background: transparent; color: var(--text); text-align: start; font: inherit;
    white-space: nowrap; transition: background .12s, border-color .12s;
  }
  .gitem:hover { background: color-mix(in srgb, var(--c, var(--accent)) 10%, transparent); }
  .gitem.on {
    background: color-mix(in srgb, var(--sel, var(--c, var(--accent))) 18%, var(--panel));
    border-color: color-mix(in srgb, var(--sel, var(--c, var(--accent))) 60%, var(--line));
    font-weight: 600; box-shadow: inset 3px 0 0 var(--c, var(--accent));
  }
  .gitem.child { margin-inline-start: 14px; width: calc(100% - 14px); padding-inline-start: 16px; border-start-start-radius: 0; border-end-start-radius: 0; border-inline-start: 2px solid color-mix(in srgb, var(--c, var(--muted)) 60%, var(--line)); }
  .gitem.child.on { border-inline-start-color: var(--c, var(--line)); }
  .gwrap { position: relative; display: flex; flex-direction: column; gap: 4px; }
  .gwrap > .gitem.has-subs { padding-inline-start: 34px; }
  .gwrap > .tw { position: absolute; top: 6px; inset-inline-start: 4px; z-index: 1; width: 24px; height: 24px; padding: 0; border: 0; border-radius: 6px; background: none; color: var(--muted); display: grid; place-items: center; }
  .tw:hover { color: var(--text); background: color-mix(in srgb, var(--c, var(--accent)) 18%, transparent); }
  .tw:focus-visible { outline: 2px solid var(--ring); }
  .tw svg { width: 13px; height: 13px; transition: transform .15s; }
  .tw[aria-expanded="true"] svg { transform: rotate(90deg); }
  .gsubs { display: flex; flex-direction: column; gap: 4px; }
  .gitem .dot { width: 10px; height: 10px; border-radius: 50%; background: var(--c, var(--muted)); flex: none; box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--muted) 45%, transparent); }
  .gitem .gname { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .gitem .n { color: var(--muted); font-size: 12.5px; font-weight: 400; }
  .side hr { border: 0; border-top: 1px solid var(--line); margin: 6px 4px; width: auto; align-self: stretch; }
  .panel-main { min-width: 0; }
  .ptitle { display: flex; align-items: center; gap: 8px; min-width: 0; margin: 1px 0 0; font-weight: 650; font-size: 17px; line-height: 1.35; }
  .ptitle i { width: 11px; height: 11px; border-radius: 50%; background: var(--c, var(--muted)); flex: none; box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--muted) 45%, transparent); }
  .ptitle .pn { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ptitle small { color: var(--muted); font-weight: 400; font-size: 13.5px; white-space: nowrap; flex: none; }
  .ptitle .size-slot { margin-inline-start: auto; padding-inline-start: 4px; }
  .summary { color: var(--muted); font-size: 12.5px; margin: 6px 0 12px; min-height: 0; }
  .list { display: flex; flex-direction: column; gap: 10px; }
  .group-board { display: flex; flex-direction: column; gap: 18px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, var(--card, 230px)), 1fr)); gap: 16px; }
  [data-size="s"] { --card: 170px; }
  [data-size="m"] { --card: 230px; }
  [data-size="l"] { --card: 320px; }
  .card {
    position: relative; display: flex; flex-direction: column; min-width: 0; overflow: hidden;
    background: var(--panel); border: 1px solid var(--line); border-radius: 12px;
    color: inherit; text-decoration: none; box-shadow: var(--shadow);
    transition: transform .12s ease, border-color .12s ease;
  }
  .card:hover { transform: translateY(-2px); border-color: var(--c, var(--accent)); }
  .thumb {
    position: relative; aspect-ratio: 16 / 9; background: color-mix(in srgb, var(--c, var(--muted)) 18%, var(--panel));
    display: grid; place-items: center; overflow: hidden; border-bottom: 1px solid var(--line);
  }
  .thumb > * { grid-area: 1 / 1; }
  .thumb.image img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
  .thumb.icon img { width: 56px; height: 56px; object-fit: contain; border-radius: 10px; position: relative; z-index: 1; }
  .thumb img { display: block; opacity: 0; transition: opacity .2s ease; }
  .thumb img.loaded { opacity: 1; }
  .thumb .letter { font-size: 44px; font-weight: 700; line-height: 1; color: color-mix(in srgb, var(--c, var(--muted)) 75%, var(--text)); text-transform: uppercase; user-select: none; }
  .body { padding: 10px 12px 12px; min-width: 0; }
  .title { font-weight: 600; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; line-height: 1.35; }
  .title .pin { color: #f5b83d; margin-inline-end: 5px; font-weight: 500; }
  .note { color: var(--text); font-size: 12.5px; margin-top: 3px; padding-inline-start: 8px; border-inline-start: 2px solid #f5b83d; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; line-height: 1.4; }
  .grid .note { white-space: normal; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
  .desc { color: var(--muted); font-size: 12.5px; margin-top: 3px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; line-height: 1.4; }
  .meta { margin-top: 5px; display: flex; align-items: center; gap: 6px; color: var(--muted); font-size: 12.5px; min-width: 0; }
  .meta .host { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .meta .why { color: var(--danger); font-weight: 600; white-space: nowrap; flex: none; }
  .meta .tag { margin-inline-start: auto; display: inline-flex; align-items: center; gap: 5px; white-space: nowrap; max-width: 50%; overflow: hidden; text-overflow: ellipsis; flex: none; }
  .meta .tag i { width: 8px; height: 8px; border-radius: 50%; background: var(--c); flex: none; }
  .list .card { flex-direction: row; align-items: stretch; }
  .list .card:hover { transform: none; }
  .list .thumb { flex: 0 0 150px; border-bottom: 0; border-inline-end: 1px solid var(--line); aspect-ratio: auto; }
  .list .thumb .letter { font-size: 30px; }
  .list .thumb img.icon { width: 40px; height: 40px; }
  .list .body { flex: 1; padding-block: 9px; padding-inline: 14px; display: flex; flex-direction: column; justify-content: center; }
  .list .title { -webkit-line-clamp: 1; }
  .list[data-size="s"] .thumb { flex-basis: 96px; }
  .list[data-size="l"] .thumb { flex-basis: 220px; }
  .section { margin-bottom: 22px; scroll-margin-top: calc(var(--hdr) + 8px); }
  .section.child { margin-inline-start: 12px; padding-inline-start: 14px; border-inline-start: 2px solid color-mix(in srgb, var(--c, var(--line)) 55%, var(--line)); }
  .sec-head-row {
    display: flex; align-items: center; gap: 6px; margin-bottom: 12px;
    border-bottom: 2px solid color-mix(in srgb, var(--c, var(--accent)) 55%, var(--line));
    border-radius: 6px 6px 0 0;
  }
  .sec-head {
    display: flex; align-items: center; gap: 9px; flex: 1; min-width: 0; padding: 7px 6px;
    cursor: pointer; user-select: none; border: 0; border-radius: 6px 6px 0 0;
    background: transparent; color: var(--text); text-align: start; font: inherit;
  }
  .section.child .sec-head-row { border-bottom-width: 1px; margin-bottom: 10px; }
  .sec-head:hover { background: color-mix(in srgb, var(--c, var(--accent)) 8%, transparent); }
  .sec-head .chev { display: inline-block; width: 14px; flex: none; color: var(--muted); transition: transform .15s; }
  .sec-head[aria-expanded="false"] .chev { transform: rotate(-90deg); }
  .sec-head .dot { width: 11px; height: 11px; border-radius: 50%; background: var(--c, var(--muted)); flex: none; box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--muted) 45%, transparent); }
  .sec-head .sec-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 650; font-size: 16px; }
  .section.child .sec-name { font-size: 14.5px; font-weight: 600; }
  .sec-head .n { color: var(--muted); font-size: 13px; font-weight: 400; flex: none; }
  .section.collapsed .sec-head-row { margin-bottom: 0; }
  .sub-head { display: flex; align-items: center; gap: 6px; margin: 0 0 8px; padding-bottom: 5px; border-bottom: 1px solid color-mix(in srgb, var(--c, var(--accent)) 45%, var(--line)); }
  .sub-title { display: flex; align-items: center; gap: 8px; flex: 1; min-width: 0; border: 0; padding: 4px 2px; border-radius: 6px; background: none; color: var(--text); text-align: start; font: inherit; cursor: pointer; }
  .sub-title:hover { background: color-mix(in srgb, var(--c, var(--accent)) 8%, transparent); }
  .sub-title .dot { width: 10px; height: 10px; flex: none; border-radius: 50%; background: var(--c, var(--muted)); }
  .sub-title .sec-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; font-size: 14.5px; }
  .sub-title .n { color: var(--muted); font-size: 12.5px; flex: none; }
  .gs { display: inline-flex; align-items: center; gap: 4px; flex: none; }
  .gs-row { display: inline-flex; gap: 2px; }
  .gs-b, .gs-t { border: 1px solid transparent; background: none; color: var(--muted); cursor: pointer; font: inherit; font-size: 11.5px; font-weight: 600; min-width: 26px; height: 24px; padding: 0 5px; border-radius: 6px; opacity: 0; transition: opacity .12s; }
  .gs-b:hover, .gs-t:hover { color: var(--text); background: color-mix(in srgb, var(--c, var(--accent)) 16%, transparent); }
  .gs-b:focus-visible, .gs-t:focus-visible { outline: 2px solid var(--ring); outline-offset: 1px; opacity: 1; }
  .gs-b.inh { border-color: var(--line); color: var(--text); }
  .gs-b.on { background: var(--c, var(--accent)); border-color: var(--c, var(--accent)); color: var(--on-accent, #fff); }
  .sec-head-row:hover .gs-b, .sub-head:hover .gs-b, .ptitle:hover .gs-b, .gs:focus-within .gs-b, .gs.set .gs-b.on { opacity: 1; }
  .gs-t { display: none; }
  @media (hover: none) {
    .gs-t { display: inline-block; opacity: 1; border-color: var(--line); }
    .gs.set .gs-t { background: var(--c, var(--accent)); border-color: var(--c, var(--accent)); color: var(--on-accent, #fff); }
    .gs-row { display: none; }
    .gs.open .gs-row { display: inline-flex; }
    .gs.open .gs-t { display: none; }
    .gs-b { opacity: 1; height: 30px; min-width: 32px; }
  }
  .empty { text-align: center; color: var(--muted); padding: 70px 20px; }
  .empty b { display: block; color: var(--text); font-size: 18px; margin-bottom: 6px; }
  .empty p { margin: 0; font-size: 14px; }
  /* The start page: no group open. As in TileMark. */
  .home { display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; gap: 8px; min-height: max(360px, calc(100vh - var(--hdr) - 110px)); padding: 30px 20px; }
  .home .wm { width: min(260px, 50vw); height: auto; color: var(--text); opacity: .06; margin-bottom: 14px; }
  .home p { margin: 0; }
  .home .home-hint { color: var(--muted); font-size: 15px; line-height: 1.5; }
  .home .home-hint b { display: block; color: var(--text); font-size: 18px; margin-bottom: 4px; }
  .home .home-hint kbd { font: 12.5px ui-monospace, Consolas, monospace; border: 1px solid var(--line); border-radius: 5px; padding: 1px 6px; background: var(--panel); }
  .home .home-stats { color: var(--muted); font-size: 13px; letter-spacing: .01em; }
  .more-row { display: flex; justify-content: center; padding: 22px 0 2px; }
  .state { min-height: 44vh; display: grid; place-items: center; padding: 30px 0 15px; }
  .state-card { max-width: 510px; text-align: center; padding: 24px; }
  .state-icon { width: 44px; height: 44px; margin: 0 auto 13px; display: grid; place-items: center; border-radius: 11px; color: var(--danger); background: color-mix(in srgb, var(--danger) 11%, var(--panel)); }
  .state-icon svg { width: 23px; height: 23px; }
  .state-card h2 { margin: 0 0 7px; font-size: 18px; font-weight: 650; }
  .state-card p { margin: 0 auto 16px; max-width: 430px; color: var(--muted); font-size: 14px; line-height: 1.5; }
  .spinner { width: 28px; height: 28px; border-radius: 50%; border: 3px solid var(--line); border-top-color: var(--accent); animation: tm-spin .8s linear infinite; }
  .settings-scrim { position: fixed; inset: 0; z-index: 60; display: flex; justify-content: flex-end; background: rgba(10,12,18,.32); }
  .settings-panel { width: min(350px, 100vw); height: 100%; overflow-y: auto; background: var(--panel); color: var(--text); border-inline-start: 1px solid var(--line); box-shadow: var(--shadow); padding: 18px 20px 28px; display: flex; flex-direction: column; gap: 17px; }
  .settings-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding-bottom: 12px; border-bottom: 1px solid var(--line); }
  .settings-head h2 { margin: 0; font-size: 18px; font-weight: 650; letter-spacing: -.01em; }
  .settings-head .btn { min-height: 36px; width: 36px; min-width: 36px; padding: 0; font-size: 20px; line-height: 1; }
  .setting-row { display: flex; flex-direction: column; gap: 7px; }
  .setting-label { color: var(--muted); font-size: 13px; }
  .seg { display: flex; flex-wrap: wrap; gap: 4px; padding: 4px; background: var(--bg); border: 1px solid var(--line); border-radius: 11px; }
  .seg button { flex: 1 1 auto; border: 0; border-radius: 8px; padding: 8px 6px; background: transparent; color: var(--text); font-size: 12.5px; line-height: 1.2; white-space: nowrap; }
  .seg button:hover { background: color-mix(in srgb, var(--accent) 10%, transparent); }
  .seg button[aria-pressed="true"] { background: var(--accent); color: var(--on-accent); font-weight: 600; box-shadow: 0 1px 2px rgba(0,0,0,.08); }
  .check-row { display: flex; align-items: center; gap: 8px; color: var(--text); font-size: 14px; cursor: pointer; }
  .check-row input { width: 16px; height: 16px; accent-color: var(--accent); }
  .settings-note { margin: 0; color: var(--muted); font-size: 12.5px; line-height: 1.45; }
  /* Right to left. A note, a description or a group's name is read in its own direction. */
  :is(.note, .desc, .gname, .sec-name, .pn) { unicode-bidi: plaintext; text-align: left; }
  [dir="rtl"] :is(.note, .desc, .gname, .sec-name, .pn) { text-align: right; }
  /* a web address is cut off at its end */
  [dir="rtl"] .meta .host { direction: ltr; }
  [dir="rtl"] .gitem.on { box-shadow: inset -3px 0 0 var(--c, var(--accent)); }
  [dir="rtl"] .tw svg { transform: rotate(180deg); }
  [dir="rtl"] .tw[aria-expanded="true"] svg { transform: rotate(90deg); }
  [dir="rtl"] .sec-head[aria-expanded="false"] .chev { transform: rotate(90deg); }
  .page[data-compact="true"] main { padding-top: 12px; }
  .page[data-compact="true"] .side { gap: 1px; }
  .page[data-compact="true"] .gitem { padding-block: 4px; }
  .page[data-compact="true"] .list { gap: 6px; }
  .page[data-compact="true"] .grid { gap: 10px; }
  .page[data-compact="true"] .body { padding: 7px 10px 9px; }
  .page[data-compact="true"] .list .body { padding-block: 5px; }
  .page[data-compact="true"] .section:not(.collapsed) .sec-head-row { margin-bottom: 8px; }
  .page[data-compact="true"] .gsubs { gap: 1px; }
  /* Extra small: the original TileMark slim list, and its dense grid of icon + title tiles. */
  :is(.list, .grid)[data-size="xs"] .card { flex-direction: row; align-items: center; gap: 9px; border-radius: 9px; min-height: 42px; padding-block: 0; padding-inline: 10px 6px; box-shadow: none; }
  :is(.list, .grid)[data-size="xs"] .card:hover { transform: none; }
  :is(.list, .grid)[data-size="xs"] .thumb { flex: 0 0 22px; width: 22px; height: 22px; aspect-ratio: auto; border: 0; border-radius: 6px; }
  :is(.list, .grid)[data-size="xs"] .thumb.icon img { width: 22px; height: 22px; border-radius: 5px; }
  :is(.list, .grid)[data-size="xs"] .thumb.image img { border-radius: 5px; }
  :is(.list, .grid)[data-size="xs"] .thumb .letter { font-size: 12px; }
  :is(.list, .grid)[data-size="xs"] .body { flex: 1; min-width: 0; padding: 0; display: flex; flex-direction: row; align-items: center; gap: 12px; }
  :is(.list, .grid)[data-size="xs"] .title { flex: 1; min-width: 0; -webkit-line-clamp: 1; font-size: 13.5px; font-weight: 550; }
  :is(.list, .grid)[data-size="xs"] .note,
  :is(.list, .grid)[data-size="xs"] .desc { display: none; }
  :is(.list, .grid)[data-size="xs"] .meta { margin: 0; flex: 0 1 auto; max-width: 48%; justify-content: flex-end; }
  :is(.list, .grid)[data-size="xs"] .meta .tag { margin-inline-start: 6px; max-width: none; }
  .page[data-layout="sections"] .grid[data-size="xs"] { grid-template-columns: repeat(auto-fill, minmax(min(100%, 230px), 1fr)); gap: 6px; }
  .page[data-compact="true"] .list[data-size="xs"] { gap: 3px; }
  .page[data-compact="true"] .grid[data-size="xs"] { gap: 3px; }
  @media (max-width: 760px) {
    .top { padding: 10px 12px 8px; }
    .bar { gap: 6px; row-gap: 8px; }
    .brand { margin-inline-end: auto; }
    .brand .subtitle { display: none; }
    .search-wrap { order: 11; flex: 1 1 100%; max-width: none; min-width: 0; }
    .btn-label { display: none; }
    .btn { min-width: 40px; padding: 8px 10px; }
    .actions { gap: 6px; margin-inline-start: 0; }
    main { padding: 14px 12px 50px; }
    .banner-wrap { padding: 0 12px; }
    .panel-layout { display: block; }
    .side { position: static; max-height: none; overflow-x: auto; flex-direction: row; gap: 6px; padding: 0 0 10px; scrollbar-width: thin; }
    .side hr { display: none; }
    .gwrap { flex: 0 0 auto; width: auto; }
    .gitem { flex: 0 0 auto; width: auto; padding: 7px 10px; }
    .gitem.child { margin-inline-start: 0; width: auto; padding-inline-start: 10px; border-inline-start: 0; border-radius: 9px; }
    .gitem.on, [dir="rtl"] .gitem.on { box-shadow: none; }
    .list .thumb { flex-basis: 104px; }
    .home { min-height: 46vh; }
    .home .wm { width: min(180px, 46vw); }
    .grid { gap: 10px; }
  }
  @media (prefers-reduced-motion: reduce) {
    .page { scroll-behavior: auto; }
    *, *::before, *::after { animation-duration: .001ms !important; transition-duration: .001ms !important; }
  }
`;

const ICONS = {
  watermark: '<svg class="wm" viewBox="0 0 120 120" aria-hidden="true"><rect width="120" height="120" rx="28" fill="currentColor"/><g fill="var(--bg)"><rect x="22" y="22" width="35" height="35" rx="9"/><rect x="63" y="22" width="35" height="35" rx="9"/><rect x="22" y="63" width="35" height="35" rx="9"/><rect x="63" y="63" width="35" height="35" rx="9"/></g><path d="M77 57h14v26l-7-6-7 6z" fill="currentColor"/></svg>',
  logo: '<svg viewBox="0 0 120 120" aria-hidden="true"><rect width="120" height="120" rx="28" fill="#2f6fe4"/><rect x="22" y="22" width="35" height="35" rx="9" fill="#fff" opacity=".55"/><rect x="63" y="22" width="35" height="35" rx="9" fill="#fff" opacity=".55"/><rect x="22" y="63" width="35" height="35" rx="9" fill="#fff" opacity=".55"/><rect x="63" y="63" width="35" height="35" rx="9" fill="#fff"/><path d="M77 57h14v26l-7-6-7 6z" fill="#f5b83d"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.3"/><path d="m15.5 15.5 4.2 4.2"/></svg>',
  refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19.4 8.2A8 8 0 1 0 20 13"/><path d="M20 4.5v4.7h-4.7"/></svg>',
  external: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6"/><path d="M20 4 10.5 13.5"/><path d="M18 13.8v4.7a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6h4.7"/></svg>',
  warning: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 8v5"/><path d="M12 16.4h.01"/><path d="M10.3 4.3 2.8 17.5A1.5 1.5 0 0 0 4.1 19.8h15.8a1.5 1.5 0 0 0 1.3-2.3L13.7 4.3a2 2 0 0 0-3.4 0Z"/></svg>',
  settings: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3.2"/><path d="M19.2 13.6a7.7 7.7 0 0 0 .1-1.6 7.7 7.7 0 0 0-.1-1.6l1.8-1.4-1.8-3.1-2.2.9a8 8 0 0 0-2.7-1.6L14 2.9h-4l-.3 2.3a8 8 0 0 0-2.7 1.6l-2.2-.9-1.8 3.1 1.8 1.4a7.7 7.7 0 0 0-.1 1.6 7.7 7.7 0 0 0 .1 1.6l-1.8 1.4 1.8 3.1 2.2-.9a8 8 0 0 0 2.7 1.6l.3 2.3h4l.3-2.3a8 8 0 0 0 2.7-1.6l2.2.9 1.8-3.1-1.8-1.4Z"/></svg>',
  menu: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>',
};

function joinTexts(...texts) {
  return texts.filter(Boolean).join(" · ");
}

function segmentButtons(setting, options) {
  return options
    .map(([value, label, title]) => {
      const titleAttr = title ? ` title="${title}"` : "";
      return `<button type="button" data-setting="${setting}" data-value="${value}" aria-pressed="false"${titleAttr}>${label}</button>`;
    })
    .join("");
}

const SETTINGS_HTML = `
  <div class="settings-head">
    <h2 id="settingsTitle">Appearance and layout</h2>
    <button class="btn icon-btn" id="settingsClose" type="button" aria-label="Close appearance and layout">×</button>
  </div>
  <div class="setting-row">
    <span class="setting-label" id="labelStyle">Style</span>
    <div class="seg" role="group" aria-labelledby="labelStyle">${segmentButtons("style", [["classic", "Classic"], ["workshop", "Workshop"]])}</div>
  </div>
  <div class="setting-row">
    <span class="setting-label" id="labelTheme">Mode</span>
    <div class="seg" role="group" aria-labelledby="labelTheme">${segmentButtons("theme", [["system", "Auto", "Follow Home Assistant's light and dark mode"], ["light", "Light"], ["dark", "Dark"]])}</div>
  </div>
  <div class="setting-row">
    <span class="setting-label" id="labelLayout">Layout</span>
    <div class="seg" role="group" aria-labelledby="labelLayout">${segmentButtons("layout", [["panel", "Side panel"], ["sections", "Sections"]])}</div>
  </div>
  <div class="setting-row">
    <span class="setting-label" id="labelSize">Tile size</span>
    <div class="seg" role="group" aria-labelledby="labelSize">${segmentButtons("size", [["xs", "XS", "Extra small"], ["s", "S", "Small"], ["m", "M", "Medium"], ["l", "L", "Large"]])}</div>
  </div>
  <label class="check-row"><input type="checkbox" id="compactToggle"> Compact spacing</label>
  <label class="check-row"><input type="checkbox" id="wideToggle"> Full width</label>
  <p class="settings-note">Auto follows Home Assistant's light and dark mode. Your choices are saved for your Home Assistant user, so they are the same on all your devices; they do not change your TileMark server or the original TileMark page. A group can also have its own tile size: use XS, S, M or L in its header. Click the lit size again to inherit its parent group's size (or the page size for a main group).</p>
`;

class TileMarkPanel extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this.shadowRoot.innerHTML = `
      <style>${STYLES}</style>
      <div class="page" id="page" data-style="classic" data-theme="light" data-layout="panel" data-size="m" data-compact="false" data-wide="false">
        <header class="top">
          <div class="bar">
            <button class="btn icon-btn phone-menu" id="menuBtn" type="button" aria-label="Open Home Assistant navigation menu" title="Open Home Assistant navigation menu">
              ${ICONS.menu}
            </button>
            <div class="brand">
              <span class="logo">${ICONS.logo}</span>
              <div class="bname">
                <h1>TileMark</h1>
                <p class="subtitle" id="subtitle">Read-only view</p>
              </div>
            </div>
            <label class="search-wrap" id="searchWrap" hidden>
              <span style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)">Search links</span>
              ${ICONS.search}
              <input id="search" type="search" placeholder="Search links, notes and sites" autocomplete="off" spellcheck="false">
              <kbd class="key-hint" aria-hidden="true">/</kbd>
            </label>
            <div class="actions">
              <button class="btn" id="refreshBtn" type="button" disabled aria-label="Refresh from your TileMark server" title="Refresh from your TileMark server">
                ${ICONS.refresh}<span class="btn-label">Refresh</span>
              </button>
              <a class="btn primary" id="serverLink" hidden target="_blank" rel="noopener noreferrer" aria-label="Open the TileMark server to add or edit links" title="Open the original TileMark server to add or edit links">
                ${ICONS.external}<span class="btn-label">Open server</span>
              </a>
              <button class="btn icon-btn" id="settingsBtn" type="button" hidden aria-label="Appearance and layout" aria-expanded="false" title="Appearance and layout">
                ${ICONS.settings}
              </button>
            </div>
          </div>
        </header>
        <div class="banner-wrap" id="bannerWrap" hidden></div>
        <main>
          <div class="state" id="state" role="status" aria-live="polite"></div>
          <section id="library" hidden aria-label="TileMark links">
            <div class="panel-layout" id="panelLayout">
              <nav class="side" id="side" aria-label="Groups and collections"></nav>
              <div class="panel-main">
                <div class="ptitle" id="ptitle"><i id="ptitleDot"></i><span class="pn" id="ptitleName"></span><small id="ptitleCount"></small><span class="size-slot" id="ptitleSize" hidden></span></div>
                <div class="summary" id="panelSummary" aria-live="polite"></div>
                <div class="group-board" id="listGrid"></div>
                <div class="home" id="home" hidden>
                  ${ICONS.watermark}
                  <p class="home-hint" id="homeHint"></p>
                  <p class="home-stats" id="homeStats"></p>
                </div>
              </div>
            </div>
            <div class="sections-view" id="sectionsView" hidden>
              <div class="summary" id="sectionsSummary" aria-live="polite"></div>
              <div id="sectionsList"></div>
            </div>
            <div class="empty" id="empty" hidden></div>
            <div class="more-row" id="moreRow" hidden>
              <button class="btn" id="moreBtn" type="button"></button>
            </div>
          </section>
        </main>
        <div class="settings-scrim" id="settingsScrim" hidden>
          <aside class="settings-panel" id="settingsPanel" role="dialog" aria-modal="true" aria-labelledby="settingsTitle">
            ${SETTINGS_HTML}
          </aside>
        </div>
      </div>
    `;

    this._page = this.shadowRoot.getElementById("page");
    this._menuBtn = this.shadowRoot.getElementById("menuBtn");
    this._subtitle = this.shadowRoot.getElementById("subtitle");
    this._refreshBtn = this.shadowRoot.getElementById("refreshBtn");
    this._serverLink = this.shadowRoot.getElementById("serverLink");
    this._settingsBtn = this.shadowRoot.getElementById("settingsBtn");
    this._searchWrap = this.shadowRoot.getElementById("searchWrap");
    this._search = this.shadowRoot.getElementById("search");
    this._bannerWrap = this.shadowRoot.getElementById("bannerWrap");
    this._state = this.shadowRoot.getElementById("state");
    this._library = this.shadowRoot.getElementById("library");
    this._panelLayout = this.shadowRoot.getElementById("panelLayout");
    this._side = this.shadowRoot.getElementById("side");
    this._ptitle = this.shadowRoot.getElementById("ptitle");
    this._ptitleDot = this.shadowRoot.getElementById("ptitleDot");
    this._ptitleName = this.shadowRoot.getElementById("ptitleName");
    this._ptitleCount = this.shadowRoot.getElementById("ptitleCount");
    this._ptitleSize = this.shadowRoot.getElementById("ptitleSize");
    this._panelSummary = this.shadowRoot.getElementById("panelSummary");
    this._listGrid = this.shadowRoot.getElementById("listGrid");
    this._home = this.shadowRoot.getElementById("home");
    this._homeHint = this.shadowRoot.getElementById("homeHint");
    this._homeStats = this.shadowRoot.getElementById("homeStats");
    this._sectionsView = this.shadowRoot.getElementById("sectionsView");
    this._sectionsSummary = this.shadowRoot.getElementById("sectionsSummary");
    this._sectionsList = this.shadowRoot.getElementById("sectionsList");
    this._empty = this.shadowRoot.getElementById("empty");
    this._moreRow = this.shadowRoot.getElementById("moreRow");
    this._moreBtn = this.shadowRoot.getElementById("moreBtn");
    this._settingsScrim = this.shadowRoot.getElementById("settingsScrim");
    this._settingsPanel = this.shadowRoot.getElementById("settingsPanel");
    this._settingsClose = this.shadowRoot.getElementById("settingsClose");
    this._compactToggle = this.shadowRoot.getElementById("compactToggle");
    this._wideToggle = this.shadowRoot.getElementById("wideToggle");

    this._language = "en";
    this._staticTexts = this._collectStaticTexts();
    this._stateKind = null;
    this._entryId = null;
    this._hass = null;
    this._panel = null;
    this._data = null;
    this._snapshotSignature = null;
    this._error = null;
    this._notice = null;
    this._busy = false;
    this._requested = false;
    this._wasDisconnected = false;
    this._query = "";
    this._groupFilter = HOME_VIEW;
    this._limit = PAGE_SIZE;
    this._groupsById = new Map();
    this._groupOrder = [];
    this._groupSizes = {};
    this._openSubs = new Set();
    this._searchText = new Map();
    this._collapsedGroups = new Set();
    this._prefs = { ...DEFAULT_PREFS };
    this._userSettings = new UserValue(USER_SETTINGS_KEY, (value, first) => this._receiveSettings(value, first));
    this._userGroups = null;
    this._userDataReady = Promise.resolve();
    // Not visible until the user's own settings are there, so that the page
    // does not start in another style.
    this._page.dataset.waiting = "true";
    this._pictureUrls = new Map();
    this._pictureRequests = new Map();
    this._pictureQueue = [];
    this._activePictures = 0;
    this._pictureGeneration = 0;
    this._imageObserver = null;
    this._refreshing = false;
    this._autoTimer = null;
    this._cooldownTimer = null;
    this._refreshCooldownUntil = 0;
    this._autoFetching = false;
    this._onVisibilityChange = () => {
      if (this.ownerDocument.hidden) return;
      this._updateRefreshButton();
      this._autoUpdate();
    };
    this._onKeydown = (event) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      const path = typeof event.composedPath === "function" ? event.composedPath() : [];
      const target = path[0] || event.target;
      const tag = target && target.tagName ? target.tagName.toLowerCase() : "";
      const typing = tag === "input" || tag === "textarea" || tag === "select" || (target && target.isContentEditable);
      if (event.key === "Escape" && !this._settingsScrim.hidden) {
        event.preventDefault();
        this._closeSettings();
      } else if (event.key === "/" && !typing && this._data) {
        event.preventDefault();
        this._search.focus();
        this._search.select();
      } else if (event.key === "Escape" && target === this._search && this._search.value) {
        this._search.value = "";
        this._onSearch();
      } else if (event.key === "Escape" && target === this._search) {
        this._search.blur();
      } else if (event.key === "Escape" && !typing && this._data && (path.includes(this) || target === this.ownerDocument.body)) {
        // Not for a window of Home Assistant on top of the page.
        if (this._query.trim()) {
          this._search.value = "";
          this._onSearch();
        } else if (this._prefs.layout === "panel" && this._groupFilter !== HOME_VIEW) {
          this._selectView(HOME_VIEW);
        }
      }
    };

    this._menuBtn.addEventListener("click", () => {
      this.dispatchEvent(new Event("hass-toggle-menu", { bubbles: true, composed: true }));
    });
    this._refreshBtn.addEventListener("click", () => this._manualRefresh());
    this._search.addEventListener("input", () => this._onSearch());
    this._moreBtn.addEventListener("click", () => {
      this._limit += PAGE_SIZE;
      this._renderLibrary();
    });
    this._side.addEventListener("click", (event) => {
      const twist = event.target.closest ? event.target.closest("button[data-subfold]") : null;
      if (twist) {
        const key = twist.dataset.subfold;
        if (this._openSubs.has(key)) this._openSubs.delete(key);
        else this._openSubs.add(key);
        this._saveGroupState();
        this._renderLibrary();
        return;
      }
      const button = event.target.closest ? event.target.closest("button[data-view]") : null;
      if (!button) return;
      // Clicking the open group again closes it, back to the start page.
      const view = button.dataset.view;
      this._selectView(view === this._groupFilter ? HOME_VIEW : view);
    });
    this._sectionsList.addEventListener("click", (event) => {
      const button = event.target.closest ? event.target.closest("button[data-section]") : null;
      if (!button || this._query.trim()) return;
      const key = button.dataset.section;
      if (this._collapsedGroups.has(key)) this._collapsedGroups.delete(key);
      else this._collapsedGroups.add(key);
      this._saveGroupState();
      this._renderLibrary();
    });
    this._settingsBtn.addEventListener("click", () => this._openSettings());
    this._settingsClose.addEventListener("click", () => this._closeSettings());
    this._settingsScrim.addEventListener("click", (event) => {
      if (event.target === this._settingsScrim) this._closeSettings();
    });
    this._settingsPanel.addEventListener("click", (event) => {
      const button = event.target.closest ? event.target.closest("button[data-setting]") : null;
      if (!button) return;
      const setting = button.dataset.setting;
      if (!PREF_VALUES[setting] || !PREF_VALUES[setting].includes(button.dataset.value)) return;
      this._prefs[setting] = button.dataset.value;
      this._savePreferences();
      this._applyPreferences();
      this._renderSettingsState();
      if (setting === "layout" || setting === "size") {
        this._limit = PAGE_SIZE;
        this._renderLibrary();
      }
    });
    this._compactToggle.addEventListener("change", () => {
      this._prefs.compact = this._compactToggle.checked;
      this._savePreferences();
      this._applyPreferences();
    });
    this._wideToggle.addEventListener("change", () => {
      this._prefs.wide = this._wideToggle.checked;
      this._savePreferences();
      this._applyPreferences();
    });

    this._applyPreferences();
    this._renderSettingsState();
    this._renderChrome();
    this._renderState("loading");
  }

  set hass(value) {
    this._hass = value;
    this._updateLanguage();
    // Home Assistant may replace or mutate its hass object when the user
    // switches themes, so re-evaluate Auto on every update. This only writes
    // data attributes and is cheap.
    if (this._prefs.theme === "system") this._applyPreferences();
    this._updateMenuButton();
    this._maybeLoad();
  }

  get hass() {
    return this._hass;
  }

  set panel(value) {
    this._panel = value;
    const next = value && value.config ? value.config.entry_id || null : null;
    if (next !== this._entryId) {
      this._entryId = next;
      this._data = null;
      this._snapshotSignature = null;
      this._error = null;
      this._notice = null;
      this._requested = false;
      this._query = "";
      this._groupFilter = HOME_VIEW;
      this._restoringView = true;
      this._limit = PAGE_SIZE;
      this._setGroupState(null);
      if (this._userGroups) this._userGroups.stop();
      this._userGroups = next
        ? new UserValue(USER_GROUPS_PREFIX + next, (saved, first) => this._receiveGroupState(saved, first))
        : null;
      this._stopAutoUpdate();
      this._clearCooldownTimer();
      this._refreshCooldownUntil = 0;
      this._refreshing = false;
      this._autoFetching = false;
      this._busy = false;
      this._search.value = this._query;
      this._resetPictures();
      this._renderState("loading");
      this._renderChrome();
    }
    this._maybeLoad();
  }

  get panel() {
    return this._panel;
  }

  set narrow(value) {
    this._narrow = Boolean(value);
    this._updateMenuButton();
  }

  get narrow() {
    return Boolean(this._narrow);
  }

  // Home Assistant hides its sidebar whenever it reports the page as narrow
  // (up to 870 px wide) or the user chose "always hidden". In both cases a
  // custom panel must offer its own button to open the navigation drawer;
  // a fixed CSS width would miss tablets and split-screen windows.
  _updateMenuButton() {
    if (!this._page) return;
    const hidden = Boolean(this._hass && this._hass.dockedSidebar === "always_hidden");
    const kiosk = Boolean(this._hass && this._hass.kioskMode);
    this._page.dataset.menu = !kiosk && (this._narrow || hidden) ? "true" : "false";
  }

  connectedCallback() {
    window.clearTimeout(this._pictureTimer);
    window.addEventListener("keydown", this._onKeydown);
    this.ownerDocument.addEventListener("visibilitychange", this._onVisibilityChange);
    if (this._wasDisconnected) {
      this._wasDisconnected = false;
      if (this._data) {
        this._renderLibrary();
        this._startAutoUpdate();
        if (this._cooldownRemaining() > 0) this._startRefreshCooldown(this._cooldownRemaining());
      }
    }
    this._maybeLoad();
  }

  disconnectedCallback() {
    this._wasDisconnected = true;
    this._chosenView = null;
    window.removeEventListener("keydown", this._onKeydown);
    this.ownerDocument.removeEventListener("visibilitychange", this._onVisibilityChange);
    this._stopAutoUpdate();
    this._clearCooldownTimer();
    this._userSettings.stop();
    if (this._userGroups) this._userGroups.stop();
    if (this._imageObserver) {
      this._imageObserver.disconnect();
      this._imageObserver = null;
    }
    // A browser keeps these pictures in memory until they are released, even when the
    // page is gone. Not at once: Home Assistant can take the page out and put it back.
    window.clearTimeout(this._pictureTimer);
    this._pictureTimer = window.setTimeout(() => this._resetPictures(), PICTURE_KEEP_MS);
  }

  // Every fixed text of the page, with its English original, so that it can be
  // shown in another language and back.
  _collectStaticTexts() {
    const found = [];
    const walk = (node) => {
      if (node.nodeType === 3) {
        const text = node.nodeValue.trim();
        if (text) found.push({ node, text, original: node.nodeValue });
        return;
      }
      if (/^(?:style|svg)$/i.test(node.nodeName)) return;
      if (node.nodeType === 1) {
        for (const attribute of ["placeholder", "title", "aria-label"]) {
          const text = node.getAttribute(attribute);
          if (text) found.push({ node, attribute, text });
        }
      }
      for (const child of node.childNodes) walk(child);
    };
    walk(this._page);
    return found;
  }

  // The language of the signed-in user's Home Assistant profile, such as "nl" or
  // "de-CH". A language this page does not have shows English.
  _updateLanguage() {
    const wanted = String((this._hass && this._hass.language) || "en").toLowerCase().split("-")[0];
    const language = Object.prototype.hasOwnProperty.call(TRANSLATIONS, wanted) ? wanted : "en";
    if (language === this._language) return;
    this._language = language;
    this._page.lang = language;
    this._page.dir = RTL_LANGUAGES.includes(language) ? "rtl" : "ltr";
    for (const { node, attribute, text, original } of this._staticTexts) {
      if (attribute) node.setAttribute(attribute, this._t(text));
      else node.nodeValue = original.replace(text, () => this._t(text));
    }
    this._renderChrome();
    this._renderBanner();
    if (this._data) this._renderLibrary();
    else this._renderState(this._stateKind);
  }

  // Translate a text and fill in its {placeholders}. With a count, `singular` is
  // the English text for 1, and a translation can have a form for each plural.
  _t(text, values = {}, singular = null) {
    const translated = (TRANSLATIONS[this._language] || {})[text];
    let result = translated;
    if (translated && typeof translated === "object") {
      result = translated[new Intl.PluralRules(this._language).select(values.n)] || translated.other;
    }
    if (!result) result = singular && values.n === 1 ? singular : text;
    return result.replace(/\{(\w+)\}/g, (placeholder, name) => {
      if (!(name in values)) return placeholder;
      const value = String(values[name]);
      // Keep a name or a search text in its own direction on a right-to-left page.
      return this._page.dir === "rtl" && typeof values[name] === "string" ? `\u2068${value}\u2069` : value;
    });
  }

  // Follow what Home Assistant has saved for this user. The page waits for it, but
  // not long: without it, the page opens with the defaults.
  _startUserData() {
    const connection = this._hass.connection;
    const values = [this._userSettings, this._userGroups];
    if (connection) for (const value of values) value.start(connection);
    let timer = null;
    const waited = new Promise((resolve) => {
      timer = window.setTimeout(resolve, USER_DATA_WAIT_MS);
    });
    this._userDataReady = Promise.race([Promise.all(values.map((value) => value.ready)), waited]).then(() => {
      window.clearTimeout(timer);
      this._page.dataset.waiting = "false";
    });
  }

  // What an older version kept in this browser goes to the first user who opens
  // the page here and has nothing saved yet.
  _takeOldValue(storageKey, userValue) {
    try {
      const old = JSON.parse(window.localStorage.getItem(storageKey) || "null");
      if (!old || typeof old !== "object") return null;
      userValue.save(old).then((saved) => {
        if (saved) window.localStorage.removeItem(storageKey);
      }).catch(() => {});
      return old;
    } catch (_) {
      // Blocked storage or malformed JSON: start with the defaults.
      return null;
    }
  }

  _receiveSettings(value, first) {
    const raw = value == null && first ? this._takeOldValue(OLD_SETTINGS_KEY, this._userSettings) : value;
    const prefs = { ...DEFAULT_PREFS };
    if (raw && typeof raw === "object") {
      for (const key of Object.keys(PREF_VALUES)) {
        if (PREF_VALUES[key].includes(raw[key])) prefs[key] = raw[key];
      }
      if (typeof raw.compact === "boolean") prefs.compact = raw.compact;
      if (typeof raw.wide === "boolean") prefs.wide = raw.wide;
    }
    const before = this._prefs;
    this._prefs = prefs;
    this._applyPreferences();
    this._renderSettingsState();
    if (this._data && (before.layout !== prefs.layout || before.size !== prefs.size)) {
      this._limit = PAGE_SIZE;
      this._withPreservedView(() => this._renderLibrary());
    }
  }

  _savePreferences() {
    this._userSettings.save({ ...this._prefs });
  }

  _groupState() {
    return {
      sizes: { ...this._groupSizes },
      openSubs: [...this._openSubs],
      collapsedSections: [...this._collapsedGroups],
      view: this._groupFilter,
      version: GROUP_STATE_VERSION,
    };
  }

  _setGroupState(raw) {
    this._groupSizes = {};
    this._openSubs = new Set();
    this._collapsedGroups = new Set();
    this._groupFilter = HOME_VIEW;
    if (!raw || typeof raw !== "object") return;
    if (raw.sizes && typeof raw.sizes === "object" && !Array.isArray(raw.sizes)) {
      for (const [key, value] of Object.entries(raw.sizes)) {
        if (/^(?:\d+|ungrouped)$/.test(key) && PREF_VALUES.size.includes(value)) this._groupSizes[key] = value;
      }
    }
    // _checkView checks that the group still exists.
    const unchosen = raw.view === "all" && !(raw.version >= GROUP_STATE_VERSION);
    if (typeof raw.view === "string" && !unchosen) this._groupFilter = raw.view;
    if (Array.isArray(raw.openSubs)) {
      for (const value of raw.openSubs) {
        if (typeof value === "string" || typeof value === "number") this._openSubs.add(String(value));
      }
    }
    if (Array.isArray(raw.collapsedSections)) {
      for (const value of raw.collapsedSections) {
        if (typeof value === "string") this._collapsedGroups.add(value);
      }
    }
  }

  // Sizes and folded groups follow a change on another device at once. The selected
  // group only when you come to the page: it must not change while you are reading.
  _receiveGroupState(value, first) {
    const raw = value == null && first
      ? this._takeOldValue(OLD_GROUPS_PREFIX + encodeURIComponent(this._entryId), this._userGroups)
      : value;
    const before = JSON.stringify(this._groupState());
    const view = this._groupFilter;
    this._setGroupState(raw);
    // A group chosen on the dashboard goes before the saved one.
    const chosen = first ? this._chosenView : null;
    if (chosen) this._groupFilter = chosen;
    else if (first) this._restoringView = true;
    else this._groupFilter = view;
    if (!this._data) return;
    this._checkView();
    if (JSON.stringify(this._groupState()) === before) return;
    if (chosen) this._saveGroupState();
    const moved = this._groupFilter !== view;
    if (moved) this._limit = PAGE_SIZE;
    this._withPreservedView(() => this._renderLibrary());
    if (moved) this._showSelectedView();
  }

  _saveGroupState() {
    if (this._userGroups) this._userGroups.save(this._groupState());
  }

  // The search comes back when you return to the page, but only until this tab or
  // the app is closed: an old search would hide most links on another day. Another
  // user who signs in on the same tab does not get it.
  _searchKey() {
    const user = (this._hass && this._hass.user && this._hass.user.id) || "";
    return SEARCH_PREFIX + [user, this._entryId].map(encodeURIComponent).join(".");
  }

  _loadSearch() {
    try {
      this._query = window.sessionStorage.getItem(this._searchKey()) || "";
    } catch (_) {
      // Browser storage can be unavailable; start without a search.
      this._query = "";
    }
    this._search.value = this._query;
  }

  _saveSearch() {
    if (!this._entryId) return;
    try {
      if (this._query.trim()) window.sessionStorage.setItem(this._searchKey(), this._query);
      else window.sessionStorage.removeItem(this._searchKey());
    } catch (_) {
      // The search itself still works when storage is blocked.
    }
  }

  _sizeForGroup(key) {
    if (key == null) return this._prefs.size;
    const k = String(key);
    const own = this._groupSizes[k];
    if (PREF_VALUES.size.includes(own)) return own;
    const group = this._groupsById.get(Number(k));
    if (group && group.parent_id != null) {
      const inherited = this._groupSizes[String(group.parent_id)];
      if (PREF_VALUES.size.includes(inherited)) return inherited;
    }
    return this._prefs.size;
  }

  _setGroupSize(key, size) {
    const k = String(key);
    if (PREF_VALUES.size.includes(size)) this._groupSizes[k] = size;
    else delete this._groupSizes[k];
    const known = new Set(["ungrouped", ...[...this._groupsById.keys()].map(String)]);
    for (const existing of Object.keys(this._groupSizes)) {
      if (!known.has(existing)) delete this._groupSizes[existing];
    }
    this._saveGroupState();
    this._renderLibrary();
  }

  _sizePicker(key) {
    const k = String(key);
    const own = PREF_VALUES.size.includes(this._groupSizes[k]) ? this._groupSizes[k] : "";
    const now = this._sizeForGroup(k);
    const wrap = document.createElement("span");
    wrap.className = "gs" + (own ? " set" : "");
    wrap.dataset.groupSizePicker = k;
    const sizeTitles = {
      xs: this._t("Extra small tiles"),
      s: this._t("Small tiles"),
      m: this._t("Medium tiles"),
      l: this._t("Large tiles"),
    };
    const row = document.createElement("span");
    row.className = "gs-row";
    row.setAttribute("role", "group");
    row.setAttribute("aria-label", this._t("Tile size for this group"));
    for (const size of PREF_VALUES.size) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "gs-b" + (size === now ? (own ? " on" : " inh") : "");
      button.textContent = SIZE_SHORT[size];
      button.dataset.groupSizeKey = k;
      button.dataset.groupSizeValue = size;
      button.setAttribute("aria-pressed", String(own === size));
      button.title = own === size
        ? (this._groupsById.get(Number(k))?.parent_id != null
          ? this._t("Use the parent group's tile size")
          : this._t("Use the default tile size"))
        : sizeTitles[size];
      button.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        this._setGroupSize(k, own === size ? "" : size);
      });
      row.append(button);
    }
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "gs-t";
    toggle.textContent = SIZE_SHORT[now];
    toggle.dataset.groupSizeKey = k;
    toggle.dataset.groupSizeToggle = "true";
    toggle.setAttribute("aria-label", this._t("Tile size for this group"));
    toggle.setAttribute("aria-expanded", "false");
    toggle.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      const open = wrap.classList.toggle("open");
      toggle.setAttribute("aria-expanded", String(open));
    });
    wrap.append(row, toggle);
    return wrap;
  }

  _applyPreferences() {
    const p = this._prefs;
    const dark = this._isDarkTheme();
    this._page.dataset.style = p.style;
    this._page.dataset.theme = dark ? "dark" : "light";
    this._page.dataset.layout = p.layout;
    this._page.dataset.size = p.size;
    this._page.dataset.compact = p.compact ? "true" : "false";
    this._page.dataset.wide = p.wide ? "true" : "false";
  }

  _isDarkTheme() {
    if (this._prefs.theme === "dark") return true;
    if (this._prefs.theme === "light") return false;
    // "Auto" follows Home Assistant's resolved appearance, not the browser's
    // prefers-color-scheme setting (the Companion app may differ from it).
    return Boolean(this._hass && this._hass.themes && this._hass.themes.darkMode);
  }

  _renderSettingsState() {
    for (const button of this._settingsPanel.querySelectorAll("button[data-setting]")) {
      button.setAttribute("aria-pressed", String(this._prefs[button.dataset.setting] === button.dataset.value));
    }
    this._compactToggle.checked = Boolean(this._prefs.compact);
    this._wideToggle.checked = Boolean(this._prefs.wide);
  }

  _openSettings() {
    if (!this._data) return;
    this._settingsScrim.hidden = false;
    this._settingsBtn.setAttribute("aria-expanded", "true");
    this._renderSettingsState();
    this._settingsClose.focus();
  }

  _closeSettings() {
    if (this._settingsScrim.hidden) return;
    this._settingsScrim.hidden = true;
    this._settingsBtn.setAttribute("aria-expanded", "false");
    this._settingsBtn.focus();
  }

  _startAutoUpdate() {
    if (this._autoTimer || !this.isConnected) return;
    this._autoTimer = window.setInterval(() => {
      if (this.isConnected && !this.ownerDocument.hidden) this._autoUpdate();
    }, AUTO_POLL_MS);
  }

  _stopAutoUpdate() {
    if (!this._autoTimer) return;
    window.clearInterval(this._autoTimer);
    this._autoTimer = null;
  }

  _clearCooldownTimer() {
    if (!this._cooldownTimer) return;
    window.clearTimeout(this._cooldownTimer);
    this._cooldownTimer = null;
  }

  _cooldownRemaining() {
    return Math.max(0, this._refreshCooldownUntil - Date.now());
  }

  _updateRefreshButton() {
    const remaining = this._cooldownRemaining();
    const refreshing = Boolean(this._refreshing);
    this._refreshBtn.classList.toggle("spinning", refreshing);
    this._refreshBtn.disabled = !this._data || refreshing || this._busy || remaining > 0;
    this._refreshBtn.setAttribute("aria-busy", refreshing ? "true" : "false");
    if (refreshing || (this._busy && this._data)) {
      this._refreshBtn.title = this._t("Refreshing from your TileMark server…");
    } else if (remaining > 0) {
      this._refreshBtn.title = this._t(
        "Refresh is available again in {n} seconds",
        { n: Math.ceil(remaining / 1000) },
        "Refresh is available again in {n} second"
      );
    } else {
      this._refreshBtn.title = this._t("Refresh from your TileMark server");
    }
  }

  _startRefreshCooldown(milliseconds) {
    this._refreshCooldownUntil = Date.now() + Math.max(0, milliseconds);
    this._clearCooldownTimer();
    const delay = this._cooldownRemaining();
    if (delay > 0) {
      this._cooldownTimer = window.setTimeout(() => {
        this._cooldownTimer = null;
        this._updateRefreshButton();
      }, delay + 50);
    }
    this._updateRefreshButton();
  }

  async _manualRefresh() {
    if (this._busy || !this._data) return;
    if (this._cooldownRemaining() > 0) {
      this._updateRefreshButton();
      return;
    }
    // Apply the cooldown before the request. The server enforces the same
    // 30-second window, so a page reload or another browser cannot bypass it.
    this._startRefreshCooldown(MANUAL_REFRESH_COOLDOWN_MS);
    await this._load(true);
  }

  async _autoUpdate() {
    if (!this._data || !this._entryId || !this._hass || this._busy || this._autoFetching) return;
    if (this.ownerDocument.hidden) return;
    const entryId = this._entryId;
    this._autoFetching = true;
    try {
      const data = await this._request(`/api/tilemark/state/${encodeURIComponent(entryId)}`, {});
      if (entryId !== this._entryId || this._busy || !this._validSnapshot(data)) return;
      const signature = JSON.stringify(data);
      if (signature === this._snapshotSignature) return;
      const view = this._captureView();
      this._data = data;
      this._snapshotSignature = signature;
      this._notice = null;
      this._error = null;
      this._prepareData();
      this._renderChrome();
      this._renderBanner();
      this._renderLibrary();
      this._restoreView(view);
    } catch (_) {
      // Background polling is best-effort. A manual Refresh reports errors.
    } finally {
      this._autoFetching = false;
      this._updateRefreshButton();
    }
  }

  _maybeLoad() {
    if (!this._entryId || !this._hass || !this.isConnected) return;
    if (!this._userGroups.started || !this._userSettings.started) this._startUserData();
    if (!this._requested) {
      this._requested = true;
      this._loadSearch();
      this._takeRequestedView();
      this._load(false);
    } else if (this._data) {
      this._takeRequestedView();
      this._openRequestedView();
    }
  }

  // The dashboard card links to its own group with "?view=". The address goes back
  // to the normal one, so that a reload later does not return to that group.
  _takeRequestedView() {
    const params = new URLSearchParams(window.location.search);
    const view = params.get("view");
    if (view === null) return;
    params.delete("view");
    const query = params.toString();
    window.history.replaceState(window.history.state, "", window.location.pathname + (query ? `?${query}` : "") + window.location.hash);
    if (!/^(?:\d+|favorites)$/.test(view)) return;
    this._requestedView = view;
    // An old search would hide links of the group.
    this._query = "";
    this._search.value = "";
    this._saveSearch();
  }

  _openRequestedView() {
    const view = this._requestedView;
    this._requestedView = null;
    if (!view || (view !== "favorites" && !this._groupsById.has(Number(view)))) return;
    this._chosenView = view;
    this._selectView(view);
    this._showSelectedView();
  }

  async _request(path, options) {
    if (!this._hass || typeof this._hass.fetchWithAuth !== "function") {
      const error = new Error("Home Assistant is not ready.");
      error.status = 0;
      throw error;
    }
    let response;
    try {
      response = await this._hass.fetchWithAuth(path, {
        cache: "no-store",
        credentials: "same-origin",
        ...options,
      });
    } catch (cause) {
      const error = new Error("Home Assistant could not be reached.");
      error.status = 0;
      error.cause = cause;
      throw error;
    }
    if (!response.ok) {
      const error = new Error(`Request failed with HTTP ${response.status}`);
      error.status = response.status;
      try {
        const retryAfter = Number(response.headers && response.headers.get ? response.headers.get("Retry-After") : NaN);
        if (Number.isFinite(retryAfter) && retryAfter > 0) error.retryAfter = retryAfter;
      } catch (_) {
        // A missing or invalid Retry-After header does not change the error.
      }
      throw error;
    }
    return response.json();
  }

  async _load(refresh) {
    if (this._busy || !this._entryId) return;
    this._busy = true;
    const hadData = Boolean(this._data);
    if (!hadData) {
      this._error = null;
      this._renderState("loading");
    }
    this._setRefreshing(true);
    const entryId = this._entryId;
    try {
      const path = `/api/tilemark/${refresh ? "refresh" : "state"}/${encodeURIComponent(entryId)}`;
      const data = await this._request(path, refresh ? { method: "POST" } : {});
      await this._userDataReady;
      if (entryId !== this._entryId) return;
      if (!this._validSnapshot(data)) throw new Error("Home Assistant returned an unexpected page payload.");
      const firstLoad = !this._data;
      const view = hadData ? this._captureView() : null;
      this._snapshotSignature = JSON.stringify(data);
      this._data = data;
      this._notice = null;
      this._error = null;
      this._prepareData();
      if (firstLoad) this._limit = PAGE_SIZE;
      this._renderChrome();
      this._renderState(null);
      this._renderBanner();
      this._renderLibrary();
      this._restoreView(view);
      if (firstLoad) this._showSelectedView();
      this._openRequestedView();
      this._startAutoUpdate();
    } catch (error) {
      if (entryId !== this._entryId) return;
      if (error && error.status === 429) {
        this._startRefreshCooldown((error.retryAfter || MANUAL_REFRESH_COOLDOWN_MS / 1000) * 1000);
      }
      if (this._data) {
        this._notice = { kind: "error", error };
        this._renderBanner();
      } else {
        this._error = error;
        this._renderState("error");
        this._renderChrome();
      }
    } finally {
      if (entryId === this._entryId) {
        this._busy = false;
        this._setRefreshing(false);
      }
    }
  }

  _validSnapshot(data) {
    return Boolean(
      data &&
      typeof data === "object" &&
      Array.isArray(data.groups) &&
      Array.isArray(data.links) &&
      typeof data.username === "string" &&
      typeof data.server_url === "string"
    );
  }

  _describeError(error, duringRefresh) {
    const status = error && error.status;
    if (status === 403) {
      return this._t("This TileMark page is private to the Home Assistant user who set it up. That person can turn on “Allow all Home Assistant users to view this library” with Reconfigure.");
    }
    if (status === 404) {
      return this._t("This TileMark page is not connected any more. Check the integration in Settings → Devices & services and reload it.");
    }
    if (status === 401) {
      return this._t("Home Assistant did not accept your sign-in for this page. Reload Home Assistant and try again.");
    }
    if (status === 0) {
      return this._t("Home Assistant could not be reached. Check that this page is still open in Home Assistant and try again.");
    }
    if (status === 429) {
      return this._t(
        "Refresh is limited to once every 30 seconds. Try again in {n} seconds.",
        { n: Math.ceil(error.retryAfter || MANUAL_REFRESH_COOLDOWN_MS / 1000) },
        "Refresh is limited to once every 30 seconds. Try again in {n} second."
      );
    }
    return duringRefresh
      ? this._t("Could not refresh. TileMark did not answer with usable data. Check that the server is running, then press Refresh. If this keeps happening, open the TileMark integration in Home Assistant for its status.")
      : this._t("TileMark did not answer with usable data. Check that the server is running, then try again. If this keeps happening, open the TileMark integration in Home Assistant for its status.");
  }

  _renderState(kind) {
    this._stateKind = kind;
    this._state.replaceChildren();
    if (!kind) {
      this._state.hidden = true;
      return;
    }
    this._state.hidden = false;
    this._library.hidden = true;
    if (kind === "loading") {
      const spinner = document.createElement("div");
      spinner.className = "spinner";
      spinner.setAttribute("aria-label", this._t("Loading TileMark links"));
      this._state.replaceChildren(spinner);
      return;
    }
    const card = document.createElement("div");
    card.className = "state-card";
    const icon = document.createElement("div");
    icon.className = "state-icon";
    icon.innerHTML = ICONS.warning;
    const heading = document.createElement("h2");
    const message = document.createElement("p");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn primary";
    button.textContent = this._t("Try again");
    button.addEventListener("click", () => {
      this._requested = true;
      this._load(false);
    });
    const status = this._error && this._error.status;
    if (status === 403) {
      heading.textContent = this._t("This page is private");
      message.textContent = this._describeError(this._error, false);
    } else if (status === 404) {
      heading.textContent = this._t("This TileMark page is not connected");
      message.textContent = this._describeError(this._error, false);
    } else {
      heading.textContent = this._t("Could not load your TileMark links");
      message.textContent = this._describeError(this._error, false);
    }
    card.append(icon, heading, message, button);
    this._state.replaceChildren(card);
  }

  _renderChrome() {
    const data = this._data;
    this._refreshBtn.hidden = !data;
    this._serverLink.hidden = !data;
    this._searchWrap.hidden = !data;
    this._settingsBtn.hidden = !data;
    if (!data) {
      this._subtitle.textContent = this._t("Read-only view");
      this._serverLink.removeAttribute("href");
      this._settingsBtn.setAttribute("aria-expanded", "false");
      this._updateRefreshButton();
      return;
    }
    this._subtitle.textContent = this._t("Read-only · {user}", { user: `@${data.username}` });
    if (this._safeHttpUrl(data.server_url)) this._serverLink.href = data.server_url;
    else {
      this._serverLink.hidden = true;
      this._serverLink.removeAttribute("href");
    }
    this._updateRefreshButton();
  }

  _setRefreshing(refreshing) {
    this._refreshing = Boolean(refreshing);
    this._updateRefreshButton();
  }

  _captureFocus() {
    const active = this.shadowRoot.activeElement;
    if (!active) return null;
    if (active.id) return { id: active.id };
    if (active.dataset.linkId) return { linkId: active.dataset.linkId };
    if (active.dataset.view) return { view: active.dataset.view };
    if (active.dataset.section) return { section: active.dataset.section };
    if (active.dataset.groupSizeKey) {
      return {
        groupSizeKey: active.dataset.groupSizeKey,
        groupSizeValue: active.dataset.groupSizeValue || "",
        groupSizeToggle: active.dataset.groupSizeToggle === "true",
      };
    }
    if (active.dataset.subfold) return { subfold: active.dataset.subfold };
    return null;
  }

  _restoreFocus(token) {
    if (!token) return;
    let target = null;
    if (token.id) {
      target = this.shadowRoot.getElementById(token.id);
    } else if (token.linkId) {
      target = [...this.shadowRoot.querySelectorAll(".card[data-link-id]")]
        .find((element) => element.dataset.linkId === token.linkId) || null;
    } else if (token.view) {
      target = [...this.shadowRoot.querySelectorAll("#side .gitem[data-view]")]
        .find((element) => element.dataset.view === token.view) || null;
    } else if (token.section) {
      target = [...this.shadowRoot.querySelectorAll("#sectionsList .sec-head[data-section]")]
        .find((element) => element.dataset.section === token.section) || null;
    } else if (token.groupSizeKey) {
      target = [...this.shadowRoot.querySelectorAll("button[data-group-size-key]")]
        .find((element) => {
          if (element.dataset.groupSizeKey !== token.groupSizeKey) return false;
          return token.groupSizeToggle
            ? element.dataset.groupSizeToggle === "true"
            : element.dataset.groupSizeValue === token.groupSizeValue;
        }) || null;
    } else if (token.subfold) {
      target = [...this.shadowRoot.querySelectorAll("#side button[data-subfold]")]
        .find((element) => element.dataset.subfold === token.subfold) || null;
    }
    if (!target || typeof target.focus !== "function") return;
    try {
      target.focus({ preventScroll: true });
    } catch (_) {
      target.focus();
    }
  }

  _captureView() {
    return {
      top: this._page.scrollTop,
      left: this._page.scrollLeft,
      focus: this._captureFocus(),
    };
  }

  _restoreView(view) {
    if (!view) return;
    this._page.scrollTop = view.top;
    this._page.scrollLeft = view.left;
    this._restoreFocus(view.focus);
  }

  _withPreservedView(callback) {
    const view = this._captureView();
    callback();
    this._restoreView(view);
  }

  _prepareData() {
    const data = this._data;
    const groups = data.groups.slice().sort((a, b) => (a.position - b.position) || (a.id - b.id));
    this._groupsById = new Map();
    for (const group of groups) this._groupsById.set(group.id, group);

    const ordered = [];
    const roots = groups.filter((group) => !group.parent_id || !this._groupsById.has(group.parent_id));
    for (const root of roots) {
      ordered.push(root);
      const children = groups
        .filter((group) => group.parent_id === root.id)
        .sort((a, b) => (a.position - b.position) || (a.id - b.id));
      ordered.push(...children);
    }
    for (const group of groups) if (!ordered.includes(group)) ordered.push(group);
    this._groupOrder = ordered;
    for (const group of groups) group._path = this._groupPath(group.id);

    this._searchText = new Map();
    for (const link of data.links) {
      const group = link.group_id != null ? this._groupsById.get(link.group_id) : null;
      const haystack = [
        link.title,
        link.url,
        this._host(link.url),
        link.description,
        link.note,
        group ? group._path : "",
      ].join("\n").toLocaleLowerCase();
      this._searchText.set(link.id, haystack);
    }
    this._checkView();
  }

  _checkView() {
    const isList = LIST_VIEWS.includes(this._groupFilter);
    const validFilter = this._groupFilter === HOME_VIEW || this._groupFilter === "all" || isList ||
      this._groupsById.has(Number(this._groupFilter));
    // Do not come back to a list that became empty and left the side panel.
    const emptied = this._restoringView && isList && !this._viewLinks(this._groupFilter).length;
    if (!validFilter || emptied) this._groupFilter = HOME_VIEW;
    this._restoringView = false;
  }

  _groupPath(groupId) {
    const group = this._groupsById.get(groupId);
    if (!group) return "";
    const parent = group.parent_id ? this._groupsById.get(group.parent_id) : null;
    return parent ? `${parent.name} / ${group.name}` : group.name;
  }

  _groupColor(group) {
    if (!group) return "#7d8590";
    if (group.color) return group.color;
    if (group.parent_id) {
      const parent = this._groupsById.get(group.parent_id);
      if (parent && parent.color) return parent.color;
    }
    return "#7d8590";
  }

  _linkInGroup(link, groupId) {
    if (link.group_id === groupId) return true;
    const group = link.group_id != null ? this._groupsById.get(link.group_id) : null;
    return Boolean(group && group.parent_id === groupId);
  }

  _viewLinks(view) {
    const links = this._data ? this._data.links : [];
    if (view === "favorites") return links.filter((link) => link.pinned);
    if (view === "broken") return links.filter((link) => link.broken);
    if (view === "ungrouped") return links.filter((link) => link.group_id == null);
    // A search on the start page looks in all links.
    const gid = view === "all" || view === HOME_VIEW ? null : Number(view);
    if (gid != null) return links.filter((link) => this._linkInGroup(link, gid));
    return links;
  }

  _viewInfo(view) {
    if (view === "favorites") return { name: this._t("Favourites"), color: "#f5b83d" };
    if (view === "broken") return { name: this._t("Broken links"), color: "var(--danger)" };
    if (view === "ungrouped") return { name: this._t("Ungrouped"), color: "var(--muted)" };
    if (view === HOME_VIEW) return { name: this._t("Search results"), color: "var(--muted)" };
    if (view === "all") return { name: this._t("All links"), color: "var(--muted)" };
    const group = this._groupsById.get(Number(view));
    return group
      ? { name: group._path, color: this._groupColor(group) }
      : { name: this._t("All links"), color: "var(--muted)" };
  }

  _matchesQuery(link) {
    const query = this._query.trim().toLocaleLowerCase();
    if (!query) return true;
    const haystack = this._searchText.get(link.id) || "";
    for (const term of query.split(/\s+/).filter(Boolean)) {
      if (!haystack.includes(term)) return false;
    }
    return true;
  }

  _sortLinks(links) {
    return links
      .slice()
      .sort((a, b) => (Number(b.pinned) - Number(a.pinned)) || (a.position - b.position) || (a.id - b.id));
  }

  _filteredLinks(view = this._groupFilter) {
    return this._sortLinks(this._viewLinks(view).filter((link) => this._matchesQuery(link)));
  }

  _selectView(view) {
    this._groupFilter = view;
    this._limit = PAGE_SIZE;
    const group = this._groupsById.get(Number(view));
    if (group) {
      if (group.parent_id != null) this._openSubs.add(String(group.parent_id));
      if (this._groupOrder.some((item) => item.parent_id === group.id)) {
        this._openSubs.add(String(group.id));
      }
    }
    this._saveGroupState();
    this._renderLibrary();
  }

  // Coming back to a group far down the list, or far along it on a phone.
  _showSelectedView() {
    const selected = this._side.querySelector(".gitem.on");
    if (!selected || this._groupFilter === "all" || !selected.scrollIntoView) return;
    selected.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  _renderSidebar() {
    const side = this._side;
    side.replaceChildren();
    const makeView = (view, label, color, isChild = false) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "gitem" + (isChild ? " child" : "");
      button.dataset.view = view;
      button.style.setProperty("--c", color);
      if (this._groupFilter === view) {
        button.classList.add("on");
        button.setAttribute("aria-current", "page");
      }
      const dot = document.createElement("span");
      dot.className = "dot";
      const name = document.createElement("span");
      name.className = "gname";
      name.textContent = label;
      const count = document.createElement("span");
      count.className = "n";
      count.textContent = String(this._viewLinks(view).length);
      button.append(dot, name, count);
      return button;
    };
    const addView = (view, label, color, isChild = false) => {
      side.append(makeView(view, label, color, isChild));
    };

    const roots = this._groupOrder.filter(
      (group) => !group.parent_id || !this._groupsById.has(group.parent_id)
    );
    for (const root of roots) {
      const children = this._groupOrder.filter((group) => group.parent_id === root.id);
      if (!children.length) {
        addView(String(root.id), root._path || this._t("Group"), this._groupColor(root));
        continue;
      }
      const key = String(root.id);
      const open = this._openSubs.has(key);
      const wrap = document.createElement("div");
      wrap.className = "gwrap";
      wrap.style.setProperty("--c", this._groupColor(root));
      const parentButton = makeView(key, root._path || this._t("Group"), this._groupColor(root));
      parentButton.classList.add("has-subs");
      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "tw";
      toggle.dataset.subfold = key;
      toggle.setAttribute("aria-expanded", String(open));
      toggle.title = open
        ? this._t("Hide subgroups: {name}", { name: root.name })
        : this._t("Show subgroups: {name}", { name: root.name });
      toggle.setAttribute("aria-label", toggle.title);
      toggle.innerHTML = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>';
      const box = document.createElement("div");
      box.className = "gsubs";
      box.id = `subgroups-${key}`;
      box.dataset.subgroups = key;
      toggle.setAttribute("aria-controls", box.id);
      box.hidden = !open;
      for (const child of children) {
        box.append(makeView(String(child.id), child.name, this._groupColor(child), true));
      }
      wrap.append(parentButton, toggle, box);
      side.append(wrap);
    }
    if (this._data.links.some((link) => link.group_id == null)) {
      addView("ungrouped", this._t("Ungrouped"), "var(--muted)");
    }
    const separator = document.createElement("hr");
    separator.setAttribute("aria-hidden", "true");
    side.append(separator);
    if (this._viewLinks("broken").length) addView("broken", this._t("Broken links"), "var(--danger)");
    if (this._viewLinks("favorites").length) addView("favorites", this._t("Favourites"), "#f5b83d");
    addView("all", this._t("All links"), "var(--muted)");
  }

  _resetImageObserver() {
    if (this._imageObserver) {
      this._imageObserver.disconnect();
      this._imageObserver = null;
    }
    if (!("IntersectionObserver" in window)) return;
    this._imageObserver = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        if (this._imageObserver) this._imageObserver.unobserve(entry.target);
        this._attachPicture(entry.target);
      }
    }, { root: this._page, rootMargin: "350px 0px", threshold: 0.01 });
  }

  _observeImages(container) {
    for (const image of container.querySelectorAll("img[data-thumb]")) this._observeImage(image);
  }

  _renderLibrary() {
    if (!this._data) return;
    this._withPreservedView(() => {
      this._library.hidden = false;
      const sections = this._prefs.layout === "sections";
      this._panelLayout.hidden = sections;
      this._sectionsView.hidden = !sections;
      this._resetImageObserver();
      if (sections) {
        // Drop the hidden view's links so there is only one set of cards in the
        // DOM (important for accessibility, memory use and predictable tests).
        this._listGrid.replaceChildren();
        this._renderSections();
      } else {
        this._sectionsList.replaceChildren();
        this._renderPanel();
      }
    });
  }

  _linkCount(n) {
    return this._t("{n} links", { n }, "{n} link");
  }

  _resultCount(n, query) {
    return this._t("{n} results for “{query}”", { n, query }, "{n} result for “{query}”");
  }

  _updatedText() {
    if (!this._data.updated_at) return "";
    return this._t("Updated {when}", { when: this._formatUpdated(this._data.updated_at) });
  }

  _setSummary(element, text) {
    element.textContent = text;
    element.hidden = !text;
  }

  _renderEmpty(total, heading, text) {
    this._empty.replaceChildren();
    if (total > 0) {
      this._empty.hidden = true;
      return;
    }
    this._empty.hidden = false;
    const title = document.createElement("b");
    title.textContent = heading;
    const detail = document.createElement("p");
    detail.textContent = text;
    this._empty.append(title, detail);
  }

  _renderMore(remaining) {
    this._moreRow.hidden = remaining <= 0;
    if (remaining > 0) this._moreBtn.textContent = this._t("Show {n} more", { n: Math.min(PAGE_SIZE, remaining) });
  }

  _cardList(links, sizeKey, groupKey = null) {
    const list = document.createElement("div");
    list.className = "list";
    list.dataset.size = this._sizeForGroup(sizeKey);
    if (groupKey != null) list.dataset.groupList = groupKey;
    for (const link of links) list.append(this._card(link));
    return list;
  }

  _subgroupBlock(child, links, total) {
    const block = document.createElement("div");
    block.className = "group-block";
    block.dataset.groupBlock = String(child.id);
    const head = document.createElement("div");
    head.className = "sub-head";
    head.style.setProperty("--c", this._groupColor(child));
    const title = document.createElement("button");
    title.type = "button";
    title.className = "sub-title";
    title.dataset.view = String(child.id);
    const dot = document.createElement("span");
    dot.className = "dot";
    const name = document.createElement("span");
    name.className = "sec-name";
    name.textContent = child.name;
    const count = document.createElement("span");
    count.className = "n";
    count.textContent = String(total);  // also when only the first part is drawn
    title.append(dot, name, count);
    title.addEventListener("click", () => this._selectView(String(child.id)));
    head.append(title, this._sizePicker(String(child.id)));
    block.append(head, this._cardList(links, String(child.id), String(child.id)));
    return block;
  }

  // The logo as a watermark, a hint and a short overview.
  _renderHome() {
    const links = this._data.links;
    if (!links.length) {
      const title = document.createElement("b");
      title.textContent = this._t("No links yet");
      this._homeHint.replaceChildren(title, this._t("Add some links on your TileMark server. They will appear here after the next refresh."));
    } else if (window.matchMedia && window.matchMedia("(hover: none)").matches) {
      this._homeHint.replaceChildren(this._t("Choose a group to see its links."));
    } else {
      const [before, after = ""] = this._t("Choose a group, or press {key} to search.").split("{key}");
      const key = document.createElement("kbd");
      key.textContent = "/";
      this._homeHint.replaceChildren(before, key, after);
    }
    const groups = this._groupOrder.filter((group) => !group.parent_id || !this._groupsById.has(group.parent_id)).length;
    const favourites = this._viewLinks("favorites").length;
    this._homeStats.textContent = joinTexts(
      links.length ? this._linkCount(links.length) : "",
      groups ? this._t("{n} groups", { n: groups }, "{n} group") : "",
      favourites ? this._t("{n} favourites", { n: favourites }, "{n} favourite") : "",
      this._updatedText(),
    );
  }

  _renderPanel() {
    this._renderSidebar();
    const home = this._groupFilter === HOME_VIEW && !this._query.trim();
    this._home.hidden = !home;
    this._ptitle.hidden = home;
    if (home) {
      this._listGrid.replaceChildren();
      this._listGrid.hidden = true;
      this._panelSummary.hidden = true;
      this._empty.hidden = true;
      this._renderMore(0);
      this._renderHome();
      return;
    }
    const info = this._viewInfo(this._groupFilter);
    const total = this._filteredLinks().length;
    this._ptitle.style.setProperty("--c", info.color);
    this._ptitleDot.style.background = info.color;
    this._ptitleName.textContent = info.name;
    this._ptitleCount.textContent = this._linkCount(total);

    const updated = this._updatedText();
    const query = this._query.trim();
    const currentGroup = this._groupsById.get(Number(this._groupFilter)) || null;
    const sizeKey = query
      ? null
      : currentGroup
        ? String(currentGroup.id)
        : this._groupFilter === "ungrouped"
          ? "ungrouped"
          : null;
    this._ptitleSize.replaceChildren();
    this._ptitleSize.hidden = sizeKey == null;
    if (sizeKey != null) this._ptitleSize.append(this._sizePicker(sizeKey));

    let summaryText = updated;
    if (query) summaryText = joinTexts(this._resultCount(total, query), updated);
    this._setSummary(this._panelSummary, summaryText);

    this._listGrid.replaceChildren();
    let shown = 0;
    if (currentGroup && !query) {
      const own = this._sortLinks(
        this._data.links.filter(
          (link) => link.group_id === currentGroup.id && this._matchesQuery(link)
        )
      );
      const blocks = own.length ? [{ key: String(currentGroup.id), links: own }] : [];
      for (const child of this._groupOrder.filter((group) => group.parent_id === currentGroup.id)) {
        const links = this._sortLinks(
          this._data.links.filter(
            (link) => link.group_id === child.id && this._matchesQuery(link)
          )
        );
        if (links.length) blocks.push({ child, links });
      }
      let remaining = this._limit;
      for (const block of blocks) {
        if (remaining <= 0) break;
        const slice = block.links.slice(0, remaining);
        remaining -= slice.length;
        shown += slice.length;
        if (block.child) this._listGrid.append(this._subgroupBlock(block.child, slice, block.links.length));
        else this._listGrid.append(this._cardList(slice, block.key, block.key));
      }
    } else {
      const links = this._filteredLinks().slice(0, this._limit);
      shown = links.length;
      this._listGrid.append(this._cardList(links, sizeKey));
    }
    this._listGrid.hidden = total === 0;
    this._observeImages(this._listGrid);

    if (total === 0) {
      if (query) this._renderEmpty(total, this._t("No links match your search"), this._t("Try a different word, or clear the search with Escape."));
      else if (this._groupFilter === "favorites") this._renderEmpty(total, this._t("No favourites yet"), this._t("Mark a link as a favourite on your TileMark server and it will appear here."));
      else if (this._groupFilter === "broken") this._renderEmpty(total, this._t("No broken links"), this._t("Every link in this library was reachable at the last check."));
      else if (this._groupFilter === "ungrouped") this._renderEmpty(total, this._t("No ungrouped links"), this._t("Every link belongs to a group."));
      else if (this._groupFilter !== "all") this._renderEmpty(total, this._t("No links in this group"), this._t("Pick another group, or switch back to All links."));
      else this._renderEmpty(total, this._t("No links yet"), this._t("Add some links on your TileMark server. They will appear here after the next refresh."));
    } else {
      this._renderEmpty(total, "", "");
    }
    this._renderMore(total - shown);
  }

  _sectionSections() {
    const sections = [];
    const roots = this._groupOrder.filter((group) => !group.parent_id || !this._groupsById.has(group.parent_id));
    const ownLinks = (gid) => this._sortLinks(
      this._data.links.filter((link) => link.group_id === gid && this._matchesQuery(link))
    );
    for (const root of roots) {
      const rootKey = `g${root.id}`;
      const rootLinks = ownLinks(root.id);
      const children = [];
      for (const child of this._groupOrder.filter((group) => group.parent_id === root.id)) {
        const links = ownLinks(child.id);
        if (links.length) {
          children.push({ key: `g${child.id}`, group: child, links, count: links.length, child: true, parentKey: rootKey, sizeKey: String(child.id) });
        }
      }
      // A parent with links only in subgroups still gets its header and rail,
      // exactly as in TileMark's Sections layout and its automatic link count.
      if (rootLinks.length || children.length) {
        sections.push({
          key: rootKey,
          group: root,
          links: rootLinks,
          count: rootLinks.length + children.reduce((sum, section) => sum + section.links.length, 0),
          child: false,
          sizeKey: String(root.id),
        });
        sections.push(...children);
      }
    }
    const ungrouped = this._sortLinks(this._data.links.filter((link) => link.group_id == null && this._matchesQuery(link)));
    if (ungrouped.length) {
      sections.push({ key: "ungrouped", group: { name: this._t("Ungrouped") }, links: ungrouped, count: ungrouped.length, child: false, color: "var(--muted)", sizeKey: "ungrouped" });
    }
    return sections;
  }

  _renderSections() {
    this._resetImageObserver();
    const sections = this._sectionSections();
    const query = this._query.trim();
    const total = sections.reduce((sum, section) => sum + section.links.length, 0);
    const updated = this._updatedText();
    let summaryText = joinTexts(this._linkCount(total), updated);
    if (query) summaryText = joinTexts(this._resultCount(total, query), updated);
    this._setSummary(this._sectionsSummary, summaryText);

    const container = this._sectionsList;
    container.replaceChildren();
    let remaining = this._limit;
    let rendered = 0;
    let eligible = 0;
    for (const section of sections) {
      if (section.parentKey && !query && this._collapsedGroups.has(section.parentKey)) continue;
      if (query || !this._collapsedGroups.has(section.key)) eligible += section.links.length;
    }
    for (const section of sections) {
      // Collapsing a parent section hides its subgroups too, as in TileMark.
      if (section.parentKey && !query && this._collapsedGroups.has(section.parentKey)) continue;
      const open = Boolean(query) || !this._collapsedGroups.has(section.key);
      if (open && remaining <= 0) break;
      const color = section.color || this._groupColor(section.group);
      const element = document.createElement("section");
      element.className = "section" + (section.child ? " child" : "");
      element.dataset.sectionKey = section.key;
      if (!open) element.classList.add("collapsed");
      element.style.setProperty("--c", color);
      const headRow = document.createElement("div");
      headRow.className = "sec-head-row";
      const header = document.createElement("button");
      header.type = "button";
      header.className = "sec-head";
      header.dataset.section = section.key;
      header.setAttribute("aria-expanded", String(open));
      const chevron = document.createElement("span");
      chevron.className = "chev";
      chevron.setAttribute("aria-hidden", "true");
      chevron.textContent = "▾";
      const dot = document.createElement("span");
      dot.className = "dot";
      const name = document.createElement("span");
      name.className = "sec-name";
      name.textContent = section.group.name;
      const count = document.createElement("span");
      count.className = "n";
      count.textContent = String(section.count ?? section.links.length);
      header.append(chevron, dot, name, count);
      headRow.append(header, this._sizePicker(section.sizeKey));
      element.append(headRow);
      if (open) {
        const slice = section.links.slice(0, remaining);
        remaining -= slice.length;
        rendered += slice.length;
        if (slice.length) {
          const grid = document.createElement("div");
          grid.className = "grid";
          grid.dataset.size = this._sizeForGroup(section.sizeKey);
          grid.dataset.groupGrid = section.sizeKey;
          for (const link of slice) grid.append(this._card(link));
          element.append(grid);
        }
      }
      container.append(element);
    }
    this._observeImages(container);
    if (query) this._renderEmpty(total, this._t("No links match your search"), this._t("Try a different word, or clear the search with Escape."));
    else this._renderEmpty(total, this._t("No links yet"), this._t("Add some links on your TileMark server. They will appear here after the next refresh."));
    this._renderMore(eligible - rendered);
  }

  _onSearch() {
    this._query = this._search.value || "";
    this._saveSearch();
    this._limit = PAGE_SIZE;
    this._renderLibrary();
  }

  _card(link) {
    const group = link.group_id != null ? this._groupsById.get(link.group_id) : null;
    const accent = this._groupColor(group);
    const host = this._host(link.url);
    const card = document.createElement("a");
    card.className = "card";
    card.dataset.linkId = String(link.id);
    card.href = this._safeHttpUrl(link.url) || "#";
    card.target = "_blank";
    card.rel = "noopener noreferrer";
    card.title = link.description || link.url;
    card.style.setProperty("--c", accent);

    const thumb = document.createElement("div");
    thumb.className = `thumb ${link.thumb_kind === "image" ? "image" : "icon"}`;
    const letter = document.createElement("span");
    letter.className = "letter";
    letter.setAttribute("aria-hidden", "true");
    letter.textContent = (host || "?").charAt(0).toUpperCase() || "?";
    thumb.append(letter);
    if (link.thumb) {
      const img = document.createElement("img");
      img.alt = "";
      img.decoding = "async";
      img.loading = "lazy";
      img.dataset.thumb = link.thumb;
      img.addEventListener("load", () => img.classList.add("loaded"), { once: true });
      img.addEventListener("error", () => img.remove(), { once: true });
      thumb.append(img);
    }

    const body = document.createElement("div");
    body.className = "body";
    const title = document.createElement("div");
    title.className = "title";
    if (link.pinned) {
      const pin = document.createElement("span");
      pin.className = "pin";
      pin.textContent = "★";
      pin.title = this._t("Favourite");
      title.append(pin);
    }
    const titleText = document.createElement("bdi");
    titleText.textContent = link.title || host || link.url;
    title.append(titleText);
    body.append(title);

    if (link.note) {
      const note = document.createElement("div");
      note.className = "note";
      note.textContent = link.note;
      note.title = link.note;
      body.append(note);
    } else if (link.description) {
      const desc = document.createElement("div");
      desc.className = "desc";
      desc.textContent = link.description;
      desc.title = link.description;
      body.append(desc);
    }

    const meta = document.createElement("div");
    meta.className = "meta";
    const hostSpan = document.createElement("span");
    hostSpan.className = "host";
    hostSpan.textContent = host;
    meta.append(hostSpan);
    if (link.broken) {
      const broken = document.createElement("span");
      broken.className = "why";
      broken.textContent = this._t("Broken");
      broken.title = this._t("This address could not be reached at the last check, or the page no longer exists.");
      meta.append(broken);
    }
    if (group) {
      const tag = document.createElement("span");
      tag.className = "tag";
      const dot = document.createElement("i");
      const name = document.createElement("span");
      name.textContent = group._path;
      tag.append(dot, name);
      meta.append(tag);
    }
    body.append(meta);
    card.append(thumb, body);
    return card;
  }

  _observeImage(img) {
    if (!img.dataset.thumb) return;
    if (this._pictureUrls.has(img.dataset.thumb)) {
      img.src = this._pictureUrls.get(img.dataset.thumb);
      return;
    }
    if (this._imageObserver) this._imageObserver.observe(img);
    else this._attachPicture(img);
  }

  _attachPicture(img) {
    const name = img.dataset.thumb;
    if (!name) return;
    this._pictureUrl(name).then((url) => {
      if (img.dataset.thumb === name) img.src = url;
    }).catch(() => {
      img.remove();
    });
  }

  _pictureUrl(name) {
    const cached = this._pictureUrls.get(name);
    if (cached) return Promise.resolve(cached);
    let pending = this._pictureRequests.get(name);
    if (!pending) {
      pending = this._enqueuePicture(name);
      this._pictureRequests.set(name, pending);
      const clear = () => {
        if (this._pictureRequests.get(name) === pending) this._pictureRequests.delete(name);
      };
      pending.then(clear, clear);
    }
    return pending;
  }

  _enqueuePicture(name) {
    const generation = this._pictureGeneration;
    return new Promise((resolve, reject) => {
      this._pictureQueue.push({ name, generation, resolve, reject });
      this._drainPictureQueue();
    });
  }

  _drainPictureQueue() {
    while (this._activePictures < PICTURE_CONCURRENCY && this._pictureQueue.length) {
      const job = this._pictureQueue.shift();
      if (job.generation !== this._pictureGeneration) {
        job.reject(new Error("stale"));
        continue;
      }
      this._activePictures += 1;
      this._fetchPictureBlob(job.name).then((blob) => {
        if (job.generation !== this._pictureGeneration) {
          job.reject(new Error("stale"));
          return;
        }
        let url = this._pictureUrls.get(job.name);
        if (!url) {
          url = URL.createObjectURL(blob);
          this._pictureUrls.set(job.name, url);
        }
        job.resolve(url);
      }).catch(job.reject).finally(() => {
        this._activePictures -= 1;
        this._drainPictureQueue();
      });
    }
  }

  async _fetchPictureBlob(name) {
    if (!this._hass || typeof this._hass.fetchWithAuth !== "function") throw new Error("Home Assistant is not ready.");
    const url = `/api/tilemark/picture/${encodeURIComponent(this._entryId)}/${encodeURIComponent(name)}`;
    const response = await this._hass.fetchWithAuth(url, { cache: "no-store", credentials: "same-origin" });
    if (!response.ok) throw new Error(`Picture request failed with HTTP ${response.status}`);
    return response.blob();
  }

  _resetPictures() {
    this._pictureGeneration += 1;
    for (const pending of this._pictureRequests.values()) pending.catch(() => {});
    for (const job of this._pictureQueue) job.reject(new Error("stale"));
    this._pictureQueue = [];
    this._pictureRequests.clear();
    for (const url of this._pictureUrls.values()) URL.revokeObjectURL(url);
    this._pictureUrls.clear();
    if (this._imageObserver) {
      this._imageObserver.disconnect();
      this._imageObserver = null;
    }
  }

  _renderBanner() {
    const data = this._data;
    const banners = [];
    if (data && data.owner_missing) {
      banners.push({
        kind: "owner",
        text: this._t("This TileMark entry comes from an older version and has no recorded owner, so every signed-in Home Assistant user can view it. Open the integration menu → Reconfigure and save to assign it to you."),
      });
    }
    if (this._notice) banners.push({ kind: "error", text: this._describeError(this._notice.error, true) });
    if (data && data.stale) {
      banners.push({
        kind: "stale",
        text: this._t("Showing the last loaded links. TileMark could not be reached on the latest refresh, so this page may be out of date."),
      });
    }
    this._bannerWrap.replaceChildren();
    if (!banners.length) {
      this._bannerWrap.hidden = true;
      return;
    }
    this._bannerWrap.hidden = false;
    for (const banner of banners) {
      const box = document.createElement("div");
      box.className = `banner${banner.kind === "error" ? " error" : ""}`;
      box.dataset.kind = banner.kind;
      box.setAttribute("role", "status");
      const icon = document.createElement("span");
      icon.innerHTML = ICONS.warning;
      const copy = document.createElement("div");
      copy.textContent = banner.text;
      box.append(icon, copy);
      this._bannerWrap.append(box);
    }
  }

  _formatUpdated(timestamp) {
    const date = new Date(timestamp * 1000);
    if (Number.isNaN(date.getTime())) return "";
    const locale = DATE_LOCALES[this._language] || (this._hass && this._hass.locale && this._hass.locale.language) || (this._hass && this._hass.language) || undefined;
    const now = new Date();
    const sameDay = now.toDateString() === date.toDateString();
    try {
      return new Intl.DateTimeFormat(locale, sameDay
        ? { hour: "2-digit", minute: "2-digit" }
        : { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }
      ).format(date);
    } catch (_) {
      return date.toLocaleString();
    }
  }

  _host(value) {
    try {
      const url = new URL(value);
      if (url.protocol !== "http:" && url.protocol !== "https:") return "";
      return url.hostname.replace(/^www\./i, "");
    } catch (_) {
      return "";
    }
  }

  _safeHttpUrl(value) {
    try {
      const url = new URL(value, window.location.origin);
      if (url.protocol !== "http:" && url.protocol !== "https:") return null;
      return url.href;
    } catch (_) {
      return null;
    }
  }
}

if (!customElements.get(TILEMARK_ELEMENT)) {
  customElements.define(TILEMARK_ELEMENT, TileMarkPanel);
}
