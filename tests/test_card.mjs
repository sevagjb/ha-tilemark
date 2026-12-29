import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

const FRONTEND = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "custom_components", "tilemark", "frontend");
const COMPONENT = fs.readFileSync(path.join(FRONTEND, "tilemark-card.js"), "utf8");
const LANG_DIR = path.join(FRONTEND, "card-lang");
const TRANSLATIONS = Object.fromEntries(
  fs.readdirSync(LANG_DIR).map((file) => [path.parse(file).name, JSON.parse(fs.readFileSync(path.join(LANG_DIR, file), "utf8"))]),
);
const MODULE = `const TILEMARK_TRANSLATIONS = ${JSON.stringify(TRANSLATIONS)};\n${COMPONENT}`;
const flush = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms));

function link(id, overrides = {}) {
  return { id, url: `https://www.site${id}.example/x`, title: `Link ${id}`, group_id: 1, broken: false, thumb: "", thumb_kind: "icon", color: "#3aa35b", ...overrides };
}

function answer(count = 3, overrides = {}) {
  return {
    group: null, total: count, stale: false, synced_at: null,
    links: Array.from({ length: count }, (_, i) => link(i + 1)), ...overrides,
  };
}

const GROUPS = [
  { id: 3, parent_id: 1, name: "Storage", position: 2 },
  { id: 2, parent_id: 1, name: "Network", position: 1 },
  { id: 4, parent_id: null, name: "Reading", position: 2 },
  { id: 1, parent_id: null, name: "Home lab", position: 1 },
];

function environment(respond = () => answer(), { language = "en", entries = ["one"] } = {}) {
  const { window } = new JSDOM("<!doctype html><body></body>", {
    url: "http://homeassistant.local:8123/lovelace/0", runScripts: "outside-only", pretendToBeVisual: true,
  });
  const revoked = [];
  let made = 0;
  window.URL.createObjectURL = () => `blob:test-${(made += 1)}`;
  window.URL.revokeObjectURL = (url) => revoked.push(url);
  window.eval(MODULE);
  const calls = [];
  const hass = {
    language,
    locale: { language },
    panels: {
      lovelace: { url_path: "lovelace", config: {} },
      ...Object.fromEntries(entries.map((id) => [`tilemark-${id}`, { url_path: `tilemark-${id}`, title: `Library ${id}`, config: { entry_id: id } }])),
    },
    async fetchWithAuth(url) {
      calls.push(url);
      if (url.includes("/picture/")) return { ok: true, status: 200, blob: async () => ({}) };
      const result = await respond(new URL(url, window.location.origin));
      if (result instanceof Error) throw result;
      if (typeof result === "number") return { ok: false, status: result, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => structuredClone(result) };
    },
  };
  return { window, hass, calls, revoked };
}

async function addCard(env, config = {}) {
  const card = env.window.document.createElement("tilemark-card");
  card.setConfig({ type: "custom:tilemark-card", ...config });
  card.hass = env.hass;
  env.window.document.body.append(card);
  await flush();
  return card;
}

const all = (card, selector) => [...card.shadowRoot.querySelectorAll(selector)];
const text = (card, selector) => all(card, selector).map((node) => node.textContent);

test("shows the favourites as icons, and asks only for what it shows", async () => {
  const env = environment(() => answer(12, { links: Array.from({ length: 8 }, (_, i) => link(i + 1)) }));
  const card = await addCard(env);
  assert.deepEqual(env.calls, ["/api/tilemark/card/one?limit=8"]);
  assert.deepEqual(text(card, ".head .name"), ["Favourites"]);
  assert.deepEqual(text(card, ".head .count"), ["12"]);
  assert.equal(all(card, ".icons .link").length, 7);
  assert.deepEqual(text(card, ".more .name"), ["5 more"]);
  const first = all(card, ".icons .link")[0];
  assert.equal(first.href, "https://www.site1.example/x");
  assert.equal(first.target, "_blank");
  assert.equal(first.rel, "noopener noreferrer");
  card.remove();
});

test("shows the last link instead of a tile that says 1 more", async () => {
  const env = environment(() => answer(8));
  const card = await addCard(env);
  assert.equal(all(card, ".icons .link").length, 8);
  assert.equal(all(card, ".more").length, 0);
  card.remove();
});

test("shows a group as a list, with the address and broken links", async () => {
  const links = [link(1), link(2, { broken: true }), link(3, { title: "" })];
  const env = environment(() => answer(9, { links, group: { id: 1, name: "Home lab", color: "#3aa35b" } }));
  const card = await addCard(env, { show: "group", group: 1, look: "list", limit: 3, subgroups: false });
  assert.deepEqual(env.calls, ["/api/tilemark/card/one?limit=4&group=1&subgroups=0"]);
  assert.deepEqual(text(card, ".head .name"), ["Home lab"]);
  assert.deepEqual(text(card, ".link .name"), ["Link 1", "Link 2", "site3.example"]);
  assert.deepEqual(text(card, ".link .host"), ["site1.example", "Broken", "site3.example"]);
  assert.deepEqual(text(card, ".all"), ["Show 6 more"]);
  card.remove();
});

