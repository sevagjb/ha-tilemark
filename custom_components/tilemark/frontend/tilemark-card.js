/* TileMark dashboard card for Home Assistant.
 *
 * Shows the favourites or one group of a TileMark library, as icons, as a list
 * or as pictures. Home Assistant loads this module on every page, so it is
 * small, and it asks the backend only for the links it shows. Like the sidebar
 * page it never sees the sync key, and the backend decides who may see what.
 */

const CARD_ELEMENT = "tilemark-card";
const EDITOR_ELEMENT = "tilemark-card-editor";
const PANEL_PREFIX = "tilemark-";
const POLL_MS = 15000;
const PICTURE_KEEP_MS = 60 * 1000;
const PICTURE_CONCURRENCY = 4;
const MAX_LIMIT = 50;

const LOOKS = ["icons", "list", "pictures"];
const SOURCES = ["favourites", "group"];
// With the "more" tile, 7 icons fill two rows of four.
const DEFAULT_LIMITS = { icons: 7, list: 5, pictures: 4 };

// The integration puts the files in frontend/card-lang in front of this script.
// The English text is the key, and a text without a translation is shown in English.
const TRANSLATIONS = typeof TILEMARK_TRANSLATIONS === "undefined" ? {} : TILEMARK_TRANSLATIONS;
const RTL_LANGUAGES = ["ar"];
// Arabic with the digits 0-9, as in TileMark.
const DATE_LOCALES = { ar: "ar-u-nu-latn" };

function cardLanguage(wanted) {
  const language = String(wanted || "en").toLowerCase().split("-")[0];
  return Object.prototype.hasOwnProperty.call(TRANSLATIONS, language) ? language : "en";
}

function translate(language, text, values = {}) {
  const result = (TRANSLATIONS[language] || {})[text] || text;
  return result.replace(/\{(\w+)\}/g, (placeholder, name) => (name in values ? String(values[name]) : placeholder));
}

// Every TileMark page in the sidebar is one library. Home Assistant also lists
// those of other users; the backend refuses their links.
function libraries(hass) {
  return Object.values((hass && hass.panels) || {})
    .filter((panel) => panel && String(panel.url_path).startsWith(PANEL_PREFIX) && panel.config && panel.config.entry_id)
    .map((panel) => ({ id: panel.config.entry_id, path: panel.url_path, title: panel.title || "TileMark" }));
}

async function requestCard(hass, entryId, query) {
  const response = await hass.fetchWithAuth(
    `/api/tilemark/card/${encodeURIComponent(entryId)}?${new URLSearchParams(query)}`,
    { cache: "no-store", credentials: "same-origin" },
  );
  if (!response.ok) {
    const error = new Error(`Request failed with HTTP ${response.status}`);
    error.status = response.status;
    throw error;
  }
  const data = await response.json();
  if (!data || !Array.isArray(data.links)) throw new Error("Unexpected answer.");
  return data;
}

function safeUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url : null;
  } catch (_) {
    return null;
  }
}

const pictureQueue = [];
let activePictures = 0;

function drainPictures() {
  while (activePictures < PICTURE_CONCURRENCY && pictureQueue.length) {
    const job = pictureQueue.shift();
    activePictures += 1;
    job().finally(() => {
      activePictures -= 1;
      drainPictures();
    });
  }
}

const svg = (body, extra = "") =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"${extra}>${body}</svg>`;

const ICONS = {
  star: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="m12 3.2 2.7 5.5 6 .9-4.350 4.250 1 6L12 17l-5.350 2.850 1-6L3.300 9.600l6-.9z"/></svg>',
  next: svg('<path d="m9 6 6 6-6 6"/>', ' class="flip"'),
  more: svg('<path stroke-width="3" d="M6 12h.01M12 12h.01M18 12h.01"/>'),
  open: svg('<path d="M14 4h6v6M20 4l-9.500 9.500M18 14v4.500a1.500 1.500 0 0 1-1.500 1.500h-11A1.500 1.500 0 0 1 4 18.500v-11A1.500 1.500 0 0 1 5.500 6H10"/>', ' class="flip"'),
  warning: svg('<path d="M12 4 2.700 20h18.600zM12 10v4M12 17h.01"/>'),
};

