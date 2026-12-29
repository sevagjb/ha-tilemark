import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const COMPONENT = fs.readFileSync(
  path.join(HERE, "..", "custom_components", "tilemark", "frontend", "tilemark-panel.js"),
  "utf8",
);
const LANG_DIR = path.join(HERE, "..", "custom_components", "tilemark", "frontend", "lang");
const TRANSLATIONS = Object.fromEntries(
  fs.readdirSync(LANG_DIR).map((file) => [path.parse(file).name, JSON.parse(fs.readFileSync(path.join(LANG_DIR, file), "utf8"))]),
);
// What the integration serves: the translations in front of the script.
const MODULE = `const TILEMARK_TRANSLATIONS = ${JSON.stringify(TRANSLATIONS)};\n${COMPONENT}`;
const ENTRY_ID = "entry-123";
const SYNC_KEY = "tmsync_must-not-appear-in-browser";

function snapshot(overrides = {}) {
  return {
    username: "Ada",
    server_url: "https://links.example.com",
    updated_at: Math.floor(Date.now() / 1000),
    stale: false,
    owner_missing: false,
    groups: [
      { id: 1, parent_id: null, name: "Home", color: "#4c8bf5", position: 1 },
      { id: 2, parent_id: 1, name: "Recipes", color: "#e0a31b", position: 2 },
      { id: 3, parent_id: null, name: "Work", color: "#3fa55a", position: 1 },
    ],
    links: [
      {
        id: 10, url: "https://www.example.com/recipe?x=1", title: "Soup", description: "Dinner",
        group_id: 2, position: 2, pinned: true, note: "Try this", broken: false,
        thumb: "10-123-abc.webp", thumb_kind: "image",
      },
      {
        id: 11, url: "https://example.org/docs", title: "Docs", description: "Useful docs",
        group_id: 1, position: 1, pinned: false, note: "", broken: false, thumb: "", thumb_kind: "",
      },
      {
        id: 12, url: "https://example.net/inbox", title: "Inbox", description: "",
        group_id: null, position: 1, pinned: false, note: "", broken: true, thumb: "", thumb_kind: "",
      },
      {
        id: 13, url: "https://intranet.example.com/work", title: "Work stuff", description: "",
        group_id: 3, position: 3, pinned: false, note: "Quarterly planning", broken: false, thumb: "", thumb_kind: "",
      },
    ],
    ...overrides,
  };
}

function jsonResponse(data, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => structuredClone(data),
  };
}

function errorResponse(status, headers = {}) {
  return {
    ok: false,
    status,
    headers: { get: (name) => headers[name] ?? null },
    json: async () => ({}),
  };
}

class FakeIntersectionObserver {
  static instances = [];

  constructor(callback) {
    this.callback = callback;
    this.targets = new Set();
    FakeIntersectionObserver.instances.push(this);
  }

  observe(target) {
    this.targets.add(target);
    this.callback([{ isIntersecting: true, target }], this);
  }

  unobserve(target) {
    this.targets.delete(target);
  }

  disconnect() {
    this.targets.clear();
  }
}

// Home Assistant's own storage for each user, as the page reaches it over the
// websocket. Two environments with the same one are two devices.
class FakeUserData {
  constructor() {
    this.values = {};
    this.subscriptions = new Set();
    this.saves = [];
    this.offline = false;
    this.delay = 0;
  }

  get(user, key) {
    return structuredClone(this.values[user]?.[key] ?? null);
  }

  connection(user) {
    return {
      subscribeMessage: async (callback, { type, key }) => {
        assert.equal(type, "frontend/subscribe_user_data");
        if (this.offline) throw new Error("connection lost");
        const subscription = { user, key, callback };
        await flush(this.delay);
        this.subscriptions.add(subscription);
        callback({ value: this.get(user, key) });
        return async () => this.subscriptions.delete(subscription);
      },
      sendMessagePromise: async ({ type, key, value }) => {
        assert.equal(type, "frontend/set_user_data");
        if (this.offline) throw new Error("connection lost");
        const copy = structuredClone(value);
        this.saves.push({ user, key, value: copy });
        await flush(this.delay);
        this.values[user] = { ...this.values[user], [key]: copy };
        for (const item of this.subscriptions) {
          if (item.user === user && item.key === key) item.callback({ value: this.get(user, key) });
        }
      },
    };
  }
}

function createEnvironment(responder, { dark = false, userData = new FakeUserData(), user = "ada" } = {}) {
  const dom = new JSDOM("<!doctype html><html><body></body></html>", {
    url: `http://homeassistant.local:8123/tilemark-${ENTRY_ID}`,
    runScripts: "outside-only",
    pretendToBeVisual: true,
  });
  const { window } = dom;
  FakeIntersectionObserver.instances = [];
  window.IntersectionObserver = FakeIntersectionObserver;

  const objectUrls = new Map();
  const revoked = [];
  let objectUrlCounter = 0;
  window.URL.createObjectURL = (blob) => {
    objectUrlCounter += 1;
    const url = `blob:tilemark-test-${objectUrlCounter}`;
    objectUrls.set(url, blob);
    return url;
  };
  window.URL.revokeObjectURL = (url) => {
    revoked.push(url);
    objectUrls.delete(url);
  };

  window.eval(MODULE);

  const calls = [];
  const hass = {
    language: "en",
    locale: { language: "en" },
    themes: { darkMode: dark },
    user: { id: user },
    connection: userData.connection(user),
    async fetchWithAuth(url, options = {}) {
      calls.push({ url, options });
      return responder(url, options, calls);
    },
  };
  const setDark = (value) => {
    hass.themes.darkMode = value;
    // Home Assistant gives every panel a fresh hass object when its theme changes.
    for (const element of window.document.querySelectorAll("tilemark-panel")) {
      element.hass = hass;
    }
  };
  return { dom, window, hass, calls, objectUrls, revoked, setDark, userData };
}

function addPanel(env) {
  const element = env.window.document.createElement("tilemark-panel");
  element.panel = { config: { entry_id: ENTRY_ID } };
  element.hass = env.hass;
  env.window.document.body.append(element);
  return element;
}

// A user who had All links open the last time, for tests that are about the links.
function addPanelWithAllLinks(env) {
  const values = env.userData.values;
  const user = env.hass.user.id;
  values[user] = { [`tilemark_groups_${ENTRY_ID}`]: { view: "all", version: 2 }, ...values[user] };
  return addPanel(env);
}

function onStartPage(element) {
  const home = !element.shadowRoot.getElementById("home").hidden;
  assert.equal(element.shadowRoot.getElementById("ptitle").hidden, home);
  if (home) assert.equal(cards(element).length, 0);
  return home;
}

function pressEscape(env, target) {
  target.dispatchEvent(new env.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true, cancelable: true }));
}

async function flush(ms = 25) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

function cards(element) {
  return [...element.shadowRoot.querySelectorAll(".card")];
}

function cardTitles(element) {
  return cards(element).map((card) => card.querySelector(".title bdi").textContent);
}

function sidebarLabels(element) {
  return [...element.shadowRoot.querySelectorAll("#side .gitem .gname")].map((node) => node.textContent);
}

function sidebarItem(element, view) {
  return element.shadowRoot.querySelector(`#side .gitem[data-view="${view}"]`);
}

