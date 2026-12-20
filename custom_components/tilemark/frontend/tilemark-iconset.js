// TileMark icon set for the Home Assistant frontend.
//
// Registers the "tilemark" prefix, so "tilemark:logo" works anywhere Home
// Assistant accepts an icon name: the sidebar, dashboards and entities. The
// icon is a single 24x24 path that follows the theme colour like mdi icons.
// It is a public static file with no configuration or credentials.
const TILEMARK_ICONS = {
  logo: {
    path: "M4 2h5a2 2 0 0 1 2 2v5a2 2 0 0 1 -2 2h-5a2 2 0 0 1 -2 -2v-5a2 2 0 0 1 2 -2zM15 2h5a2 2 0 0 1 2 2v5a2 2 0 0 1 -2 2h-5a2 2 0 0 1 -2 -2v-5a2 2 0 0 1 2 -2zM4 13h5a2 2 0 0 1 2 2v5a2 2 0 0 1 -2 2h-5a2 2 0 0 1 -2 -2v-5a2 2 0 0 1 2 -2zM15 13h5a2 2 0 0 1 2 2v5a2 2 0 0 1 -2 2h-5a2 2 0 0 1 -2 -2v-5a2 2 0 0 1 2 -2zM15.5 14.25V20.75L17.5 18.75L19.5 20.75V14.25Z",
    keywords: ["tilemark", "bookmark", "links", "tiles"],
  },
};

window.customIcons = window.customIcons || {};
window.customIcons.tilemark = {
  getIcon: async (iconName) => {
    const icon = Object.prototype.hasOwnProperty.call(TILEMARK_ICONS, iconName)
      ? TILEMARK_ICONS[iconName]
      : null;
    return icon ? { path: icon.path } : undefined;
  },
  getIconList: async () =>
    Object.entries(TILEMARK_ICONS).map(([name, icon]) => ({
      name,
      keywords: icon.keywords,
    })),
};

// Home Assistant loads this script asynchronously, next to the app. If the
// sidebar draws first, its <ha-icon icon="tilemark:logo"> finds no icon set,
// falls back to a legacy icon element that does not exist and stays blank;
// it does not look again once the set is registered. Find such icons and make
// them load again. The search is cheap and stops after a few seconds.
const TILEMARK_ICON_PREFIX = "tilemark:";
const TILEMARK_RETRY_DELAYS_MS = [0, 250, 1000, 2500, 5000];

function tilemarkFindIcons(root, found) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
  for (let node = walker.currentNode; node; node = walker.nextNode()) {
    if (
      node.localName === "ha-icon" &&
      typeof node.icon === "string" &&
      node.icon.startsWith(TILEMARK_ICON_PREFIX)
    ) {
      found.push(node);
    }
    if (node.shadowRoot) tilemarkFindIcons(node.shadowRoot, found);
  }
  return found;
}

function tilemarkReloadIcons() {
  if (!document.body) return;
  for (const icon of tilemarkFindIcons(document.body, [])) {
    // A drawn custom icon has an <ha-svg-icon> with a path. Leave those alone.
    const svg = icon.shadowRoot && icon.shadowRoot.querySelector("ha-svg-icon");
    if (svg && svg.path) continue;
    const name = icon.icon;
    icon._legacy = false;
    icon.icon = undefined;
    Promise.resolve(icon.updateComplete).then(() => {
      icon.icon = name;
    });
  }
}

for (const delay of TILEMARK_RETRY_DELAYS_MS) {
  window.setTimeout(tilemarkReloadIcons, delay);
}