const CARD_STYLES = `
  :host { display: block; height: 100%; }
  [hidden] { display: none !important; }
  * { box-sizing: border-box; }
  ha-card { display: block; height: 100%; overflow: hidden; color: var(--primary-text-color); }
  .wrap { container-type: inline-size; display: flex; flex-direction: column; height: 100%; }
  a { color: inherit; text-decoration: none; -webkit-tap-highlight-color: transparent; }
  a:focus-visible { outline: 2px solid var(--primary-color); outline-offset: -2px; border-radius: 10px; }
  svg { width: 20px; height: 20px; display: block; flex: none; }
  [dir="rtl"] .flip { transform: scaleX(-1); }
  .head { display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 12px 0 14px; flex: none; }
  [dir="rtl"] .head { padding: 0 14px 0 12px; }
  .head .star { color: #f5b83d; }
  .head .star svg { width: 18px; height: 18px; }
  .head .dot { width: 11px; height: 11px; margin: 0 3px; border-radius: 50%; flex: none; background: var(--c, var(--secondary-text-color)); }
  .head .name { font-size: 16px; font-weight: 500; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .head .count { font-size: 13px; color: var(--secondary-text-color); }
  .head .flip { margin-inline-start: auto; color: var(--secondary-text-color); }
  .links { flex: 1 1 auto; min-height: 0; overflow-y: auto; scrollbar-width: thin; }
  /* A title keeps its own direction, but starts on the side of the card's language. */
  .list .name, .pictures .name { text-align: left; }
  [dir="rtl"] :is(.list, .pictures) .name { text-align: right; }
  .links a:hover .name, .head:hover .name { color: var(--primary-color); }
  .art {
    position: relative; display: grid; place-items: center; flex: none; overflow: hidden;
    background: color-mix(in srgb, var(--c, var(--secondary-text-color)) 16%, transparent);
  }
  .art .letter { font-weight: 600; line-height: 1; color: color-mix(in srgb, var(--c, var(--secondary-text-color)) 55%, var(--primary-text-color)); }
  .art img { position: absolute; opacity: 0; transition: opacity .2s ease; }
  .art img.loaded { opacity: 1; }
  .art.image img { inset: 0; width: 100%; height: 100%; object-fit: cover; }
  .art.icon img { inset: 0; margin: auto; width: 62%; height: 62%; object-fit: contain; }
  .art.shown .letter { visibility: hidden; }
  .art .broken { position: absolute; inset-block-end: 3px; inset-inline-end: 3px; width: 10px; height: 10px; border-radius: 50%; background: var(--error-color, #db4437); border: 2px solid var(--card-background-color, #fff); }

  .icons { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 4px; padding: 0 8px 10px; align-content: start; }
  .icons a { display: flex; flex-direction: column; align-items: center; gap: 6px; min-width: 0; padding: 8px 2px; }
  .icons .art { width: 48px; height: 48px; border-radius: 13px; }
  .icons .letter { font-size: 21px; }
  .icons .name { font-size: 12px; line-height: 16px; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .icons .more { color: var(--secondary-text-color); }
  .icons .more svg { width: 24px; height: 24px; }

  .list a.link { display: flex; align-items: center; gap: 12px; min-height: 52px; padding: 0 14px; }
  .list .art { width: 36px; height: 36px; border-radius: 10px; }
  .list .art .letter { font-size: 16px; }
  .list .text { display: flex; flex-direction: column; flex: 1; min-width: 0; }
  .list .name { font-size: 14px; font-weight: 500; line-height: 20px; }
  .list .host { font-size: 12px; line-height: 16px; color: var(--secondary-text-color); }
  .list .name, .list .host { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .list .host.bad { color: var(--error-color, #db4437); }
  .list .link > svg { width: 18px; height: 18px; color: var(--secondary-text-color); }
  .list .art .broken { display: none; }

  .pictures { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; padding: 0 12px 12px; align-content: start; }
  .pictures a.link { display: block; min-width: 0; overflow: hidden; border: 1px solid var(--divider-color); border-radius: 10px; }
  .pictures .art { aspect-ratio: 16 / 9; }
  .pictures .art.icon img { width: 48px; height: 48px; }
  .pictures .art .letter { font-size: 32px; }
  .pictures .name { display: block; padding: 8px 10px 9px; font-size: 13px; font-weight: 500; line-height: 18px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

  .all { display: flex; align-items: center; justify-content: center; min-height: 44px; flex: none; color: var(--primary-color); font-size: 14px; font-weight: 500; }
  .list + .all { margin-top: 4px; border-top: 1px solid var(--divider-color); }
  .pictures + .all { margin-top: -8px; }
  .note { display: flex; align-items: center; gap: 8px; padding: 10px 14px; border-top: 1px solid var(--divider-color); font-size: 12px; line-height: 16px; color: var(--secondary-text-color); flex: none; }
  .note svg { width: 18px; height: 18px; color: var(--warning-color, #ffa600); }
  .message { padding: 4px 16px 18px; }
  .message strong { display: block; font-size: 14px; font-weight: 500; line-height: 20px; }
  .message span { display: block; font-size: 13px; line-height: 19px; color: var(--secondary-text-color); }
  .loading { min-height: 92px; }

  @container (max-width: 229px) { .icons { grid-template-columns: repeat(2, minmax(0, 1fr)); } .pictures { grid-template-columns: minmax(0, 1fr); } }
  @container (min-width: 520px) { .icons { grid-template-columns: repeat(8, minmax(0, 1fr)); } .pictures { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
  @media (prefers-reduced-motion: reduce) { .art img { transition: none; } }
`;