test("fetches pictures through Home Assistant and releases those that are gone", async () => {
  let links = [link(1, { thumb: "1-1-a.webp", thumb_kind: "image" }), link(2, { thumb: "2-1-a.png" })];
  const env = environment(() => answer(2, { links }));
  const card = await addCard(env, { look: "pictures" });
  assert.deepEqual(env.calls.slice(1), ["/api/tilemark/picture/one/1-1-a.webp", "/api/tilemark/picture/one/2-1-a.png"]);
  assert.deepEqual(all(card, "img").map((img) => img.src), ["blob:test-1", "blob:test-2"]);
  assert.deepEqual(all(card, ".art").map((art) => art.className), ["art image", "art icon"]);
  links = [links[1]];
  await card._load();
  await flush();
  assert.deepEqual(env.revoked, ["blob:test-1"]);
  assert.equal(all(card, "img")[0].src, "blob:test-2");
  assert.equal(env.calls.filter((url) => url.includes("/picture/")).length, 2);
  card.remove();
});

test("opens the same links on the TileMark page", async () => {
  const env = environment(() => answer(1, { group: { id: 4, name: "Reading", color: "" } }));
  const card = await addCard(env, { show: "group", group: 4 });
  let moved = 0;
  env.window.addEventListener("location-changed", () => { moved += 1; });
  const head = all(card, ".head")[0];
  head.dispatchEvent(new env.window.MouseEvent("click", { bubbles: true, cancelable: true }));
  assert.equal(moved, 1);
  assert.equal(env.window.location.pathname + env.window.location.search, "/tilemark-one?view=4");
  // Ctrl+click opens a tab, as on every link.
  const event = new env.window.MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true });
  env.window.document.addEventListener("click", (e) => { assert.equal(e.defaultPrevented, false); e.preventDefault(); }, { once: true });
  head.dispatchEvent(event);
  assert.equal(moved, 1);
  card.remove();
});

test("says why there is nothing to show", async () => {
  const cases = [
    [() => 403, {}, "This library is private"],
    [() => 404, {}, "TileMark is not ready"],
    [() => new Error("offline"), {}, "TileMark is not ready"],
    [() => answer(0), {}, "No favourites yet"],
    [() => answer(0), { show: "group", group: 9 }, "This group no longer exists"],
    [() => answer(0, { group: { id: 1, name: "Home lab", color: "" } }), { show: "group", group: 1 }, "No links in this group"],
    [() => answer(), { show: "group" }, "Choose a group"],
  ];
  for (const [respond, config, expected] of cases) {
    const env = environment(respond);
    const card = await addCard(env, config);
    assert.deepEqual(text(card, ".message strong"), [expected]);
    assert.equal(all(card, ".link").length, 0);
    card.remove();
  }
  const env = environment(undefined, { entries: [] });
  const card = await addCard(env);
  assert.deepEqual(text(card, ".message strong"), ["Add TileMark first"]);
  assert.equal(env.calls.length, 0);
  card.remove();
});

