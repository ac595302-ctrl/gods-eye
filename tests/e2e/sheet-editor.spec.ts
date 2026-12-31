import { expect, test, type Page } from '@playwright/test';
import fs from 'node:fs';
import { emptySheetDocument } from '../../src/platform/sheets/shared/sheetDocument';
import { saveXlsxFile } from '../../src/platform/sheets/server/sheetFiles';

// A Sheet in Report Studio (F-407 C1c), on the isolated fixture server with synthetic data: a blank sheet, typing and
// moving as in both office suites, a formula computed by the engine, the function list, formats, copy and paste,
// Save to Memory, the tab coming back after a reload (from this device and Memory), a download as .xlsx and that file
// opened again in its own tab. Model and research routes are answered by fixtures; nothing reaches a provider.
const shots = process.env.SHEET_SHOTS_DIR;
// Captures finish CSS transitions first, so a control is drawn in its settled state (not part-way through a colour change).
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png`, animations: 'disabled' }); };

test.beforeEach(async ({ page }) => {
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (!['localhost', '127.0.0.1'].includes(url.hostname)) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    if (url.pathname.endsWith('/research/engines')) return route.fulfill({ json: { engines: [{ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture', efforts: ['low'] }] }], scope: { gmail: { granted: false, labelIds: [] }, x: { granted: false } } } });
    if (url.pathname.includes('/research/preferences/')) return route.fulfill({ json: { text: '', enabled: false } });
    if (url.pathname.endsWith('/research/conversations')) return route.fulfill({ json: { projects: [], conversations: [] } });
    if (url.pathname.includes('/research/')) return route.fulfill({ status: 503, json: { error: 'No research in the sheet fixture' } });
    return route.continue();
  });
});

// The fixture server is shared with the other specs: the live datasets and the alert rule made here are removed after
// each test (tests run one at a time, so a name made here is this file's).
const madeDatasets = ['Port calls (synthetic)', 'Port calls use (synthetic)'];
const ruleName = 'Synthetic port calls drop';
test.afterEach(async ({ request }) => {
  const alerts = await request.get('/api/alerts').then(response => response.json()).catch(() => null) as { datasetRules?: Array<{ id: string; name: string }> } | null;
  for (const rule of alerts?.datasetRules?.filter(item => item.name === ruleName) ?? []) await request.delete(`/api/alerts/dataset-rules/${rule.id}`).catch(() => undefined);
  const list = await request.get('/api/datasets').then(response => response.json()).catch(() => null) as { datasets?: Array<{ id: string; name: string; status: string }> } | null;
  for (const dataset of list?.datasets?.filter(item => madeDatasets.includes(item.name) && item.status !== 'withdrawn') ?? []) await request.delete(`/api/datasets/${dataset.id}`).catch(() => undefined);
});

const grid = (page: Page) => page.locator('.studio-tab-panel:not([hidden]) .ge-sheet-field');
const nameBox = (page: Page) => page.locator('.studio-tab-panel:not([hidden])').getByLabel('Name box: the selected cell, or a cell or name to go to');
// Report Studio's Tabs control (owner, 11 Dec 2026): the item in front is named on the control; the menu lists every open item.
const tabsControl = (page: Page) => page.getByRole('button', { name: /^Tabs:/ });
const frontTab = (page: Page, title: string) => expect(tabsControl(page)).toHaveAccessibleName(new RegExp('^Tabs: ' + title.replace(/[()]/g, '\\$&') + '[.,]'), { timeout: 20_000 });
const openTabs = async (page: Page, title: string | RegExp) => {
  if (await tabsControl(page).getAttribute('aria-expanded') !== 'true') await tabsControl(page).click();
  return page.locator('.studio-tabs-open').filter({ has: page.locator('strong', { hasText: typeof title === 'string' ? new RegExp('^' + title.replace(/[()]/g, '\\$&') + '$') : title }) });
};
const bar = (page: Page) => page.locator('.studio-tab-panel:not([hidden])').getByLabel('Formula bar: the content of the selected cell');
const status = (page: Page) => page.locator('.studio-tab-panel:not([hidden]) .ge-sheet-status');
const goTo = async (page: Page, address: string) => { await nameBox(page).click(); await nameBox(page).fill(address); await nameBox(page).press('Enter'); };

test('a blank sheet: typing, a formula, the function list, formats, copy and paste, Memory, reload, xlsx out and in', async ({ page, context }, info) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard/report-studio');
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: /Blank sheet/ }).click();
  await expect(page.getByRole('toolbar', { name: 'Formatting' })).toBeVisible();
  await expect(grid(page)).toBeFocused();
  await expect(nameBox(page)).toHaveValue('A1');
  // An idle sheet does no work: no render loop rewriting the remembered tabs.
  await page.evaluate(() => {
    const counts = ((window as unknown as { __storageWrites: Record<string, number> }).__storageWrites = {});
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key: string, value: string) { counts[key] = (counts[key] ?? 0) + 1; return setItem.call(this, key, value); };
  });
  await page.waitForTimeout(1500);
  const idleWrites = await page.evaluate(() => (window as unknown as { __storageWrites: Record<string, number> }).__storageWrites);
  expect(Object.values(idleWrites).reduce((sum, count) => sum + count, 0), JSON.stringify(idleWrites)).toBeLessThanOrEqual(2);

  // Typing starts writing; Enter writes and moves down; Tab moves right and Enter returns to the column it started in.
  await page.keyboard.type('Port'); await page.keyboard.press('Tab');
  await page.keyboard.type('Calls'); await page.keyboard.press('Enter');
  await expect(nameBox(page)).toHaveValue('A2');
  for (const [port, calls] of [['DEHAM', '12'], ['NLRTM', '30'], ['SGSIN', '1,290.55']]) {
    await page.keyboard.type(port); await page.keyboard.press('Tab'); await page.keyboard.type(calls); await page.keyboard.press('Enter');
  }
  await page.keyboard.type('Total'); await page.keyboard.press('Tab');
  await page.keyboard.type('=SUM(B2:B4'); await page.keyboard.press('Enter');
  await goTo(page, 'B5');
  await expect(bar(page)).toHaveValue('=SUM(B2:B4)');
  // The engine's result, read through the status line of a selection.
  await goTo(page, 'B2:B5');
  await expect(status(page)).toContainText('Sum 2,665.1');
  await expect(status(page)).toContainText('Count 4');

  // The function list while writing a formula: Tab takes the chosen function.
  await goTo(page, 'C2');
  await page.keyboard.type('=AV');
  const list = page.getByRole('listbox', { name: 'Functions' });
  await expect(list).toBeVisible();
  await expect(list.getByRole('option').first()).toHaveText('AVERAGE');
  await shot(page, '02-function-list');
  await page.keyboard.press('Tab');
  await expect(bar(page)).toHaveValue('=AVERAGE(');
  // Pointing at cells with the arrows, then Shift+arrows for an area.
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Shift+ArrowDown'); await page.keyboard.press('Shift+ArrowDown');
  await expect(bar(page)).toHaveValue('=AVERAGE(B2:B4');
  await page.keyboard.press('Enter');
  await goTo(page, 'C2');
  await expect(bar(page)).toHaveValue('=AVERAGE(B2:B4)');

  // Bold through the keyboard, shown on the tool row.
  await goTo(page, 'A1:B1');
  await page.keyboard.press('ControlOrMeta+B');
  await expect(page.getByRole('button', { name: 'Bold', exact: true })).toHaveAttribute('aria-pressed', 'true');

  // Copy and paste inside the sheet keeps formulas (moved like both suites move them).
  await goTo(page, 'A5:B5');
  await page.keyboard.press('ControlOrMeta+C');
  await goTo(page, 'D7');
  await page.keyboard.press('ControlOrMeta+V');
  await goTo(page, 'E7');
  await expect(bar(page)).toHaveValue('=SUM(E4:E6)');
  await page.keyboard.press('ControlOrMeta+Z');
  await expect(bar(page)).toHaveValue('');

  // Rename, then Save to Memory.
  await page.getByRole('menuitem', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Rename…' }).click();
  await page.getByLabel('Sheet title').fill('Port calls (synthetic)');
  await page.getByLabel('Sheet title').press('Enter');
  await frontTab(page, 'Port calls (synthetic)');
  await page.keyboard.press('ControlOrMeta+S');
  await expect(page.locator('.studio-tab-panel:not([hidden]) .ge-sheet-save')).toContainText(/Saved to Memory|Sent to Memory/, { timeout: 20_000 });
  await goTo(page, 'B5');
  await shot(page, '01-sheet-saved');

  // The menus: File with its Download submenu.
  await page.getByRole('menuitem', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Download' }).hover();
  // In the viewport and not clipped by the menu beside it (visible alone does not see clipping).
  await expect(page.getByRole('menuitem', { name: 'Excel workbook (.xlsx)' })).toBeInViewport({ ratio: 1 });
  await shot(page, '03-file-download-menu');
  const downloading = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'Excel workbook (.xlsx)' }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe('Port calls (synthetic).xlsx');
  const saved = info.outputPath('port-calls.xlsx');
  await download.saveAs(saved);
  expect(fs.readFileSync(saved).subarray(0, 2).toString()).toBe('PK');

  // Help: the keys, and what works like both suites with the measured score. Esc closes and the grid has the keys again.
  await page.getByRole('menuitem', { name: 'Help', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Keyboard shortcuts' }).click();
  const keysPanel = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(keysPanel).toBeVisible();
  await expect(keysPanel.getByRole('button', { name: 'Close keyboard shortcuts' })).toBeFocused();
  await shot(page, '07-help-keys');
  await page.keyboard.press('Escape');
  await expect(keysPanel).toHaveCount(0);
  await expect(grid(page)).toBeFocused();
  await page.getByRole('menuitem', { name: 'Help', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Works like Excel and Google Sheets' }).click();
  const parityPanel = page.getByRole('dialog', { name: 'Works like Excel and Google Sheets' });
  await expect(parityPanel).toContainText(/Functions: \d+ of \d+ Excel · \d+ of \d+ Google Sheets/);
  await expect(parityPanel).toContainText(/Daily features: \d+ of \d+ work/);
  await shot(page, '08-help-parity');
  await parityPanel.getByRole('button', { name: 'Close works like excel and google sheets' }).click();
  await expect(parityPanel).toHaveCount(0);

  // After a reload the tab comes back with its content.
  await page.reload();
  await frontTab(page, 'Port calls (synthetic)');
  await expect(page.getByRole('toolbar', { name: 'Formatting' })).toBeVisible({ timeout: 20_000 });
  await goTo(page, 'B5');
  await expect(bar(page)).toHaveValue('=SUM(B2:B4)');
  await expect(page.locator('.studio-tab-panel:not([hidden]) .ge-sheet-save')).toContainText(/Saved to Memory|Sent to Memory/);

  // The library lists it; the downloaded file opens in its own tab with its formula.
  await page.getByRole('button', { name: 'Reports', exact: true }).click();
  await expect(page.locator('.studio-library').getByRole('button', { name: /Port calls \(synthetic\)/ })).toBeVisible();
  // The drawer opens over the grid: its surface is opaque, so the cells under it do not show through.
  const drawer = await page.getByRole('complementary', { name: 'Report library' }).evaluate(node => {
    const style = getComputedStyle(node);
    // The menu material is a gradient: its lowest layer decides whether anything shows through.
    const image = style.backgroundImage, lowest = image === 'none' ? style.backgroundColor : image.slice(image.lastIndexOf('-gradient('));
    const alphas = [...lowest.matchAll(/rgba?\(([^)]*)\)/g)].map(match => Number(match[1].split(',')[3] ?? 1));
    return { alpha: Math.min(...alphas), opacity: style.opacity, position: style.position };
  });
  expect(drawer, JSON.stringify(drawer)).toMatchObject({ opacity: '1', position: 'absolute' });
  expect(drawer.alpha, JSON.stringify(drawer)).toBeGreaterThanOrEqual(0.95);
  await shot(page, '04-library');
  await page.getByRole('button', { name: 'Close report library' }).click();
  await page.getByLabel('Open a spreadsheet file').setInputFiles(saved);
  await frontTab(page, 'Port calls (synthetic)');
  await expect(await openTabs(page, 'Port calls (synthetic)')).toHaveCount(2, { timeout: 20_000 });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('toolbar', { name: 'Formatting' })).toBeVisible();
  await goTo(page, 'B5');
  await expect(bar(page)).toHaveValue('=SUM(B2:B4)');
  await goTo(page, 'B2:B5');
  await expect(status(page)).toContainText('Sum 2,665.1');
  // The file carries the sheet's document ID: the new tab names the sheet it came from and leads back to it.
  const panel = page.locator('.studio-tab-panel:not([hidden])');
  await expect(panel.getByRole('status').filter({ hasText: 'This file was downloaded from the sheet “Port calls (synthetic)”' })).toBeVisible();
  await shot(page, '06-returning-file');

  // A narrow window: the menus, tools and formula bar stay whole and reachable.
  await page.setViewportSize({ width: 820, height: 640 });
  await expect(page.getByRole('button', { name: 'Sum', exact: true })).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('menuitem', { name: 'View', exact: true })).toBeInViewport({ ratio: 1 });
  // The sidebar folds to its rail with a short fade; capture the rail at rest, not mid-fade.
  await expect.poll(() => page.locator('span', { hasText: /^GOD'S EYE$/ }).first().evaluate(node => getComputedStyle(node).opacity)).toBe('0');
  await page.evaluate(() => Promise.all(document.getAnimations()
    .filter(animation => Number.isFinite(Number(animation.effect?.getComputedTiming().endTime)))
    .map(animation => animation.finished.catch(() => undefined))));
  await shot(page, '05-narrow');
  await panel.getByRole('button', { name: 'Open that sheet' }).click();
  const same = await openTabs(page, 'Port calls (synthetic)');
  await expect(same).toHaveCount(2);
  await expect(same.first()).toHaveAttribute('aria-current', 'true');
  await page.keyboard.press('Escape');

  expect(errors).toEqual([]);
});

test('rows, columns and cells: the fill handle, fill down, the right-click menus, hide and show, the insert keys', async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard/report-studio');
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: /Blank sheet/ }).click();
  await expect(grid(page)).toBeFocused();
  const panel = page.locator('.studio-tab-panel:not([hidden])');
  const value = async (address: string) => { await goTo(page, address); return bar(page).inputValue(); };
  /** The screen box of a cell: the keyboard field sits over the active cell. */
  const cellBox = async (address: string) => { await goTo(page, address); return (await grid(page).boundingBox())!; };

  await page.keyboard.type('Week'); await page.keyboard.press('Tab'); await page.keyboard.type('Calls'); await page.keyboard.press('Tab');
  await page.keyboard.type('Double'); await page.keyboard.press('Enter');
  await page.keyboard.type('Week 1'); await page.keyboard.press('Tab'); await page.keyboard.type('10'); await page.keyboard.press('Tab');
  await page.keyboard.type('=B2*2'); await page.keyboard.press('Enter');
  await page.keyboard.type('Week 2'); await page.keyboard.press('Tab'); await page.keyboard.type('20'); await page.keyboard.press('Enter');

  // The fill handle: drag the square on the corner of A2:B3 down three rows; the dashed outline shows where it fills.
  const corner = await cellBox('B3');
  await goTo(page, 'A2:B3');
  const x = corner.x + corner.width - 1, y = corner.y + corner.height - 1;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + corner.height * 3, { steps: 6 });
  await shot(page, '09-fill-drag');
  await page.mouse.up();
  await expect(nameBox(page)).toHaveValue('A2:B6');
  expect([await value('A4'), await value('A6'), await value('B4'), await value('B6')]).toEqual(['Week 3', 'Week 5', '30', '50']);

  // Fill down copies the formula, moving it.
  await goTo(page, 'C2:C6');
  await page.keyboard.press('ControlOrMeta+D');
  expect(await value('C6')).toBe('=B6*2');
  await goTo(page, 'C2:C6');
  await expect(status(page)).toContainText('Sum 300');

  // Right-click a row header: its menu inserts a row above; the cells and formulas below move down.
  const grid3 = await cellBox('A3');
  const gridBox = (await panel.locator('.ge-sheet-grid').boundingBox())!;
  await page.mouse.click(gridBox.x + 10, grid3.y + grid3.height / 2, { button: 'right' });
  const rowMenu = page.getByRole('menu', { name: 'Row actions' });
  await expect(rowMenu).toBeVisible();
  await expect(rowMenu.getByRole('menuitem', { name: 'Cut' })).toBeFocused();
  await shot(page, '10-row-menu');
  await rowMenu.getByRole('menuitem', { name: 'Insert 1 row above' }).click();
  await expect(rowMenu).toHaveCount(0);
  await expect(grid(page)).toBeFocused();
  expect([await value('A3'), await value('A4'), await value('C4'), await value('C7')]).toEqual(['', 'Week 2', '=B4*2', '=B7*2']);

  // Hide column B from its header menu; column C takes its place. Show it again from C's menu.
  const b1 = await cellBox('B1');
  const c1 = await cellBox('C1');
  await page.mouse.click(b1.x + b1.width / 2, gridBox.y + 10, { button: 'right' });
  await page.getByRole('menu', { name: 'Column actions' }).getByRole('menuitem', { name: 'Hide 1 column' }).click();
  expect(Math.round((await cellBox('C1')).x)).toBe(Math.round(b1.x));
  await page.mouse.click(b1.x + b1.width / 2, gridBox.y + 10, { button: 'right' });
  const columnMenu = page.getByRole('menu', { name: 'Column actions' });
  await expect(columnMenu.getByRole('menuitem', { name: 'Show 1 hidden column' })).toBeEnabled();
  await shot(page, '11-show-hidden-column');
  await columnMenu.getByRole('menuitem', { name: 'Show 1 hidden column' }).click();
  expect(Math.round((await cellBox('C1')).x)).toBe(Math.round(c1.x));

  // The insert key on a cell asks which way the cells move; the choice is made with the keyboard.
  await goTo(page, 'B2');
  await page.keyboard.press('ControlOrMeta+Alt+Equal');
  const insertMenu = page.getByRole('menu', { name: 'Insert', exact: true });
  await expect(insertMenu.getByRole('menuitem', { name: 'Insert cells, shifting right' })).toBeFocused();
  await shot(page, '12-insert-choice');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(insertMenu).toHaveCount(0);
  expect([await value('B2'), await value('B3'), await value('A2')]).toEqual(['', '10', 'Week 1']);
  await page.keyboard.press('ControlOrMeta+Z');
  expect(await value('B2')).toBe('10');

  // Shift+F10 opens the cell menu from the keyboard; Esc gives the grid the keys back.
  await page.keyboard.press('Shift+F10');
  const cellMenu = page.getByRole('menu', { name: 'Cell actions' });
  await expect(cellMenu.getByRole('menuitem', { name: 'Cut' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(cellMenu).toHaveCount(0);
  await expect(grid(page)).toBeFocused();

  // Near the lower-right corner the menu opens up and to the left, inside the editor.
  await page.mouse.click(gridBox.x + gridBox.width - 20, gridBox.y + gridBox.height - 20, { button: 'right' });
  const editorBox = (await panel.locator('.ge-sheet-editor').boundingBox())!;
  const menuBox = (await cellMenu.boundingBox())!;
  expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(editorBox.x + editorBox.width);
  expect(menuBox.y + menuBox.height).toBeLessThanOrEqual(editorBox.y + editorBox.height);
  await cellMenu.getByRole('menuitem', { name: 'Insert cells' }).hover();
  const submenu = page.getByRole('menu', { name: 'Insert cells', exact: true });
  await expect(submenu.getByRole('menuitem', { name: 'Shifting down' })).toBeInViewport({ ratio: 1 });
  const subBox = (await submenu.boundingBox())!;
  expect(subBox.x).toBeGreaterThanOrEqual(editorBox.x);
  await shot(page, '13-menu-near-corner');
  await page.keyboard.press('Escape');

  expect(errors).toEqual([]);
});


test('sort and filter: a filter from the keys, values and a test, sorting the rows shown, Show all, Sort range', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard/report-studio');
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: /Blank sheet/ }).click();
  await expect(grid(page)).toBeFocused();
  const panel = page.locator('.studio-tab-panel:not([hidden])');
  const value = async (address: string) => { await goTo(page, address); return bar(page).inputValue(); };
  const cellBox = async (address: string) => { await goTo(page, address); return (await grid(page).boundingBox())!; };
  const columnValues = async (letter: string) => { const out: string[] = []; for (let row = 2; row <= 7; row++) out.push(await value(`${letter}${row}`)); return out; };

  const rows = [['Region', 'Port', 'Calls'], ['East', 'DEHAM', '12'], ['West', 'NLRTM', '30'], ['East', 'SGSIN', '45'], ['North', 'USNYC', '8'], ['West', 'CNSHA', '60'], ['East', 'JPTYO', '21']];
  for (const row of rows) {
    for (const [index, text] of row.entries()) { await page.keyboard.type(text); await page.keyboard.press(index < row.length - 1 ? 'Tab' : 'Enter'); }
  }
  // Cmd/Ctrl+Shift+L makes a filter on the block around the active cell: a button in each header cell.
  await goTo(page, 'B3');
  await page.keyboard.press('ControlOrMeta+Shift+L');
  await expect(status(page)).not.toContainText('rows shown');
  await shot(page, '14-filter-made');

  // The Region button opens its menu under it; untick West and apply.
  const a1 = await cellBox('A1');
  await page.mouse.click(a1.x + a1.width - 11, a1.y + a1.height / 2);
  const regionMenu = page.getByRole('dialog', { name: 'Region (column A)' });
  await expect(regionMenu).toBeVisible();
  const editorBox = (await panel.locator('.ge-sheet-editor').boundingBox())!;
  const menuBox = (await regionMenu.boundingBox())!;
  expect(menuBox.x).toBeGreaterThanOrEqual(editorBox.x);
  expect(menuBox.y + menuBox.height).toBeLessThanOrEqual(editorBox.y + editorBox.height);
  await expect(nameBox(page)).toHaveValue('A1');
  await regionMenu.getByRole('checkbox', { name: /West/ }).uncheck();
  // With a value unticked, Select all can tick it again; the search box keeps its full height.
  await expect(regionMenu.getByRole('button', { name: 'Select all' })).toBeEnabled();
  expect((await regionMenu.getByRole('searchbox', { name: 'Search the values' }).boundingBox())!.height).toBeGreaterThanOrEqual(26);
  await shot(page, '15-filter-menu');
  await regionMenu.getByRole('button', { name: 'Apply' }).click();
  await expect(regionMenu).toHaveCount(0);
  await expect(grid(page)).toBeFocused();
  await expect(status(page)).toContainText('4 of 6 rows shown');
  // Moving down skips the hidden rows.
  await goTo(page, 'A2');
  await page.keyboard.press('ArrowDown');
  await expect(nameBox(page)).toHaveValue('A4');
  await shot(page, '16-filtered');

  // Alt/Option+Down on the Calls header opens its menu from the keyboard: a test, applied with Enter.
  await goTo(page, 'C1');
  await page.keyboard.press('Alt+ArrowDown');
  const callsMenu = page.getByRole('dialog', { name: 'Calls (column C)' });
  await expect(callsMenu).toBeVisible();
  await callsMenu.getByLabel('Test', { exact: true }).selectOption({ label: 'Is greater than' });
  await callsMenu.getByLabel('Test: value').fill('15');
  await shot(page, '17-filter-test');
  await callsMenu.getByLabel('Test: value').press('Enter');
  await expect(status(page)).toContainText('2 of 6 rows shown');

  // Sort A to Z from the Calls menu: only the two rows shown change places.
  const c1 = await cellBox('C1');
  await page.mouse.click(c1.x + c1.width - 11, c1.y + c1.height / 2);
  await page.getByRole('dialog', { name: 'Calls (column C)' }).getByRole('button', { name: 'Sort A to Z' }).click();
  expect([await value('C4'), await value('C7'), await value('B4')]).toEqual(['21', '45', 'JPTYO']);

  // Show all from the status line brings every row back; the filter stays.
  await panel.locator('.ge-sheet-status').getByRole('button', { name: 'Show all' }).click();
  await expect(status(page)).not.toContainText('rows shown');
  expect(await columnValues('C')).toEqual(['12', '30', '21', '8', '60', '45']);

  // Sort range: Region A to Z, then Calls Z to A.
  await goTo(page, 'A2');
  await panel.getByRole('menuitem', { name: 'Data' }).click();
  await page.getByRole('menuitem', { name: 'Sort range…' }).click();
  const sortDialog = page.getByRole('dialog', { name: 'Sort range' });
  await expect(sortDialog.getByLabel('Cells to sort')).toHaveValue('A1:C7');
  await sortDialog.getByRole('button', { name: 'Add another sort column' }).click();
  await sortDialog.getByLabel('Then by column 2').selectOption({ label: 'Calls (column C)' });
  await sortDialog.getByLabel('Order for sort column 2').selectOption('za');
  await shot(page, '18-sort-range');
  await sortDialog.getByRole('button', { name: 'Sort', exact: true }).click();
  await expect(sortDialog).toHaveCount(0);
  expect(await columnValues('A')).toEqual(['East', 'East', 'East', 'North', 'West', 'West']);
  expect(await columnValues('C')).toEqual(['45', '21', '12', '8', '60', '30']);
  await page.keyboard.press('ControlOrMeta+Z');
  expect(await columnValues('C')).toEqual(['12', '30', '21', '8', '60', '45']);

  // The same key removes the filter.
  await page.keyboard.press('ControlOrMeta+Shift+L');
  await panel.getByRole('menuitem', { name: 'Data' }).click();
  await expect(page.getByRole('menuitem', { name: 'Create a filter' })).toBeVisible();
  await page.keyboard.press('Escape');
  expect(errors).toEqual([]);
});

test('find and replace: find as you type, next and previous, marks, the last search again, replace all with its report, undo', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard/report-studio');
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: /Blank sheet/ }).click();
  await expect(grid(page)).toBeFocused();
  const value = async (address: string) => { await goTo(page, address); return bar(page).inputValue(); };

  const rows = [['Port', 'Calls', 'Fee'], ['DEHAM', '12', '1234.5'], ['NLRTM', '30', '=C2*2'], ['deham port', '8', '5'], ['SGSIN', '45', '7']];
  for (const row of rows) {
    for (const [index, text] of row.entries()) { await page.keyboard.type(text); await page.keyboard.press(index < row.length - 1 ? 'Tab' : 'Enter'); }
  }
  // The fees as currency: C2 shows $1,234.50 and C3 $2,469.00.
  await goTo(page, 'C2:C3');
  await grid(page).press('Control+Shift+Digit4');
  await goTo(page, 'A1');

  // Cmd/Ctrl+F: typing finds as you type and moves to the first match; Enter and Shift+Enter go round.
  await page.keyboard.press('ControlOrMeta+F');
  const find = page.getByRole('search', { name: 'Find and replace' });
  await expect(find).toBeVisible();
  await expect(find.getByLabel('Find', { exact: true })).toBeFocused();
  await page.keyboard.type('deham');
  const count = find.locator('.ge-sheet-find-count');
  await expect(count).toHaveText('1 of 2');
  await expect(nameBox(page)).toHaveValue('A2');
  await shot(page, '19-find');
  await page.keyboard.press('Enter');
  await expect(nameBox(page)).toHaveValue('A4');
  await expect(count).toHaveText('2 of 2');
  await page.keyboard.press('Shift+Enter');
  await expect(nameBox(page)).toHaveValue('A2');
  await find.getByLabel('Whole cell').check();
  await expect(count).toHaveText('1 of 1');
  await find.getByLabel('Whole cell').uncheck();
  await expect(count).toHaveText('1 of 2');

  // Esc closes and gives the grid the keyboard; Cmd+G (F3 elsewhere) finds the last search again.
  await page.keyboard.press('Escape');
  await expect(find).toHaveCount(0);
  await expect(grid(page)).toBeFocused();
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+G' : 'F3');
  await expect(nameBox(page)).toHaveValue('A4');

  // Shift+Cmd+H (Ctrl+H elsewhere) opens find and replace; Replace all is one step and says what it did.
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+H' : 'Control+H');
  await expect(find.getByLabel('Replace with')).toBeVisible();
  await find.getByLabel('Replace with').fill('HAM-X');
  await find.getByRole('button', { name: 'Replace all' }).click();
  await expect(find.getByRole('status')).toHaveText('Replaced 2 cells.');
  await expect(count).toHaveText('No matches');
  await shot(page, '20-replace-all');

  // A match in a formula's result is not replaced, and the report says why.
  await find.getByLabel('Find', { exact: true }).fill('2,469');
  await expect(count).toHaveText('1 of 1');
  await expect(nameBox(page)).toHaveValue('C3');
  await find.getByRole('button', { name: 'Replace all' }).click();
  await expect(find.getByRole('status')).toHaveText('Nothing was replaced. 1 match is in a formula’s result: tick Search in formulas to change the formula instead.');
  await shot(page, '21-replace-report');
  await page.keyboard.press('Escape');
  expect(await value('A2')).toBe('HAM-X');
  expect(await value('A4')).toBe('HAM-X port');
  await grid(page).press('ControlOrMeta+Z');
  expect(await value('A2')).toBe('DEHAM');
  expect(await value('A4')).toBe('deham port');

  // In a narrow window the panel stays inside the editor and its options wrap.
  await page.setViewportSize({ width: 820, height: 760 });
  await grid(page).press(process.platform === 'darwin' ? 'Meta+Shift+H' : 'Control+H');
  await expect(find.getByLabel('Replace with')).toBeVisible();
  const findBox = (await find.boundingBox())!;
  const editorBox = (await page.locator('.studio-tab-panel:not([hidden]) .ge-sheet-editor').boundingBox())!;
  expect(findBox.x).toBeGreaterThanOrEqual(editorBox.x);
  expect(findBox.x + findBox.width).toBeLessThanOrEqual(editorBox.x + editorBox.width);
  await shot(page, '22-find-narrow');
  expect(errors).toEqual([]);
});

test('formatting: font and size with rows that grow, borders with a line and colour, copy formatting, a custom number format', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard/report-studio');
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: /Blank sheet/ }).click();
  await expect(grid(page)).toBeFocused();
  const tools = page.getByRole('toolbar', { name: 'Formatting' });
  const spoken = page.locator('.studio-tab-panel:not([hidden]) .ge-sheet-spoken');
  // The text field sits over the selected cell with the cell's own size, so its height is the row's height in pixels.
  const cellBox = async (address: string) => { await goTo(page, address); return (await grid(page).boundingBox())!; };

  const rows = [['Port', 'Calls', 'Fee'], ['DEHAM', '12', '1234.5'], ['NLRTM', '30', '2469'], ['SGSIN', '45', '7']];
  for (const row of rows) {
    for (const [index, text] of row.entries()) { await page.keyboard.type(text); await page.keyboard.press(index < row.length - 1 ? 'Tab' : 'Enter'); }
  }
  const plainHeight = (await cellBox('A1')).height;
  expect(plainHeight).toBe(20);

  // The size field: + steps up the list; a typed size is taken with Enter; the row grows with the text (24 pt: 43 px).
  const size = tools.getByLabel('Font size in points');
  await expect(size).toHaveValue('11');
  await tools.getByRole('button', { name: 'Larger font size' }).click();
  await expect(size).toHaveValue('12');
  await size.fill('24');
  await size.press('Enter');
  await expect(size).toHaveValue('24');
  await expect(grid(page)).toBeFocused();
  expect((await cellBox('A1')).height).toBe(43);
  // ⇧⌘, (Ctrl+Shift+, elsewhere) goes one size down: 22 × 1.3 + 0.7 = 29.3 pt, up to whole pixels 30 pt, 40 px.
  await grid(page).press('ControlOrMeta+Shift+Comma');
  await expect(size).toHaveValue('22');
  expect((await cellBox('A1')).height).toBe(40);
  await grid(page).press('ControlOrMeta+B');
  // A font this computer has.
  const font = tools.getByLabel('Font', { exact: true });
  const choices = await font.locator('optgroup[label="On this computer"] option').allTextContents();
  expect(choices.length).toBeGreaterThan(0);
  const chosen = choices.includes('Georgia') ? 'Georgia' : choices[0];
  await font.selectOption(chosen);
  await expect(font).toHaveValue(chosen);
  await shot(page, '23-font-and-size');

  // Wrapped text makes its row taller; undo takes both back in one step.
  await goTo(page, 'A6');
  await page.keyboard.type('alpha beta gamma delta epsilon');
  await page.keyboard.press('Enter');
  await goTo(page, 'A6');
  await tools.getByRole('button', { name: 'Wrap text' }).click();
  const wrapped = (await cellBox('A6')).height;
  expect(wrapped).toBeGreaterThan(40);
  await grid(page).press('ControlOrMeta+Z');
  expect((await cellBox('A6')).height).toBe(20);
  await grid(page).press('ControlOrMeta+Shift+Z');
  expect((await cellBox('A6')).height).toBe(wrapped);

  // Borders: a thick red outer border around B2:C3, read from the grid's pixels on B2's top edge.
  await goTo(page, 'B2:C3');
  await tools.getByRole('button', { name: 'Borders' }).click();
  const borders = page.getByRole('dialog', { name: 'Borders' });
  await expect(borders).toBeVisible();
  await borders.getByLabel('Line style').selectOption('thick');
  await borders.getByRole('button', { name: 'Line colour Red' }).click();
  await shot(page, '24-borders-panel');
  await borders.getByRole('button', { name: 'Outer borders' }).click();
  await expect(borders).toHaveCount(0);
  await expect(tools.getByRole('button', { name: 'Undo borders' })).toBeVisible();
  const b2 = await cellBox('B2');
  await goTo(page, 'E9');
  const canvasBox = (await page.locator('.studio-tab-panel:not([hidden]) .ge-sheet-canvas').boundingBox())!;
  // The grid repaints on the next frame after the selection moves away from B2, so the pixel is read until it settles.
  const redness = async () => {
    const pixel = await page.evaluate(({ x, y }) => {
      const canvas = document.querySelector<HTMLCanvasElement>('.studio-tab-panel:not([hidden]) .ge-sheet-canvas')!;
      const ratio = canvas.width / canvas.getBoundingClientRect().width;
      return [...canvas.getContext('2d')!.getImageData(Math.round(x * ratio), Math.round(y * ratio), 1, 1).data];
    }, { x: b2.x + b2.width / 2 - canvasBox.x, y: b2.y - canvasBox.y });
    return pixel[0] - Math.max(pixel[1], pixel[2]);
  };
  await expect.poll(redness, { message: "B2's top edge is drawn red" }).toBeGreaterThan(60);
  await shot(page, '25-borders-drawn');

  // Copy formatting once: A1's look (22 pt, bold, the chosen font) goes to E9, and its text stays.
  await page.keyboard.type('kept');
  await page.keyboard.press('Enter');
  const e9 = await cellBox('E9');
  await goTo(page, 'A1');
  await tools.getByRole('button', { name: 'Copy formatting', exact: true }).click();
  await expect(tools.getByRole('button', { name: 'Copy formatting', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(status(page)).toContainText('Copying formatting: select the cells to give the look to. Esc stops.');
  await shot(page, '26-copy-formatting');
  await page.mouse.click(e9.x + e9.width / 2, e9.y + e9.height / 2);
  await expect(tools.getByRole('button', { name: 'Copy formatting', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await goTo(page, 'E9');
  await expect(size).toHaveValue('22');
  await expect(tools.getByRole('button', { name: 'Bold', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(font).toHaveValue(chosen);
  await expect(spoken).toHaveText('E9, kept');
  await expect(tools.getByRole('button', { name: 'Undo copy formatting' })).toBeVisible();
  // A double-click keeps it on for several places until Esc.
  const g9 = await cellBox('G9');
  const g11 = await cellBox('G11');
  await goTo(page, 'A1');
  await tools.getByRole('button', { name: 'Copy formatting', exact: true }).dblclick();
  await page.mouse.click(g9.x + g9.width / 2, g9.y + 4);
  await page.mouse.click(g11.x + g11.width / 2, g11.y + 4);
  await expect(status(page)).toContainText('as often as needed');
  await grid(page).press('Escape');
  await expect(tools.getByRole('button', { name: 'Copy formatting', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await goTo(page, 'G11');
  await expect(size).toHaveValue('22');

  // A custom number format: a preview on the selected cell, a check that names what is wrong, then Apply.
  await goTo(page, 'C2:C4');
  await tools.getByLabel('Number format', { exact: true }).selectOption({ label: 'Custom format…' });
  const dialog = page.getByRole('dialog', { name: 'Custom number format' });
  await expect(dialog).toBeVisible();
  const code = dialog.getByLabel('Format code');
  await expect(code).toBeFocused();
  await code.fill('#,##0.0" t"');
  await expect(dialog.getByRole('row', { name: /The selected cell/ })).toContainText('1,234.5 t');
  await expect(dialog.getByRole('row', { name: /A negative number/ })).toContainText('-1,234.5 t');
  await shot(page, '27-custom-format');
  await code.fill('#,##0.0" t');
  await expect(dialog.getByRole('alert')).toHaveText('A quotation mark (") is not closed.');
  await expect(dialog.getByRole('button', { name: 'Apply' })).toBeDisabled();
  await shot(page, '28-custom-format-problem');
  await code.fill('#,##0.0" t"');
  await code.press('Enter');
  await expect(dialog).toHaveCount(0);
  await goTo(page, 'C3');
  await expect(spoken).toHaveText('C3, 2,469.0 t');
  await expect(tools.getByLabel('Number format', { exact: true })).toHaveValue('custom');
  // The status line's figures take the active cell's number format, as both suites show them.
  await goTo(page, 'C2:C4');
  await expect(status(page)).toContainText('Sum 3,710.5 t · Average 1,236.8 t · Count 3');

  // In a narrow window the tool row wraps and keeps every control inside the editor.
  await page.setViewportSize({ width: 820, height: 760 });
  await goTo(page, 'A1');
  const editorBox = (await page.locator('.studio-tab-panel:not([hidden]) .ge-sheet-editor').boundingBox())!;
  for (const control of [size, font, tools.getByRole('button', { name: 'Borders' }), tools.getByRole('button', { name: 'Copy formatting', exact: true })]) {
    const box = (await control.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(editorBox.x + editorBox.width);
  }
  await shot(page, '29-formatting-narrow');
  expect(errors).toEqual([]);
});

test('paste special: Edit menu choices, the dialog with a sum and skipped blanks, links, text from another app, a cut refused', async ({ page, context }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard/report-studio');
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: /Blank sheet/ }).click();
  await expect(grid(page)).toBeFocused();
  const tools = page.getByRole('toolbar', { name: 'Formatting' });
  const message = page.locator('.studio-tab-panel:not([hidden]) .ge-sheet-message');
  const value = async (address: string) => { await goTo(page, address); return bar(page).inputValue(); };
  // The keys that open the dialog: ⌃⌘V on a Mac, Ctrl+Alt+V elsewhere (the browser runs on this computer).
  const specialKey = process.platform === 'darwin' ? 'Control+Meta+V' : 'Control+Alt+V';
  const editMenu = async (choice: string) => {
    await page.getByRole('menuitem', { name: 'Edit', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Paste special', exact: true }).hover();
    // A menu item's name ends with its keys where it has them (“Formats only ⌥⌘V”).
    const escaped = choice.replace(/[.*+?^()|[\]\\]/g, '\\$&');
    await page.getByRole('menu', { name: 'Paste special', exact: true }).getByRole('menuitem', { name: new RegExp(`^${escaped}( |$)`) }).click();
  };

  // The copy: 10, an empty cell, 30 over 2, 4 and a formula; A1 is bold.
  for (const row of [['10', '', '30'], ['2', '4', '=A2+B2']]) {
    for (const [index, text] of row.entries()) { if (text) await page.keyboard.type(text); await page.keyboard.press(index < row.length - 1 ? 'Tab' : 'Enter'); }
  }
  await goTo(page, 'A1');
  await grid(page).press('ControlOrMeta+B');
  await goTo(page, 'A1:C2');
  await grid(page).press('ControlOrMeta+C');

  // Transposed from the Edit menu: rows become columns and the formula follows its cells.
  await goTo(page, 'E1');
  await page.getByRole('menuitem', { name: 'Edit', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Paste special', exact: true }).hover();
  await expect(page.getByRole('menu', { name: 'Paste special', exact: true }).getByRole('menuitem', { name: 'Transposed', exact: true })).toBeInViewport({ ratio: 1 });
  await shot(page, '33-paste-menu');
  await page.getByRole('menu', { name: 'Paste special', exact: true }).getByRole('menuitem', { name: 'Transposed', exact: true }).click();
  await expect(tools.getByRole('button', { name: 'Undo paste transposed' })).toBeVisible();
  expect(await value('F1')).toBe('2');
  expect(await value('E3')).toBe('30');
  expect(await value('E2')).toBe('');
  expect(await value('F3')).toBe('=F1+F2');

  // Formats only: H1 takes A1's bold and stays empty.
  await goTo(page, 'H1');
  await editMenu('Formats only');
  await expect(tools.getByRole('button', { name: 'Undo paste formats' })).toBeVisible();
  expect(await value('H1')).toBe('');
  await expect(tools.getByRole('button', { name: 'Bold', exact: true })).toHaveAttribute('aria-pressed', 'true');

  // The dialog from the keyboard: Multiply (M) and Skip blank cells (B), with the sentence that says what it writes.
  await goTo(page, 'A5');
  for (const row of [['1', '1', '1'], ['1', '1', '1']]) {
    for (const [index, text] of row.entries()) { await page.keyboard.type(text); await page.keyboard.press(index < row.length - 1 ? 'Tab' : 'Enter'); }
  }
  await goTo(page, 'A5');
  await grid(page).press(specialKey);
  const dialog = page.getByRole('dialog', { name: 'Paste special' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Copied in this workbook: 2 rows × 3 columns.');
  await expect(dialog.getByRole('radio', { name: 'All', exact: true })).toBeFocused();
  await page.keyboard.press('m');
  await page.keyboard.press('b');
  await expect(dialog.getByRole('radio', { name: 'Multiply' })).toBeChecked();
  await expect(dialog.getByRole('checkbox', { name: 'Skip blank cells' })).toBeChecked();
  await expect(dialog.locator('.ge-sheet-paste-summary')).toHaveText('Multiplies A5:C6 by the copied numbers. Empty copied cells leave the cells under them as they are.');
  await shot(page, '34-paste-dialog');
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(grid(page)).toBeFocused();
  await expect(tools.getByRole('button', { name: 'Undo paste and multiply' })).toBeVisible();
  expect(await value('A5')).toBe('10');
  expect(await value('B5')).toBe('1');
  expect(await value('C5')).toBe('30');
  expect(await value('B6')).toBe('4');
  expect(await value('C6')).toBe('=1*(A6+B6)');
  await goTo(page, 'A5:C6');
  await expect(status(page)).toContainText('Sum 53');
  await shot(page, '35-paste-done');
  await grid(page).press('ControlOrMeta+Z');
  expect(await value('A5')).toBe('1');

  // Paste link from the dialog the menu opens: formulas that show the copied cells.
  await goTo(page, 'E8');
  await editMenu('Paste special…');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Paste link' }).click();
  await expect(dialog).toHaveCount(0);
  expect(await value('E8')).toBe('=A1');
  expect(await value('G9')).toBe('=C2');

  // Text from another app: what a sheet alone gives (formats, widths, links) is off, and says why.
  await page.evaluate(() => navigator.clipboard.writeText('5\t6\n7\t8'));
  await goTo(page, 'J1');
  await grid(page).press(specialKey);
  await expect(dialog).toContainText('Copied from another app: 2 rows × 2 columns of text.');
  await expect(dialog.getByRole('radio', { name: 'Formats', exact: true })).toBeDisabled();
  await expect(dialog.getByRole('button', { name: 'Paste link' })).toBeDisabled();
  await dialog.getByRole('radio', { name: 'Add' }).check();
  await expect(dialog.locator('.ge-sheet-paste-summary')).toHaveText('Adds the copied numbers to J1:K2.');
  await shot(page, '36-paste-from-text');
  await dialog.getByRole('button', { name: 'Paste', exact: true }).click();
  expect(await value('J1')).toBe('5');
  expect(await value('K2')).toBe('8');

  // A cut moves its cells as they are: paste special says so and opens nothing.
  await goTo(page, 'A1:A2');
  await grid(page).press('ControlOrMeta+X');
  await goTo(page, 'M1');
  await grid(page).press(specialKey);
  await expect(message).toContainText('Paste special works on a copy: a cut moves its cells as they are. Copy the cells, then paste special.');
  await expect(dialog).toHaveCount(0);
  await grid(page).press('Escape');

  // A narrow window: the dialog stays inside the editor with every action reachable.
  await page.setViewportSize({ width: 820, height: 760 });
  await goTo(page, 'B2');
  await grid(page).press('ControlOrMeta+C');
  // The next copy makes the message old: it goes.
  await expect(message).toHaveCount(0);
  await goTo(page, 'B12');
  await grid(page).press(specialKey);
  await expect(dialog).toBeVisible();
  const editorBox = (await page.locator('.studio-tab-panel:not([hidden]) .ge-sheet-editor').boundingBox())!;
  const dialogBox = (await dialog.boundingBox())!;
  expect(dialogBox.x).toBeGreaterThanOrEqual(editorBox.x);
  expect(dialogBox.x + dialogBox.width).toBeLessThanOrEqual(editorBox.x + editorBox.width);
  await expect(dialog.getByRole('button', { name: 'Paste', exact: true })).toBeInViewport({ ratio: 1 });
  await shot(page, '37-paste-narrow');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(grid(page)).toBeFocused();
  expect(errors).toEqual([]);
});

test('zoom: the status bar and its levels, View > Zoom, Ctrl+scroll, zoom to selection, kept after a reload', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard/report-studio');
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: /Blank sheet/ }).click();
  await expect(grid(page)).toBeFocused();
  const panel = page.locator('.studio-tab-panel:not([hidden])');
  const zoom = panel.getByRole('group', { name: 'Zoom' });
  const level = (percent: number) => zoom.getByRole('button', { name: `Zoom: ${percent}%` });
  // The text field sits over the selected cell with the cell's size, so it shows the zoomed cell in pixels.
  const cellBox = async (address: string) => { await goTo(page, address); return (await grid(page).boundingBox())!; };

  const rows = [['Port', 'Calls', 'Fee'], ['DEHAM', '12', '1234.5'], ['NLRTM', '30', '2469'], ['SGSIN', '45', '7']];
  for (const row of rows) {
    for (const [index, text] of row.entries()) { await page.keyboard.type(text); await page.keyboard.press(index < row.length - 1 ? 'Tab' : 'Enter'); }
  }
  await expect(level(100)).toBeVisible();
  expect(await cellBox('A1')).toMatchObject({ width: 64, height: 20 });
  // Zoom is not an edit: the undo button keeps naming the last typing.
  const undo = panel.getByRole('toolbar', { name: 'Formatting' }).getByRole('button', { name: /^Undo/ });
  const lastEdit = (await undo.getAttribute('aria-label'))!;
  expect(lastEdit).not.toBe('Undo');

  // + steps to the next multiple of ten: 110 %, a 64 × 20 cell drawn 70 × 22 (whole pixels).
  await zoom.getByRole('button', { name: 'Zoom in' }).click();
  await expect(level(110)).toBeVisible();
  await expect(grid(page)).toBeFocused();
  expect(await cellBox('A1')).toMatchObject({ width: 70, height: 22 });
  await expect(undo).toHaveAttribute('aria-label', lastEdit);

  // The level opens a menu of levels; 150 %.
  await level(110).click();
  await expect(page.getByRole('menuitemradio', { name: '100%' })).toHaveAttribute('aria-checked', 'false');
  await shot(page, '38-zoom-levels');
  await page.getByRole('menuitemradio', { name: '150%' }).click();
  await expect(level(150)).toBeVisible();
  expect(await cellBox('B2')).toMatchObject({ width: 96, height: 30 });
  // Writing at 150 %: the field's text is the size of the grid's text.
  await page.keyboard.type('48');
  await shot(page, '39-zoom-150-writing');
  await page.keyboard.press('Escape');
  await expect(bar(page)).toHaveValue('12');

  // − steps down to the multiple of ten below.
  await zoom.getByRole('button', { name: 'Zoom out' }).click();
  await expect(level(140)).toBeVisible();

  // Ctrl+scroll over the grid: one notch in is a tenth more (140 → 154 %); the page itself does not zoom.
  const gridBox = (await panel.locator('.ge-sheet-scroller, .ge-sheet-grid').first().boundingBox())!;
  await page.mouse.move(gridBox.x + gridBox.width / 2, gridBox.y + gridBox.height / 2);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -100);
  await page.keyboard.up('Control');
  await expect(level(154)).toBeVisible();
  expect(await page.evaluate(() => window.visualViewport?.scale ?? 1)).toBe(1);

  // View > Zoom > Zoom to selection: a small block fills the grid up to 400 %; a large one comes down to fit.
  const viewZoom = async (choice: string) => {
    await panel.getByRole('menuitem', { name: 'View', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Zoom', exact: true }).hover();
    // The levels are one choice of several (menu radio items).
    await page.getByRole('menu', { name: 'Zoom', exact: true }).getByRole(/%$/.test(choice) ? 'menuitemradio' : 'menuitem', { name: choice, exact: true }).click();
  };
  await goTo(page, 'A1:B2');
  await viewZoom('Zoom to selection');
  await expect(level(400)).toBeVisible();
  await shot(page, '40-zoom-400');
  await goTo(page, 'A1:T40');
  await panel.getByRole('menuitem', { name: 'View', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Zoom', exact: true }).hover();
  await shot(page, '41-view-zoom-menu');
  await page.getByRole('menu', { name: 'Zoom', exact: true }).getByRole('menuitem', { name: 'Zoom to selection', exact: true }).click();
  const fitted = Number((await zoom.getByRole('button', { name: /^Zoom: \d+%$/ }).innerText()).replace('%', ''));
  expect(fitted).toBeGreaterThanOrEqual(40);
  expect(fitted).toBeLessThan(100);
  // The whole block is on screen: its last cell's right and bottom edges are inside the grid.
  const scroller = panel.locator('.ge-sheet-scroller');
  const box = (await scroller.boundingBox())!;
  const rowPixels = Math.max(1, Math.round(20 * fitted / 100)), columnPixels = Math.max(1, Math.round(64 * fitted / 100));
  expect(rowPixels * 40).toBeLessThanOrEqual(box.height);
  expect(columnPixels * 20).toBeLessThanOrEqual(box.width);
  await shot(page, '42-zoom-to-selection');

  // Still nothing to undo but the typing.
  await expect(undo).toHaveAttribute('aria-label', lastEdit);

  // 50 % from View > Zoom, kept after a reload.
  await viewZoom('50%');
  await expect(level(50)).toBeVisible();
  expect(await cellBox('C4')).toMatchObject({ width: 32, height: 10 });
  await shot(page, '43-zoom-50');
  await page.reload();
  await expect(page.getByRole('toolbar', { name: 'Formatting' })).toBeVisible({ timeout: 20_000 });
  await expect(level(50)).toBeVisible();
  await goTo(page, 'C4');
  await expect(bar(page)).toHaveValue('7');

  // A narrow window: the zoom control stays whole and reachable.
  await page.setViewportSize({ width: 820, height: 760 });
  await expect(zoom.getByRole('button', { name: 'Zoom in' })).toBeInViewport({ ratio: 1 });
  await expect(level(50)).toBeInViewport({ ratio: 1 });
  await shot(page, '44-zoom-narrow');
  expect(errors).toEqual([]);
});

test('sheet tabs: the tab menu, duplicate with its references, tab colour, drag and move, hide and show, keys, kept after a reload', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard/report-studio');
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: /Blank sheet/ }).click();
  await expect(grid(page)).toBeFocused();
  const panel = page.locator('.studio-tab-panel:not([hidden])');
  const strip = panel.getByRole('tablist', { name: 'Sheets' });
  const tab = (name: string) => strip.getByRole('tab', { name, exact: true });
  const sheetMenu = page.getByRole('menu', { name: 'Sheet actions' });
  const item = (name: string) => sheetMenu.getByRole('menuitem', { name, exact: true });

  // A value and a formula that names its own sheet.
  await page.keyboard.type('10'); await page.keyboard.press('Enter');
  await page.keyboard.type('=Sheet1!A1*2'); await page.keyboard.press('Enter');
  await panel.getByRole('button', { name: 'Add a sheet' }).click();
  await expect(tab('Sheet2')).toHaveAttribute('aria-selected', 'true');
  await tab('Sheet1').click();

  // The shown tab's arrow opens its menu above it; the first tab cannot move left; no sheet is hidden yet.
  await panel.getByRole('button', { name: 'Actions for Sheet1' }).click();
  await expect(sheetMenu).toBeVisible();
  await expect(item('Move left')).toBeDisabled();
  await expect(item('Move right')).toBeEnabled();
  await expect(item('Hidden sheets')).toBeDisabled();
  await shot(page, '45-tab-menu');
  // The arrow again closes it.
  await panel.getByRole('button', { name: 'Actions for Sheet1' }).click();
  await expect(sheetMenu).toBeHidden();

  // Duplicate: the copy follows its sheet, is shown, and its formula names the copy.
  await panel.getByRole('button', { name: 'Actions for Sheet1' }).click();
  await item('Duplicate').click();
  await expect(strip.getByRole('tab')).toHaveText(['Sheet1', 'Sheet1 (2)', 'Sheet2']);
  await expect(tab('Sheet1 (2)')).toHaveAttribute('aria-selected', 'true');
  await expect(grid(page)).toBeFocused();
  await goTo(page, 'A2');
  await expect(bar(page)).toHaveValue("='Sheet1 (2)'!A1*2");

  // Tab colour from a right-click: No colour and the palette; green draws a bar under the name.
  await tab('Sheet1 (2)').click({ button: 'right' });
  await sheetMenu.getByRole('menuitem', { name: 'Tab colour', exact: true }).hover();
  const palette = page.getByRole('group', { name: 'Tab colour for Sheet1 (2)' });
  await expect(palette.getByRole('menuitemradio', { name: 'No colour', exact: true })).toHaveAttribute('aria-checked', 'true');
  await shot(page, '46-tab-colour');
  await palette.getByRole('menuitemradio', { name: 'Green', exact: true }).click();
  const tabBox = (name: string) => strip.locator('.ge-sheet-tab').filter({ has: page.getByRole('tab', { name, exact: true }) });
  const copyTab = tabBox('Sheet1 (2)');
  await expect(copyTab).toHaveAttribute('data-coloured', 'true');
  expect(await copyTab.evaluate(element => getComputedStyle(element, '::after').backgroundColor)).toBe('rgb(106, 168, 79)');

  // Shift+F10 on a tab opens its menu from the keyboard; the palette is a grid for the arrows.
  await tab('Sheet1 (2)').focus();
  await page.keyboard.press('Shift+F10');
  await expect(sheetMenu).toBeVisible();
  await sheetMenu.getByRole('menuitem', { name: 'Tab colour', exact: true }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(palette.getByRole('menuitemradio', { name: 'No colour', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(palette.getByRole('menuitemradio', { name: 'Black', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(palette.getByRole('menuitemradio', { name: 'Red', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(palette.getByRole('menuitemradio', { name: 'Orange', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(sheetMenu).toBeHidden();

  // Drag Sheet2 before Sheet1: a line shows where it goes.
  const from = (await tab('Sheet2').boundingBox())!, to = (await tab('Sheet1').boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + 6, to.y + to.height / 2, { steps: 8 });
  await expect(strip.locator('.ge-sheet-tab[data-drop=before]')).toHaveCount(1);
  await shot(page, '47-tab-drag');
  await page.mouse.up();
  await expect(strip.getByRole('tab')).toHaveText(['Sheet2', 'Sheet1', 'Sheet1 (2)']);

  // Move right from the menu passes the next tab.
  await tab('Sheet2').click({ button: 'right' });
  await item('Move right').click();
  await expect(strip.getByRole('tab')).toHaveText(['Sheet1', 'Sheet2', 'Sheet1 (2)']);

  // Hide the copy: the next tab to its left is shown; View > Hidden sheets and the tab menu list it to show again.
  await tab('Sheet1 (2)').click({ button: 'right' });
  await item('Hide').click();
  await expect(strip.getByRole('tab')).toHaveText(['Sheet1', 'Sheet2']);
  await expect(tab('Sheet2')).toHaveAttribute('aria-selected', 'true');
  await panel.getByRole('button', { name: 'Actions for Sheet2' }).click();
  await item('Hidden sheets (1)').hover();
  await expect(page.getByRole('menu', { name: 'Hidden sheets (1)' }).getByRole('menuitem', { name: 'Sheet1 (2)' })).toBeVisible();
  await shot(page, '48-hidden-sheets');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await panel.getByRole('menuitem', { name: 'View', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Hidden sheets (1)', exact: true }).hover();
  await page.getByRole('menu', { name: 'Hidden sheets (1)' }).getByRole('menuitem', { name: 'Sheet1 (2)' }).click();
  await expect(strip.getByRole('tab')).toHaveText(['Sheet1', 'Sheet2', 'Sheet1 (2)']);
  await expect(tab('Sheet1 (2)')).toHaveAttribute('aria-selected', 'true');

  // Each change is one step to undo: showing, then hiding.
  const undo = panel.getByRole('toolbar', { name: 'Formatting' }).getByRole('button', { name: /^Undo/ });
  await expect(undo).toHaveAttribute('aria-label', 'Undo show sheet');
  await undo.click();
  await expect(strip.getByRole('tab')).toHaveText(['Sheet1', 'Sheet2']);
  await undo.click();
  await expect(strip.getByRole('tab')).toHaveText(['Sheet1', 'Sheet2', 'Sheet1 (2)']);

  // The arrow keys move between tabs and show each sheet.
  await tab('Sheet1 (2)').click();
  await tab('Sheet1 (2)').focus();
  await page.keyboard.press('ArrowLeft');
  await expect(tab('Sheet2')).toBeFocused();
  await expect(tab('Sheet2')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Home');
  await expect(tab('Sheet1')).toBeFocused();

  // Delete an empty sheet from its menu (no question: nothing is lost).
  await tab('Sheet2').click({ button: 'right' });
  await item('Delete').click();
  await expect(strip.getByRole('tab')).toHaveText(['Sheet1', 'Sheet1 (2)']);

  // Kept after a reload: the order, the copy, its colour.
  await page.reload();
  await expect(page.getByRole('toolbar', { name: 'Formatting' })).toBeVisible({ timeout: 20_000 });
  await expect(strip.getByRole('tab')).toHaveText(['Sheet1', 'Sheet1 (2)']);
  await expect(tabBox('Sheet1 (2)')).toHaveAttribute('data-coloured', 'true');

  // A narrow window: the tab menu stays inside the window.
  await page.setViewportSize({ width: 820, height: 760 });
  await tab('Sheet1 (2)').click({ button: 'right' });
  await expect(sheetMenu).toBeInViewport({ ratio: 1 });
  await shot(page, '49-tab-menu-narrow');
  await page.keyboard.press('Escape');
  expect(errors).toEqual([]);
});

test('argument hints: the function list says what each does, the argument at the caret, nested calls, too many, Shift+F1 and View, the formula bar', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard/report-studio');
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: /Blank sheet/ }).click();
  await expect(grid(page)).toBeFocused();
  const panel = page.locator('.studio-tab-panel:not([hidden])');
  const hint = panel.locator('.ge-sheet-hint');
  const current = hint.locator('.is-current');
  const note = hint.locator('.ge-sheet-hint-note');
  const spoken = panel.locator('.ge-sheet-spoken');

  const rows = [['Port', 'Calls', 'Fee'], ['DEHAM', '12', '1234.5'], ['NLRTM', '30', '2469'], ['SGSIN', '45', '7']];
  for (const row of rows) {
    for (const [index, text] of row.entries()) { await page.keyboard.type(text); await page.keyboard.press(index < row.length - 1 ? 'Tab' : 'Enter'); }
  }

  // The function list says what the chosen function does; the arrows change it.
  await goTo(page, 'E2');
  await page.keyboard.type('=VLOOK');
  const list = page.getByRole('listbox', { name: 'Functions' });
  await expect(list.getByRole('option', { name: 'VLOOKUP' })).toHaveAttribute('aria-selected', 'true');
  await expect(panel.locator('.ge-sheet-complete-about')).toHaveText('Finds a value in the first column of a table and gives a value from the same row.');
  await expect(hint).toHaveCount(0);
  await shot(page, '50-function-list-description');

  // Taken from the list: the syntax with the first argument marked, and what it is.
  await page.keyboard.press('Tab');
  await expect(hint).toContainText('VLOOKUP(lookup_value, table_array, col_index_num, [range_lookup])');
  await expect(current).toHaveText('lookup_value');
  await expect(note).toHaveText('lookup_valueThe value to look for.');
  await page.keyboard.type('A2, ');
  await expect(current).toHaveText('table_array');
  await expect(spoken).toHaveText('VLOOKUP, argument 2 of 4: table_array. The table. The value is looked for in its first column.');
  // The hint never takes the pointer: a click on a cell under it points at that cell.
  const over = (await hint.boundingBox())!;
  await page.mouse.click(over.x + 12, over.y + over.height / 2);
  await expect(bar(page)).toHaveValue(/^=VLOOKUP\(A2, [A-Z]+\d+$/);
  await page.keyboard.press('Escape');

  await goTo(page, 'E2');
  await page.keyboard.type('=VLOOKUP(A2, A1:C4, 3, ');
  await expect(current).toHaveText('range_lookup');
  await expect(note).toContainText('FALSE: an exact match.');
  await shot(page, '51-argument-hint');
  await page.keyboard.type('FALSE)');
  await expect(hint).toHaveCount(0);
  await page.keyboard.press('Enter');
  await goTo(page, 'E2');
  await expect(bar(page)).toHaveValue('=VLOOKUP(A2, A1:C4, 3, FALSE)');

  // Nested calls: the hint follows the innermost call, then returns to the one around it.
  await goTo(page, 'E3');
  await page.keyboard.type('=IF(SUM(B2:B4)>50, ROUND(');
  await expect(hint).toContainText('ROUND(number, num_digits)');
  await expect(current).toHaveText('number');
  await page.keyboard.type('C2, 0), ');
  await expect(hint).toContainText('IF(logical_test, value_if_true, [value_if_false])');
  await expect(current).toHaveText('value_if_false');
  await page.keyboard.press('Escape');

  // One argument too many is said; repeated arguments are numbered on.
  await goTo(page, 'E4');
  await page.keyboard.type('=LEN(A2, ');
  await expect(note).toHaveText('LEN takes 1 argument.');
  await expect(note).toHaveClass(/is-warning/);
  await shot(page, '52-too-many-arguments');
  await page.keyboard.press('Escape');
  await goTo(page, 'E4');
  await page.keyboard.type('=SUM(B2, B3, B4, ');
  await expect(hint).toContainText('SUM(number1, [number2], [number3], [number4], …)');
  await expect(current).toHaveText('number4');

  // Shift+F1 hides the help, and View > Formula help shows it again; the choice is kept on this device.
  await page.keyboard.press('Shift+F1');
  await expect(hint).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('ge.sheet-formula-help.v1'))).toBe('hidden');
  await page.keyboard.press('Escape');
  await panel.getByRole('menuitem', { name: 'View', exact: true }).click();
  const helpItem = page.getByRole('menuitemcheckbox', { name: /^Formula help( |$)/ });
  await expect(helpItem).toHaveAttribute('aria-checked', 'false');
  await helpItem.click();
  expect(await page.evaluate(() => localStorage.getItem('ge.sheet-formula-help.v1'))).toBeNull();

  // In the formula bar the hint shows under the bar.
  await goTo(page, 'E5');
  await bar(page).click();
  await page.keyboard.type('=SUMIFS(C2:C4, A2:A4, "N*", ');
  await expect(current).toHaveText('criteria_range2');
  await expect(hint).toContainText('[criteria_range2, criteria2], …');
  const barBox = (await bar(page).boundingBox())!;
  const barHint = (await hint.boundingBox())!;
  expect(barHint.y).toBeGreaterThanOrEqual(barBox.y + barBox.height - 1);
  await shot(page, '53-formula-bar-hint');
  await page.keyboard.press('Escape');

  // Near the bottom of the grid the hint opens above the cell, so it stays in view.
  await grid(page).focus();
  await goTo(page, 'B60');
  await page.keyboard.type('=ROUND(');
  const cell = (await grid(page).boundingBox())!;
  const above = (await hint.boundingBox())!;
  expect(above.y + above.height).toBeLessThanOrEqual(cell.y + 1);
  await expect(hint).toBeInViewport({ ratio: 1 });
  await shot(page, '54-hint-above-near-bottom');
  await page.keyboard.press('Escape');
  expect(errors).toEqual([]);
});

test('tables: Cmd/Ctrl+T and its dialog, the table drawn, growing by typing, a column formula filled, totals, rename, the name box, convert and undo', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard/report-studio');
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: /Blank sheet/ }).click();
  await expect(grid(page)).toBeFocused();
  const panel = page.locator('.studio-tab-panel:not([hidden])');
  const value = async (address: string) => { await goTo(page, address); return bar(page).inputValue(); };
  const typeRow = async (cells: string[]) => { for (const [index, text] of cells.entries()) { await page.keyboard.type(text); await page.keyboard.press(index < cells.length - 1 ? 'Tab' : 'Enter'); } };
  for (const row of [['Port', 'Calls', 'Ships'], ['DEHAM', '12', '3'], ['NLRTM', '30', '5'], ['SGSIN', '45', '9'], ['USNYC', '8', '2']]) await typeRow(row);

  // Cmd/Ctrl+T offers the block around the cell, with its names row and the columns the table will have.
  await goTo(page, 'B3');
  await page.keyboard.press('ControlOrMeta+T');
  const dialog = page.getByRole('dialog', { name: 'Make a table' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Cells')).toHaveValue('A1:C5');
  await expect(dialog.getByLabel('The first row holds the column names')).toBeChecked();
  await expect(dialog.getByRole('list', { name: 'Columns' })).toHaveText(/Port\s*Calls\s*Ships/);
  await expect(dialog.getByLabel('Table name')).toHaveValue('Table1');
  await dialog.getByLabel('Table name').fill('A1');
  await expect(dialog.getByRole('alert')).toContainText('cell');
  await expect(dialog.getByRole('button', { name: 'Make table' })).toBeDisabled();
  await dialog.getByLabel('Table name').fill('PortCalls');
  await expect(dialog).toContainText('as PortCalls[Port]');
  await shot(page, '55-make-table-dialog');
  await dialog.getByRole('button', { name: 'Make table' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(grid(page)).toBeFocused();
  await goTo(page, 'E8');
  await shot(page, '56-table-made');

  // The name box goes to the table's data rows; a row typed under it joins it.
  await goTo(page, 'PortCalls');
  await expect(nameBox(page)).toHaveValue('A2:C5');
  await goTo(page, 'A6');
  await typeRow(['CNSHA', '60', '7']);
  await goTo(page, 'PortCalls');
  await expect(nameBox(page)).toHaveValue('A2:C6');

  // A header typed right of the table adds a column; a formula in it fills the column.
  await goTo(page, 'D1');
  await typeRow(['Per ship']);
  await goTo(page, 'D2');
  await typeRow(['=[@Calls]/[@Ships]']);
  await expect(panel.locator('.ge-sheet-message')).toContainText('filled down the column');
  expect([await value('D3'), await value('D6')]).toEqual(['=[@Calls]/[@Ships]', '=[@Calls]/[@Ships]']);
  await goTo(page, 'D2:D3');
  await expect(status(page)).toContainText('Sum 10');
  await shot(page, '57-column-formula-filled');
  // A formula in the header row is refused, with the reason.
  await goTo(page, 'A1');
  await page.keyboard.type('=1+1');
  await page.keyboard.press('Enter');
  await expect(panel).toContainText('holds its column names, not formulas');
  await page.keyboard.press('Escape');

  // Data > Table > Totals row: "Total" and a SUBTOTAL that leaves out filtered rows.
  await goTo(page, 'B3');
  await page.getByRole('menuitem', { name: 'Data', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Table PortCalls' }).hover();
  await page.getByRole('menuitemcheckbox', { name: 'Totals row' }).or(page.getByRole('menuitem', { name: 'Totals row' })).click();
  expect([await value('A7'), await value('D7')]).toEqual(['Total', '=SUBTOTAL(109,[Per ship])']);
  // The bold total shows fewer decimals to fit its column, not ####.
  await goTo(page, 'D7:D8');
  await expect(status(page)).toContainText('Sum 27.57');
  await goTo(page, 'B9');
  await shot(page, '58-totals-row');
  // In the file's own colours the table has the desktop suite's default look.
  await page.getByRole('menuitem', { name: 'View', exact: true }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Cells in their file colours' }).or(page.getByRole('menuitem', { name: 'Cells in their file colours' })).click();
  await shot(page, '59-table-file-colours');
  await page.getByRole('menuitem', { name: 'View', exact: true }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Cells in their file colours' }).or(page.getByRole('menuitem', { name: 'Cells in their file colours' })).click();

  // Rename: formulas that name the table follow.
  await goTo(page, 'F1');
  await typeRow(['=SUM(PortCalls[Calls])']);
  await goTo(page, 'F1:F2');
  await expect(status(page)).toContainText('Sum 155');
  await goTo(page, 'B3');
  await page.getByRole('menuitem', { name: 'Data', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Table PortCalls' }).hover();
  await page.getByRole('menuitem', { name: 'Rename…' }).click();
  const rename = page.getByRole('dialog', { name: 'Rename table' });
  await rename.getByLabel('Table name').fill('Ports');
  await rename.getByLabel('Table name').press('Enter');
  await expect(rename).toHaveCount(0);
  expect(await value('F1')).toBe('=SUM(Ports[Calls])');

  // Convert to plain cells from the cell menu: references become cells; undo brings the table back.
  const b3 = await (async () => { await goTo(page, 'B3'); return (await grid(page).boundingBox())!; })();
  await page.mouse.click(b3.x + b3.width / 2, b3.y + b3.height / 2, { button: 'right' });
  const cellMenu = page.getByRole('menu', { name: 'Cell actions' });
  await expect(cellMenu).toBeVisible();
  await cellMenu.getByRole('menuitem', { name: 'Table Ports' }).hover();
  await page.getByRole('menuitem', { name: 'Convert to plain cells' }).click();
  await expect(panel.locator('.ge-sheet-message')).toContainText('Ports is plain cells now');
  expect(await value('F1')).toBe('=SUM($B$2:$B$6)');
  await goTo(page, 'E9');
  await shot(page, '60-converted');
  await page.keyboard.press('ControlOrMeta+Z');
  expect(await value('F1')).toBe('=SUM(Ports[Calls])');
  expect(errors).toEqual([]);
});

test('tables: the filter buttons and a column’s menu, what each column means kept as one step with its filter, Column meanings, the buttons key and undo', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard/report-studio');
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: /Blank sheet/ }).click();
  await expect(grid(page)).toBeFocused();
  const panel = page.locator('.studio-tab-panel:not([hidden])');
  const cellBox = async (address: string) => { await goTo(page, address); return (await grid(page).boundingBox())!; };
  const typeRow = async (cells: string[]) => { for (const [index, text] of cells.entries()) { await page.keyboard.type(text); await page.keyboard.press(index < cells.length - 1 ? 'Tab' : 'Enter'); } };
  // Synthetic port calls.
  for (const row of [
    ['Port', 'Arrived', 'Calls', 'Notes'],
    ['NLRTM', '2026-01-05', '12', 'Fog delayed two arrivals at the outer anchorage'],
    ['SGSIN', '2026-01-06', '30', 'A normal day with steady container traffic'],
    ['NLRTM', '2026-01-07', '9', 'Strike notice for next week was posted'],
    ['USLAX', '2026-01-08', '21', 'Two cranes were out of service for repairs'],
  ]) await typeRow(row);
  await goTo(page, 'B3');
  await page.keyboard.press('ControlOrMeta+T');
  const make = page.getByRole('dialog', { name: 'Make a table' });
  await make.getByLabel('Table name').fill('PortCalls');
  await make.getByRole('button', { name: 'Make table' }).click();
  await expect(make).toHaveCount(0);

  // Each column name has a button; the Calls button opens the column’s menu with what the column is (a suggestion).
  const c1 = await cellBox('C1');
  await page.mouse.click(c1.x + c1.width - 11, c1.y + c1.height / 2);
  const calls = page.getByRole('dialog', { name: 'Calls (column C)' });
  await expect(calls).toBeVisible();
  await expect(calls.getByRole('combobox', { name: 'This column is' })).toHaveValue('measure');
  await expect(calls).toContainText('Suggested from the column’s name and values.');
  // A test and a unit, applied together.
  await calls.getByLabel('Test', { exact: true }).selectOption({ label: 'Is greater than' });
  await calls.getByLabel('Test: value').fill('10');
  await calls.getByLabel('Unit').fill('calls');
  await expect(calls).toContainText('Counted, summed and charted.');
  await shot(page, '61-table-column-menu');
  await calls.getByRole('button', { name: 'Apply' }).click();
  await expect(calls).toHaveCount(0);
  await expect(grid(page)).toBeFocused();
  await expect(status(page)).toContainText('3 of 4 rows shown in PortCalls');
  // The status line counts the table’s filter from a cell outside it too.
  await goTo(page, 'G9');
  await expect(status(page)).toContainText('3 of 4 rows shown in PortCalls');
  await shot(page, '62-table-filtered-and-meaning-line');
  // One undo takes back the filter and the meaning; redo puts both back.
  await page.keyboard.press('ControlOrMeta+Z');
  await expect(status(page)).not.toContainText('rows shown');
  await page.keyboard.press('ControlOrMeta+Shift+Z');
  await expect(status(page)).toContainText('3 of 4 rows shown in PortCalls');

  // Data > Table > Column meanings: every column in one place; Notes is changed to Note and all are kept.
  await goTo(page, 'B2');
  await panel.getByRole('menuitem', { name: 'Data', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Table PortCalls' }).hover();
  await page.getByRole('menuitem', { name: 'Column meanings…' }).click();
  const meanings = page.getByRole('dialog', { name: 'Column meanings in PortCalls' });
  await expect(meanings).toBeVisible();
  await expect(meanings.getByLabel('Port is')).toHaveValue('place:un-locode');
  await expect(meanings.getByLabel('Arrived is')).toHaveValue('time');
  await expect(meanings.getByLabel('Calls is')).toHaveValue('measure');
  await expect(meanings.getByLabel('Notes is')).toHaveValue('dimension');
  await expect(meanings).toContainText('3 columns have meanings suggested from their names and values');
  await meanings.getByLabel('Notes is').selectOption({ label: 'Note' });
  await shot(page, '63-column-meanings');
  await meanings.getByRole('button', { name: 'Keep these meanings' }).click();
  await expect(meanings).toHaveCount(0);
  await panel.getByRole('menuitem', { name: 'Data', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Table PortCalls' }).hover();
  await page.getByRole('menuitem', { name: 'Column meanings…' }).click();
  await expect(meanings).toContainText('Each meaning here is kept with the table.');
  await expect(meanings.getByLabel('Notes is')).toHaveValue('note');
  await expect(meanings.getByRole('button', { name: 'Keep these meanings' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(meanings).toHaveCount(0);

  // Hovering a column name says what it is.
  const a1 = await cellBox('A1');
  await goTo(page, 'G9');
  await page.mouse.move(a1.x + 18, a1.y + a1.height / 2);
  await expect(panel.getByRole('tooltip')).toHaveText('Port: a place (port or location code).');
  await page.mouse.move(a1.x + 18, a1.y + 200);

  // Alt/Option+Down on the Port name opens its menu from the keyboard, with the kept meaning.
  await goTo(page, 'A1');
  await page.keyboard.press('Alt+ArrowDown');
  const port = page.getByRole('dialog', { name: 'Port (column A)' });
  await expect(port.getByRole('combobox', { name: 'This column is' })).toHaveValue('place:un-locode');
  await expect(port).not.toContainText('Suggested');
  await page.keyboard.press('Escape');
  await expect(port).toHaveCount(0);

  // Cmd/Ctrl+Shift+L in the table hides its buttons: every row comes back and the Data menu offers them again.
  await goTo(page, 'B3');
  await page.keyboard.press('ControlOrMeta+Shift+L');
  await expect(status(page)).not.toContainText('rows shown');
  await panel.getByRole('menuitem', { name: 'Data', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'Show filter buttons' })).toBeVisible();
  await page.keyboard.press('Escape');
  await goTo(page, 'G9');
  await shot(page, '64-table-buttons-hidden');
  await page.keyboard.press('ControlOrMeta+Z');
  await expect(status(page)).toContainText('3 of 4 rows shown in PortCalls');
  expect(errors).toEqual([]);
});

test('live dataset: Use in › Live dataset from a table, its columns and key, made, the status line, a new version on Save, Analytics and back', async ({ page }) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard/report-studio');
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: /Blank sheet/ }).click();
  await expect(grid(page)).toBeFocused();
  const panel = page.locator('.studio-tab-panel:not([hidden])');
  const typeRow = async (cells: string[]) => { for (const [index, text] of cells.entries()) { await page.keyboard.type(text); await page.keyboard.press(index < cells.length - 1 ? 'Tab' : 'Enter'); } };
  // Synthetic port calls: a port is not one row on its own, a port on a day is.
  for (const row of [['Port', 'Arrived', 'Calls'], ['NLRTM', '2026-01-05', '12'], ['SGSIN', '2026-01-05', '30'], ['NLRTM', '2026-01-06', '9'], ['USLAX', '2026-01-06', '21']]) await typeRow(row);

  // Without a table, Use in says what it needs and offers to make one.
  await goTo(page, 'B3');
  const useIn = panel.getByRole('button', { name: 'Use in', exact: true });
  await useIn.click();
  const needs = page.getByRole('menuitem', { name: /^Live dataset….*Needs a table/ });
  await expect(needs).toBeVisible();
  await needs.click();
  const make = page.getByRole('dialog', { name: 'Make a table' });
  await make.getByLabel('Table name').fill('PortCalls');
  await make.getByRole('button', { name: 'Make table' }).click();
  await expect(make).toHaveCount(0);

  await useIn.click();
  const offer = page.getByRole('menuitem', { name: /^Live dataset from PortCalls….*Each save of the sheet sends/ });
  await expect(offer).toBeVisible();
  await shot(page, '65-use-in-live-dataset');
  await offer.click();
  const dialog = page.getByRole('dialog', { name: 'Live dataset from PortCalls' });
  await expect(dialog).toContainText('4 rows · 3 columns');
  await expect(dialog.getByLabel('Port is')).toHaveValue('place:un-locode');
  await expect(dialog.getByLabel('Calls is')).toHaveValue('measure');
  await expect(dialog.getByRole('button', { name: 'Remove Port from what identifies a row' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Remove Arrived from what identifies a row' })).toBeVisible();
  await expect(dialog).toContainText('All 4 rows have a different value');
  // Port alone repeats: chosen alone, the dialog says which rows would be left out.
  await dialog.getByRole('button', { name: 'Remove Arrived from what identifies a row' }).click();
  await expect(dialog).toContainText('2 rows share a value');
  await dialog.getByText('Choose the columns').click();
  await expect(dialog.getByRole('checkbox', { name: 'Calls' })).toBeDisabled();
  await dialog.getByRole('checkbox', { name: 'Arrived' }).check();
  await expect(dialog).toContainText('All 4 rows have a different value');
  await dialog.getByLabel('Name').fill('Port calls (synthetic)');
  await dialog.getByLabel('Who may read it').selectOption({ label: 'Me only; models do not read it' });
  await shot(page, '66-live-dataset-make');
  await dialog.getByRole('button', { name: 'Make live dataset' }).click();

  // Made: the same dialog says where it stands.
  const made = page.getByRole('dialog', { name: 'Live dataset: Port calls (synthetic)' });
  await expect(made).toContainText('Live · version 1 · 4 rows', { timeout: 20_000 });
  await expect(made).toContainText('Version 1 sent: 4 rows.');
  await expect(made).toContainText('Port + Arrived');
  await expect(made).toContainText('Nothing uses it yet.');
  await shot(page, '67-live-dataset-status');
  await page.keyboard.press('Escape');
  await expect(made).toHaveCount(0);
  await expect(grid(page)).toBeFocused();
  // The kept meanings went with it: the column meanings now say each is kept.
  await panel.getByRole('menuitem', { name: 'Data', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Table PortCalls' }).hover();
  await page.getByRole('menuitem', { name: 'Column meanings…' }).click();
  await expect(page.getByRole('dialog', { name: 'Column meanings in PortCalls' })).toContainText('Each meaning here is kept with the table.');
  await page.keyboard.press('Escape');

  // The status line shows it for a cell in the table, and a change sent on Save is version 2.
  await goTo(page, 'C3');
  await expect(status(page).getByRole('button', { name: 'Live · version 1 · 4 rows' })).toBeVisible();
  await page.keyboard.type('31');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ControlOrMeta+S');
  await goTo(page, 'B2');
  const chip = status(page).getByRole('button', { name: 'Live · version 2 · 1 row changed' });
  await expect(chip).toBeVisible({ timeout: 20_000 });
  await shot(page, '68-live-dataset-version-2');
  await goTo(page, 'H9');
  await expect(chip).toHaveCount(0);

  // From the status line to Analytics, where the dataset names the sheet; and back to the sheet.
  await goTo(page, 'B2');
  await chip.click();
  await page.getByRole('dialog', { name: 'Live dataset: Port calls (synthetic)' }).getByRole('button', { name: 'Open in Analytics' }).click();
  await expect(page.getByRole('heading', { name: 'Port calls (synthetic)', level: 2 })).toBeVisible({ timeout: 20_000 });
  const live = page.getByRole('main', { name: 'Live data' });
  await expect(live).toContainText('Table PortCalls in');
  await expect(live.getByRole('button', { name: 'Upload a new version' })).toHaveCount(0);
  await expect(live.getByRole('button', { name: 'Check now' })).toHaveCount(0);
  await shot(page, '69-analytics-sheet-dataset');
  await live.getByRole('navigation', { name: 'Port calls (synthetic) sections' }).getByRole('button', { name: /^Settings/ }).click();
  await expect(live).toContainText('Each save of the sheet sends the table’s rows as a new version; the column meanings kept in the sheet replace ones changed here.');
  await live.getByRole('button', { name: 'Open the sheet' }).click();
  await expect(page.locator('.studio-tab-panel:not([hidden]) .ge-sheet-editor')).toBeVisible({ timeout: 20_000 });

  // A narrow window: the tool row wraps with Use in at its end, and the dialog's text wraps in full.
  await page.setViewportSize({ width: 860, height: 820 });
  await goTo(page, 'B2');
  await status(page).getByRole('button', { name: 'Live · version 2 · 1 row changed' }).click();
  const narrow = page.getByRole('dialog', { name: 'Live dataset: Port calls (synthetic)' });
  await expect(narrow).toBeVisible();
  const box = (await narrow.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(860);
  await page.waitForTimeout(300);
  await shot(page, '70-live-dataset-narrow');
  await page.keyboard.press('Escape');
  await expect(narrow).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('Use in: World Map, Neural Map, Alert and Ask say ready or what they need and open where it is done; a use is opened and stopped from the sheet', async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard/report-studio');
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: /Blank sheet/ }).click();
  await expect(grid(page)).toBeFocused();
  const panel = page.locator('.studio-tab-panel:not([hidden])');
  const typeRow = async (cells: string[]) => { for (const [index, text] of cells.entries()) { await page.keyboard.type(text); await page.keyboard.press(index < cells.length - 1 ? 'Tab' : 'Enter'); } };
  for (const row of [['Port', 'Arrived', 'Calls'], ['NLRTM', '2026-01-05', '12'], ['SGSIN', '2026-01-05', '30'], ['NLRTM', '2026-01-06', '9'], ['USLAX', '2026-01-06', '21']]) await typeRow(row);
  const useIn = panel.getByRole('button', { name: 'Use in', exact: true });
  const line = (name: RegExp) => page.getByRole('menuitem', { name });
  const make = page.getByRole('dialog', { name: 'Make a table' });
  // Closing waits until the window is gone, so a capture after it does not catch the close animation.
  const closeWindow = async (title: string, app: string) => {
    await page.getByRole('button', { name: `Close ${title}`, exact: true }).click();
    await expect(page.locator(`[data-window-app="${app}"]`)).toHaveCount(0);
  };

  // Without a table, each feature says it needs one, and choosing it makes one.
  await goTo(page, 'B3');
  await useIn.click();
  await expect(page.getByRole('menu').getByText('Each needs a table first: choose one to make it')).toBeVisible();
  for (const label of ['World Map', 'Neural Map', 'Alert', 'Ask']) await expect(line(new RegExp(`^${label}…$`))).toBeVisible();
  await line(/^Ask…$/).click();
  await make.getByLabel('Table name').fill('PortCalls');
  await make.getByRole('button', { name: 'Make table' }).click();
  await expect(make).toHaveCount(0);

  // A table: each line says it is ready or what it needs, before anything is made.
  await useIn.click();
  await expect(page.getByRole('menu').getByText('Each makes the table a live dataset first')).toBeVisible();
  await expect(line(/^World Map….*Port holds port or location codes: choose a places list that gives each code a point, in Analytics\./)).toBeVisible();
  await expect(line(/^Neural Map….*Port can become nodes\. Choose the links and see a preview before anything is added, in Analytics\./)).toBeVisible();
  await expect(line(/^Alert….*such as when Calls falls 30 % below its 28-day average, and see how often it would have fired\./)).toBeVisible();
  await expect(line(/^Ask….*Opens Intel Search with this dataset as evidence\. Nothing runs until you ask\./)).toBeVisible();
  await shot(page, '71-use-in-lines');

  // Ask makes the dataset first. One only the person may read is not offered to models.
  await line(/^Ask…/).click();
  const dialog = page.getByRole('dialog', { name: 'Live dataset from PortCalls' });
  await expect(dialog).toContainText('Then Intel Search opens with it as evidence. Nothing runs until you ask.');
  await dialog.getByLabel('Name').fill('Port calls use (synthetic)');
  await dialog.getByLabel('Who may read it').selectOption({ label: 'Me only; models do not read it' });
  await expect(dialog).toContainText('Intel Search does not read a dataset only you may read.');
  await expect(dialog.getByRole('button', { name: 'Make live dataset' })).toBeEnabled();
  await dialog.getByLabel('Who may read it').selectOption({ label: 'Me, and research models when Analytics allows them' });
  await shot(page, '72-make-and-ask');
  await dialog.getByRole('button', { name: 'Make and ask' }).click();
  const intel = page.locator('[data-window-app="intel-search"]');
  await expect(intel).toContainText('1 record is attached to your next question.', { timeout: 30_000 });
  await shot(page, '73-ask-intel-search');
  await closeWindow('Intel Search', 'intel-search');

  // World Map: Port's codes need a places list, so the line opens the dataset's places in Analytics.
  await goTo(page, 'B3');
  await useIn.click();
  await line(/^World Map….*Port holds port or location codes/).click();
  const analytics = page.locator('[data-window-app="analytics"]');
  await expect(analytics.getByRole('heading', { name: 'Places', level: 3 })).toBeVisible({ timeout: 20_000 });
  await expect(analytics.getByRole('button', { name: 'Columns', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await shot(page, '74-world-map-needs-places');
  await closeWindow('Analytics', 'analytics');

  // Neural Map: the line opens the graph preview in Analytics; nothing is added until it is saved there.
  await goTo(page, 'B3');
  await useIn.click();
  await line(/^Neural Map…/).click();
  await expect(analytics.getByRole('heading', { name: 'Nodes', level: 3 })).toBeVisible({ timeout: 20_000 });
  await expect(analytics.getByRole('button', { name: 'Neural Map', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await shot(page, '75-neural-map-graph');
  await closeWindow('Analytics', 'analytics');

  // Alert: a new data rule on the dataset, saved there.
  await goTo(page, 'B3');
  await useIn.click();
  await line(/^Alert…/).click();
  const alerts = page.locator('[data-window-app="alerts"]');
  const editor = alerts.getByRole('region', { name: 'New data rule' });
  await expect(editor.getByRole('combobox', { name: /^Dataset/ }).locator('option:checked')).toHaveText('Port calls use (synthetic)', { timeout: 20_000 });
  await editor.getByRole('textbox', { name: /^Name/ }).fill(ruleName);
  await editor.getByRole('button', { name: 'Save rule' }).click();
  await expect(alerts.getByRole('region', { name: `${ruleName} settings` })).toBeVisible({ timeout: 20_000 });
  await closeWindow('Alerts', 'alerts');

  // The sheet lists the rule as a use. Open goes to the rule; Stop stops its watch from here.
  await goTo(page, 'B3');
  const chip = status(page).getByRole('button', { name: /^Live · version 1/ });
  await chip.click();
  const live = page.getByRole('dialog', { name: 'Live dataset: Port calls use (synthetic)' });
  await expect(live).toContainText(`Alert: ${ruleName} · follows each version`, { timeout: 20_000 });
  await shot(page, '76-used-in-alert');
  await live.getByRole('button', { name: `Open Alert: ${ruleName} · follows each version` }).click();
  await expect(live).toHaveCount(0);
  await expect(alerts.getByRole('region', { name: `${ruleName} settings` })).toBeVisible({ timeout: 20_000 });
  await closeWindow('Alerts', 'alerts');
  await goTo(page, 'B3');
  await chip.click();
  await live.getByRole('button', { name: `Stop Alert: ${ruleName} · follows each version` }).click();
  await expect(live).toContainText('The rule stops watching it.');
  await shot(page, '77-stop-use');
  await live.getByRole('button', { name: 'Stop this use' }).click();
  await expect(live).toContainText('Nothing uses it yet.', { timeout: 20_000 });
  await page.keyboard.press('Escape');
  await expect(live).toHaveCount(0);

  // A table with no place: World Map says what it needs, and its line opens the column meanings.
  await goTo(page, 'A10');
  for (const row of [['Item', 'Score'], ['alpha', '3'], ['beta', '5']]) await typeRow(row);
  await goTo(page, 'A11');
  await useIn.click();
  await line(/^World Map…$/).click();
  await make.getByLabel('Table name').fill('Scores');
  await make.getByRole('button', { name: 'Make table' }).click();
  await expect(make).toHaveCount(0);
  await useIn.click();
  await line(/^World Map….*Needs a column that says where each row is/).click();
  await expect(page.getByRole('dialog', { name: 'Column meanings in Scores' })).toBeVisible();
  await page.keyboard.press('Escape');

  // A narrow window: the menu stays inside it and its hints wrap in full.
  await page.setViewportSize({ width: 860, height: 820 });
  await goTo(page, 'B3');
  await useIn.click();
  const menu = page.getByRole('menu').filter({ has: line(/^World Map…/) });
  const box = (await menu.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(860);
  await page.waitForTimeout(300);
  await shot(page, '78-use-in-narrow');
  await page.keyboard.press('Escape');
  expect(errors).toEqual([]);
});

test('Use in › Report: a table as a live chart, figure, table or comparison in a new report, then a pinned figure in the same report', async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard/report-studio');
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: /Blank sheet/ }).click();
  await expect(grid(page)).toBeFocused();
  const panel = page.locator('.studio-tab-panel:not([hidden])');
  const typeRow = async (cells: string[]) => { for (const [index, text] of cells.entries()) { await page.keyboard.type(text); await page.keyboard.press(index < cells.length - 1 ? 'Tab' : 'Enter'); } };
  for (const row of [['Port', 'Arrived', 'Calls'], ['NLRTM', '2026-01-05', '12'], ['SGSIN', '2026-01-05', '30'], ['NLRTM', '2026-01-06', '9'], ['USLAX', '2026-01-06', '21']]) await typeRow(row);
  const useIn = panel.getByRole('button', { name: 'Use in', exact: true });
  const line = (name: RegExp) => page.getByRole('menuitem', { name });

  // Without a table, Report says it needs one like the other lines; with one, it says what it can show.
  await goTo(page, 'B3');
  await useIn.click();
  await line(/^Report…$/).click();
  const make = page.getByRole('dialog', { name: 'Make a table' });
  await make.getByLabel('Table name').fill('PortCalls');
  await make.getByRole('button', { name: 'Make table' }).click();
  await expect(make).toHaveCount(0);
  await useIn.click();
  await expect(line(/^Report….*A live table, chart, figure or comparison in a new or saved report\. You see it before it is added\./)).toBeVisible();
  await line(/^Report…/).click();
  const live = page.getByRole('dialog', { name: 'Live dataset from PortCalls' });
  await expect(live).toContainText('Then you choose the report and how it shows the rows.');
  await live.getByLabel('Name').fill('Port calls (synthetic)');
  await live.getByRole('button', { name: 'Make and add to a report' }).click();

  // The dialog: a new report, shown as a chart first; the preview is the block as the report will show it.
  const dialog = page.getByRole('dialog', { name: 'Add PortCalls to a report' });
  await expect(dialog.getByLabel('Report', { exact: true })).toBeFocused();
  await expect(dialog.getByLabel('Title of the new report')).toHaveValue('Port calls (synthetic)');
  await expect(dialog.getByRole('radio', { name: /^Chart/ })).toBeChecked();
  await expect(dialog.getByRole('radio', { name: /^Comparison/ })).toBeEnabled();
  const preview = dialog.getByRole('region', { name: 'Preview' });
  await expect(preview.getByRole('figure', { name: 'Calls by Arrived and Port' })).toBeVisible({ timeout: 20_000 });
  await expect(preview).toContainText('Live · version 1');
  await shot(page, '79-report-dialog-chart');
  // A tall dialog scrolls its choices; its buttons stay in view.
  await expect(dialog.getByRole('button', { name: 'Add to report' })).toBeInViewport({ ratio: 1 });

  // A figure: the latest day's calls, added up by the app (9 + 21 = 30 on 6 Jan).
  await dialog.getByRole('radio', { name: /^Figure/ }).check();
  await expect(preview.locator('.research-dataset-figure-value')).toHaveText('30', { timeout: 20_000 });
  // Without a title of its own the block's title says what the figure is, once (not again under the value).
  await expect(preview.getByRole('figure', { name: /^Total Calls on (6 Jan 2026|Jan 6, 2026)$/ })).toBeVisible();
  await expect(preview.locator('.research-dataset-figure-label')).toHaveCount(0);
  await expect(preview).toContainText('From 2 rows of the latest day');
  await dialog.getByLabel('Figure', { exact: true }).selectOption({ label: 'Highest' });
  await expect(preview.locator('.research-dataset-figure-value')).toHaveText('21', { timeout: 20_000 });
  await dialog.getByLabel('Of', { exact: true }).selectOption({ label: 'All rows' });
  await expect(preview.locator('.research-dataset-figure-value')).toHaveText('30', { timeout: 20_000 });
  // The Figure line says what the figure is now, as the preview does.
  await expect(dialog.getByRole('radio', { name: /^Figure ?Highest Calls\.$/ })).toBeChecked();
  await shot(page, '80-report-dialog-figure');

  // A comparison and a table preview too, then back to the chart with a title, into a new report.
  await dialog.getByRole('radio', { name: /^Comparison/ }).check();
  await expect(preview.getByRole('figure')).toContainText('Each Port: latest Calls against its 28-day average', { timeout: 20_000 });
  await dialog.getByRole('radio', { name: /^Table/ }).check();
  await expect(preview.getByRole('table')).toBeVisible({ timeout: 20_000 });
  await expect(preview.getByRole('cell').first()).toHaveText(/NLRTM|USLAX/);
  await dialog.getByRole('radio', { name: /^Chart/ }).check();
  await dialog.getByLabel('Title shown above it').fill('Calls by port (synthetic)');
  await dialog.getByLabel('Title of the new report').fill('Port calls report (synthetic)');
  await expect(preview.getByRole('figure', { name: 'Calls by port (synthetic)' })).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole('button', { name: 'Add to report' }).click();
  await expect(dialog).toHaveCount(0);

  // The report opens in its own tab with the live chart.
  await frontTab(page, 'Port calls report (synthetic)');
  const reportPanel = page.locator('.studio-tab-panel:not([hidden])');
  await expect(reportPanel.getByRole('figure', { name: 'Calls by port (synthetic)' })).toBeVisible({ timeout: 20_000 });
  await expect(reportPanel).toContainText('Made from the table PortCalls in the sheet');
  await shot(page, '81-report-with-chart');

  // Back in the sheet, the dataset lists the report as a use; Report goes to that report next.
  await (await openTabs(page, /^Untitled sheet/)).click();
  await goTo(page, 'B3');
  await status(page).getByRole('button', { name: /^Live · version 1/ }).click();
  const status_ = page.getByRole('dialog', { name: 'Live dataset: Port calls (synthetic)' });
  await expect(status_).toContainText('Report Studio: Port calls report (synthetic) · follows each version', { timeout: 20_000 });
  await page.keyboard.press('Escape');
  await useIn.click();
  await line(/^Report…/).click();
  await expect(dialog.getByLabel('Report', { exact: true }).locator('option:checked')).toHaveText(/^Port calls report \(synthetic\) · /);
  await dialog.getByRole('radio', { name: /^Figure/ }).check();
  await dialog.getByRole('radio', { name: 'Stay on version 1' }).check();
  await expect(preview).toContainText('Pinned to version 1', { timeout: 20_000 });
  await expect(preview).toContainText('Added to “Port calls report (synthetic)” at its end.');
  await shot(page, '82-report-dialog-pinned');

  // A narrow window: the choices and the preview stack, inside the window.
  await page.setViewportSize({ width: 860, height: 820 });
  await page.waitForTimeout(300);
  const box = (await dialog.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(860);
  const controls = (await dialog.locator('.ge-sheet-report-controls').boundingBox())!;
  const previewBox = (await preview.boundingBox())!;
  expect(previewBox.y).toBeGreaterThan(controls.y + controls.height - 1);
  await shot(page, '83-report-dialog-narrow');
  await page.setViewportSize({ width: 1440, height: 900 });
  await dialog.getByRole('button', { name: 'Add to report' }).click();
  await expect(dialog).toHaveCount(0);
  await frontTab(page, 'Port calls report (synthetic)');
  const figures = reportPanel.locator('figure.research-dataset');
  await expect(figures).toHaveCount(2, { timeout: 20_000 });
  await expect(figures.nth(1)).toContainText('Pinned to version 1');
  await expect(figures.nth(1).locator('.research-dataset-figure-value')).toHaveText('30');
  expect(errors).toEqual([]);
});

test('Data cleanup: remove duplicates says what goes before it goes, split text into columns with a preview, trim spaces; each one undo', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard/report-studio');
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: /Blank sheet/ }).click();
  await expect(grid(page)).toBeFocused();
  const panel = page.locator('.studio-tab-panel:not([hidden])');
  const typeRow = async (cells: string[]) => { for (const [index, text] of cells.entries()) { await page.keyboard.type(text); await page.keyboard.press(index < cells.length - 1 ? 'Tab' : 'Enter'); } };
  for (const row of [['Name', 'City', 'Score', 'Full'], ['Ana', 'Lima', '10', 'Ruiz,34,2026-01-05'], ['ana', 'Lima', '10', 'Ruiz,34,2026-01-05'], ['Ben', 'Oslo', '7', 'Ito,,2026-02-01'], ['Ben', 'Oslo', '7', 'Ito,,2026-02-01'], ['Cy', 'Rome', '12', 'Ode,51,2026-03-09']]) await typeRow(row);
  await goTo(page, 'F3');
  await page.keyboard.type('old');
  await page.keyboard.press('Enter');
  const cleanup = async (item: RegExp) => {
    await panel.getByRole('menuitem', { name: 'Data', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Data cleanup' }).click();
    await page.getByRole('menuitem', { name: item }).click();
  };
  const message = panel.locator('.ge-sheet-message');
  const valueAt = async (address: string) => { await goTo(page, address); return bar(page); };

  // Remove duplicates: the block around the cell, its header found, every column compared; the count comes first.
  await goTo(page, 'B4');
  await cleanup(/^Remove duplicates…$/);
  const dedupe = page.getByRole('dialog', { name: 'Remove duplicates' });
  await expect(dedupe.getByLabel('Cells')).toHaveValue('A1:D6');
  await expect(dedupe.getByLabel('The first row is a header (it stays)')).toBeChecked();
  await expect(dedupe.getByRole('checkbox', { name: 'Full (column D)' })).toBeChecked();
  await expect(dedupe.getByRole('status')).toHaveText('2 rows repeat an earlier row and will be removed; 3 rows stay.');
  await expect(dedupe.getByRole('button', { name: 'Remove 2 rows' })).toBeEnabled();
  await shot(page, '84-remove-duplicates');
  await dedupe.getByLabel('Match capitals (Ana and ana are different)').check();
  await expect(dedupe.getByRole('status')).toHaveText('1 row repeats an earlier row and will be removed; 4 rows stay.');
  await dedupe.getByLabel('Match capitals (Ana and ana are different)').uncheck();
  await dedupe.getByRole('button', { name: 'Select none' }).click();
  await expect(dedupe.getByRole('alert')).toHaveText('Choose at least one column to compare.');
  await expect(dedupe.getByRole('button', { name: 'Nothing to remove' })).toBeDisabled();
  // By name alone: ana repeats Ana and the second Ben repeats the first.
  await dedupe.getByRole('checkbox', { name: 'Name (column A)' }).check();
  await expect(dedupe.getByRole('status')).toHaveText('2 rows repeat an earlier row and will be removed; 3 rows stay.');
  await dedupe.getByLabel('Match capitals (Ana and ana are different)').check();
  await expect(dedupe.getByRole('status')).toHaveText('1 row repeats an earlier row and will be removed; 4 rows stay.');
  await dedupe.getByLabel('Match capitals (Ana and ana are different)').uncheck();
  await dedupe.getByRole('button', { name: 'Select all' }).click();
  await dedupe.getByRole('button', { name: 'Remove 2 rows' }).click();
  await expect(dedupe).toHaveCount(0);
  await expect(message).toContainText('2 repeated rows were removed; 3 rows stay.');
  await expect(await valueAt('A3')).toHaveValue('Ben');
  await expect(await valueAt('A4')).toHaveValue('Cy');
  await expect(await valueAt('A5')).toHaveValue('');
  await expect(await valueAt('F3')).toHaveValue('old');
  await page.keyboard.press('ControlOrMeta+Z');
  await expect(await valueAt('A3')).toHaveValue('ana');
  // The count described the removal; after undo it would be wrong, so it goes.
  await expect(message).toHaveCount(0);

  // Split text: one column; the separator is found, the preview shows the parts, and a filled cell is named first.
  await goTo(page, 'D2:D6');
  await cleanup(/^Split text to columns…$/);
  const split = page.getByRole('dialog', { name: 'Split text to columns' });
  await expect(split.getByLabel('Cells (one column)')).toHaveValue('D2:D6');
  await expect(split.getByRole('status')).toHaveText('Found a comma. The text splits into 3 columns, D to F. Spaces at the ends of each part are removed.');
  await expect(split).toContainText('1 filled cell in columns E to F is replaced. Undo puts it back.');
  const preview = split.getByRole('region', { name: 'Preview' });
  await expect(preview.getByRole('row')).toHaveCount(6);
  await expect(preview.getByRole('row').nth(1)).toHaveText('2Ruiz342026-01-05');
  await expect(split.getByRole('button', { name: 'Split and replace 1 cell' })).toBeEnabled();
  await shot(page, '85-split-text');
  await split.getByLabel('Separator', { exact: true }).selectOption({ label: 'Semicolon' });
  await expect(split.getByRole('alert')).toHaveText('No cell holds a semicolon to split at. Choose another separator.');
  await split.getByLabel('Separator', { exact: true }).selectOption({ label: 'Detect' });
  // A narrow window: the dialog stays inside the editor with its buttons in view.
  await page.setViewportSize({ width: 860, height: 820 });
  await expect(split.getByRole('button', { name: 'Split and replace 1 cell' })).toBeInViewport({ ratio: 1 });
  await shot(page, '86-split-text-narrow');
  await page.setViewportSize({ width: 1440, height: 900 });
  await split.getByRole('button', { name: 'Split and replace 1 cell' }).click();
  await expect(split).toHaveCount(0);
  await expect(await valueAt('D2')).toHaveValue('Ruiz');
  await expect(await valueAt('E2')).toHaveValue('34');
  await expect(await valueAt('E4')).toHaveValue('');
  await expect(await valueAt('F3')).toHaveValue(/2026-01-05|1\/5\/2026/);
  await expect(message).toContainText('5 cells split into 3 columns, D to F.');
  // Column F is widened for its dates (shown in the capture, not #######).
  await shot(page, '87-split-done');
  await page.keyboard.press('ControlOrMeta+Z');
  await expect(await valueAt('D2')).toHaveValue('Ruiz,34,2026-01-05');
  await expect(await valueAt('F3')).toHaveValue('old');
  await expect(message).toHaveCount(0);

  // Trim spaces: the ends go, runs of spaces become one.
  await goTo(page, 'H1');
  await page.keyboard.type('  two   words  ');
  await page.keyboard.press('Enter');
  await goTo(page, 'H1');
  await cleanup(/^Trim spaces/);
  await expect(message).toContainText('Spaces were trimmed in 1 cell.');
  await expect(bar(page)).toHaveValue('two words');
  expect(errors).toEqual([]);
});

test('notes: Shift+F2 writes a note, the corner mark and the note on hover, the cell menu edits and deletes, paste notes only, Clear > Notes, kept in an ODS file', async ({ page, context }, info) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard/report-studio');
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: /Blank sheet/ }).click();
  await expect(grid(page)).toBeFocused();
  const panel = page.locator('.studio-tab-panel:not([hidden])');
  const spoken = panel.locator('.ge-sheet-spoken');
  const message = panel.locator('.ge-sheet-message');
  const card = panel.locator('.ge-sheet-note-card');
  for (const row of [['Port', 'Calls'], ['Valencia', '41'], ['Lima', '18']]) {
    for (const [index, text] of row.entries()) { await page.keyboard.type(text); await page.keyboard.press(index ? 'Enter' : 'Tab'); }
    await page.keyboard.press('Home');
  }
  const cellBox = async (address: string) => { await goTo(page, address); return (await grid(page).boundingBox())!; };

  // Shift+F2 opens the note box next to the cell, with the caret in it; Escape keeps the note and gives back the keys.
  await goTo(page, 'B2');
  await page.keyboard.press('Shift+F2');
  const box = page.getByRole('dialog', { name: 'Note on B2' });
  await expect(box.getByLabel('Note on B2')).toBeFocused();
  await page.keyboard.type('From the port authority report.');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Check the March figure.');
  await shot(page, '88-note-writing');
  await page.keyboard.press('Escape');
  await expect(box).toHaveCount(0);
  await expect(grid(page)).toBeFocused();
  await expect(spoken).toHaveText('B2, 41, note: From the port authority report.\nCheck the March figure.');
  await expect(bar(page)).toHaveValue('41');
  // Typing in the cell keeps its note.
  await page.keyboard.type('42');
  await page.keyboard.press('Enter');
  await goTo(page, 'B2');
  await expect(spoken).toContainText('B2, 42, note: From the port authority report.');

  // Resting the pointer on the cell shows the note beside it; it goes when the pointer leaves.
  const b2 = await cellBox('B2');
  await goTo(page, 'D6');
  await page.mouse.move(b2.x + b2.width / 2, b2.y + b2.height / 2);
  await expect(card).toHaveText('From the port authority report.\nCheck the March figure.');
  const cardBox = (await card.boundingBox())!;
  expect(cardBox.x).toBeGreaterThanOrEqual(b2.x + b2.width);
  await shot(page, '89-note-hover');
  await page.mouse.move(b2.x + b2.width / 2, b2.y + b2.height * 3);
  await expect(card).toHaveCount(0);

  // The cell menu edits the note: leaving the box by clicking another cell keeps what was written.
  await page.mouse.click(b2.x + b2.width / 2, b2.y + b2.height / 2, { button: 'right' });
  const cellMenu = page.getByRole('menu', { name: 'Cell actions' });
  await expect(cellMenu.getByRole('menuitem', { name: 'Delete note' })).toBeVisible();
  await cellMenu.getByRole('menuitem', { name: 'Edit note' }).click();
  await expect(box.getByLabel('Note on B2')).toBeFocused();
  // The caret starts at the end of the note.
  await page.keyboard.type(' Checked.');
  const a3 = await panel.locator('.ge-sheet-grid').boundingBox();
  await page.mouse.click(a3!.x + 90, b2.y + b2.height * 2.5);
  await expect(box).toHaveCount(0);
  await goTo(page, 'B2');
  await expect(spoken).toContainText('Check the March figure. Checked.');
  await panel.getByRole('menuitem', { name: 'Edit', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'Undo edit note' })).toBeVisible();
  await page.keyboard.press('Escape');

  // A long note fades in the card, which says how to read all of it.
  await goTo(page, 'A3');
  await page.keyboard.press('Shift+F2');
  await page.getByRole('dialog', { name: 'Note on A3' }).getByLabel('Note on A3').fill('Calls counted from the harbour log, one line per ship. '.repeat(24).trim());
  await page.keyboard.press('ControlOrMeta+Enter');
  const a3Box = await cellBox('A3');
  await goTo(page, 'D6');
  await page.mouse.move(a3Box.x + a3Box.width / 2, a3Box.y + a3Box.height / 2);
  await expect(card).toContainText('Edit note shows all of it (Shift+F2).');
  await shot(page, '90-note-long');
  await page.mouse.move(a3Box.x + a3Box.width / 2, a3Box.y + a3Box.height * 4);

  // Paste special › Notes only writes the note and leaves the cell's value.
  await goTo(page, 'B2');
  await page.keyboard.press('ControlOrMeta+C');
  await goTo(page, 'B3');
  await panel.getByRole('menuitem', { name: 'Edit', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Paste special' }).click();
  await page.getByRole('menuitem', { name: 'Notes only' }).click();
  await goTo(page, 'B3');
  await expect(spoken).toContainText('B3, 18, note: From the port authority report.');

  // Clear › Notes removes the notes in the selection and says how many; the values stay.
  await goTo(page, 'A1:B3');
  await panel.getByRole('menuitem', { name: 'Edit', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Clear', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Notes', exact: true }).click();
  await expect(message).toContainText('3 notes were deleted.');
  await goTo(page, 'B3');
  await expect(spoken).toHaveText('B3, 18');
  await page.keyboard.press('ControlOrMeta+Z');
  await expect(message).toHaveCount(0);
  await goTo(page, 'B3');
  await expect(spoken).toContainText('note: From the port authority report.');

  // A narrow window: the box stays inside the grid with its buttons in view.
  await page.setViewportSize({ width: 860, height: 820 });
  await goTo(page, 'B2');
  await page.keyboard.press('Shift+F2');
  await expect(box.getByRole('button', { name: 'Done' })).toBeInViewport({ ratio: 1 });
  await expect(box.getByRole('button', { name: 'Delete note' })).toBeInViewport({ ratio: 1 });
  // Each tab's icon keeps its size when the tab narrows and its title wraps.
  for (const width of await page.locator('.studio-document-tab [role=tab] > svg').evaluateAll(icons => icons.map(icon => icon.getBoundingClientRect().width))) expect(width).toBeGreaterThanOrEqual(12);
  await shot(page, '91-note-narrow');
  await box.getByRole('button', { name: 'Done' }).click();
  await expect(grid(page)).toBeFocused();
  await page.setViewportSize({ width: 1440, height: 900 });

  // Out to ODS and back: the notes return on their cells.
  await page.getByRole('menuitem', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Download' }).hover();
  const downloading = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'OpenDocument spreadsheet (.ods)' }).click();
  const saved = info.outputPath('notes.ods');
  await (await downloading).saveAs(saved);
  await page.getByLabel('Open a spreadsheet file').setInputFiles(saved);
  await expect(page.getByRole('toolbar', { name: 'Formatting' })).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => page.locator('.studio-tab-panel:not([hidden]) .ge-sheet-spoken').textContent()).toContain('A1, Port');
  await goTo(page, 'B2');
  await expect(page.locator('.studio-tab-panel:not([hidden]) .ge-sheet-spoken')).toHaveText('B2, 42, note: From the port authority report.\nCheck the March figure. Checked.');
  await goTo(page, 'A3');
  await expect(page.locator('.studio-tab-panel:not([hidden]) .ge-sheet-spoken')).toContainText('note: Calls counted from the harbour log');
  expect(errors).toEqual([]);
});

test('named ranges: the name box names the selection, the formula list offers names, Data › Named ranges adds, renames (formulas follow), deletes and goes to; kept in xlsx', async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard/report-studio');
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: /Blank sheet/ }).click();
  await expect(grid(page)).toBeFocused();
  const panel = page.locator('.studio-tab-panel:not([hidden])');
  const spoken = panel.locator('.ge-sheet-spoken');
  const message = panel.locator('.ge-sheet-message');
  for (const row of [['Port', 'Calls'], ['Valencia', '41'], ['Lima', '18'], ['Durban', '27']]) {
    for (const [index, text] of row.entries()) { await page.keyboard.type(text); await page.keyboard.press(index ? 'Enter' : 'Tab'); }
    await page.keyboard.press('Home');
  }

  // A new name typed in the name box names the selected cells (Excel); the box then shows the name.
  await goTo(page, 'B2:B4');
  await goTo(page, 'PortCalls');
  await expect(message).toContainText('“PortCalls” now stands for B2:B4.');
  await expect(nameBox(page)).toHaveValue('PortCalls');
  await expect(grid(page)).toBeFocused();
  await shot(page, '92-name-box-named');
  // A name that breaks the rules is explained, and nothing is named.
  await goTo(page, 'port calls');
  await expect(panel.getByText('To name the selected cells, use a name that starts with a letter or an underscore and has no spaces.')).toBeVisible();
  await page.keyboard.press('Escape');

  // The formula list offers the workbook's names first; Tab writes the name with no bracket.
  await goTo(page, 'D1');
  await page.keyboard.type('=SUM(po');
  const list = page.getByRole('listbox', { name: 'Names and functions' });
  await expect(list.getByRole('option').first()).toHaveText('PortCalls');
  await expect(panel.locator('.ge-sheet-complete-about')).toHaveText('Name: stands for Sheet1!$B$2:$B$4');
  await shot(page, '93-name-in-formula-list');
  await page.keyboard.press('Tab');
  await expect(bar(page)).toHaveValue('=SUM(PortCalls');
  await page.keyboard.press('Enter');
  await goTo(page, 'D1');
  await expect(spoken).toHaveText('D1, 86');

  // Data › Named ranges: the list, with how many formulas use each name; add a name for a number.
  await panel.getByRole('menuitem', { name: 'Data', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Named ranges…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Named ranges' });
  await expect(dialog.getByLabel('Name', { exact: true })).toBeFocused();
  await expect(dialog.getByLabel('Stands for')).toHaveValue('=Sheet1!$D$1');
  const row = (name: string) => dialog.locator('li', { has: page.locator('.ge-sheet-names-name', { hasText: new RegExp(`^${name}$`) }) });
  await expect(row('PortCalls')).toContainText('=Sheet1!$B$2:$B$4');
  await expect(row('PortCalls')).toContainText('Used by 1 formula');
  await page.keyboard.type('Rate');
  await dialog.getByLabel('Stands for').fill('=0.1');
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('status')).toHaveText('Added the name “Rate”. Undo takes it back.');
  await expect(dialog.getByLabel('Name', { exact: true })).toBeFocused();
  await expect(dialog.locator('.ge-sheet-names-name')).toHaveText(['PortCalls', 'Rate']);
  await expect(row('Rate')).toContainText('No formula uses it yet');
  await expect(dialog.getByLabel('Stands for')).toHaveValue('=Sheet1!$D$1');
  await expect(message).toHaveCount(0);
  // A name already in use is refused as it is typed.
  await page.keyboard.type('rate');
  await expect(dialog.getByRole('alert')).toHaveText('The workbook already has a name “Rate”.');
  await dialog.getByLabel('Name', { exact: true }).fill('');
  await shot(page, '94-named-ranges-dialog');

  // Rename: the dialog says which formulas follow; the formula in D1 then uses the new name.
  await dialog.getByRole('button', { name: 'Edit PortCalls' }).click();
  const editName = dialog.locator('li.is-editing').getByLabel('Name', { exact: true });
  await expect(editName).toBeFocused();
  await editName.fill('Port_calls_2025');
  await expect(dialog.locator('li.is-editing')).toContainText('Saving writes “Port_calls_2025” in the formula that uses “PortCalls”.');
  await shot(page, '95-named-range-rename');
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('status')).toHaveText('Renamed “PortCalls” to “Port_calls_2025” in 1 formula. Undo takes it back.');
  await expect(dialog.getByRole('button', { name: 'Edit Port_calls_2025' })).toBeFocused();

  // Delete asks first when formulas use the name; Keep it goes back to the row.
  await dialog.getByRole('button', { name: 'Delete Port_calls_2025' }).click();
  await expect(dialog.locator('li.is-confirming')).toContainText('1 formula uses “Port_calls_2025”. After the delete it shows #NAME? until a name “Port_calls_2025” is added again.');
  await shot(page, '96-named-range-delete');
  await dialog.getByRole('button', { name: 'Keep it' }).click();
  await expect(dialog.getByRole('button', { name: 'Edit Port_calls_2025' })).toBeFocused();
  // A name no formula uses goes at once.
  await dialog.getByRole('button', { name: 'Delete Rate' }).click();
  await expect(dialog.getByRole('status')).toHaveText('Deleted the name “Rate”. Undo takes it back.');
  await expect(dialog.locator('.ge-sheet-names-name')).toHaveText(['Port_calls_2025']);

  // Go to selects the name's cells and closes the dialog.
  await dialog.getByRole('button', { name: 'Go to Port_calls_2025' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(grid(page)).toBeFocused();
  await expect(nameBox(page)).toHaveValue('Port_calls_2025');
  // The name box grows to show the whole name.
  expect(await nameBox(page).evaluate(input => input.scrollWidth <= input.clientWidth)).toBe(true);
  await goTo(page, 'D1');
  await expect(bar(page)).toHaveValue('=SUM(Port_calls_2025)');
  await panel.getByRole('menuitem', { name: 'Edit', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'Undo delete name' })).toBeVisible();
  await page.keyboard.press('Escape');

  // A narrow window: the form stacks and every button stays in view.
  await page.setViewportSize({ width: 860, height: 820 });
  const here = (await grid(page).boundingBox())!;
  await page.mouse.click(here.x + here.width / 2, here.y + here.height / 2, { button: 'right' });
  await page.getByRole('menu', { name: 'Cell actions' }).getByRole('menuitem', { name: 'Name these cells…' }).click();
  await expect(dialog.getByRole('button', { name: 'Add' })).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByRole('button', { name: 'Done' })).toBeInViewport({ ratio: 1 });
  await shot(page, '97-named-ranges-narrow');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await page.setViewportSize({ width: 1440, height: 900 });

  // Out to xlsx and back: the name and the formula that uses it.
  await page.getByRole('menuitem', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Download' }).hover();
  const downloading = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'Excel workbook (.xlsx)' }).click();
  const saved = info.outputPath('names.xlsx');
  await (await downloading).saveAs(saved);
  await page.getByLabel('Open a spreadsheet file').setInputFiles(saved);
  await expect(page.getByRole('toolbar', { name: 'Formatting' })).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => page.locator('.studio-tab-panel:not([hidden]) .ge-sheet-spoken').textContent()).toContain('A1, Port');
  await goTo(page, 'Port_calls_2025');
  await expect(nameBox(page)).toHaveValue('Port_calls_2025');
  await expect(bar(page)).toHaveValue('41');
  await goTo(page, 'D1');
  await expect(page.locator('.studio-tab-panel:not([hidden]) .ge-sheet-spoken')).toHaveText('D1, 86');
  expect(errors).toEqual([]);
});

test('data validation: Insert › Dropdown makes a list, the button and Alt+Down open it, a refused value says why, a warned value is outlined, help shows on select; kept in xlsx', async ({ page }, info) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard/report-studio');
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: /Blank sheet/ }).click();
  await expect(grid(page)).toBeFocused();
  const panel = page.locator('.studio-tab-panel:not([hidden])');
  const spoken = panel.locator('.ge-sheet-spoken');
  const message = panel.locator('.ge-sheet-message');
  for (const row of [['Port', 'Status', 'Calls'], ['Valencia'], ['Lima'], ['Durban']]) {
    for (const [index, text] of row.entries()) { await page.keyboard.type(text); await page.keyboard.press(index < row.length - 1 ? 'Tab' : 'Enter'); }
    await page.keyboard.press('Home');
  }
  const cellBox = async (address: string) => { await goTo(page, address); return (await grid(page).boundingBox())!; };

  // Insert › Dropdown: the dialog opens with a list ready and the kind of rule focused.
  await goTo(page, 'B2:B4');
  await panel.getByRole('menuitem', { name: 'Insert', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Dropdown' }).click();
  const dialog = page.getByRole('dialog', { name: 'Data validation' });
  await expect(dialog.getByLabel('Allow')).toBeFocused();
  await expect(dialog.getByLabel('Allow')).toHaveValue('list');
  await expect(dialog.getByLabel('Cells', { exact: true })).toHaveValue('B2:B4');
  // Saving with no items says what is missing; nothing is set.
  await dialog.getByRole('button', { name: 'Save rule' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Type the items, separated by commas');
  await dialog.getByLabel('Items, separated by commas').fill('Open, Closed, On hold');
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await dialog.locator('summary', { hasText: 'Help and messages' }).click();
  await dialog.getByLabel('Help title').fill('Status');
  await dialog.getByLabel('Help shown when a cell is selected').fill('Where the port stands this week.');
  await shot(page, '98-validation-dialog-list');
  await dialog.getByRole('button', { name: 'Save rule' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(grid(page)).toBeFocused();
  await expect(message).toContainText('B2:B4 now offers a list. Undo takes it back.');

  // The selected cell says it has a list and shows its help; Alt+Down opens the list.
  await goTo(page, 'B2');
  await expect(spoken).toHaveText('B2, empty, has a list: Alt+Down Arrow opens it, Status: Where the port stands this week.');
  const help = panel.locator('.ge-sheet-rule-help');
  await expect(help).toContainText('Status');
  await expect(help).toContainText('Where the port stands this week.');
  await shot(page, '99-validation-help-on-select');
  await page.keyboard.press('Alt+ArrowDown');
  const list = page.getByRole('listbox', { name: 'List for B2' });
  await expect(list.getByRole('option')).toHaveText(['Open', 'Closed', 'On hold']);
  await expect(help).toHaveCount(0);
  await shot(page, '100-validation-list-open');
  await list.getByRole('option', { name: 'On hold' }).click();
  await expect(list).toHaveCount(0);
  await expect(grid(page)).toBeFocused();
  await expect(bar(page)).toHaveValue('On hold');

  // The button on the cell opens the list; type-ahead and Enter choose.
  const b3 = await cellBox('B3');
  await page.mouse.click(b3.x + b3.width - 11, b3.y + b3.height / 2);
  const list3 = page.getByRole('listbox', { name: 'List for B3' });
  await expect(list3).toBeVisible();
  await page.keyboard.type('c');
  await page.keyboard.press('Enter');
  await expect(list3).toHaveCount(0);
  await goTo(page, 'B3');
  await expect(bar(page)).toHaveValue('Closed');
  await panel.getByRole('menuitem', { name: 'Edit', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'Undo choose from the list in B3' })).toBeVisible();
  await page.keyboard.press('Escape');

  // A value the list does not hold is refused: the cell stays open and says why; Escape keeps the cell as it was.
  await goTo(page, 'B4');
  await page.keyboard.type('Shut');
  await page.keyboard.press('Enter');
  const problem = panel.locator('.ge-sheet-problem');
  await expect(problem).toHaveText('Choose one of the list’s items: Open, Closed, On hold. Escape keeps the cell as it was.');
  await shot(page, '101-validation-refused');
  await page.keyboard.press('Escape');
  await expect(problem).toHaveCount(0);
  await expect(bar(page)).toHaveValue('');
  // The list matches without case, as both suites do.
  await page.keyboard.type('open');
  await page.keyboard.press('Enter');
  await goTo(page, 'B4');
  await expect(bar(page)).toHaveValue('open');

  // Data › Data validation: whole numbers from 0 to 100, kept with a warning when broken.
  await goTo(page, 'C2:C4');
  await panel.getByRole('menuitem', { name: 'Data', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Data validation…' }).click();
  await expect(dialog.getByLabel('Allow')).toBeFocused();
  await dialog.getByLabel('Allow').selectOption('whole');
  await dialog.getByLabel('Lowest').fill('0');
  await dialog.getByLabel('Highest').fill('100');
  await dialog.getByLabel('If a value breaks the rule').selectOption('warning');
  // Enter in a text field saves, as in the other dialogs.
  await dialog.getByLabel('Highest').press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(message).toContainText('C2:C4 now checks what is typed. Undo takes it back.');
  await goTo(page, 'C2');
  for (const text of ['41', '250', '18']) { await page.keyboard.type(text); await page.keyboard.press('Enter'); }
  await expect(message).toHaveText(/C3 keeps a value its rule does not take\. Type a whole number from 0 to 100\./);
  await goTo(page, 'C3');
  await expect(spoken).toHaveText('C3, 250, not valid: Type a whole number from 0 to 100.');
  await goTo(page, 'A6');
  await shot(page, '102-validation-warned-outline');

  // A narrow window: the dialog for cells with a rule says so, and its buttons stay in view.
  await page.setViewportSize({ width: 860, height: 820 });
  await goTo(page, 'C2');
  const here = (await grid(page).boundingBox())!;
  await page.mouse.click(here.x + here.width / 2, here.y + here.height / 2, { button: 'right' });
  await page.getByRole('menu', { name: 'Cell actions' }).getByRole('menuitem', { name: 'Data validation…' }).click();
  await expect(dialog.locator('.ge-sheet-dialog-note')).toContainText('These cells have a rule: Whole number');
  await expect(dialog.getByLabel('Lowest')).toHaveValue('0');
  // The rule covers more cells than the selection: Excel's choice to change it on all of them.
  await dialog.getByLabel('Apply to every cell with this rule (C2:C4)').check();
  await expect(dialog.getByLabel('Cells', { exact: true })).toHaveValue('C2:C4');
  await expect(dialog.getByRole('button', { name: 'Remove rule' })).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByRole('button', { name: 'Save rule' })).toBeInViewport({ ratio: 1 });
  await shot(page, '103-validation-dialog-narrow');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await page.setViewportSize({ width: 1440, height: 900 });

  // Out to xlsx and back: the list, its help and the number rule with the value it marks.
  await page.getByRole('menuitem', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Download' }).hover();
  const downloading = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'Excel workbook (.xlsx)' }).click();
  const saved = info.outputPath('rules.xlsx');
  await (await downloading).saveAs(saved);
  await page.getByLabel('Open a spreadsheet file').setInputFiles(saved);
  await expect(page.getByRole('toolbar', { name: 'Formatting' })).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => page.locator('.studio-tab-panel:not([hidden]) .ge-sheet-spoken').textContent()).toContain('A1, Port');
  await goTo(page, 'B2');
  await expect(page.locator('.studio-tab-panel:not([hidden]) .ge-sheet-spoken')).toHaveText('B2, On hold, has a list: Alt+Down Arrow opens it, Status: Where the port stands this week.');
  await page.keyboard.press('Alt+ArrowDown');
  // The list opens on the cell's value, marked as chosen.
  const reopened = page.getByRole('listbox', { name: 'List for B2' });
  await expect(reopened.getByRole('option')).toHaveText(['Open', 'Closed', '✓On hold']);
  await expect(reopened.getByRole('option', { name: 'On hold' })).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Escape');
  await goTo(page, 'C3');
  await expect(page.locator('.studio-tab-panel:not([hidden]) .ge-sheet-spoken')).toHaveText('C3, 250, not valid: Type a whole number from 0 to 100.');
  expect(errors).toEqual([]);
});

test('conditional formatting: Format › Conditional formatting writes a rule shown as it is written, the list orders, changes and deletes rules, a data bar and icons, Escape steps back, undo; rules follow copy, paste and fill', async ({ page, context }) => {
  test.setTimeout(150_000);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard/report-studio');
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: /Blank sheet/ }).click();
  await expect(grid(page)).toBeFocused();
  const panel = page.locator('.studio-tab-panel:not([hidden])');
  const message = panel.locator('.ge-sheet-message');
  for (const row of [['Port', 'Calls', 'Delay h'], ['Valencia', '41', '3'], ['Lima', '86', '12'], ['Durban', '23', '0'], ['Santos', '64', '7'], ['Busan', '120', '2']]) {
    for (const [index, text] of row.entries()) { await page.keyboard.type(text); await page.keyboard.press(index < row.length - 1 ? 'Tab' : 'Enter'); }
    await page.keyboard.press('Home');
  }
  // Where a cell is in the sheet's drawing (the drawing moves down when a message shows); the colour painted just inside
  // the cell's left edge (numbers sit at the right).
  const canvas = panel.locator('.ge-sheet-canvas');
  const points: Record<string, { x: number; y: number }> = {};
  for (const address of ['B2', 'B3', 'B5', 'B6', 'C3', 'C4', 'D4']) {
    await goTo(page, address);
    const [cell, drawing] = [(await grid(page).boundingBox())!, (await canvas.boundingBox())!];
    points[address] = { x: cell.x - drawing.x + 5, y: cell.y - drawing.y + cell.height / 2 };
  }
  const colourAt = (address: string) => canvas.evaluate((element: HTMLCanvasElement, { x, y }) => {
    const scale = element.width / element.getBoundingClientRect().width;
    const data = element.getContext('2d')!.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data;
    return `${data[0]},${data[1]},${data[2]}`;
  }, points[address]);
  // Light red (#ffc7ce), seen through the selection's tint where the cell is selected.
  const reddish = async (address: string) => { const [r, g, b] = (await colourAt(address)).split(',').map(Number); return r > 200 && r - g > 25 && r - b > 15; };

  // With no rule on the selection, the panel opens on a new rule for it; the sheet stays in view.
  await goTo(page, 'B2:B6');
  await panel.getByRole('menuitem', { name: 'Format', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Conditional formatting…' }).click();
  const rules = page.getByRole('dialog', { name: 'Conditional formatting' });
  await expect(rules.getByRole('heading', { name: 'New rule' })).toBeVisible();
  await expect(rules.getByLabel('Apply to')).toBeFocused();
  await expect(rules.getByLabel('Apply to')).toHaveValue('B2:B6');
  await expect(rules.getByLabel('Value is')).toHaveValue('greater');
  // Saving with no value says what is missing.
  await rules.getByRole('button', { name: 'Save rule' }).click();
  await expect(rules.getByRole('alert')).toBeVisible();
  await rules.getByLabel('Value', { exact: true }).fill('60');
  await expect(rules.getByRole('alert')).toHaveCount(0);
  // The rule shows on the sheet as it is written, before it is saved.
  await expect.poll(() => reddish('B3')).toBe(true);
  expect(await reddish('B2')).toBe(false);
  await page.mouse.move(10, 10);
  await shot(page, '104-format-rule-preview');
  await rules.getByRole('button', { name: 'Save rule' }).click();
  await expect(message).toContainText('Added a format rule on B2:B6. Undo takes it back.');
  await expect(rules.getByRole('heading', { name: 'Conditional formatting' })).toBeVisible();
  const listed = rules.getByRole('list', { name: 'Rules, the first applies first' }).getByRole('listitem');
  await expect(listed).toHaveCount(1);
  await expect(listed.first()).toContainText('Value greater than 60');
  await expect(listed.first()).toContainText('B2:B6');
  await expect.poll(() => reddish('B6')).toBe(true);
  expect(await reddish('B5')).toBe(true);
  expect(await reddish('B2')).toBe(false);

  // A data bar on other cells: the list turns to the sheet's rules so the new rule is in view, first.
  await rules.getByRole('button', { name: 'Add a rule' }).click();
  await expect(rules.getByRole('heading', { name: 'New rule' })).toBeVisible();
  await rules.getByLabel('Apply to').fill('C2:C6');
  await rules.getByLabel('Format cells if').selectOption('bar');
  await expect(rules.getByRole('radiogroup', { name: 'Bar colour' }).getByRole('radio').first()).toHaveAttribute('aria-checked', 'true');
  await rules.getByRole('button', { name: 'Save rule' }).click();
  await expect(rules.getByRole('radio', { name: 'This sheet' })).toHaveAttribute('aria-checked', 'true');
  await expect(listed).toHaveCount(2);
  await expect(listed.nth(0)).toContainText('Data bar');
  await expect(listed.nth(0)).toContainText('C2:C6');
  // The longest bar is the highest number (12 hours); zero has none.
  await expect.poll(async () => { const [r, g, b] = (await colourAt('C3')).split(',').map(Number); return b - r > 40 && b - g > 10; }).toBe(true);
  expect(await colourAt('C4')).toBe(await colourAt('D4'));
  await page.mouse.move(10, 10);
  await shot(page, '105-format-rules-list');

  // Order: the value rule moves up and the list says so; Move up is off for the first rule.
  await listed.nth(1).getByRole('button', { name: 'Move up: applies before the rule above' }).click();
  await expect(message).toContainText('Moved the format rule up');
  await expect(listed.nth(0)).toContainText('Value greater than 60');
  await expect(listed.nth(0).getByRole('button', { name: 'Move up: applies before the rule above' })).toBeDisabled();

  // A rule opens to change it: 60 becomes 80, so 64 is no longer marked.
  await listed.nth(0).getByRole('button', { name: /Value greater than 60, on B2:B6/ }).click();
  await expect(rules.getByRole('heading', { name: 'Change rule' })).toBeVisible();
  await expect(rules.getByLabel('Value', { exact: true })).toHaveValue('60');
  await rules.getByLabel('Value', { exact: true }).fill('80');
  await rules.getByLabel('Value', { exact: true }).press('Enter');
  await expect(message).toContainText('Changed the format rule.');
  await expect(listed.nth(0)).toContainText('Value greater than 80');
  await expect.poll(() => reddish('B5')).toBe(false);
  expect(await reddish('B3')).toBe(true);

  // Icons on the calls: the editor lists each icon from the highest down with where it starts.
  await rules.getByRole('button', { name: 'Add a rule' }).click();
  await rules.getByLabel('Apply to').fill('B2:B6');
  await rules.getByLabel('Format cells if').selectOption('icons');
  await rules.getByLabel('Icon set').selectOption('3TrafficLights1');
  await expect(rules.getByLabel('Icon 1: from')).toHaveValue('from');
  await expect(rules.getByLabel('Icon 1: value')).toHaveValue('67');
  await page.mouse.move(10, 10);
  await shot(page, '106-format-icons-editor');
  // Escape in the editor goes back to the list and drops the unsaved rule.
  await page.keyboard.press('Escape');
  await expect(rules.getByRole('heading', { name: 'Conditional formatting' })).toBeVisible();
  await expect(listed).toHaveCount(2);

  // Delete, then Escape closes the panel and the grid takes the keys again; undo brings the rule back.
  await listed.nth(1).getByRole('button', { name: 'Delete rule' }).click();
  await expect(message).toContainText('Deleted the format rule.');
  await expect(listed).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(rules).toHaveCount(0);
  await expect(grid(page)).toBeFocused();
  await panel.getByRole('menuitem', { name: 'Edit', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Undo delete a format rule' }).click();
  await expect.poll(async () => { const [r, , b] = (await colourAt('C3')).split(',').map(Number); return b - r > 40; }).toBe(true);

  // Copy and paste bring a cell's rules, as in both suites: the bar reaches E3 and joins the same rule; Fill down takes it
  // further with the number.
  await goTo(page, 'C3');
  await page.keyboard.press('ControlOrMeta+C');
  await goTo(page, 'E3');
  await page.keyboard.press('ControlOrMeta+V');
  await expect(bar(page)).toHaveValue('12');
  await goTo(page, 'E3:E5');
  await page.keyboard.press('ControlOrMeta+D');

  // A narrow window, opened from the cell menu on a cell with a rule: the list, with its buttons in view.
  await page.setViewportSize({ width: 860, height: 820 });
  await goTo(page, 'C3');
  const here = (await grid(page).boundingBox())!;
  await page.mouse.click(here.x + here.width / 2, here.y + here.height / 2, { button: 'right' });
  await page.getByRole('menu', { name: 'Cell actions' }).getByRole('menuitem', { name: 'Conditional formatting…' }).click();
  await expect(rules.getByRole('radio', { name: 'Selected cells' })).toHaveAttribute('aria-checked', 'true');
  await expect(listed).toHaveCount(1);
  await expect(listed.first()).toContainText('Data bar');
  await expect(listed.first()).toContainText('C2:C6, E3:E5');
  await expect(rules.getByRole('button', { name: 'Add a rule' })).toBeInViewport({ ratio: 1 });
  await expect(rules.getByRole('button', { name: 'Clear selected cells' })).toBeInViewport({ ratio: 1 });
  await page.mouse.move(10, 10);
  await shot(page, '107-format-rules-narrow');
  // Find takes the same place: opening it closes the rules.
  await panel.getByRole('menuitem', { name: 'Edit', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Find…' }).click();
  await expect(rules).toHaveCount(0);
  await expect(page.getByRole('search', { name: 'Find and replace' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('formula auditing traces precedents and dependents, compares returning files selectively, and restores earlier versions', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto('/dashboard/report-studio');
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: /Blank sheet/ }).click();
  await expect(page.getByRole('toolbar', { name: 'Formatting' })).toBeVisible();
  const panel = page.locator('.studio-tab-panel:not([hidden])');
  const writeCell = async (address: string, text: string) => {
    await goTo(page, address);
    await page.keyboard.type(text);
    await page.keyboard.press('Enter');
  };

  // Build a multi-hop formula chain: A1=10, A2=20, B1==A1+A2, C1==B1*2
  await writeCell('A1', '10');
  await writeCell('A2', '20');
  await writeCell('B1', '=A1+A2');
  await writeCell('C1', '=B1*2');
  await goTo(page, 'C1');
  await expect(bar(page)).toHaveValue('=B1*2');

  // 1. Formula auditing: Trace precedents on C1, then Step deeper to reach A1 and A2
  await panel.getByRole('menuitem', { name: 'View', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Formula auditing' }).hover();
  await page.getByRole('menuitem', { name: 'Trace precedents' }).click();

  const traceBar = panel.getByRole('region', { name: 'Formula auditing' });
  await expect(traceBar).toBeVisible();
  await expect(traceBar).toContainText('Precedents of C1');
  await expect(traceBar.getByRole('button', { name: 'B1' })).toBeVisible();
  await expect(traceBar.getByRole('button', { name: 'Step deeper' })).toBeVisible();
  await traceBar.getByRole('button', { name: 'Step deeper' }).click();
  await expect(traceBar).toContainText('depth 2');
  await expect(traceBar.getByRole('button', { name: 'A1' })).toBeVisible();
  await expect(traceBar.getByRole('button', { name: 'A2' })).toBeVisible();
  await shot(page, '108-formula-trace-precedents');

  // Click target chip A1 to jump to it, then trace dependents of A1
  await traceBar.getByRole('button', { name: 'A1' }).click();
  await expect(nameBox(page)).toHaveValue('A1');
  await panel.getByRole('menuitem', { name: 'View', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Formula auditing' }).hover();
  await page.getByRole('menuitem', { name: 'Trace dependents' }).click();
  await expect(traceBar).toContainText('Dependents of A1');
  await expect(traceBar.getByRole('button', { name: 'B1' })).toBeVisible();
  await traceBar.getByRole('button', { name: 'Remove arrows' }).click();
  await expect(traceBar).toHaveCount(0);

  // 2. Save checkpoint #1, edit A1 -> 99, save checkpoint #2, then inspect & restore checkpoint #1 via Earlier versions
  await panel.getByRole('menuitem', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Save to Memory' }).click();
  await expect(panel.locator('.ge-sheet-save')).toContainText('Saved to Memory', { timeout: 15_000 });

  await writeCell('A1', '99');
  await panel.getByRole('menuitem', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Save to Memory' }).click();
  await expect(panel.locator('.ge-sheet-save')).toContainText('Saved to Memory', { timeout: 15_000 });

  await panel.getByRole('menuitem', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Earlier versions…' }).click();
  const versionsDialog = page.getByRole('dialog', { name: 'Earlier versions' });
  await expect(versionsDialog).toBeVisible();
  const versionButtons = versionsDialog.locator('.ge-sheet-version-button');
  await expect.poll(() => versionButtons.count(), { timeout: 10_000 }).toBeGreaterThanOrEqual(2);
  // Click the earlier (second) version and verify the diff preview shows A1 changing back
  await versionButtons.nth(1).click();
  await expect(versionsDialog).toContainText('A1', { timeout: 10_000 });
  await shot(page, '109-earlier-versions-dialog');
  await versionsDialog.getByRole('button', { name: 'Restore this version' }).click();
  await expect(versionsDialog).toHaveCount(0);
  await goTo(page, 'A1');
  await expect(bar(page)).toHaveValue('10');

  // Undo restores A1=99 cleanly in one step
  await page.keyboard.press('ControlOrMeta+Z');
  await goTo(page, 'A1');
  await expect(bar(page)).toHaveValue('99');

  // 3. Compare with a file… (returning/edited external .xlsx workbook with selective acceptance)
  const returningDoc = emptySheetDocument('external-return', 'Returned edits');
  returningDoc.sheets[0].cells = {
    A1: { v: 150 },
    A2: { v: 250 },
    B1: { f: 'A1+A2', v: 400 },
    C1: { f: 'B1*2', v: 800 },
  };
  const returningBytes = (await saveXlsxFile(returningDoc)).bytes;
  await panel.locator('input[type="file"][accept=".xlsx,.xlsm,.ods,.csv"]').setInputFiles({
    name: 'returned-edits.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: returningBytes,
  });
  const revDialog = page.getByRole('dialog', { name: /Review changes from returned-edits\.xlsx/ });
  await expect(revDialog).toBeVisible({ timeout: 10_000 });
  // Only A1 (99 -> 150) and A2 (20 -> 250) changed; unchanged formulas B1 & C1 must NOT show up as false diffs!
  await expect(revDialog.locator('.ge-sheet-revision-item')).toHaveCount(2);
  await expect(revDialog).toContainText('Sheet1!A1');
  await expect(revDialog).toContainText('Sheet1!A2');
  const a2Item = revDialog.locator('.ge-sheet-revision-item', { hasText: 'Sheet1!A2' }).first();
  await a2Item.locator('input[type="checkbox"]').uncheck();
  await shot(page, '110-returning-file-revision-dialog');
  await revDialog.getByRole('button', { name: /Accept 1 change/ }).click();
  await expect(revDialog).toHaveCount(0);

  // Verify A1 accepted (150) and A2 stayed untouched (20)
  await goTo(page, 'A1');
  await expect(bar(page)).toHaveValue('150');
  await goTo(page, 'A2');
  await expect(bar(page)).toHaveValue('20');

  // Undo reverts selective acceptance in one step
  await page.keyboard.press('ControlOrMeta+Z');
  await goTo(page, 'A1');
  await expect(bar(page)).toHaveValue('99');
  expect(errors).toEqual([]);
});