function normalizeConfig(config) {
  if (!config || typeof config !== "object") throw new Error("Invalid configuration");
  const show = config.show === undefined ? "favourites" : config.show;
  const look = config.look === undefined ? "icons" : config.look;
  if (!SOURCES.includes(show)) throw new Error(`show must be one of: ${SOURCES.join(", ")}`);
  if (!LOOKS.includes(look)) throw new Error(`look must be one of: ${LOOKS.join(", ")}`);
  const group = Number(config.group);
  const limit = Math.floor(Number(config.limit));
  return {
    library: typeof config.library === "string" ? config.library : "",
    show,
    look,
    group: Number.isSafeInteger(group) && group > 0 ? group : null,
    subgroups: config.subgroups !== false,
    title: typeof config.title === "string" ? config.title.trim() : "",
    limit: limit >= 1 ? Math.min(limit, MAX_LIMIT) : DEFAULT_LIMITS[look],
  };
}

class TileMarkCard extends HTMLElement {
  static getConfigElement() {
    return document.createElement(EDITOR_ELEMENT);
  }

  static getStubConfig(hass) {
    const [first] = libraries(hass);
    return { ...(first ? { library: first.id } : {}), show: "favourites", look: "icons" };
  }

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this.shadowRoot.innerHTML = `<style>${CARD_STYLES}</style><ha-card><div class="wrap"></div></ha-card>`;
    this._wrap = this.shadowRoot.querySelector(".wrap");
    this._config = null;
    this._hass = null;
    this._language = "en";
    this._source = "";
    this._data = null;
    this._error = null;
    this._signature = "";
    this._timer = null;
    this._releaseTimer = null;
    this._pictures = new Map();
    this._onVisible = () => {
      if (!document.hidden) this._load();
    };
  }

  setConfig(config) {
    this._config = normalizeConfig(config);
    this._update();
  }

  // Home Assistant sets this at every change of any entity, so do little here.
  set hass(hass) {
    const first = !this._hass;
    const panels = this._hass && this._hass.panels;
    this._hass = hass;
    const language = cardLanguage(hass && hass.language);
    if (first || language !== this._language || (hass && hass.panels !== panels)) {
      this._language = language;
      this._update();
    }
  }

  get hass() {
    return this._hass;
  }

  connectedCallback() {
    window.clearTimeout(this._releaseTimer);
    document.addEventListener("visibilitychange", this._onVisible);
    this._timer = window.setInterval(this._onVisible, POLL_MS);
    if (this._data) this._render();
    this._load();
  }

  disconnectedCallback() {
    document.removeEventListener("visibilitychange", this._onVisible);
    window.clearInterval(this._timer);
    // Home Assistant can take a card out and put it back, so not at once.
    this._releaseTimer = window.setTimeout(() => this._releasePictures(new Set()), PICTURE_KEEP_MS);
  }

  getCardSize() {
    if (!this._config) return 3;
    const { look, limit } = this._config;
    const total = this._data ? this._data.total : limit;
    const shown = Math.max(1, Math.min(total, limit));
    if (look === "list") return 1 + shown + (total > limit ? 1 : 0);
    if (look === "pictures") return 1 + Math.ceil(shown / 2) * 3 + (total > limit ? 1 : 0);
    return 1 + Math.ceil((shown + (total > limit ? 1 : 0)) / 4) * 2;
  }

  // The height follows the links, unless someone sets it on the dashboard.
  getGridOptions() {
    return { columns: 12, min_columns: 3 };
  }

  _t(text, values) {
    return translate(this._language, text, values);
  }

  _library() {
    const all = libraries(this._hass);
    if (!this._config.library) return all[0] || null;
    return all.find((item) => item.id === this._config.library) || { id: this._config.library, path: "", title: "" };
  }

  _update() {
    if (!this._config || !this._hass) return;
    const { show, group, subgroups, limit } = this._config;
    const library = this._library();
    const query = { limit: String(limit + 1) };
    if (show === "group") {
      query.group = String(group || "");
      query.subgroups = subgroups ? "1" : "0";
    }
    const source = library && (show !== "group" || group) ? JSON.stringify([library.id, query]) : "";
    this._request = source ? { id: library.id, query } : null;
    if (source !== this._source) {
      this._source = source;
      this._data = null;
      this._error = null;
      this._signature = "";
      this._loading = null;
    }
    this._render();
    if (!this._data) this._load();
  }

  async _load() {
    if (!this._request || !this.isConnected || this._loading === this._source) return;
    if (this._data && document.hidden) return;
    const source = this._source;
    this._loading = source;
    try {
      const data = await requestCard(this._hass, this._request.id, this._request.query);
      if (source !== this._source) return;
      const signature = JSON.stringify(data);
      if (signature === this._signature && !this._error) return;
      this._signature = signature;
      this._data = data;
      this._error = null;
      this._render();
    } catch (error) {
      if (source !== this._source) return;
      // Keep the links that are there while Home Assistant restarts, but not when
      // this user may no longer see them.
      if (this._data && error.status !== 403) return;
      if (this._error && this._error.status === error.status) return;
      this._data = null;
      this._signature = "";
      this._error = error;
      this._render();
    } finally {
      if (this._loading === source) this._loading = null;
    }
  }

  _render() {
    if (!this._config || !this._hass) return;
    // Do not take the keyboard focus away from someone.
    const active = this.shadowRoot.activeElement;
    const focusKey = active && active.dataset ? active.dataset.key : null;
    const scrolled = this._wrap.querySelector(".links");
    const scrollTop = scrolled ? scrolled.scrollTop : 0;
    this._wrap.lang = this._language;
    this._wrap.dir = RTL_LANGUAGES.includes(this._language) ? "rtl" : "ltr";
    const parts = [this._head()];
    const message = this._message();
    if (message) parts.push(this._messageBox(...message));
    else if (this._data) parts.push(...this._links());
    else {
      const loading = document.createElement("div");
      loading.className = "loading";
      parts.push(loading);
    }
    if (this._data && this._data.stale) parts.push(this._staleNote());
    this._wrap.replaceChildren(...parts);
    this._loadPictures();
    if (scrollTop) this._wrap.querySelector(".links").scrollTop = scrollTop;
    if (focusKey) {
      const next = [...this._wrap.querySelectorAll("[data-key]")].find((item) => item.dataset.key === focusKey);
      if (next) next.focus({ preventScroll: true });
    }
  }

  // Heading and text to show in place of links, or null.
  _message() {
    const { show, group } = this._config;
    if (!this._library()) return [this._t("Add TileMark first"), this._t("Set up the TileMark integration to use this card.")];
    if (show === "group" && !group) {
      return [this._t("Choose a group"), this._t("Open the settings of this card and choose a group.")];
    }
    if (this._error) {
      if (this._error.status === 403) {
        return [this._t("This library is private"), this._t("It belongs to another Home Assistant user.")];
      }
      return [this._t("TileMark is not ready"), this._t("Check the TileMark integration in Settings → Devices & services.")];
    }
    if (!this._data) return null;
    if (show === "group" && !this._data.group) {
      return [this._t("This group no longer exists"), this._t("Open the settings of this card and choose another group.")];
    }
    if (this._data.total) return null;
    return show === "group"
      ? [this._t("No links in this group"), ""]
      : [this._t("No favourites yet"), this._t("Mark a link as a favourite on your TileMark server and it will appear here.")];
  }

  _messageBox(heading, text) {
    const box = document.createElement("div");
    box.className = "message";
    const strong = document.createElement("strong");
    strong.textContent = heading;
    const span = document.createElement("span");
    span.textContent = text;
    box.append(strong, span);
    return box;
  }

  _head() {
    const { show, title, group } = this._config;
    const found = this._data && this._data.group;
    const head = this._pageLink("head", "head");
    const mark = document.createElement("span");
    if (show === "favourites") {
      mark.className = "star";
      mark.innerHTML = ICONS.star;
    } else {
      mark.className = "dot";
      if (found && found.color) mark.style.setProperty("--c", found.color);
    }
    const name = document.createElement("bdi");
    name.className = "name";
    name.textContent = title || (show === "favourites" ? this._t("Favourites") : found ? found.name : group && !this._message() ? "" : "TileMark");
    head.append(mark, name);
    if (this._data && this._data.total) {
      const count = document.createElement("span");
      count.className = "count";
      count.textContent = String(this._data.total);
      head.append(count);
    }
    if (head.href) head.insertAdjacentHTML("beforeend", ICONS.next);
    return head;
  }

  // A link to the same links on the TileMark page. Without a page it is not a link.
  _pageLink(className, key) {
    const element = document.createElement("a");
    element.className = className;
    element.dataset.key = key;
    const library = this._library();
    if (!library || !library.path) return element;
    const { show, group } = this._config;
    const view = show === "group" ? group : "favorites";
    const path = view ? `/${library.path}?view=${view}` : `/${library.path}`;
    element.href = path;
    element.addEventListener("click", (event) => {
      if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      window.history.pushState(null, "", path);
      window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: false } }));
    });
    return element;
  }

  _links() {
    const { look, limit } = this._config;
    const { total } = this._data;
    // One link in place of a tile that says "1 more".
    const shown = look === "icons" && total === limit + 1 ? total : Math.min(total, limit);
    const links = this._data.links.slice(0, shown);
    const rest = total - links.length;
    const box = document.createElement("div");
    box.className = `links ${look}`;
    box.append(...links.map((link) => this._link(link, look)));
    if (!rest) return [box];
    if (look === "icons") {
      const more = this._pageLink("more", "more");
      const art = document.createElement("span");
      art.className = "art";
      art.innerHTML = ICONS.more;
      const name = document.createElement("span");
      name.className = "name";
      name.textContent = this._t("{n} more", { n: rest });
      more.append(art, name);
      box.append(more);
      return [box];
    }
    const all = this._pageLink("all", "more");
    all.textContent = this._t("Show {n} more", { n: rest });
    return [box, all];
  }

  _link(link, look) {
    const url = safeUrl(link.url);
    const host = url ? url.hostname.replace(/^www\./i, "") : "";
    const title = link.title || host || link.url;
    const element = document.createElement("a");
    element.className = "link";
    element.dataset.key = `link-${link.id}`;
    if (url) element.href = url.href;
    element.target = "_blank";
    element.rel = "noopener noreferrer";
    element.title = link.broken ? `${title} · ${this._t("Broken")}` : title;
    if (link.color) element.style.setProperty("--c", link.color);

    const art = document.createElement("span");
    art.className = `art ${link.thumb_kind === "image" ? "image" : "icon"}`;
    const letter = document.createElement("span");
    letter.className = "letter";
    letter.setAttribute("aria-hidden", "true");
    letter.textContent = (host || "?").charAt(0).toUpperCase();
    art.append(letter);
    if (link.thumb) {
      const img = document.createElement("img");
      img.alt = "";
      img.dataset.thumb = link.thumb;
      img.addEventListener("load", () => {
        img.classList.add("loaded");
        art.classList.add("shown");
      });
      img.addEventListener("error", () => img.remove());
      art.append(img);
    }
    if (link.broken) {
      const broken = document.createElement("span");
      broken.className = "broken";
      art.append(broken);
    }

    const name = document.createElement("bdi");
    name.className = "name";
    name.textContent = title;
    if (look !== "list") {
      element.append(art, name);
      return element;
    }
    const text = document.createElement("span");
    text.className = "text";
    const address = document.createElement("span");
    address.className = link.broken ? "host bad" : "host";
    address.textContent = link.broken ? this._t("Broken") : host;
    text.append(name, address);
    element.append(art, text);
    element.insertAdjacentHTML("beforeend", ICONS.open);
    return element;
  }

  _staleNote() {
    const note = document.createElement("div");
    note.className = "note";
    note.setAttribute("role", "status");
    note.innerHTML = ICONS.warning;
    const text = document.createElement("span");
    const time = this._time(this._data.synced_at);
    text.textContent = time
      ? this._t("TileMark can't be reached. Links from {time}.", { time })
      : this._t("TileMark can't be reached.");
    note.append(text);
    return note;
  }

  _time(timestamp) {
    if (!timestamp) return "";
    const date = new Date(timestamp * 1000);
    const locale = DATE_LOCALES[this._language] || (this._hass.locale && this._hass.locale.language) || this._hass.language;
    const today = new Date().toDateString() === date.toDateString();
    const options = { hour: "2-digit", minute: "2-digit", ...(today ? {} : { day: "numeric", month: "short" }) };
    try {
      return new Intl.DateTimeFormat(locale, options).format(date);
    } catch (_) {
      return date.toLocaleString();
    }
  }

  _loadPictures() {
    const images = [...this._wrap.querySelectorAll("img[data-thumb]")];
    const wanted = new Set(images.map((img) => this._pictureKey(img.dataset.thumb)));
    this._releasePictures(wanted);
    for (const img of images) {
      const key = this._pictureKey(img.dataset.thumb);
      let picture = this._pictures.get(key);
      if (!picture) {
        picture = { released: false, url: "" };
        picture.ready = this._fetchPicture(key, picture);
        this._pictures.set(key, picture);
      }
      picture.ready.then(
        (url) => { img.src = url; },
        () => {
          // Try again when the card is drawn the next time.
          if (this._pictures.get(key) === picture) this._pictures.delete(key);
          img.remove();
        },
      );
    }
  }

  _pictureKey(name) {
    return `/api/tilemark/picture/${encodeURIComponent(this._request.id)}/${encodeURIComponent(name)}`;
  }

  _fetchPicture(path, picture) {
    return new Promise((resolve, reject) => {
      pictureQueue.push(async () => {
        try {
          if (picture.released) throw new Error("No longer shown.");
          const response = await this._hass.fetchWithAuth(path, { credentials: "same-origin" });
          if (!response.ok) throw new Error(`Picture request failed with HTTP ${response.status}`);
          const blob = await response.blob();
          if (picture.released) throw new Error("No longer shown.");
          picture.url = URL.createObjectURL(blob);
          resolve(picture.url);
        } catch (error) {
          reject(error);
        }
      });
      drainPictures();
    });
  }

  // A browser keeps a picture in memory until it is released.
  _releasePictures(wanted) {
    for (const [key, picture] of this._pictures) {
      if (wanted.has(key)) continue;
      picture.released = true;
      if (picture.url) URL.revokeObjectURL(picture.url);
      this._pictures.delete(key);
    }
  }
}

