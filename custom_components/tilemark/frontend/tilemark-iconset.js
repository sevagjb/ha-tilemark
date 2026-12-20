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
