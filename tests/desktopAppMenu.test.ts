import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

// The desktop menu gives Cmd/Ctrl+R to the page (F-413): View > Reload is a plain command, Force Reload keeps its
// key, and the other menus are the same items as before. Expected values are written out by hand.
const require = createRequire(import.meta.url);
const { appMenu, textMenuItems } = require('../desktop/appMenu.cjs');

type Template = Array<Record<string, unknown>>;
const build = (template: Template) => ({ items: template });

assert.equal(appMenu(null, build), null, 'no menu: nothing to set');

const app = { role: 'appMenu', label: 'God’s Eye' };
const edit = { role: 'editMenu', label: 'Edit' };
const view = { role: 'viewmenu', label: 'View' };
const windows = { role: 'windowMenu', label: 'Window' };
const rebuilt = appMenu({ items: [app, edit, view, windows] }, build) as { items: Template };
assert.equal(rebuilt.items.length, 4);
assert.ok(rebuilt.items[0] === app && rebuilt.items[1] === edit && rebuilt.items[3] === windows, 'other menus are the same items');

const viewMenu = rebuilt.items[2] as { label: string; role?: string; submenu: Template };
assert.equal(viewMenu.label, 'View');
assert.equal(viewMenu.role, undefined, 'the View role would bring back its own Reload key');
assert.deepEqual(viewMenu.submenu.map((item) => item.role ?? item.label ?? item.type),
  ['Reload', 'forceReload', 'toggleDevTools', 'separator', 'resetZoom', 'zoomIn', 'zoomOut', 'separator', 'togglefullscreen']);
const reload = viewMenu.submenu[0];
assert.equal(reload.accelerator, undefined, 'Reload has no key');
assert.equal(reload.role, undefined, 'and no role, whose default key is Cmd/Ctrl+R');
assert.equal(viewMenu.submenu.filter((item) => 'accelerator' in item).length, 0, 'no item sets a key of its own');

let reloads = 0;
(reload.click as (item: unknown, focused: unknown) => void)(null, { webContents: { reload: () => { reloads += 1; } } });
(reload.click as (item: unknown, focused: unknown) => void)(null, undefined);
assert.equal(reloads, 1, 'Reload reloads the focused window, and does nothing when no window is open');

// File: a second session in its own window, with a key; without a way to open one the menu stays as it was.
let opened = 0;
const withFile = appMenu({ items: [app, { role: 'filemenu', label: 'File' }] }, build, () => { opened += 1; }) as { items: Template };
const file = withFile.items[1] as { label: string; submenu: Template };
assert.equal(file.label, 'File'); assert.deepEqual(file.submenu.map((item) => item.label ?? item.type ?? 'the default'), ['New Session Window', 'separator', 'the default']);
assert.equal(file.submenu[0].accelerator, 'Shift+CommandOrControl+N'); (file.submenu[0].click as () => void)(); assert.equal(opened, 1);
const noView = appMenu({ items: [app, edit] }, build) as { items: Template };
assert.ok(noView.items[0] === app && noView.items[1] === edit && noView.items.length === 2, 'a menu without View is kept as it is');

// A right-click in text: spelling words, then cut, copy, paste and select all. Selected page text can only be copied.
const names = (items: Template | null) => items && items.map((item) => item.role ?? item.label ?? item.type);
const replaced: string[] = [], contents = { replaceMisspelling: (word: string) => replaced.push(word) };
const field = textMenuItems({ isEditable: true, selectionText: '', misspelledWord: 'recieve', dictionarySuggestions: ['receive', 'relieve'], editFlags: { canCut: false, canCopy: false, canPaste: true } }, contents) as Template;
assert.deepEqual(names(field), ['receive', 'relieve', 'separator', 'cut', 'copy', 'paste', 'separator', 'selectAll']);
assert.deepEqual([field[3].enabled, field[4].enabled, field[5].enabled], [false, false, true]);
(field[0].click as () => void)(); assert.deepEqual(replaced, ['receive']);
assert.deepEqual(names(textMenuItems({ isEditable: false, selectionText: 'A sentence', editFlags: { canCopy: true } }, contents)), ['copy']);
assert.equal(textMenuItems({ isEditable: false, selectionText: ' ', editFlags: {} }, contents), null, 'no menu where there is nothing to do');

// Windows and Linux: the menu row is hidden until Alt, and a Linux account browser is told where the display is.
const main = (await import('node:fs')).readFileSync('desktop/main.cjs', 'utf8');
assert.match(main, /process\.platform === 'darwin' \? \{ titleBarStyle[^\n]*: \{ autoHideMenuBar: true \}/);
for (const key of ['ProgramFiles', 'ProgramFiles(x86)', 'DISPLAY', 'WAYLAND_DISPLAY', 'XAUTHORITY', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS']) assert.ok(main.includes(`"${key}",`), key);

console.log('desktop app menu: Reload has no key, Force Reload and the other menus are kept, and text has a right-click menu');