function clickSidebar(element, view) {
  const button = sidebarItem(element, view);
  assert.ok(button, `sidebar item ${view} exists`);
  button.click();
}

function clickSetting(element, setting, value) {
  const button = element.shadowRoot.querySelector(`#settingsPanel button[data-setting="${setting}"][data-value="${value}"]`);
  assert.ok(button, `setting ${setting}=${value} exists`);
  button.click();
}

function defaultResponder(options = {}) {
  return async (url) => {
    if (url.includes("/api/tilemark/picture/")) {
      return {
        ok: true,
        status: 200,
        blob: async () => new Blob([new Uint8Array([0x52, 0x49, 0x46, 0x46])], { type: "image/webp" }),
      };
    }
    if (url.includes("/api/tilemark/refresh/")) {
      if (options.refreshError) return errorResponse(500);
      return jsonResponse(options.refreshData || snapshot());
    }
    if (url.includes("/api/tilemark/state/")) {
      if (options.stateError) return errorResponse(options.stateError);
      return jsonResponse(options.data || snapshot());
    }
    return errorResponse(404);
  };
}

test("uses TileMark's side-panel layout, both collections, and original card details", async () => {
  const env = createEnvironment(defaultResponder());
  const element = addPanelWithAllLinks(env);
  await flush();

  const page = element.shadowRoot.getElementById("page");
  assert.equal(page.dataset.style, "classic");
  assert.equal(page.dataset.theme, "light");
  assert.equal(page.dataset.layout, "panel");
  assert.equal(page.dataset.size, "m");
  assert.equal(page.dataset.compact, "false");
  assert.equal(page.dataset.wide, "false");

  const stateCall = env.calls.find((call) => call.url.includes("/state/"));
  assert.equal(stateCall.url, `/api/tilemark/state/${ENTRY_ID}`);
  assert.equal(stateCall.options.method, undefined);
  assert.equal(env.calls.some((call) => JSON.stringify(call).includes(SYNC_KEY)), false);

  assert.equal(element.shadowRoot.getElementById("ptitleName").textContent, "All links");
  assert.equal(element.shadowRoot.getElementById("ptitleCount").textContent, "4 links");
  assert.match(element.shadowRoot.getElementById("subtitle").textContent, /Read-only · @Ada/);
  assert.match(element.shadowRoot.getElementById("serverLink").href, /^https:\/\/links\.example\.com\/?$/);
  assert.equal(element.shadowRoot.getElementById("searchWrap").hidden, false);
  assert.equal(element.shadowRoot.getElementById("settingsBtn").hidden, false);
  assert.deepEqual(sidebarLabels(element), [
    "Home", "Recipes", "Work", "Ungrouped", "Broken links", "Favourites", "All links",
  ]);
  assert.equal(sidebarItem(element, "all").getAttribute("aria-current"), "page");
  assert.deepEqual(cardTitles(element), ["Soup", "Docs", "Inbox", "Work stuff"]);

  // The default is the original TileMark side-panel list, not the large grid.
  const soup = cards(element)[0];
  assert.equal(soup.closest(".list") != null, true);
  assert.equal(soup.getAttribute("target"), "_blank");
  assert.equal(soup.getAttribute("rel"), "noopener noreferrer");
  assert.equal(soup.getAttribute("href"), "https://www.example.com/recipe?x=1");
  assert.equal(soup.querySelector(".note").textContent, "Try this");
  assert.equal(soup.querySelector(".title .pin").textContent, "★");
  assert.equal(soup.querySelector(".host").textContent, "example.com");
  assert.equal(soup.querySelector(".tag").textContent, "Home / Recipes");
  assert.equal(cards(element)[2].querySelector(".why").textContent, "Broken");

  const pictureCall = env.calls.find((call) => call.url.includes("/picture/"));
  assert.equal(pictureCall.url, `/api/tilemark/picture/${ENTRY_ID}/10-123-abc.webp`);
  const image = soup.querySelector("img[data-thumb]");
  assert.ok(image.src.startsWith("blob:tilemark-test-"));
  assert.ok(env.objectUrls.has(image.src));

  // The sidebar mirrors TileMark's group list, including its coloured counts.
  clickSidebar(element, "1");
  assert.equal(element.shadowRoot.getElementById("ptitleName").textContent, "Home");
  assert.equal(element.shadowRoot.getElementById("ptitleCount").textContent, "2 links");
  // A parent group now shows its own links, then each subgroup in its own block.
  assert.deepEqual(cardTitles(element), ["Docs", "Soup"]);
  assert.equal(sidebarItem(element, "1").getAttribute("aria-current"), "page");

  clickSidebar(element, "2");
  assert.deepEqual(cardTitles(element), ["Soup"]);
  clickSidebar(element, "3");
  assert.deepEqual(cardTitles(element), ["Work stuff"]);
  clickSidebar(element, "ungrouped");
  assert.deepEqual(cardTitles(element), ["Inbox"]);
  clickSidebar(element, "broken");
  assert.deepEqual(cardTitles(element), ["Inbox"]);
  clickSidebar(element, "favorites");
  assert.deepEqual(cardTitles(element), ["Soup"]);
  clickSidebar(element, "all");
  assert.equal(cards(element).length, 4);

  const search = element.shadowRoot.getElementById("search");
  search.value = "soup";
  search.dispatchEvent(new env.window.Event("input", { bubbles: true }));
  assert.deepEqual(cardTitles(element), ["Soup"]);
  assert.match(element.shadowRoot.getElementById("panelSummary").textContent, /1 result for “soup”/);

  search.value = "no-such-link";
  search.dispatchEvent(new env.window.Event("input", { bubbles: true }));
  assert.equal(element.shadowRoot.getElementById("library").hidden, false);
  assert.equal(element.shadowRoot.getElementById("listGrid").hidden, true);
  assert.match(element.shadowRoot.getElementById("empty").textContent, /No links match your search/);

  // Escape inside the shadow DOM clears the search. Window-level handlers must
  // use composedPath rather than the retargeted event.target.
  search.dispatchEvent(new env.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true }));
  assert.equal(search.value, "");
  assert.equal(element.shadowRoot.getElementById("listGrid").hidden, false);
  assert.equal(cards(element).length, 4);

  // "/" focuses the search field when focus is elsewhere.
  env.window.document.body.focus();
  env.window.dispatchEvent(new env.window.KeyboardEvent("keydown", { key: "/", bubbles: true }));
  assert.equal(element.shadowRoot.activeElement, search);

  element.remove();
});