// Home Assistant loads its form only with its own card settings.
async function loadForm() {
  if (customElements.get("ha-form")) return;
  const helpers = window.loadCardHelpers && (await window.loadCardHelpers());
  if (!helpers) return;
  const card = await helpers.createCardElement({ type: "entities", entities: [] });
  if (card && card.constructor.getConfigElement) await card.constructor.getConfigElement();
}

class TileMarkCardEditor extends HTMLElement {
  constructor() {
    super();
    this._config = {};
    this._hass = null;
    this._form = null;
    this._message = null;
    this._groups = [];
    this._groupsOf = null;
    this._private = false;
  }

  setConfig(config) {
    this._config = { ...config };
    this._update();
  }

  set hass(hass) {
    const before = this._hass;
    this._hass = hass;
    if (this._form) this._form.hass = hass;
    if (!before || before.language !== hass.language || before.panels !== hass.panels) this._update();
  }

  connectedCallback() {
    this._create();
  }

  async _create() {
    if (this._form) return;
    const form = document.createElement("ha-form");
    this._form = form;
    this._message = document.createElement("p");
    this._message.style.color = "var(--error-color)";
    form.computeLabel = (field) => this._label(field.name);
    form.computeHelper = (field) => this._helper(field.name);
    form.addEventListener("value-changed", (event) => {
      event.stopPropagation();
      this._changed(event.detail.value);
    });
    try {
      await loadForm();
    } catch (_) {
      // Home Assistant can still load it by itself.
    }
    this.append(this._message, form);
    this._update();
  }