test("keeps the links during a restart, but not when they became private", async () => {
  let result = answer(2);
  const env = environment(() => result);
  const card = await addCard(env);
  result = 404;
  await card._load();
  assert.equal(all(card, ".link").length, 2);
  result = answer(2, { stale: true, synced_at: Date.now() / 1000 });
  await card._load();
  assert.match(text(card, ".note")[0], /^TileMark can't be reached\. Links from \d/);
  result = 403;
  await card._load();
  assert.equal(all(card, ".link").length, 0);
  assert.deepEqual(text(card, ".message strong"), ["This library is private"]);
  result = answer(2);
  await card._load();
  assert.equal(all(card, ".link").length, 2);
  card.remove();
});

test("ignores the answer for an earlier choice", async () => {
  const waiting = [];
  const env = environment((url) => new Promise((resolve) => waiting.push([url.searchParams.get("group"), resolve])));
  const card = await addCard(env, { show: "group", group: 1 });
  card.setConfig({ show: "group", group: 4 });
  await flush();
  assert.deepEqual(waiting.map(([group]) => group), ["1", "4"]);
  waiting[1][1](answer(1, { group: { id: 4, name: "Reading", color: "" } }));
  await flush();
  waiting[0][1](answer(3, { group: { id: 1, name: "Home lab", color: "" } }));
  await flush();
  assert.deepEqual(text(card, ".head .name"), ["Reading"]);
  assert.equal(all(card, ".link").length, 1);
  card.remove();
});

test("never makes markup or an unsafe link of what the server sent", async () => {
  const links = [link(1, { title: "<img src=x onerror=alert(1)>", url: "javascript:alert(1)" })];
  const env = environment(() => answer(1, { links, group: { id: 1, name: "<b>x</b>", color: "" } }));
  const card = await addCard(env, { show: "group", group: 1, look: "list" });
  assert.equal(all(card, ".link img, .head b").length, 0);
  assert.equal(all(card, ".link")[0].hasAttribute("href"), false);
  card.remove();
});

test("rejects a mistake in YAML and limits the number of links", async () => {
  const env = environment();
  const card = env.window.document.createElement("tilemark-card");
  assert.throws(() => card.setConfig({ look: "tiles" }), /look must be one of/);
  assert.throws(() => card.setConfig({ show: "all" }), /show must be one of/);
  card.setConfig({ limit: 5000 });
  assert.equal(card._config.limit, 50);
});

test("follows the language, also from right to left", async () => {
  const env = environment(() => answer(0), { language: "ar" });
  const card = await addCard(env);
  assert.equal(all(card, ".wrap")[0].dir, "rtl");
  assert.deepEqual(text(card, ".message strong"), [TRANSLATIONS.ar["No favourites yet"]]);
  card.hass = { ...env.hass, language: "nl-BE" };
  assert.equal(all(card, ".wrap")[0].dir, "ltr");
  assert.deepEqual(text(card, ".message strong"), ["Nog geen favorieten"]);
  card.remove();
});

test("offers itself in the card picker with a working start", async () => {
  const env = environment(undefined, { entries: ["one", "two"] });
  const [entry] = env.window.customCards;
  assert.equal(entry.type, "tilemark-card");
  assert.equal(entry.description, "Your favourites or one group of links");
  env.window.document.documentElement.lang = "nl";
  assert.equal(entry.description, "Je favorieten of één groep links");
  const Card = env.window.customElements.get("tilemark-card");
  assert.deepEqual({ ...Card.getStubConfig(env.hass) }, { library: "one", show: "favourites", look: "icons" });
  const hass = { ...env.hass, entities: { "sensor.a": { platform: "tilemark" }, "sensor.b": { platform: "sun" } } };
  assert.equal(entry.getEntitySuggestion(hass, "sensor.a").config.type, "custom:tilemark-card");
  assert.equal(entry.getEntitySuggestion(hass, "sensor.b"), null);
});

async function addEditor(env, config) {
  const editor = env.window.document.createElement("tilemark-card-editor");
  editor.setConfig({ type: "custom:tilemark-card", ...config });
  editor.hass = env.hass;
  env.window.document.body.append(editor);
  await flush();
  const form = editor.querySelector("ha-form");
  const changes = [];
  editor.addEventListener("config-changed", (event) => changes.push(JSON.parse(JSON.stringify(event.detail.config))));
  const change = (value) => form.dispatchEvent(
    new env.window.CustomEvent("value-changed", { detail: { value: { ...form.data, ...value } } }),
  );
  return { form, change, changes, fields: () => [...form.schema.map((field) => field.name)] };
}

test("the settings show only what fits the choice, and save only that", async () => {
  const env = environment(() => answer(0, { groups: GROUPS }));
  const { form, change, changes, fields } = await addEditor(env, {});
  assert.deepEqual(fields(), ["show", "look", "title", "limit"]);
  change({ show: "group" });
  assert.deepEqual(fields(), ["show", "group", "look", "title", "limit"]);
  assert.deepEqual(
    [...form.schema[1].selector.select.options].map((option) => option.label),
    ["Home lab", "Home lab / Network", "Home lab / Storage", "Reading"],
  );
  change({ group: "1" });
  assert.deepEqual(fields(), ["show", "group", "subgroups", "look", "title", "limit"]);
  change({ subgroups: false, limit: 3, look: "list" });
  assert.deepEqual(changes.at(-1), { type: "custom:tilemark-card", show: "group", group: 1, subgroups: false, look: "list", limit: 3 });
  change({ show: "favourites", limit: undefined });
  assert.deepEqual(changes.at(-1), { type: "custom:tilemark-card", show: "favourites", look: "list" });
});

test("the settings offer a library when there are several", async () => {
  const env = environment(() => answer(0, { groups: GROUPS }), { entries: ["one", "two"] });
  const { change, changes, fields } = await addEditor(env, { library: "one", show: "group", group: 1 });
  assert.equal(fields()[0], "library");
  change({ library: "two" });
  await flush();
  assert.deepEqual(changes.at(-1), { type: "custom:tilemark-card", library: "two", show: "group", look: "icons" });
  assert.ok(env.calls.at(-1).startsWith("/api/tilemark/card/two?"));
});

test("every text of the card is translated in every language, with the same placeholders", () => {
  const used = new Set([...COMPONENT.matchAll(/(?:_t\(|translate\([^"]*?, )\s*"([^"]+)"/g)].map((match) => match[1]));
  const placeholders = (value) => [...value.matchAll(/\{\w+\}/g)].map((match) => match[0]).sort();
  assert.deepEqual(Object.keys(TRANSLATIONS).sort(), ["ar", "de", "es", "fr", "nl"]);
  for (const [language, texts] of Object.entries(TRANSLATIONS)) {
    assert.deepEqual(Object.keys(texts).sort(), [...used].sort(), language);
    for (const [key, value] of Object.entries(texts)) assert.deepEqual(placeholders(value), placeholders(key), `${language}: ${key}`);
  }
});
