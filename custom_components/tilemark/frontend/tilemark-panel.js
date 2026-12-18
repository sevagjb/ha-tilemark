/* TileMark sidebar page for Home Assistant.
 *
 * This module is loaded by Home Assistant's panel_custom component. It is
 * vanilla JavaScript with no build step and does not import frontend internals.
 * The TileMark sync key never reaches this file: the integration's backend
 * talks to the server, and this component fetches the sanitized result from
 * Home Assistant using the signed-in user's token.
 */

const TILEMARK_ELEMENT = "tilemark-panel";
const PAGE_SIZE = 120;
const PICTURE_CONCURRENCY = 4;

const STYLES = `
  :host {
    display: block;
    height: 100%;
    min-height: 0;
    --tm-bg: var(--primary-background-color, #f4f6fb);
    --tm-card: var(--card-background-color, #ffffff);
    --tm-text: var(--primary-text-color, #1b2432);
    --tm-muted: var(--secondary-text-color, #647084);
    --tm-line: var(--divider-color, #e3e8ef);
    --tm-accent: var(--primary-color, #2f7ee6);
    --tm-danger: var(--error-color, #c43a3a);
    --tm-warning: var(--warning-color, #bd7600);
    --tm-radius: var(--ha-card-border-radius, 16px);
    color-scheme: light dark;
  }
  @media (prefers-color-scheme: dark) {
    :host {
      --tm-bg: var(--primary-background-color, #0f131a);
      --tm-card: var(--card-background-color, #171d27);
      --tm-text: var(--primary-text-color, #eef2f8);
      --tm-muted: var(--secondary-text-color, #a3adbd);
      --tm-line: var(--divider-color, #2a3342);
      --tm-danger: var(--error-color, #ff8989);
      --tm-warning: var(--warning-color, #ffc266);
    }
  }
  * { box-sizing: border-box; }
  button, input, a { font: inherit; }
  button { color: inherit; }
  [hidden] { display: none !important; }
  .page {
    height: 100%;
    min-height: 100%;
    overflow: auto;
    color: var(--tm-text);
    background:
      radial-gradient(1200px 420px at 50% -260px, color-mix(in srgb, var(--tm-accent) 15%, transparent), transparent 72%),
      var(--tm-bg);
    font-family: var(--paper-font-body1_-_font-family, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif);
    -webkit-font-smoothing: antialiased;
    scroll-behavior: smooth;
  }
  .top {
    position: sticky;
    top: 0;
    z-index: 5;
    background: color-mix(in srgb, var(--tm-card) 90%, transparent);
    border-bottom: 1px solid var(--tm-line);
    -webkit-backdrop-filter: blur(18px) saturate(1.15);
    backdrop-filter: blur(18px) saturate(1.15);
  }
  .top-inner { max-width: 1600px; margin: 0 auto; padding: 17px clamp(16px, 3vw, 34px) 13px; }
  .heading-row { display: flex; align-items: center; justify-content: space-between; gap: 14px; }
  .brand { display: flex; align-items: center; gap: 12px; min-width: 0; }
  .logo {
    width: 42px;
    height: 42px;
    flex: 0 0 42px;
    display: grid;
    place-items: center;
    border-radius: 13px;
    color: #fff;
    background: linear-gradient(145deg, color-mix(in srgb, var(--tm-accent) 82%, #ffffff), color-mix(in srgb, var(--tm-accent) 72%, #1b35a5));
    box-shadow: 0 7px 18px color-mix(in srgb, var(--tm-accent) 27%, transparent);
  }
  .logo svg { width: 23px; height: 23px; display: block; }
  .brand-copy { min-width: 0; }
  h1 { margin: 0; font-size: 22px; line-height: 1.1; letter-spacing: -0.025em; font-weight: 760; }
  .subtitle { margin: 4px 0 0; font-size: 12.5px; color: var(--tm-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .actions { display: flex; align-items: center; gap: 8px; flex: 0 0 auto; }
  .btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 7px;
    height: 38px;
    padding: 0 13px;
    border-radius: 11px;
    border: 1px solid var(--tm-line);
    background: var(--tm-card);
    color: var(--tm-text);
    text-decoration: none;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
    transition: border-color .18s, background .18s, color .18s, opacity .18s;
  }
  .btn:hover:not(:disabled) { border-color: var(--tm-accent); color: var(--tm-accent); }
  .btn:disabled { opacity: .48; cursor: default; }
  .btn.primary { background: var(--tm-accent); border-color: var(--tm-accent); color: white; }
  .btn.primary:hover { filter: brightness(1.06); color: white; }
  .btn svg { width: 16px; height: 16px; flex: 0 0 auto; }
  .btn.spinning svg { animation: tm-spin .9s linear infinite; }
  .tools { margin-top: 15px; display: flex; flex-direction: column; gap: 11px; }
  .search-wrap { position: relative; display: block; }
  .search-wrap svg { position: absolute; left: 14px; top: 50%; width: 18px; height: 18px; transform: translateY(-50%); color: var(--tm-muted); pointer-events: none; }
  #search {
    width: 100%;
    height: 43px;
    padding: 0 42px 0 42px;
    border-radius: 13px;
    border: 1px solid var(--tm-line);
    outline: none;
    background: color-mix(in srgb, var(--tm-bg) 62%, var(--tm-card));
    color: var(--tm-text);
    font-size: 14px;
    transition: border-color .18s, box-shadow .18s;
  }
  #search::placeholder { color: var(--tm-muted); opacity: .88; }
  #search:focus { border-color: var(--tm-accent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--tm-accent) 17%, transparent); }
  .key-hint { position: absolute; right: 12px; top: 50%; transform: translateY(-50%); padding: 2px 7px; border: 1px solid var(--tm-line); border-radius: 6px; color: var(--tm-muted); font-size: 11px; line-height: 1.4; pointer-events: none; }
  #search:focus + .key-hint, #search:not(:placeholder-shown) + .key-hint { display: none; }
  .chips { display: flex; align-items: center; gap: 7px; overflow-x: auto; scrollbar-width: thin; padding-bottom: 2px; }
  .chip {
    display: inline-flex; align-items: center; gap: 7px; flex: 0 0 auto;
    padding: 6px 11px; border-radius: 999px; border: 1px solid var(--tm-line);
    background: transparent; color: var(--tm-muted); font-size: 12.5px; font-weight: 600;
    cursor: pointer; white-space: nowrap; transition: background .18s, color .18s, border-color .18s;
  }
  .chip:hover { color: var(--tm-text); border-color: color-mix(in srgb, var(--tm-accent) 55%, var(--tm-line)); }
  .chip[aria-pressed="true"] { color: var(--tm-text); background: color-mix(in srgb, var(--tm-accent) 13%, var(--tm-card)); border-color: color-mix(in srgb, var(--tm-accent) 48%, var(--tm-line)); }
  .chip .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--dot, var(--tm-accent)); box-shadow: 0 0 0 2px color-mix(in srgb, var(--dot, var(--tm-accent)) 22%, transparent); }
  .banner-wrap { max-width: 1600px; margin: 14px auto 0; padding: 0 clamp(16px, 3vw, 34px); }
  .banner { display: flex; align-items: flex-start; gap: 10px; padding: 11px 13px; border-radius: 12px; border: 1px solid color-mix(in srgb, var(--tm-warning) 42%, var(--tm-line)); background: color-mix(in srgb, var(--tm-warning) 10%, var(--tm-card)); font-size: 13px; line-height: 1.45; }
  .banner.error { border-color: color-mix(in srgb, var(--tm-danger) 42%, var(--tm-line)); background: color-mix(in srgb, var(--tm-danger) 9%, var(--tm-card)); }
  .banner strong { font-weight: 700; }
  .content { max-width: 1600px; margin: 0 auto; padding: 0 clamp(16px, 3vw, 34px) 44px; }
  .summary { min-height: 43px; padding: 17px 1px 11px; font-size: 12.5px; color: var(--tm-muted); display: flex; gap: 8px; align-items: baseline; flex-wrap: wrap; }
  .summary strong { color: var(--tm-text); font-size: 13.5px; font-weight: 700; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 250px), 1fr)); gap: 16px; align-items: stretch; }
  .card {
    --accent: var(--tm-accent);
    display: flex; flex-direction: column; min-width: 0; overflow: hidden;
    text-decoration: none; color: inherit; background: var(--tm-card);
    border: 1px solid var(--tm-line); border-radius: var(--tm-radius);
    box-shadow: 0 1px 1px rgb(0 0 0 / 0.02), 0 7px 22px rgb(18 35 62 / 0.035);
    transition: transform .18s ease, box-shadow .18s ease, border-color .18s ease;
  }
  .card:hover { transform: translateY(-2px); border-color: color-mix(in srgb, var(--accent) 48%, var(--tm-line)); box-shadow: 0 10px 28px color-mix(in srgb, var(--accent) 11%, rgb(18 35 62 / 0.1)); }
  .card:focus-visible { outline: 3px solid color-mix(in srgb, var(--accent) 42%, transparent); outline-offset: 2px; }
  .thumb {
    position: relative; width: 100%; aspect-ratio: 16 / 9; overflow: hidden;
    display: grid; place-items: center;
    background: linear-gradient(135deg, color-mix(in srgb, var(--accent) 20%, var(--tm-card)), color-mix(in srgb, var(--accent) 7%, var(--tm-bg)));
  }
  .thumb::after { content: ""; position: absolute; inset: 0; box-shadow: inset 0 -1px 0 var(--tm-line); pointer-events: none; }
  .thumb img { position: absolute; inset: 0; width: 100%; height: 100%; display: block; object-fit: cover; opacity: 0; transition: opacity .25s ease; }
  .thumb.icon img { object-fit: contain; padding: 17%; }
  .thumb img.loaded { opacity: 1; }
  .letter { position: relative; z-index: 0; font-size: 42px; line-height: 1; font-weight: 780; color: color-mix(in srgb, var(--accent) 80%, var(--tm-text)); opacity: .85; user-select: none; }
  .badge { position: absolute; z-index: 2; display: inline-flex; align-items: center; gap: 4px; padding: 4px 8px; border-radius: 999px; font-size: 10.5px; line-height: 1; font-weight: 700; letter-spacing: .015em; backdrop-filter: blur(8px); }
  .badge.pin { top: 9px; right: 9px; background: rgb(15 21 31 / 0.72); color: #ffd66b; }
  .badge.broken { left: 9px; bottom: 9px; background: rgb(93 22 22 / 0.84); color: #ffe5e5; }
  .body { display: flex; flex-direction: column; gap: 8px; flex: 1; padding: 13px 14px 13px; min-width: 0; }
  .title { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; font-size: 14.5px; line-height: 1.35; font-weight: 690; letter-spacing: -0.012em; overflow-wrap: anywhere; }
  .excerpt { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; margin: 0; font-size: 12.5px; line-height: 1.45; color: var(--tm-muted); overflow-wrap: anywhere; }
  .excerpt.note { color: color-mix(in srgb, var(--tm-text) 74%, var(--tm-muted)); }
  .meta { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: auto; padding-top: 3px; font-size: 11.5px; color: var(--tm-muted); min-width: 0; }
  .host { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .group-pill { display: inline-flex; align-items: center; gap: 5px; min-width: 0; max-width: 52%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .group-pill i { flex: 0 0 auto; width: 6px; height: 6px; border-radius: 50%; background: var(--accent); }
  .more-row { display: flex; justify-content: center; padding: 25px 0 2px; }
  .state { min-height: 42vh; display: grid; place-items: center; padding: 40px 0 15px; }
  .state-card { max-width: 510px; text-align: center; padding: 30px 24px; }
  .state-icon { width: 54px; height: 54px; margin: 0 auto 15px; display: grid; place-items: center; border-radius: 17px; background: color-mix(in srgb, var(--tm-accent) 13%, var(--tm-card)); color: var(--tm-accent); }
  .state-icon svg { width: 27px; height: 27px; }
  .state-card h2 { margin: 0 0 8px; font-size: 19px; letter-spacing: -0.02em; }
  .state-card p { margin: 0 auto 17px; max-width: 430px; font-size: 13.5px; line-height: 1.55; color: var(--tm-muted); }
  .spinner { width: 27px; height: 27px; border-radius: 50%; border: 3px solid color-mix(in srgb, var(--tm-accent) 20%, transparent); border-top-color: var(--tm-accent); animation: tm-spin .85s linear infinite; }
  .empty { display: none; padding: 46px 16px 20px; text-align: center; color: var(--tm-muted); }
  .empty h2 { margin: 0 0 7px; color: var(--tm-text); font-size: 18px; letter-spacing: -0.02em; }
  .empty p { margin: 0; font-size: 13px; line-height: 1.5; }
  .empty svg { width: 35px; height: 35px; opacity: .55; margin-bottom: 12px; }
  @keyframes tm-spin { to { transform: rotate(360deg); } }
  @media (max-width: 620px) {
    .top-inner { padding-top: 13px; }
    .logo { width: 37px; height: 37px; flex-basis: 37px; border-radius: 11px; }
    h1 { font-size: 19px; }
    .btn .btn-label { display: none; }
    .btn { padding: 0 11px; }
    .grid { gap: 13px; grid-template-columns: repeat(auto-fill, minmax(min(100%, 215px), 1fr)); }
    .summary { padding-top: 14px; }
  }
  @media (prefers-reduced-motion: reduce) {
    .page { scroll-behavior: auto; }
    *, *::before, *::after { animation-duration: .001ms !important; transition-duration: .001ms !important; }
  }
`;