  _t(text, values) {
    return translate(cardLanguage(this._hass && this._hass.language), text, values);
  }

  _look() {
    return LOOKS.includes(this._config.look) ? this._config.look : "icons";
  }

  _libraryId() {
    const [first] = libraries(this._hass);
    return this._config.library || (first ? first.id : "");
  }

  _label(name) {
    return {
      library: this._t("Library"),
      show: this._t("Show"),
      group: this._t("Group"),
      subgroups: this._t("Include subgroups"),
      look: this._t("Look"),
      title: this._t("Title"),
      limit: this._t("Links to show at most"),
    }[name];
  }

  _helper(name) {
    if (name === "limit") return this._t("Leave empty for {n}.", { n: DEFAULT_LIMITS[this._look()] });
    if (name !== "title") return undefined;
    return this._config.show === "group"
      ? this._t("Leave empty for the name of the group.")
      : this._t("Leave empty for “{name}”.", { name: this._t("Favourites") });
  }

  _groupOptions() {
    const byOrder = (a, b) => a.position - b.position || a.id - b.id;
    const roots = this._groups.filter((group) => !group.parent_id).sort(byOrder);
    return roots.flatMap((root) => [
      { value: String(root.id), label: root.name },
      ...this._groups
        .filter((group) => group.parent_id === root.id)
        .sort(byOrder)
        .map((group) => ({ value: String(group.id), label: `${root.name} / ${group.name}` })),
    ]);
  }