test("folds subgroups in the sidebar and remembers which parents are open", async () => {
  const env = createEnvironment(defaultResponder());
  const element = addPanelWithAllLinks(env);
  await flush();
  const twist = () => element.shadowRoot.querySelector('#side button[data-subfold="1"]');
  const box = () => element.shadowRoot.querySelector('#side .gsubs[data-subgroups="1"]');

  assert.ok(twist());
  assert.equal(twist().getAttribute("aria-expanded"), "false");
  assert.equal(twist().getAttribute("aria-controls"), box().id);
  assert.equal(box().hidden, true);
  assert.equal(sidebarItem(element, "1").classList.contains("has-subs"), true);

  // Folding a subfolder does not change the selected group.
  twist().focus();
  twist().click();
  assert.equal(box().hidden, false);
  assert.equal(twist().getAttribute("aria-expanded"), "true");
  assert.equal(element.shadowRoot.getElementById("ptitleName").textContent, "All links");
  assert.equal(element.shadowRoot.activeElement.dataset.subfold, "1");
  twist().click();
  assert.equal(box().hidden, true);

  // Opening the parent group opens its subfolders; selecting a subgroup keeps
  // the parent branch visible.
  clickSidebar(element, "1");
  assert.equal(box().hidden, false);
  assert.equal(twist().getAttribute("aria-expanded"), "true");
  clickSidebar(element, "2");
  assert.equal(element.shadowRoot.getElementById("ptitleName").textContent, "Home / Recipes");

  await flush();
  const saved = env.userData.get("ada", `tilemark_groups_${ENTRY_ID}`);
  assert.equal(saved.openSubs.includes("1"), true);

  // The open state is per entry and survives a fresh panel.
  element.remove();
  const reopened = addPanelWithAllLinks(env);
  await flush();
  assert.equal(reopened._openSubs.has("1"), true);
  assert.equal(reopened.shadowRoot.querySelector('#side .gsubs[data-subgroups="1"]').hidden, false);

  // Sections layout fold state is remembered too.
  reopened.shadowRoot.getElementById("settingsBtn").click();
  clickSetting(reopened, "layout", "sections");
  reopened._closeSettings();
  reopened.shadowRoot.querySelector('#sectionsList button[data-section="g1"]').click();
  assert.equal(reopened._collapsedGroups.has("g1"), true);
  reopened.remove();
  const again = addPanelWithAllLinks(env);
  await flush();
  assert.equal(again._collapsedGroups.has("g1"), true);
  assert.equal(
    again.shadowRoot.querySelector('#sectionsList .section[data-section-key="g1"]').classList.contains("collapsed"),
    true,
  );
  again.remove();
});

test("gives each group its own tile size with parent inheritance and remembers it", async () => {
  const env = createEnvironment(defaultResponder());
  const element = addPanelWithAllLinks(env);
  await flush();
  const listFor = (root, key) => root.shadowRoot.querySelector(`#listGrid .list[data-group-list="${key}"]`);
  const sizeButton = (scope, key, value) =>
    scope.querySelector(`button[data-group-size-key="${key}"][data-group-size-value="${value}"]`);

  // All links and special views keep using the page-wide size.
  assert.equal(element.shadowRoot.getElementById("ptitleSize").hidden, true);
  assert.equal(element.shadowRoot.querySelector("#listGrid .list").dataset.size, "m");

  clickSidebar(element, "1");
  assert.equal(element.shadowRoot.getElementById("ptitleSize").hidden, false);
  assert.equal(listFor(element, "1").dataset.size, "m");
  assert.equal(listFor(element, "2").dataset.size, "m");

  // A group's own size is inherited by a subgroup without one of its own.
  let button = sizeButton(element.shadowRoot.getElementById("ptitleSize"), "1", "l");
  assert.ok(button);
  button.focus();
  button.click();
  assert.equal(listFor(element, "1").dataset.size, "l");
  assert.equal(listFor(element, "2").dataset.size, "l");
  assert.equal(element.shadowRoot.activeElement.dataset.groupSizeValue, "l");

  // The subgroup can override its parent independently.
  button = sizeButton(element.shadowRoot.querySelector('#listGrid [data-group-block="2"]'), "2", "s");
  assert.ok(button);
  button.click();
  assert.equal(listFor(element, "1").dataset.size, "l");
  assert.equal(listFor(element, "2").dataset.size, "s");

  await flush();
  assert.deepEqual(env.userData.get("ada", `tilemark_groups_${ENTRY_ID}`).sizes, { 1: "l", 2: "s" });

  element.remove();
  const reopened = addPanelWithAllLinks(env);
  await flush();
  assert.equal(listFor(reopened, "1").dataset.size, "l");
  assert.equal(listFor(reopened, "2").dataset.size, "s");

  // Clicking the active size again removes the subgroup's own size, so it
  // inherits its parent's L again.
  button = sizeButton(
    reopened.shadowRoot.querySelector('#listGrid [data-group-block="2"]'),
    "2",
    "s",
  );
  button.click();
  assert.equal(listFor(reopened, "2").dataset.size, "l");

  // The Sections layout has the same independently sized group grids.
  reopened.shadowRoot.getElementById("settingsBtn").click();
  clickSetting(reopened, "layout", "sections");
  reopened._closeSettings();
  const sectionFor = (key) => reopened.shadowRoot.querySelector(`#sectionsList .section[data-section-key="${key}"]`);
  const gridFor = (key) => sectionFor(key).querySelector(".grid");
  assert.equal(gridFor("g1").dataset.size, "l");
  assert.equal(gridFor("g2").dataset.size, "l");
  button = sizeButton(sectionFor("g2").querySelector(".sec-head-row"), "2", "xs");
  assert.ok(button);
  button.click();
  assert.equal(gridFor("g1").dataset.size, "l");
  assert.equal(gridFor("g2").dataset.size, "xs");
  reopened.remove();
});