const ICONS = {
  bookmark: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.25 2.75h11.5c.69 0 1.25.56 1.25 1.25v16.3a.75.75 0 0 1-1.13.65L12 17.6l-5.87 3.35a.75.75 0 0 1-1.13-.65V4c0-.69.56-1.25 1.25-1.25Z" fill="currentColor"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.3"/><path d="m15.5 15.5 4.2 4.2"/></svg>',
  refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19.4 8.2A8 8 0 1 0 20 13"/><path d="M20 4.5v4.7h-4.7"/></svg>',
  external: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6"/><path d="M20 4 10.5 13.5"/><path d="M18 13.8v4.7a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6h4.7"/></svg>',
  warning: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 8v5"/><path d="M12 16.4h.01"/><path d="M10.3 4.3 2.8 17.5A1.5 1.5 0 0 0 4.1 19.8h15.8a1.5 1.5 0 0 0 1.3-2.3L13.7 4.3a2 2 0 0 0-3.4 0Z"/></svg>',
  empty: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 4.5h14v15H5z"/><path d="M8.5 9h7M8.5 12.5h7M8.5 16h4"/></svg>',
};

class TileMarkPanel extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this.shadowRoot.innerHTML = `
      <style>${STYLES}</style>
      <div class="page" id="page">
        <header class="top">
          <div class="top-inner">
            <div class="heading-row">
              <div class="brand">
                <span class="logo">${ICONS.bookmark}</span>
                <div class="brand-copy">
                  <h1>TileMark</h1>
                  <p class="subtitle" id="subtitle">Your links, from your server</p>
                </div>
              </div>
              <div class="actions">
                <button class="btn" id="refreshBtn" type="button" disabled aria-label="Refresh from your TileMark server" title="Refresh from your TileMark server">
                  ${ICONS.refresh}<span class="btn-label">Refresh</span>
                </button>
                <a class="btn primary" id="serverLink" hidden target="_blank" rel="noopener noreferrer" aria-label="Open the TileMark server to add or edit links" title="Open the original TileMark server to add or edit links">
                  ${ICONS.external}<span class="btn-label">Open server</span>
                </a>
              </div>
            </div>
            <div class="tools" id="tools" hidden>
              <label class="search-wrap">
                <span class="sr-only" style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)">Search links</span>
                ${ICONS.search}
                <input id="search" type="search" placeholder="Search links, notes and sites" autocomplete="off" spellcheck="false">
                <kbd class="key-hint" aria-hidden="true">/</kbd>
              </label>
              <div class="chips" id="chips" role="group" aria-label="Filter by group"></div>
            </div>
          </div>
        </header>
        <div class="banner-wrap" id="bannerWrap" hidden></div>
        <main class="content">
          <div class="state" id="state" role="status" aria-live="polite"></div>
          <section id="library" hidden aria-label="TileMark links">
            <div class="summary" id="summary" aria-live="polite"></div>
            <div class="grid" id="grid"></div>
            <div class="empty" id="empty"></div>
            <div class="more-row" id="moreRow" hidden>
              <button class="btn" id="moreBtn" type="button"></button>
            </div>
          </section>
        </main>
      </div>
    `;

    this._page = this.shadowRoot.getElementById("page");
    this._subtitle = this.shadowRoot.getElementById("subtitle");
    this._refreshBtn = this.shadowRoot.getElementById("refreshBtn");
    this._serverLink = this.shadowRoot.getElementById("serverLink");
    this._tools = this.shadowRoot.getElementById("tools");
    this._search = this.shadowRoot.getElementById("search");
    this._chips = this.shadowRoot.getElementById("chips");
    this._bannerWrap = this.shadowRoot.getElementById("bannerWrap");
    this._state = this.shadowRoot.getElementById("state");
    this._library = this.shadowRoot.getElementById("library");
    this._summary = this.shadowRoot.getElementById("summary");
    this._grid = this.shadowRoot.getElementById("grid");
    this._empty = this.shadowRoot.getElementById("empty");
    this._moreRow = this.shadowRoot.getElementById("moreRow");
    this._moreBtn = this.shadowRoot.getElementById("moreBtn");

    this._entryId = null;
    this._hass = null;
    this._panel = null;
    this._data = null;
    this._error = null;
    this._notice = null;
    this._busy = false;
    this._requested = false;
    this._wasDisconnected = false;
    this._query = "";
    this._groupFilter = "all";
    this._limit = PAGE_SIZE;
    this._groupsById = new Map();
    this._groupOrder = [];
    this._searchText = new Map();
    this._visibleLinks = [];
    this._pictureUrls = new Map();
    this._pictureRequests = new Map();
    this._pictureQueue = [];
    this._activePictures = 0;
    this._pictureGeneration = 0;
    this._imageObserver = null;
    this._onKeydown = (event) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      // Events crossing a shadow boundary are retargeted to the host at window
      // level. Use the original target so typing "/" or Escape inside the
      // search field behaves like a normal input.
      const path = typeof event.composedPath === "function" ? event.composedPath() : [];
      const target = path[0] || event.target;
      const tag = target && target.tagName ? target.tagName.toLowerCase() : "";
      const typing = tag === "input" || tag === "textarea" || tag === "select" || (target && target.isContentEditable);
      if (event.key === "/" && !typing && this._data) {
        event.preventDefault();
        this._search.focus();
        this._search.select();
      } else if (event.key === "Escape" && target === this._search && this._search.value) {
        this._search.value = "";
        this._onSearch();
      }
    };

    this._refreshBtn.addEventListener("click", () => this._load(true));
    this._search.addEventListener("input", () => this._onSearch());
    this._moreBtn.addEventListener("click", () => {
      this._limit += PAGE_SIZE;
      this._renderList();
    });
    this._chips.addEventListener("click", (event) => {
      const button = event.target.closest ? event.target.closest("button[data-group]") : null;
      if (!button) return;
      this._groupFilter = button.dataset.group;
      this._limit = PAGE_SIZE;
      this._renderChips();
      this._renderList();
    });
    this._renderChrome();
    this._renderState("loading");
  }

  set hass(value) {
    this._hass = value;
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
      this._error = null;
      this._notice = null;
      this._requested = false;
      this._query = "";
      this._groupFilter = "all";
      this._limit = PAGE_SIZE;
      if (this._search) this._search.value = "";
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
  }

  connectedCallback() {
    window.addEventListener("keydown", this._onKeydown);
    if (this._wasDisconnected) {
      this._wasDisconnected = false;
      if (this._data) this._renderList();
    }
    this._maybeLoad();
  }

  disconnectedCallback() {
    this._wasDisconnected = true;
    window.removeEventListener("keydown", this._onKeydown);
    if (this._imageObserver) {
      this._imageObserver.disconnect();
      this._imageObserver = null;
    }
  }

  _maybeLoad() {
    if (!this._requested && this._entryId && this._hass && this.isConnected) {
      this._requested = true;
      this._load(false);
    }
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
    try {
      const path = `/api/tilemark/${refresh ? "refresh" : "state"}/${encodeURIComponent(this._entryId)}`;
      const data = await this._request(path, refresh ? { method: "POST" } : {});
      if (!this._validSnapshot(data)) throw new Error("Home Assistant returned an unexpected page payload.");
      const firstLoad = !this._data;
      this._data = data;
      this._notice = null;
      this._error = null;
      this._prepareData();
      if (firstLoad) this._limit = PAGE_SIZE;
      this._renderChrome();
      this._renderState(null);
      this._renderBanner();
      this._renderChips();
      this._renderList();
    } catch (error) {
      if (this._data) {
        this._notice = { kind: "error", text: this._describeError(error, true) };
        this._renderBanner();
      } else {
        this._error = error;
        this._renderState("error");
        this._renderChrome();
      }
    } finally {
      this._busy = false;
      this._setRefreshing(false);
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
    const prefix = duringRefresh ? "Could not refresh. " : "";
    if (status === 403) {
      return "This TileMark page is private to the Home Assistant user who set it up. The integration owner can enable “Allow all Home Assistant users” in its settings.";
    }
    if (status === 404) {
      return "This TileMark page is not connected any more. Check the integration in Settings → Devices & services and reload it.";
    }
    if (status === 401) {
      return "Home Assistant did not accept your sign-in for this page. Reload Home Assistant and try again.";
    }
    if (status === 0) {
      return "Home Assistant could not be reached. Check that this page is still open in Home Assistant and try again.";
    }
    return `${prefix}TileMark did not answer with usable data. Check that the server is running, then press Refresh. If this keeps happening, open the TileMark integration in Home Assistant for its status.`;
  }

  _renderState(kind) {
    this._state.replaceChildren();
    if (!kind) {
      this._state.hidden = true;
      return;
    }
    this._state.hidden = false;
    this._library.hidden = true;
    this._tools.hidden = true;
    if (kind === "loading") {
      const spinner = document.createElement("div");
      spinner.className = "spinner";
      spinner.setAttribute("aria-label", "Loading TileMark links");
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
    button.textContent = "Try again";
    button.addEventListener("click", () => {
      this._requested = true;
      this._load(false);
    });
    const status = this._error && this._error.status;
    if (status === 403) {
      heading.textContent = "This page is private";
      message.textContent = this._describeError(this._error, false);
    } else if (status === 404) {
      heading.textContent = "This TileMark page is not connected";
      message.textContent = this._describeError(this._error, false);
    } else {
      heading.textContent = "Could not load your TileMark links";
      message.textContent = this._describeError(this._error, false);
    }
    card.append(icon, heading, message, button);
    this._state.replaceChildren(card);
  }

  _renderChrome() {
    const data = this._data;
    this._refreshBtn.disabled = !data || this._busy;
    this._refreshBtn.hidden = !data;
    this._serverLink.hidden = !data;
    this._tools.hidden = !data;
    if (!data) {
      this._subtitle.textContent = "Your links, from your server";
      this._serverLink.removeAttribute("href");
      return;
    }
    this._subtitle.textContent = `Read-only view · @${data.username}`;
    if (this._safeHttpUrl(data.server_url)) {
      this._serverLink.href = data.server_url;
    } else {
      this._serverLink.hidden = true;
      this._serverLink.removeAttribute("href");
    }
  }

  _setRefreshing(refreshing) {
    this._refreshBtn.classList.toggle("spinning", refreshing);
    this._refreshBtn.disabled = refreshing || !this._data;
    this._refreshBtn.setAttribute("aria-busy", refreshing ? "true" : "false");
    if (refreshing && this._data) {
      this._refreshBtn.title = "Refreshing from your TileMark server…";
    } else {
      this._refreshBtn.title = "Refresh from your TileMark server";
    }
  }

  _prepareData() {
    const data = this._data;
    const groups = data.groups.slice().sort((a, b) => (a.position - b.position) || (a.id - b.id));
    this._groupsById = new Map();
    for (const group of groups) this._groupsById.set(group.id, group);

    const ordered = [];
    const rootGroups = groups.filter((group) => !group.parent_id || !this._groupsById.has(group.parent_id));
    for (const root of rootGroups) {
      ordered.push(root);
      const children = groups
        .filter((group) => group.parent_id === root.id)
        .sort((a, b) => (a.position - b.position) || (a.id - b.id));
      ordered.push(...children);
    }
    // Any unexpected remaining group (for example from a nonstandard server)
    // still gets a chip and remains reachable.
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
    const groupStillExists = this._groupFilter === "all" || this._groupFilter === "ungrouped" ||
      (this._groupFilter !== "all" && this._groupsById.has(Number(this._groupFilter)));
    if (!groupStillExists) this._groupFilter = "all";
  }

  _groupPath(groupId) {
    const group = this._groupsById.get(groupId);
    if (!group) return "";
    const parent = group.parent_id ? this._groupsById.get(group.parent_id) : null;
    return parent ? `${parent.name} / ${group.name}` : group.name;
  }

  _groupColor(group) {
    if (!group) return "#4c8bf5";
    if (group.color) return group.color;
    if (group.parent_id) {
      const parent = this._groupsById.get(group.parent_id);
      if (parent && parent.color) return parent.color;
    }
    return "#4c8bf5";
  }

  _renderChips() {
    const data = this._data;
    this._chips.replaceChildren();
    if (!data) return;
    const addChip = (value, label, color) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "chip";
      button.dataset.group = value;
      button.setAttribute("aria-pressed", this._groupFilter === value ? "true" : "false");
      if (color) {
        const dot = document.createElement("span");
        dot.className = "dot";
        dot.style.setProperty("--dot", color);
        button.append(dot);
      }
      const text = document.createElement("span");
      text.textContent = label;
      button.append(text);
      this._chips.append(button);
    };
    addChip("all", "All links");
    for (const group of this._groupOrder) {
      addChip(String(group.id), group._path || "Group", this._groupColor(group));
    }
    if (data.links.some((link) => link.group_id == null)) addChip("ungrouped", "Unsorted");
  }

  _filteredLinks() {
    const data = this._data;
    if (!data) return [];
    const query = this._query.trim().toLocaleLowerCase();
    const terms = query ? query.split(/\s+/).filter(Boolean) : [];
    const groupId = this._groupFilter === "all" || this._groupFilter === "ungrouped" ? null : Number(this._groupFilter);
    const filtered = data.links.filter((link) => {
      if (this._groupFilter === "ungrouped") {
        if (link.group_id != null) return false;
      } else if (groupId != null) {
        if (link.group_id !== groupId) {
          const linkGroup = link.group_id != null ? this._groupsById.get(link.group_id) : null;
          if (!linkGroup || linkGroup.parent_id !== groupId) return false;
        }
      }
      if (terms.length) {
        const haystack = this._searchText.get(link.id) || "";
        for (const term of terms) if (!haystack.includes(term)) return false;
      }
      return true;
    });
    filtered.sort((a, b) => (Number(b.pinned) - Number(a.pinned)) || (a.position - b.position) || (a.id - b.id));
    return filtered;
  }

  _onSearch() {
    this._query = this._search.value || "";
    this._limit = PAGE_SIZE;
    this._renderList();
  }

  _renderList() {
    if (!this._data) return;
    this._library.hidden = false;
    this._tools.hidden = false;
    this._visibleLinks = this._filteredLinks();
    if (this._imageObserver) {
      this._imageObserver.disconnect();
      this._imageObserver = null;
    }
    if ("IntersectionObserver" in window) {
      this._imageObserver = new IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          this._imageObserver.unobserve(entry.target);
          this._attachPicture(entry.target);
        }
      }, { root: this._page, rootMargin: "350px 0px", threshold: 0.01 });
    }

    const total = this._visibleLinks.length;
    const shown = this._visibleLinks.slice(0, this._limit);
    this._grid.replaceChildren();
    const fragment = document.createDocumentFragment();
    for (const link of shown) fragment.append(this._card(link));
    this._grid.append(fragment);
    for (const image of this._grid.querySelectorAll("img[data-thumb]")) {
      this._observeImage(image);
    }

    const group = this._groupFilter !== "all" && this._groupFilter !== "ungrouped" ? this._groupsById.get(Number(this._groupFilter)) : null;
    let countText = `${total} link${total === 1 ? "" : "s"}`;
    if (this._query.trim()) {
      countText = `${total} result${total === 1 ? "" : "s"} for “${this._query.trim()}”`;
    } else if (this._groupFilter === "ungrouped") {
      countText = `${total} unsorted link${total === 1 ? "" : "s"}`;
    } else if (group) {
      countText = `${group._path} · ${total} link${total === 1 ? "" : "s"}`;
    }
    const strong = document.createElement("strong");
    strong.textContent = countText;
    this._summary.replaceChildren(strong);
    if (shown.length < total) {
      const shownSpan = document.createElement("span");
      shownSpan.textContent = `Showing ${shown.length} of ${total}`;
      this._summary.append(shownSpan);
    }
    if (this._data.updated_at) {
      const updated = document.createElement("span");
      updated.textContent = `· Updated ${this._formatUpdated(this._data.updated_at)}`;
      this._summary.append(updated);
    }

    const hasResults = total > 0;
    this._grid.hidden = !hasResults;
    this._empty.style.display = hasResults ? "none" : "block";
    if (!hasResults) {
      this._empty.replaceChildren();
      const icon = document.createElement("div");
      icon.innerHTML = ICONS.empty;
      const heading = document.createElement("h2");
      const text = document.createElement("p");
      if (this._query.trim()) {
        heading.textContent = "No links match your search";
        text.textContent = "Try a different word, or clear the search with Escape.";
      } else if (this._groupFilter !== "all") {
        heading.textContent = "No links in this group";
        text.textContent = "Pick another group, or switch back to All links.";
      } else {
        heading.textContent = "No links yet";
        text.textContent = "Add some links on your TileMark server. They will appear here after the next refresh.";
      }
      this._empty.append(icon, heading, text);
    }
    this._moreRow.hidden = shown.length >= total;
    if (shown.length < total) {
      this._moreBtn.textContent = `Show ${Math.min(PAGE_SIZE, total - shown.length)} more`;
    }
  }

  _card(link) {
    const group = link.group_id != null ? this._groupsById.get(link.group_id) : null;
    const accent = this._groupColor(group);
    const host = this._host(link.url);
    const card = document.createElement("a");
    card.className = "card";
    card.href = this._safeHttpUrl(link.url) || "#";
    card.target = "_blank";
    card.rel = "noopener noreferrer";
    card.title = link.description || link.url;
    card.style.setProperty("--accent", accent);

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
    if (link.pinned) {
      const pin = document.createElement("span");
      pin.className = "badge pin";
      pin.textContent = "★ Pinned";
      thumb.append(pin);
    }
    if (link.broken) {
      const broken = document.createElement("span");
      broken.className = "badge broken";
      broken.textContent = "Broken";
      thumb.append(broken);
    }

    const body = document.createElement("div");
    body.className = "body";
    const title = document.createElement("div");
    title.className = "title";
    title.textContent = link.title || host || link.url;
    body.append(title);
    if (link.note) {
      const note = document.createElement("p");
      note.className = "excerpt note";
      note.textContent = link.note;
      body.append(note);
    } else if (link.description) {
      const description = document.createElement("p");
      description.className = "excerpt";
      description.textContent = link.description;
      body.append(description);
    }
    const meta = document.createElement("div");
    meta.className = "meta";
    const hostSpan = document.createElement("span");
    hostSpan.className = "host";
    hostSpan.textContent = host;
    meta.append(hostSpan);
    if (group) {
      const pill = document.createElement("span");
      pill.className = "group-pill";
      const dot = document.createElement("i");
      pill.append(dot);
      const name = document.createElement("span");
      name.textContent = group._path;
      pill.append(name);
      meta.append(pill);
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

  _pictureKey(name) {
    return name;
  }

  _pictureUrl(name) {
    const cached = this._pictureUrls.get(name);
    if (cached) return Promise.resolve(cached);
    const key = this._pictureKey(name);
    let pending = this._pictureRequests.get(key);
    if (!pending) {
      pending = this._enqueuePicture(name);
      this._pictureRequests.set(key, pending);
      const clear = () => {
        if (this._pictureRequests.get(key) === pending) this._pictureRequests.delete(key);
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
    const banner = this._notice || (data && data.stale ? {
      kind: "warning",
      text: "Showing the last loaded links. TileMark could not be reached on the latest refresh, so this page may be out of date.",
    } : null);
    this._bannerWrap.replaceChildren();
    if (!banner) {
      this._bannerWrap.hidden = true;
      return;
    }
    this._bannerWrap.hidden = false;
    const box = document.createElement("div");
    box.className = `banner${banner.kind === "error" ? " error" : ""}`;
    box.setAttribute("role", "status");
    const icon = document.createElement("span");
    icon.style.display = "inline-flex";
    icon.innerHTML = ICONS.warning;
    const copy = document.createElement("div");
    copy.textContent = banner.text;
    box.append(icon, copy);
    this._bannerWrap.append(box);
  }

  _formatUpdated(timestamp) {
    const date = new Date(timestamp * 1000);
    if (Number.isNaN(date.getTime())) return "";
    const locale = (this._hass && this._hass.locale && this._hass.locale.language) || (this._hass && this._hass.language) || undefined;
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