  _schema() {
    const schema = [];
    const all = libraries(this._hass);
    if (all.length > 1 || (this._config.library && !all.some((item) => item.id === this._config.library))) {
      schema.push({
        name: "library",
        selector: { select: { mode: "dropdown", options: all.map((item) => ({ value: item.id, label: item.title })) } },
      });
    }
    schema.push({
      name: "show",
      required: true,
      selector: {
        button_toggle: {
          options: [
            { value: "favourites", label: this._t("Favourites") },
            { value: "group", label: this._t("One group") },
          ],
        },
      },
    });
    if (this._config.show === "group") {
      schema.push({
        name: "group",
        required: true,
        selector: { select: { mode: "dropdown", options: this._groupOptions() } },
      });
      if (this._groups.some((group) => group.parent_id === Number(this._config.group))) {
        schema.push({ name: "subgroups", selector: { boolean: {} } });
      }
    }
    schema.push(
      {
        name: "look",
        required: true,
        selector: {
          button_toggle: {
            options: [
              { value: "icons", label: this._t("Icons") },
              { value: "list", label: this._t("List") },
              { value: "pictures", label: this._t("Pictures") },
            ],
          },
        },
      },
      { name: "title", selector: { text: {} } },
      { name: "limit", selector: { number: { min: 1, max: MAX_LIMIT, mode: "box" } } },
    );
    return schema;
  }