test("supports TileMark's Classic and Workshop styles, modes, sections, sizes and compact options", async () => {
  const env = createEnvironment(defaultResponder(), { dark: true });
  const element = addPanel(env);
  await flush();
  const page = element.shadowRoot.getElementById("page");
  assert.equal(page.dataset.theme, "dark");

  // Mode "Auto" follows Home Assistant's dark mode, not browser matchMedia.
  env.setDark(false);
  assert.equal(page.dataset.theme, "light");
  env.setDark(true);
  assert.equal(page.dataset.theme, "dark");

  element.shadowRoot.getElementById("settingsBtn").click();
  const scrim = element.shadowRoot.getElementById("settingsScrim");
  assert.equal(scrim.hidden, false);
  assert.equal(element.shadowRoot.getElementById("settingsBtn").getAttribute("aria-expanded"), "true");
  const autoTheme = element.shadowRoot.querySelector('#settingsPanel button[data-setting="theme"][data-value="system"]');
  assert.equal(autoTheme.textContent, "Auto");
  assert.match(autoTheme.title, /Home Assistant/);

  clickSetting(element, "style", "workshop");
  assert.equal(page.dataset.style, "workshop");
  clickSetting(element, "theme", "light");
  assert.equal(page.dataset.theme, "light");
  clickSetting(element, "theme", "dark");
  assert.equal(page.dataset.theme, "dark");

  clickSetting(element, "layout", "sections");
  assert.equal(page.dataset.layout, "sections");
  assert.equal(element.shadowRoot.getElementById("panelLayout").hidden, true);
  assert.equal(element.shadowRoot.getElementById("sectionsView").hidden, false);
  assert.deepEqual(
    [...element.shadowRoot.querySelectorAll("#sectionsList .sec-name")].map((node) => node.textContent),
    ["Home", "Recipes", "Work", "Ungrouped"],
  );
  assert.deepEqual(cardTitles(element), ["Docs", "Soup", "Work stuff", "Inbox"]);

  // Section headers collapse and expand again, as in the original Sections view.
  const homeSection = () => element.shadowRoot.querySelector('#sectionsList button[data-section="g1"]');
  const homeContainer = () => homeSection().closest(".section");
  assert.equal(homeSection().getAttribute("aria-expanded"), "true");
  assert.equal(homeContainer().querySelectorAll(".card").length, 1);
  homeSection().click();
  assert.equal(homeSection().getAttribute("aria-expanded"), "false");
  assert.equal(homeContainer().classList.contains("collapsed"), true);
  assert.equal(homeContainer().querySelector(".grid"), null);
  homeSection().click();
  assert.equal(homeSection().getAttribute("aria-expanded"), "true");
  assert.equal(homeContainer().querySelectorAll(".card").length, 1);

  clickSetting(element, "size", "xs");
  assert.equal(page.dataset.size, "xs");
  const compact = element.shadowRoot.getElementById("compactToggle");
  compact.checked = true;
  compact.dispatchEvent(new env.window.Event("change", { bubbles: true }));
  assert.equal(page.dataset.compact, "true");
  const wide = element.shadowRoot.getElementById("wideToggle");
  wide.checked = true;
  wide.dispatchEvent(new env.window.Event("change", { bubbles: true }));
  assert.equal(page.dataset.wide, "true");

  await flush();
  const saved = env.userData.get("ada", "tilemark_settings");
  assert.deepEqual(saved, {
    style: "workshop", theme: "dark", layout: "sections", size: "xs", compact: true, wide: true,
  });

  // Escape closes the drawer and focus returns to the settings button.
  env.window.dispatchEvent(new env.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  assert.equal(scrim.hidden, true);
  assert.equal(element.shadowRoot.activeElement, element.shadowRoot.getElementById("settingsBtn"));

  // A freshly created page picks up the saved choices.
  element.remove();
  const reopened = addPanel(env);
  await flush();
  const reopenedPage = reopened.shadowRoot.getElementById("page");
  assert.equal(reopenedPage.dataset.style, "workshop");
  assert.equal(reopenedPage.dataset.theme, "dark");
  assert.equal(reopenedPage.dataset.layout, "sections");
  assert.equal(reopenedPage.dataset.size, "xs");
  assert.equal(reopenedPage.dataset.compact, "true");
  assert.equal(reopenedPage.dataset.wide, "true");
  reopened.remove();
});

test("stale data is marked, a failed refresh keeps cards, and a later refresh replaces them", async () => {
  let mode = "stale";
  const data5 = snapshot({
    links: [...snapshot().links, {
      id: 14, url: "https://example.com/fresh", title: "Fresh", description: "",
      group_id: null, position: 5, pinned: false, note: "", broken: false, thumb: "", thumb_kind: "",
    }],
  });
  const env = createEnvironment(async (url, options) => {
    if (url.includes("/picture/")) return errorResponse(404);
    if (url.includes("/refresh/")) {
      assert.equal(options.method, "POST");
      if (mode === "failed") return errorResponse(500);
      if (mode === "fresh") return jsonResponse(data5);
      return jsonResponse(snapshot());
    }
    return jsonResponse(snapshot({ stale: true }));
  });
  const element = addPanelWithAllLinks(env);
  await flush();

  let banner = element.shadowRoot.getElementById("bannerWrap");
  assert.equal(banner.hidden, false);
  assert.match(banner.textContent, /Showing the last loaded links/);
  assert.equal(cards(element).length, 4);

  mode = "failed";
  const refresh = element.shadowRoot.getElementById("refreshBtn");
  refresh.click();
  await flush();
  banner = element.shadowRoot.getElementById("bannerWrap");
  assert.match(banner.textContent, /Could not refresh/);
  assert.equal(banner.querySelector(".banner").classList.contains("error"), true);
  assert.equal(cards(element).length, 4, "a failed refresh must not erase cached links");
  // Manual Refresh is limited; a second click cannot reach the backend.
  assert.equal(refresh.disabled, true);
  assert.match(refresh.title, /Refresh is available again in/);
  assert.equal(env.calls.filter((call) => call.url.includes("/refresh/")).length, 1);

  // Simulate the cooldown having elapsed, as the page timer would.
  element._refreshCooldownUntil = 0;
  element._updateRefreshButton();
  assert.equal(refresh.disabled, false);
  mode = "fresh";
  refresh.click();
  await flush();
  banner = element.shadowRoot.getElementById("bannerWrap");
  assert.equal(banner.hidden, true);
  assert.equal(cards(element).length, 5);
  assert.equal(cardTitles(element).includes("Fresh"), true);
  assert.equal(element.shadowRoot.getElementById("ptitleCount").textContent, "5 links");

  element.remove();
});

test("an open page picks up changed library data automatically and survives a failed poll", async () => {
  let current = snapshot({ updated_at: 1700000000 });
  let fail = false;
  const env = createEnvironment(async (url) => {
    if (url.includes("/picture/")) {
      return {
        ok: true,
        status: 200,
        blob: async () => new Blob([new Uint8Array([0x52, 0x49, 0x46, 0x46])], { type: "image/webp" }),
      };
    }
    if (url.includes("/state/")) return fail ? errorResponse(503) : jsonResponse(current);
    return errorResponse(404);
  });
  const element = addPanelWithAllLinks(env);
  await flush();
  assert.equal(cards(element).length, 4);
  assert.ok(element._autoTimer, "the 15-second page poll is scheduled");
  assert.equal(env.calls.filter((call) => call.url.includes("/refresh/")).length, 0);

  // An unchanged check must not redraw at all, so scroll position and keyboard
  // focus survive. The backend keeps updated_at fixed for 304 responses.
  element._page.scrollTop = 321;
  const soupCard = cards(element).find((card) => card.dataset.linkId === "10");
  assert.ok(soupCard);
  soupCard.focus();
  assert.equal(element.shadowRoot.activeElement, soupCard);
  let renders = 0;
  const originalRenderLibrary = element._renderLibrary;
  element._renderLibrary = function () {
    renders += 1;
    return originalRenderLibrary.call(this);
  };
  await element._autoUpdate();
  await flush();
  assert.equal(renders, 0);
  assert.equal(element._page.scrollTop, 321);
  assert.equal(element.shadowRoot.activeElement.dataset.linkId, "10");

  // A failed background check must leave the last good page alone.
  fail = true;
  current = snapshot({
    updated_at: 1700000600,
    links: [...snapshot().links, {
      id: 14, url: "https://example.com/fresh", title: "Fresh", description: "",
      group_id: null, position: 5, pinned: false, note: "", broken: false, thumb: "", thumb_kind: "",
    }],
  });
  await element._autoUpdate();
  await flush();
  assert.equal(cards(element).length, 4);
  assert.equal(element.shadowRoot.getElementById("bannerWrap").hidden, true);

  // The next poll gets the new snapshot without any manual Refresh.
  fail = false;
  await element._autoUpdate();
  await flush();
  assert.equal(cards(element).length, 5);
  assert.equal(element.shadowRoot.getElementById("ptitleCount").textContent, "5 links");
  assert.equal(cardTitles(element).includes("Fresh"), true);
  assert.equal(env.calls.filter((call) => call.url.includes("/refresh/")).length, 0);
  assert.ok(env.calls.filter((call) => call.url.includes("/state/")).length >= 3);
  assert.equal(renders, 1);
  assert.equal(element._page.scrollTop, 321);
  assert.equal(element.shadowRoot.activeElement.dataset.linkId, "10");

  element.remove();
  assert.equal(element._autoTimer, null);
});

test("the phone menu button opens Home Assistant's navigation drawer", async () => {
  const env = createEnvironment(defaultResponder());
  const element = addPanel(env);
  await flush();
  const menu = element.shadowRoot.getElementById("menuBtn");
  assert.ok(menu);
  assert.match(menu.getAttribute("aria-label"), /Home Assistant navigation menu/);
  const css = element.shadowRoot.querySelector("style").textContent;
  assert.ok(css.includes(".phone-menu { display: none; }"));
  assert.ok(css.includes('.page[data-menu="true"] .phone-menu { display: inline-flex; }'));
  // Visibility follows Home Assistant's own narrow flag, not a CSS width.
  assert.doesNotMatch(css, /@media \(max-width: 760px\) \{\s+\.phone-menu/);
  const page = element.shadowRoot.getElementById("page");
  assert.equal(page.dataset.menu, "false");
  element.narrow = true;
  assert.equal(page.dataset.menu, "true");
  element.narrow = false;
  assert.equal(page.dataset.menu, "false");
  // "Always hidden" sidebar on a wide screen also needs the button.
  element.hass = { ...env.hass, dockedSidebar: "always_hidden" };
  assert.equal(page.dataset.menu, "true");
  element.hass = { ...env.hass, dockedSidebar: "docked" };
  assert.equal(page.dataset.menu, "false");
  // Kiosk mode intentionally hides Home Assistant's own navigation affordances.
  element.narrow = true;
  element.hass = { ...env.hass, narrow: true, kioskMode: true };
  assert.equal(page.dataset.menu, "false");
  element.hass = { ...env.hass, narrow: false, dockedSidebar: "always_hidden", kioskMode: true };
  assert.equal(page.dataset.menu, "false");
  element.narrow = false;
  element.hass = { ...env.hass, dockedSidebar: "always_hidden", kioskMode: false };
  assert.equal(page.dataset.menu, "true");
  element.hass = { ...env.hass, dockedSidebar: "docked", kioskMode: false };
  assert.equal(page.dataset.menu, "false");

  const events = [];
  env.window.document.addEventListener("hass-toggle-menu", (event) => events.push(event));
  menu.click();
  assert.equal(events.length, 1);
  assert.equal(events[0].bubbles, true);
  assert.equal(events[0].composed, true);
  element.remove();
});

test("a server-side 429 shows the wait and keeps Refresh disabled", async () => {
  const env = createEnvironment(async (url) => {
    if (url.includes("/state/")) return jsonResponse(snapshot());
    if (url.includes("/refresh/")) return errorResponse(429, { "Retry-After": "7" });
    return errorResponse(404);
  });
  const element = addPanel(env);
  await flush();
  const refresh = element.shadowRoot.getElementById("refreshBtn");
  refresh.click();
  await flush();

  const errorBanner = element.shadowRoot.querySelector('#bannerWrap .banner[data-kind="error"]');
  assert.ok(errorBanner);
  assert.match(errorBanner.textContent, /Refresh is limited to once every 30 seconds/);
  assert.match(errorBanner.textContent, /Try again in 7 seconds/);
  assert.equal(refresh.disabled, true);
  assert.match(refresh.title, /Refresh is available again in [67] seconds/);
  assert.equal(env.calls.filter((call) => call.url.includes("/refresh/")).length, 1);

  // A programmatic click while disabled is not sent to Home Assistant.
  refresh.click();
  await flush();
  assert.equal(env.calls.filter((call) => call.url.includes("/refresh/")).length, 1);
  element.remove();
});

test("an old entry without an owner shows a clear reconfigure notice", async () => {
  const env = createEnvironment(defaultResponder({ data: snapshot({ owner_missing: true }) }));
  const element = addPanel(env);
  await flush();
  const notice = element.shadowRoot.querySelector('#bannerWrap .banner[data-kind="owner"]');
  assert.ok(notice);
  assert.match(notice.textContent, /no recorded owner/);
  assert.match(notice.textContent, /Reconfigure/);
  assert.equal(element.shadowRoot.getElementById("bannerWrap").hidden, false);

  const ordinary = createEnvironment(defaultResponder());
  const normal = addPanel(ordinary);
  await flush();
  assert.equal(normal.shadowRoot.querySelector('#bannerWrap .banner[data-kind="owner"]'), null);
  normal.remove();
  element.remove();
});

test("private and initially failing pages show useful states with a working retry", async () => {
  const deniedEnv = createEnvironment(defaultResponder({ stateError: 403 }));
  const denied = addPanel(deniedEnv);
  await flush();
  assert.match(denied.shadowRoot.getElementById("state").textContent, /This page is private/);
  assert.match(denied.shadowRoot.getElementById("state").textContent, /private to the Home Assistant user/);
  assert.equal(denied.shadowRoot.getElementById("library").hidden, true);
  assert.equal(cards(denied).length, 0);
  denied.remove();

  let fail = true;
  const retryEnv = createEnvironment(async (url) => {
    if (url.includes("/state/")) return fail ? errorResponse(500) : jsonResponse(snapshot());
    return errorResponse(404);
  });
  const retry = addPanelWithAllLinks(retryEnv);
  await flush();
  assert.match(retry.shadowRoot.getElementById("state").textContent, /Could not load your TileMark links/);
  fail = false;
  const button = [...retry.shadowRoot.querySelectorAll("#state button")].find((node) => node.textContent === "Try again");
  assert.ok(button);
  button.click();
  await flush();
  assert.equal(retry.shadowRoot.getElementById("state").hidden, true);
  assert.equal(cards(retry).length, 4);
  retry.remove();
});

test("server-controlled strings are text and unsafe links never become clickable URLs", async () => {
  const payload = snapshot({
    links: [{
      id: 50,
      url: "javascript:window.__tilemark_xss=1",
      title: '<img src=x onerror="window.__tilemark_xss=2">',
      description: "<script>window.__tilemark_xss=3</script>",
      note: '<svg onload="window.__tilemark_xss=4"></svg>',
      group_id: null,
      position: 0,
      pinned: false,
      broken: false,
      thumb: "",
      thumb_kind: "",
    }],
  });
  const env = createEnvironment(defaultResponder({ data: payload }));
  const element = addPanelWithAllLinks(env);
  await flush();

  const card = cards(element)[0];
  assert.equal(card.getAttribute("href"), "#");
  assert.equal(card.querySelector(".title bdi").textContent, payload.links[0].title);
  assert.equal(card.querySelector(".note").textContent, payload.links[0].note);
  assert.equal(card.querySelector("img[src='x']"), null);
  assert.equal(card.querySelector("script"), null);
  assert.equal(card.querySelector("svg[onload]"), null);
  assert.equal(env.window.__tilemark_xss, undefined);
  element.remove();
});

test("a page with many links renders a bounded first batch and can show more", async () => {
  const links = Array.from({ length: 121 }, (_, index) => ({
    id: index + 1,
    url: `https://example.com/${index + 1}`,
    title: `Link ${index + 1}`,
    description: "",
    group_id: null,
    position: index + 1,
    pinned: false,
    note: "",
    broken: false,
    thumb: "",
    thumb_kind: "",
  }));
  const env = createEnvironment(defaultResponder({ data: snapshot({ links }) }));
  const element = addPanelWithAllLinks(env);
  await flush();

  assert.equal(cards(element).length, 120);
  assert.equal(element.shadowRoot.getElementById("ptitleCount").textContent, "121 links");
  const more = element.shadowRoot.getElementById("moreBtn");
  assert.equal(more.textContent, "Show 1 more");
  assert.equal(element.shadowRoot.getElementById("moreRow").hidden, false);
  more.click();
  assert.equal(cards(element).length, 121);
  assert.equal(element.shadowRoot.getElementById("moreRow").hidden, true);
  element.remove();
});

test("reattaching the panel preserves loaded pictures without refetching them", async () => {
  const env = createEnvironment(defaultResponder());
  const element = addPanelWithAllLinks(env);
  await flush();
  assert.equal(env.calls.filter((call) => call.url.includes("/picture/")).length, 1);
  const firstImage = cards(element)[0].querySelector("img[data-thumb]");
  const firstUrl = firstImage.src;
  assert.ok(firstUrl.startsWith("blob:tilemark-test-"));

  element.remove();
  env.window.document.body.append(element);
  await flush();

  assert.equal(env.calls.filter((call) => call.url.includes("/picture/")).length, 1);
  const imageAfter = cards(element)[0].querySelector("img[data-thumb]");
  assert.equal(imageAfter.src, firstUrl);
  assert.equal(env.revoked.length, 0);
  element.remove();
});

test("pictures are released a while after the page is left, and come back with it", async () => {
  const env = createEnvironment(defaultResponder());
  const timers = [];
  const setTimeout = env.window.setTimeout.bind(env.window);
  env.window.setTimeout = (run, ms) => (ms === 60_000 ? timers.push(run) : setTimeout(run, ms));
  const element = addPanelWithAllLinks(env);
  await flush();
  const url = cards(element)[0].querySelector("img[data-thumb]").src;

  element.remove();
  assert.equal(env.revoked.length, 0);
  timers.at(-1)();
  assert.deepEqual(env.revoked, [url]);

  env.window.document.body.append(element);
  await flush();
  assert.ok(cards(element)[0].querySelector("img[data-thumb]").src.startsWith("blob:"));
  assert.equal(env.calls.filter((call) => call.url.includes("/picture/")).length, 2);
  element.remove();
});

test("a subgroup shows how many links it has, also when only a part is drawn", async () => {
  const base = snapshot();
  const links = Array.from({ length: 150 }, (_, index) => ({
    ...base.links[1], id: index + 1, url: `https://example.com/${index + 1}`, group_id: 2, position: index + 1,
  }));
  const env = createEnvironment(defaultResponder({ data: snapshot({ links }) }));
  const element = addPanel(env);
  await flush();
  element.shadowRoot.querySelector('[data-view="1"]').click();
  assert.equal(cards(element).length, 120);
  assert.equal(element.shadowRoot.querySelector(".sub-head .n").textContent, "150");
  element.remove();
});

function setLanguage(env, element, language) {
  env.hass.language = language;
  env.hass.locale = { language };
  element.hass = env.hass;
}

function typeSearch(env, element, text) {
  const search = element.shadowRoot.getElementById("search");
  search.value = text;
  search.dispatchEvent(new env.window.Event("input", { bubbles: true }));
}

test("the page follows the Home Assistant language, and other languages show English", async () => {
  const env = createEnvironment(defaultResponder());
  const element = addPanelWithAllLinks(env);
  await flush();
  const byId = (id) => element.shadowRoot.getElementById(id);

  setLanguage(env, element, "nl");
  assert.equal(byId("page").lang, "nl");
  assert.equal(byId("page").dir, "ltr");
  assert.deepEqual(sidebarLabels(element), [
    "Home", "Recipes", "Work", "Zonder groep", "Kapotte links", "Favorieten", "Alle links",
  ]);
  assert.equal(byId("ptitleCount").textContent, "4 links");
  assert.equal(byId("search").placeholder, "Zoek in links, notities en sites");
  assert.equal(byId("subtitle").textContent, "Alleen lezen · @Ada");
  assert.equal(byId("refreshBtn").title, "Vernieuwen vanaf je TileMark-server");
  assert.equal(byId("compactToggle").parentElement.textContent, " Compact");
  assert.match(byId("panelSummary").textContent, /^Bijgewerkt: /);

  // A regional variant uses its language, and one result has its own form.
  setLanguage(env, element, "de-CH");
  typeSearch(env, element, "soup");
  assert.match(byId("panelSummary").textContent, /^1 Ergebnis für „soup“ · /);
  assert.equal(byId("ptitleCount").textContent, "1 Link");

  for (const language of ["it", "constructor"]) {
    setLanguage(env, element, language);
    assert.equal(byId("page").lang, "en");
    assert.match(byId("panelSummary").textContent, /^1 result for “soup” · /);
    assert.equal(byId("search").placeholder, "Search links, notes and sites");
  }
  element.remove();
});

test("Arabic is right to left, with its plural forms and names in their own direction", async () => {
  const env = createEnvironment(defaultResponder());
  const element = addPanelWithAllLinks(env);
  await flush();
  setLanguage(env, element, "ar");
  const byId = (id) => element.shadowRoot.getElementById(id);
  assert.equal(byId("page").dir, "rtl");
  assert.equal(byId("ptitleCount").textContent, "4 روابط");
  clickSidebar(element, "1");
  assert.equal(byId("ptitleCount").textContent, "رابطان");
  assert.equal(byId("subtitle").textContent, "للقراءة فقط · \u2068@Ada\u2069");
  element.remove();
});

test("an error message changes language with the page", async () => {
  const env = createEnvironment(defaultResponder({ stateError: 403 }));
  const element = addPanel(env);
  await flush();
  const state = () => element.shadowRoot.getElementById("state").textContent;
  assert.match(state(), /This page is private/);
  setLanguage(env, element, "fr");
  assert.match(state(), /Cette page est privée/);
  assert.match(state(), /Réessayer/);
  element.remove();
});

test("every text of the page is translated in every language, with the same placeholders", async () => {
  const env = createEnvironment(defaultResponder());
  const element = env.window.document.createElement("tilemark-panel");
  const untranslated = ["TileMark", "XS", "S", "M", "L", "×", "/"];
  const used = new Set(element._staticTexts.map((item) => item.text).filter((text) => !untranslated.includes(text)));
  for (const match of COMPONENT.matchAll(/_t\(\s*"([^"]+)"/g)) used.add(match[1]);
  assert.equal([...COMPONENT.matchAll(/this\._t\(/g)].length, [...COMPONENT.matchAll(/this\._t\(\s*"/g)].length + 2);

  const placeholders = (text) => [...text.matchAll(/\{\w+\}/g)].map((match) => match[0]).sort();
  assert.deepEqual(Object.keys(TRANSLATIONS).sort(), ["ar", "de", "es", "fr", "nl"]);
  for (const [language, texts] of Object.entries(TRANSLATIONS)) {
    assert.deepEqual(Object.keys(texts).sort(), [...used].sort(), language);
    for (const [text, translated] of Object.entries(texts)) {
      const forms = typeof translated === "string" ? { other: translated } : translated;
      assert.ok(forms.other, `${language}: ${text}`);
      for (const [form, value] of Object.entries(forms)) {
        // "one link" and "two links" may leave out the number.
        const expected = placeholders(text).filter(
          (name) => name !== "{n}" || !["one", "two"].includes(form) || value.includes("{n}"),
        );
        assert.deepEqual(placeholders(value), expected, `${language}: ${text} (${form})`);
      }
    }
  }
});

test("returns to the selected group and the search", async () => {
  const env = createEnvironment(defaultResponder());
  const first = addPanel(env);
  await flush();
  clickSidebar(first, "2");
  typeSearch(env, first, "soup");
  first.remove();

  const second = addPanel(env);
  await flush();
  assert.equal(second.shadowRoot.getElementById("ptitleName").textContent, "Home / Recipes");
  assert.equal(second.shadowRoot.getElementById("search").value, "soup");
  assert.deepEqual(cardTitles(second), ["Soup"]);
  assert.equal(sidebarItem(second, "2").getAttribute("aria-current"), "page");
  typeSearch(env, second, "");
  second.remove();

  // The group is kept for this user; the search only until the tab is closed.
  const third = addPanel(env);
  await flush();
  assert.equal(third.shadowRoot.getElementById("search").value, "");
  assert.equal(third.shadowRoot.getElementById("ptitleName").textContent, "Home / Recipes");
  typeSearch(env, third, "soup");
  assert.equal(env.window.localStorage.length, 0);
  assert.equal(JSON.stringify(env.userData.values).includes("soup"), false);

  // Another TileMark page starts with its own group and search.
  third.panel = { config: { entry_id: "another-entry" } };
  await flush();
  assert.equal(third.shadowRoot.getElementById("search").value, "");
  assert.equal(onStartPage(third), true);
  third.panel = { config: { entry_id: ENTRY_ID } };
  await flush();
  assert.equal(third.shadowRoot.getElementById("search").value, "soup");
  third.remove();
});

test("a deleted group or an emptied list comes back as the start page", async () => {
  const options = {};
  const env = createEnvironment(defaultResponder(options));
  for (const view of ["3", "broken"]) {
    options.data = snapshot();
    const before = addPanel(env);
    await flush();
    clickSidebar(before, view);
    before.remove();

    const data = snapshot();
    options.data = {
      ...data,
      groups: data.groups.filter((group) => group.id !== 3),
      links: data.links.filter((link) => link.group_id !== 3 && !link.broken),
    };
    const after = addPanel(env);
    await flush();
    assert.equal(onStartPage(after), true, view);
    after.remove();
  }
});

test("settings and view follow the user to another device, and are separate for another user", async () => {
  const userData = new FakeUserData();
  const phone = createEnvironment(defaultResponder(), { userData });
  const onPhone = addPanel(phone);
  await flush();
  clickSetting(onPhone, "style", "workshop");
  clickSetting(onPhone, "size", "xs");
  onPhone._setGroupSize("1", "l");
  clickSidebar(onPhone, "2");
  await flush();

  const computer = createEnvironment(defaultResponder(), { userData });
  const onComputer = addPanel(computer);
  await flush();
  const page = onComputer.shadowRoot.getElementById("page");
  assert.equal(page.dataset.style, "workshop");
  assert.equal(page.dataset.size, "xs");
  assert.deepEqual({ ...onComputer._groupSizes }, { 1: "l" });
  assert.equal(onComputer.shadowRoot.getElementById("ptitleName").textContent, "Home / Recipes");

  // Open on both: settings follow at once, the group you are looking at stays.
  clickSetting(onPhone, "layout", "sections");
  clickSetting(onPhone, "layout", "panel");
  clickSetting(onPhone, "theme", "dark");
  clickSidebar(onPhone, "3");
  onPhone._setGroupSize("3", "s");
  await flush();
  assert.equal(page.dataset.theme, "dark");
  assert.deepEqual({ ...onComputer._groupSizes }, { 1: "l", 3: "s" });
  assert.equal(onComputer.shadowRoot.getElementById("ptitleName").textContent, "Home / Recipes");

  // Leaving the page and coming back shows the last group.
  onComputer.remove();
  assert.equal([...userData.subscriptions].length, 2);
  computer.window.document.body.append(onComputer);
  await flush();
  assert.equal(onComputer.shadowRoot.getElementById("ptitleName").textContent, "Work");
  typeSearch(computer, onComputer, "work");
  onComputer.remove();

  // Another user on that same browser tab starts with their own defaults.
  computer.hass.user = { id: "bob" };
  computer.hass.connection = userData.connection("bob");
  const forBob = addPanel(computer);
  await flush();
  const bobPage = forBob.shadowRoot.getElementById("page");
  assert.equal(bobPage.dataset.style, "classic");
  assert.equal(bobPage.dataset.size, "m");
  assert.equal(onStartPage(forBob), true);
  assert.equal(forBob.shadowRoot.getElementById("search").value, "");
  clickSetting(forBob, "size", "s");
  await flush();
  assert.equal(userData.get("ada", "tilemark_settings").size, "xs");
  assert.equal(userData.get("bob", "tilemark_settings").size, "s");
  forBob.remove();
  onPhone.remove();
});

test("only opening the page saves nothing", async () => {
  const env = createEnvironment(defaultResponder());
  const element = addPanel(env);
  await flush();
  assert.deepEqual(env.userData.saves, []);
  element.remove();
});

test("quick changes do not jump back while they are being saved", async () => {
  const env = createEnvironment(defaultResponder());
  const element = addPanel(env);
  await flush();
  env.userData.delay = 30;
  const page = element.shadowRoot.getElementById("page");
  const seen = [];
  clickSetting(element, "size", "s");
  await flush(20);
  clickSetting(element, "size", "l");
  for (let i = 0; i < 12; i += 1) {
    seen.push(page.dataset.size);
    await flush(10);
  }
  assert.deepEqual([...new Set(seen)], ["l"]);
  assert.equal(env.userData.get("ada", "tilemark_settings").size, "l");
  element.remove();
});

test("what an older version kept in the browser moves to the user once", async () => {
  const env = createEnvironment(defaultResponder());
  const groupsKey = `tilemark.groupState.v1.${ENTRY_ID}`;
  const storeOld = () => {
    env.window.localStorage.setItem("tilemark.viewerPrefs.v1", JSON.stringify({ style: "workshop", size: "s" }));
    env.window.localStorage.setItem(groupsKey, JSON.stringify({ sizes: { 1: "l" }, view: "3" }));
  };
  storeOld();
  const element = addPanel(env);
  await flush(60);
  assert.equal(element.shadowRoot.getElementById("page").dataset.style, "workshop");
  assert.equal(element.shadowRoot.getElementById("ptitleName").textContent, "Work");
  assert.equal(env.userData.get("ada", "tilemark_settings").size, "s");
  assert.deepEqual(env.userData.get("ada", `tilemark_groups_${ENTRY_ID}`).sizes, { 1: "l" });
  assert.equal(env.window.localStorage.length, 0);
  clickSetting(element, "style", "classic");
  clickSidebar(element, "all");
  await flush();
  element.remove();

  // A device with older settings does not replace what the user already has.
  storeOld();
  const again = addPanel(env);
  await flush();
  assert.equal(again.shadowRoot.getElementById("page").dataset.style, "classic");
  assert.equal(again.shadowRoot.getElementById("ptitleName").textContent, "All links");
  again.remove();
});

test("the page waits for the user's settings, and works without them", async () => {
  const slow = createEnvironment(defaultResponder());
  slow.userData.values.ada = { tilemark_settings: { style: "workshop" } };
  slow.userData.delay = 80;
  const waiting = addPanelWithAllLinks(slow);
  await flush();
  const page = waiting.shadowRoot.getElementById("page");
  assert.equal(page.dataset.waiting, "true");
  assert.equal(cards(waiting).length, 0);
  await flush(120);
  assert.equal(page.dataset.waiting, "false");
  assert.equal(page.dataset.style, "workshop");
  assert.equal(cards(waiting).length, 4);
  waiting.remove();

  const broken = createEnvironment(defaultResponder());
  broken.userData.values.ada = { tilemark_settings: { style: "workshop" } };
  broken.userData.offline = true;
  const element = addPanel(broken);
  await flush();
  assert.equal(element.shadowRoot.getElementById("page").dataset.waiting, "false");
  assert.equal(onStartPage(element), true);
  // A change works on the page, but never replaces settings it could not read.
  broken.userData.offline = false;
  clickSetting(element, "size", "l");
  await flush();
  assert.equal(element.shadowRoot.getElementById("page").dataset.size, "l");
  assert.deepEqual(broken.userData.saves, []);
  element.remove();
});

test("the dashboard card opens the page at its own group, once", async () => {
  const env = createEnvironment(defaultResponder());
  const first = addPanel(env);
  await flush();
  clickSidebar(first, "3");
  typeSearch(env, first, "quarterly");
  first.remove();

  env.window.history.pushState(null, "", `/tilemark-${ENTRY_ID}?view=2`);
  const second = addPanel(env);
  await flush();
  assert.equal(second.shadowRoot.getElementById("ptitleName").textContent, "Home / Recipes");
  assert.equal(second.shadowRoot.getElementById("search").value, "");
  assert.equal(env.window.location.search, "");
  // The same page, taken out by Home Assistant and put back.
  second.remove();
  env.window.history.pushState(null, "", `/tilemark-${ENTRY_ID}?view=favorites`);
  env.window.document.body.append(second);
  await flush();
  assert.equal(second.shadowRoot.getElementById("ptitleName").textContent, "Favourites");
  second.remove();

  // It is now the place to come back to. An unknown group changes nothing.
  env.window.history.pushState(null, "", `/tilemark-${ENTRY_ID}?view=999`);
  const third = addPanel(env);
  await flush();
  assert.equal(third.shadowRoot.getElementById("ptitleName").textContent, "Favourites");
  third.remove();
});

test("a group from the dashboard stays open when the saved group comes late", async () => {
  const userData = new FakeUserData();
  const env = createEnvironment(defaultResponder(), { userData });
  const first = addPanel(env);
  await flush();
  clickSidebar(first, "3");
  await flush();
  first.remove();
  userData.delay = 2150;
  env.window.history.pushState(null, "", `/tilemark-${ENTRY_ID}?view=2`);
  const second = addPanel(env);
  await flush(2080);
  assert.equal(second.shadowRoot.getElementById("ptitleName").textContent, "Home / Recipes");
  userData.delay = 0;
  await flush(200);
  assert.equal(second.shadowRoot.getElementById("ptitleName").textContent, "Home / Recipes");
  await flush();
  assert.equal(userData.get("ada", `tilemark_groups_${ENTRY_ID}`).view, "2");
  second.remove();
});

test("starts on the logo, and clicking the open group again closes it", async () => {
  const env = createEnvironment(defaultResponder());
  const element = addPanel(env);
  await flush();
  assert.equal(onStartPage(element), true);
  assert.ok(element.shadowRoot.querySelector("#home svg.wm"));
  assert.equal(element.shadowRoot.getElementById("searchWrap").hidden, false);
  assert.equal(element.shadowRoot.getElementById("homeHint").textContent, "Choose a group, or press / to search.");
  assert.match(element.shadowRoot.getElementById("homeStats").textContent, /^4 links · 2 groups · 1 favourite · Updated /);
  assert.equal(element.shadowRoot.querySelector("#side .gitem.on"), null);

  for (const view of ["1", "2", "ungrouped", "favorites", "all"]) {
    clickSidebar(element, view);
    assert.equal(onStartPage(element), false, view);
    assert.ok(cards(element).length, view);
    clickSidebar(element, view);
    assert.equal(onStartPage(element), true, view);
  }

  // Sections has no start page.
  clickSetting(element, "layout", "sections");
  assert.equal(cards(element).length, 4);
  clickSetting(element, "layout", "panel");
  assert.equal(onStartPage(element), true);
  element.remove();
});

test("a search on the start page looks in all links", async () => {
  const env = createEnvironment(defaultResponder());
  const element = addPanel(env);
  await flush();
  typeSearch(env, element, "soup");
  assert.equal(onStartPage(element), false);
  assert.equal(element.shadowRoot.getElementById("ptitleName").textContent, "Search results");
  assert.deepEqual(cardTitles(element), ["Soup"]);
  typeSearch(env, element, "no-such-link");
  assert.equal(element.shadowRoot.getElementById("empty").hidden, false);
  typeSearch(env, element, "");
  assert.equal(onStartPage(element), true);
  assert.equal(element.shadowRoot.getElementById("empty").hidden, true);
  element.remove();
});

test("comes back closed or open, as the user left it", async () => {
  const env = createEnvironment(defaultResponder());
  const reopen = async (element) => {
    await flush();
    element.remove();
    const next = addPanel(env);
    await flush();
    return next;
  };
  let element = addPanel(env);
  await flush();
  clickSidebar(element, "3");
  element = await reopen(element);
  assert.equal(element.shadowRoot.getElementById("ptitleName").textContent, "Work");
  clickSidebar(element, "3");
  element = await reopen(element);
  assert.equal(onStartPage(element), true);
  clickSidebar(element, "all");
  element = await reopen(element);
  assert.equal(cards(element).length, 4);
  element.remove();
});

test("All links saved before 0.9.0 was only the default, so the start page opens", async () => {
  const env = createEnvironment(defaultResponder());
  env.userData.values.ada = { [`tilemark_groups_${ENTRY_ID}`]: { sizes: { 1: "l" }, view: "all" } };
  const element = addPanel(env);
  await flush();
  assert.equal(onStartPage(element), true);
  assert.deepEqual({ ...element._groupSizes }, { 1: "l" });
  element.remove();
});

test("Escape clears the search, then closes the open group, but not from elsewhere", async () => {
  const env = createEnvironment(defaultResponder());
  const element = addPanel(env);
  await flush();
  clickSidebar(element, "1");
  typeSearch(env, element, "soup");
  const page = element.shadowRoot.getElementById("page");

  const dialog = env.window.document.createElement("div");
  env.window.document.body.append(dialog);
  pressEscape(env, dialog);
  assert.equal(element.shadowRoot.getElementById("search").value, "soup");

  pressEscape(env, page);
  assert.equal(element.shadowRoot.getElementById("search").value, "");
  assert.equal(element.shadowRoot.getElementById("ptitleName").textContent, "Home");
  pressEscape(env, dialog);
  assert.equal(onStartPage(element), false);
  pressEscape(env, page);
  assert.equal(onStartPage(element), true);
  element.remove();
});

test("an empty library says so on the start page", async () => {
  const env = createEnvironment(defaultResponder({ data: snapshot({ groups: [], links: [] }) }));
  const element = addPanel(env);
  await flush();
  assert.equal(onStartPage(element), true);
  assert.match(element.shadowRoot.getElementById("homeHint").textContent, /^No links yet/);
  element.remove();
});
