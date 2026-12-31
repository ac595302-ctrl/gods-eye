"use strict";
// The application menu: Electron's default menu with one change. View > Reload has no key of its own, because
// Cmd/Ctrl+R belongs to the page (the Sheet fills right with it, as the office suites do), and Electron does not
// promise that a page which takes the key stops the menu from also reloading the window. Force Reload keeps
// Shift+Cmd/Ctrl+R, so a reload is still one key away (F-413). File starts with New Session Window. The right-click menu of
// text is here too.

/** The View menu in the default order, with Reload as a plain command. */
function viewItems() {
  return [
    { label: "Reload", click: (_item, focused) => focused?.webContents?.reload() },
    { role: "forceReload" },
    { role: "toggleDevTools" },
    { type: "separator" },
    { role: "resetZoom" },
    { role: "zoomIn" },
    { role: "zoomOut" },
    { type: "separator" },
    { role: "togglefullscreen" },
  ];
}

/** The File menu: a second session in its own window, then what the default menu has. */
const fileItems = (openSession) => [
  { label: "New Session Window", accelerator: "Shift+CommandOrControl+N", click: () => openSession() },
  { type: "separator" },
  { role: process.platform === "darwin" ? "close" : "quit" },
];

/** Rebuilds the menu with that View menu, and that File menu when `openSession` is given; every other menu is kept as it
 * is. Returns null when there is no menu. */
function appMenu(menu, buildFromTemplate, openSession) {
  if (!menu) return null;
  const items = menu.items.map((item) => {
    const role = String(item.role || "").toLowerCase();
    if (role === "viewmenu") return { label: item.label || "View", submenu: viewItems() };
    return role === "filemenu" && openSession ? { label: item.label || "File", submenu: fileItems(openSession) } : item;
  });
  return buildFromTemplate(items);
}

/** The right-click menu of text: spelling words first, then the usual edit commands. Null where there is nothing to do.
 * Electron shows no such menu by itself, and it asks only when the page has no menu of its own there. */
function textMenuItems(params, contents) {
  const can = params.editFlags || {}, spelling = params.isEditable && params.misspelledWord ? params.dictionarySuggestions || [] : [];
  if (!params.isEditable && !String(params.selectionText || "").trim()) return null;
  return [
    ...spelling.slice(0, 5).map((word) => ({ label: word, click: () => contents.replaceMisspelling(word) })),
    ...(spelling.length ? [{ type: "separator" }] : []),
    ...(params.isEditable ? [{ role: "cut", enabled: can.canCut !== false }] : []),
    { role: "copy", enabled: can.canCopy !== false },
    ...(params.isEditable ? [{ role: "paste", enabled: can.canPaste !== false }, { type: "separator" }, { role: "selectAll" }] : []),
  ];
}

module.exports = { appMenu, viewItems, textMenuItems };
