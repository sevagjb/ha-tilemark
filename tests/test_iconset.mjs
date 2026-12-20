import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ICONSET = fs.readFileSync(
  path.join(HERE, "..", "custom_components", "tilemark", "frontend", "tilemark-iconset.js"),
  "utf8",
);

// A small stand-in for Home Assistant's <ha-icon>: like the real one, it
// looks up the icon set once per icon change and, when the set is missing,
// marks itself legacy and draws nothing.
const FAKE_HA_ICON = `
  class FakeHaIcon extends HTMLElement {
    constructor() { super(); this.attachShadow({ mode: "open" }); this._legacy = false; this.loads = 0; }
    get icon() { return this._icon; }
    set icon(value) { this._icon = value; this.updateComplete = this._load(); }
    async _load() {
      this.loads += 1;
      this.shadowRoot.replaceChildren();
      if (!this._icon) return;
      const [prefix, name] = this._icon.split(":");
      const set = (window.customIcons || {})[prefix];
      if (!set) { this._legacy = true; return; }
      const result = await set.getIcon(name);
      if (this._legacy) return;
      const svg = document.createElement("ha-svg-icon");
      svg.path = result && result.path;
      this.shadowRoot.append(svg);
    }
  }
  customElements.define("ha-icon", FakeHaIcon);
`;

function sidebarWithIcon(dom, icon) {
  const { document } = dom.window;
  const app = document.createElement("div");
  const shadow = app.attachShadow({ mode: "open" });
  const item = document.createElement("ha-icon");
  shadow.append(item);
  document.body.append(app);
  item.icon = icon;
  return item;
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("the icon set provides tilemark:logo as one path", async () => {
  const dom = new JSDOM("<!doctype html><body></body>", { runScripts: "outside-only" });
  dom.window.eval(ICONSET);
  const set = dom.window.customIcons.tilemark;
  const logo = await set.getIcon("logo");
  assert.match(logo.path, /^M[0-9 .MhvazHVAZL-]+$/);
  assert.equal(await set.getIcon("missing"), undefined);
  assert.equal(JSON.stringify((await set.getIconList()).map((icon) => icon.name)), JSON.stringify(["logo"]));
});

test("a sidebar icon drawn before the icon set loads is drawn again", async () => {
  const dom = new JSDOM("<!doctype html><body></body>", { runScripts: "outside-only" });
  dom.window.eval(FAKE_HA_ICON);
  const item = sidebarWithIcon(dom, "tilemark:logo");
  await item.updateComplete;
  assert.equal(item._legacy, true);
  assert.equal(item.shadowRoot.querySelector("ha-svg-icon"), null);

  dom.window.eval(ICONSET);
  await wait(40);
  await item.updateComplete;

  assert.equal(item.icon, "tilemark:logo");
  assert.equal(item._legacy, false);
  const svg = item.shadowRoot.querySelector("ha-svg-icon");
  assert.ok(svg && svg.path.startsWith("M"));
  const loads = item.loads;

  // A later pass leaves an icon that is already drawn alone.
  await wait(300);
  assert.equal(item.loads, loads);
});

test("icons from other sets are left alone", async () => {
  const dom = new JSDOM("<!doctype html><body></body>", { runScripts: "outside-only" });
  dom.window.eval(FAKE_HA_ICON);
  const other = sidebarWithIcon(dom, "other:thing");
  await other.updateComplete;
  const loads = other.loads;
  dom.window.eval(ICONSET);
  await wait(40);
  assert.equal(other.loads, loads);
});