  _update() {
    if (!this._hass || !this._form) return;
    this._loadGroups();
    this._message.hidden = !this._private;
    this._message.textContent = this._private
      ? `${this._t("This library is private")}. ${this._t("It belongs to another Home Assistant user.")}`
      : "";
    const { show, look, group, subgroups, ...rest } = this._config;
    this._form.hass = this._hass;
    this._form.schema = this._schema();
    this._form.data = {
      ...rest,
      library: this._libraryId(),
      show: show || "favourites",
      look: this._look(),
      ...(group ? { group: String(group) } : {}),
      subgroups: subgroups !== false,
    };
  }

  async _loadGroups() {
    const id = this._libraryId();
    if (!id || id === this._groupsOf) return;
    this._groupsOf = id;
    this._groups = [];
    this._private = false;
    try {
      const data = await requestCard(this._hass, id, { groups: "1", limit: "1" });
      if (id !== this._groupsOf) return;
      this._groups = Array.isArray(data.groups) ? data.groups : [];
    } catch (error) {
      if (id !== this._groupsOf) return;
      this._private = error.status === 403;
    }
    this._update();
  }

  _changed(value) {
    const before = this._config;
    const config = { type: before.type, ...before, ...value };
    if (value.library && value.library !== this._libraryId()) delete config.group;
    // Keep only what differs from the defaults.
    if (!before.library && value.library === this._libraryId()) delete config.library;
    if (config.group) config.group = Number(config.group);
    if (config.show !== "group") {
      delete config.group;
      delete config.subgroups;
    } else if (config.subgroups !== false) delete config.subgroups;
    if (!config.title) delete config.title;
    if (!config.limit) delete config.limit;
    this._config = config;
    this._update();
    this.dispatchEvent(new CustomEvent("config-changed", { detail: { config }, bubbles: true, composed: true }));
  }
}

if (!customElements.get(CARD_ELEMENT)) {
  customElements.define(CARD_ELEMENT, TileMarkCard);
  customElements.define(EDITOR_ELEMENT, TileMarkCardEditor);
  window.customCards = window.customCards || [];
  window.customCards.push({
    type: CARD_ELEMENT,
    name: "TileMark",
    // Home Assistant sets the language of the page after this script runs.
    get description() {
      return translate(cardLanguage(document.documentElement.lang), "Your favourites or one group of links");
    },
    preview: true,
    // Home Assistant asks this for the entity someone picks for a new card.
    getEntitySuggestion(hass, entityId) {
      const entity = hass && hass.entities && hass.entities[entityId];
      if (!entity || entity.platform !== "tilemark") return null;
      return { config: { type: `custom:${CARD_ELEMENT}`, ...TileMarkCard.getStubConfig(hass) } };
    },
    documentationURL: "https://github.com/sevagjb/ha-tilemark#dashboard-card",
  });
}
