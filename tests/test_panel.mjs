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
const ENTRY_ID = "entry-123";
const SYNC_KEY = "tmsync_must-not-appear-in-browser";

function snapshot(overrides = {}) {
  return {
    username: "Ada",
    server_url: "https://links.example.com",
    updated_at: Math.floor(Date.now() / 1000),
    stale: false,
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

function errorResponse(status) {
  return { ok: false, status, json: async () => ({}) };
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

function createEnvironment(responder) {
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

  window.eval(COMPONENT);

  const calls = [];
  const hass = {
    language: "en",
    locale: { language: "en" },
    async fetchWithAuth(url, options = {}) {
      calls.push({ url, options });
      return responder(url, options, calls);
    },
  };
  return { dom, window, hass, calls, objectUrls, revoked };
}

function addPanel(env) {
  const element = env.window.document.createElement("tilemark-panel");
  element.panel = { config: { entry_id: ENTRY_ID } };
  element.hass = env.hass;
  env.window.document.body.append(element);
  return element;
}

async function flush(ms = 25) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

function cards(element) {
  return [...element.shadowRoot.querySelectorAll(".card")];
}

function cardTitles(element) {
  return cards(element).map((card) => card.querySelector(".title").textContent);
}

function chips(element) {
  return [...element.shadowRoot.querySelectorAll(".chip")];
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

test("loads a page, filters groups and search, opens links and proxies thumbnails", async () => {
  const env = createEnvironment(defaultResponder());
  const element = addPanel(env);
  await flush();

  const stateCall = env.calls.find((call) => call.url.includes("/state/"));
  assert.equal(stateCall.url, `/api/tilemark/state/${ENTRY_ID}`);
  assert.equal(stateCall.options.method, undefined);
  assert.equal(env.calls.some((call) => JSON.stringify(call).includes(SYNC_KEY)), false);

  const summary = element.shadowRoot.getElementById("summary");
  assert.match(summary.textContent, /4 links/);
  assert.match(element.shadowRoot.getElementById("subtitle").textContent, /Read-only view · @Ada/);
  assert.match(element.shadowRoot.getElementById("serverLink").href, /^https:\/\/links\.example\.com\/?$/);
  assert.equal(element.shadowRoot.getElementById("tools").hidden, false);
  assert.deepEqual(cardTitles(element), ["Soup", "Docs", "Inbox", "Work stuff"]);

  const soup = cards(element)[0];
  assert.equal(soup.getAttribute("target"), "_blank");
  assert.equal(soup.getAttribute("rel"), "noopener noreferrer");
  assert.equal(soup.getAttribute("href"), "https://www.example.com/recipe?x=1");
  assert.equal(soup.querySelector(".excerpt").textContent, "Try this");
  assert.equal(soup.querySelector(".excerpt").classList.contains("note"), true);
  assert.equal(soup.querySelector(".host").textContent, "example.com");
  assert.equal(soup.querySelector(".group-pill").textContent, "Home / Recipes");
  assert.equal(soup.querySelector(".badge.pin").textContent, "★ Pinned");
  assert.equal(cards(element)[2].querySelector(".badge.broken").textContent, "Broken");

  const pictureCall = env.calls.find((call) => call.url.includes("/picture/"));
  assert.equal(pictureCall.url, `/api/tilemark/picture/${ENTRY_ID}/10-123-abc.webp`);
  const image = soup.querySelector("img[data-thumb]");
  assert.ok(image.src.startsWith("blob:tilemark-test-"));
  assert.ok(env.objectUrls.has(image.src));

  assert.deepEqual(chips(element).map((chip) => chip.textContent), ["All links", "Home", "Home / Recipes", "Work", "Unsorted"]);

  chips(element).find((chip) => chip.textContent === "Home").click();
  assert.match(element.shadowRoot.getElementById("summary").textContent, /Home · 2 links/);
  assert.deepEqual(cardTitles(element), ["Soup", "Docs"]);

  chips(element).find((chip) => chip.textContent === "Home / Recipes").click();
  assert.deepEqual(cardTitles(element), ["Soup"]);
  assert.match(element.shadowRoot.getElementById("summary").textContent, /Home \/ Recipes · 1 link/);

  chips(element).find((chip) => chip.textContent === "Unsorted").click();
  assert.deepEqual(cardTitles(element), ["Inbox"]);

  chips(element).find((chip) => chip.textContent === "All links").click();
  const search = element.shadowRoot.getElementById("search");
  search.value = "soup";
  search.dispatchEvent(new env.window.Event("input", { bubbles: true }));
  assert.deepEqual(cardTitles(element), ["Soup"]);
  assert.match(element.shadowRoot.getElementById("summary").textContent, /1 result for “soup”/);

  search.value = "no-such-link";
  search.dispatchEvent(new env.window.Event("input", { bubbles: true }));
  assert.equal(element.shadowRoot.getElementById("library").hidden, false);
  assert.equal(element.shadowRoot.getElementById("grid").hidden, true);
  assert.match(element.shadowRoot.getElementById("empty").textContent, /No links match your search/);

  // Escape inside the shadow DOM clears the search. Window-level handlers must
  // use composedPath rather than the retargeted event.target.
  search.dispatchEvent(new env.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true }));
  assert.equal(search.value, "");
  assert.equal(element.shadowRoot.getElementById("grid").hidden, false);
  assert.equal(cards(element).length, 4);

  // "/" focuses the search field when focus is elsewhere.
  env.window.document.body.focus();
  env.window.dispatchEvent(new env.window.KeyboardEvent("keydown", { key: "/", bubbles: true }));
  assert.equal(element.shadowRoot.activeElement, search);

  element.remove();
});

test("stale data is marked, a failed refresh keeps cards, and a later refresh replaces them", async () => {
  const { window } = new JSDOM("<!doctype html>");
  void window;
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
  const element = addPanel(env);
  await flush();

  let banner = element.shadowRoot.getElementById("bannerWrap");
  assert.equal(banner.hidden, false);
  assert.match(banner.textContent, /Showing the last loaded links/);
  assert.equal(cards(element).length, 4);

  mode = "failed";
  element.shadowRoot.getElementById("refreshBtn").click();
  await flush();
  banner = element.shadowRoot.getElementById("bannerWrap");
  assert.match(banner.textContent, /Could not refresh/);
  assert.equal(banner.querySelector(".banner").classList.contains("error"), true);
  assert.equal(cards(element).length, 4, "a failed refresh must not erase cached links");

  mode = "fresh";
  element.shadowRoot.getElementById("refreshBtn").click();
  await flush();
  banner = element.shadowRoot.getElementById("bannerWrap");
  assert.equal(banner.hidden, true);
  assert.equal(cards(element).length, 5);
  assert.equal(cardTitles(element).includes("Fresh"), true);
  assert.match(element.shadowRoot.getElementById("summary").textContent, /5 links/);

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
  const retry = addPanel(retryEnv);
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
  const element = addPanel(env);
  await flush();

  const card = cards(element)[0];
  assert.equal(card.getAttribute("href"), "#");
  assert.equal(card.querySelector(".title").textContent, payload.links[0].title);
  assert.equal(card.querySelector(".excerpt").textContent, payload.links[0].note);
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
  const element = addPanel(env);
  await flush();

  assert.equal(cards(element).length, 120);
  assert.match(element.shadowRoot.getElementById("summary").textContent, /121 links/);
  assert.match(element.shadowRoot.getElementById("summary").textContent, /Showing 120 of 121/);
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
  const element = addPanel(env);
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
