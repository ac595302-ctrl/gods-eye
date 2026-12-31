import { expect, test, type Page, type TestInfo } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { emptySheetDocument, type SheetDocument } from '../../src/platform/sheets/shared/sheetDocument';
import { openSheetFile, saveXlsxFile } from '../../src/platform/sheets/server/sheetFiles';
import { emptyStudioDocument, type StudioDocument } from '../../src/platform/documents/shared/docModel';
import { openDocFile, saveDocxFile } from '../../src/platform/documents/server/docFiles';
import { emptyDeckDocument, type DeckDocument } from '../../src/platform/decks/shared/deckModel';
import { openDeckFile, savePptxFile } from '../../src/platform/decks/server/deckFiles';

// Saving into the original file (21 Dec 2026): Save writes the file on this computer, Undo brings its earlier version
// back, and a file that was changed elsewhere asks first: join, keep mine as a copy, or take the file's version.
// Synthetic files in this test's own folder; the desktop app's way to know where a file is, is stood in for here.
test.beforeEach(async ({ page }) => {
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (!['localhost', '127.0.0.1'].includes(url.hostname)) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    if (url.pathname.endsWith('/research/engines')) return route.fulfill({ json: { engines: [], scope: {} } });
    if (url.pathname.includes('/research/preferences/')) return route.fulfill({ json: { text: '', enabled: false } });
    if (url.pathname.endsWith('/research/conversations')) return route.fulfill({ json: { projects: [], conversations: [] } });
    if (url.pathname.includes('/research/')) return route.fulfill({ status: 503, json: { error: 'No research in this fixture' } });
    return route.continue();
  });
});
const text = (value: string) => [{ text: value }];
const panel = (page: Page) => page.locator('.studio-tab-panel:not([hidden])');
const line = (page: Page) => panel(page).locator('.ge-original-line');
const shot = (page: Page, info: TestInfo, name: string) => page.screenshot({ path: info.outputPath(`${name}.png`), animations: 'disabled' });
const save = (page: Page) => page.keyboard.press('ControlOrMeta+s');
async function start(page: Page, folder: string, look: 'blue' | 'dark', size: { width: number; height: number }) {
  await page.setViewportSize(size);
  await page.addInitScript(([place, theme]) => {
    Object.assign(window, { desktopFiles: { pathForFile: (file: File) => `${place}/${file.name}` } });
    if (theme === 'dark') localStorage.setItem('ge-app-look', 'dark');
  }, [folder, look]);
  await page.goto('/dashboard/report-studio');
  await expect(page.getByRole('button', { name: 'New', exact: true })).toBeVisible({ timeout: 30_000 }); // the first page of a fresh server
}
/** Written a moment later than the app's own save, as another program would. */
const elsewhere = async (file: string, bytes: Buffer) => { await new Promise(done => setTimeout(done, 30)); fs.writeFileSync(file, bytes); };
const noErrors = (page: Page) => { const errors: string[] = []; page.on('pageerror', error => errors.push(error.message)); return errors; };

test('a sheet: save into the file, undo, and the three ways on when it was changed elsewhere', async ({ page }, info) => {
  test.setTimeout(90_000);
  const errors = noErrors(page), folder = fs.realpathSync(path.dirname(info.outputPath('x'))), file = path.join(folder, 'depths.xlsx');
  const book = emptySheetDocument('made', 'Depths');
  book.sheets[0].name = 'Quays';
  book.sheets[0].cells = { A1: { v: 'Quay' }, B1: { v: 'Depth' }, A2: { v: 'North' }, B2: { v: 9 }, A3: { v: 'South' }, B3: { v: 7 }, A4: { v: 'East' }, B4: { v: 5 }, A5: { v: 'All' }, B5: { f: 'SUM(B2:B4)', v: 21 } };
  const first = (await saveXlsxFile(book)).bytes, read = (from = file) => openSheetFile(fs.readFileSync(from), path.basename(from), 'read').sheets[0].cells;
  const change = async (from: string, edit: (doc: SheetDocument) => void) => { const doc = openSheetFile(fs.readFileSync(from), path.basename(from), 'other'); edit(doc); await elsewhere(from, (await saveXlsxFile(doc)).bytes); };
  fs.writeFileSync(file, first);
  await start(page, folder, 'blue', { width: 1440, height: 900 });
  await page.getByLabel('Open a spreadsheet file').setInputFiles(file);
  const box = panel(page).getByLabel('Name box: the selected cell, or a cell or name to go to'), bar = panel(page).getByLabel('Formula bar: the content of the selected cell');
  const goTo = async (address: string) => { await box.click(); await box.fill(address); await box.press('Enter'); };
  const type = async (address: string, value: string) => { await goTo(address); await page.keyboard.type(value); await page.keyboard.press('Enter'); };
  await expect(bar).toBeVisible({ timeout: 20_000 });

  await type('B2', '11'); await save(page);
  await expect(line(page)).toContainText('Saved to depths.xlsx');
  expect(read().B2.v).toBe(11); expect(read().B5.f).toBe('SUM(B2:B4)');
  await shot(page, info, '01-sheet-saved');
  await line(page).getByRole('button', { name: 'Undo' }).click();
  await expect(line(page)).toContainText('depths.xlsx is back to the version before your save');
  expect(fs.readFileSync(file).equals(first)).toBe(true);

  // Changed elsewhere: another cell, the same cell, and a row put in.
  await change(file, doc => { const { cells } = doc.sheets[0]; Object.assign(cells, { A6: cells.A5, B6: { f: 'SUM(B2:B5)', v: 24 }, A5: cells.A4, B5: cells.B4, A4: { v: 'West' }, B4: { v: 4 }, B2: { v: 8 } }); });
  await goTo('B3'); await save(page);
  const dialog = page.getByRole('dialog', { name: 'depths.xlsx was changed elsewhere' });
  await expect(dialog.getByRole('button', { name: /Compare and join/ })).toBeFocused();
  await shot(page, info, '02-sheet-changed-elsewhere');
  await page.keyboard.press('Escape'); await expect(dialog).toHaveCount(0);
  await line(page).getByRole('button', { name: 'Choose what to do' }).click();
  await dialog.getByRole('button', { name: /Compare and join/ }).click();
  const join = page.getByRole('dialog', { name: 'Join with depths.xlsx' });
  await expect(join.getByText('One place was changed on both sides.')).toBeVisible();
  await expect(join.locator('label', { hasText: 'B2' }).getByRole('checkbox')).not.toBeChecked();
  await shot(page, info, '03-sheet-join');
  await join.getByRole('button', { name: /^Take .* and save$/ }).click();
  await expect(line(page)).toContainText('Saved to depths.xlsx');
  expect([read().B2.v, read().A4.v, read().B4.v, read().B5.v, read().B6.f]).toEqual([11, 'West', 4, 5, 'SUM(B2:B5)']);
  await goTo('A4'); await expect(bar).toHaveValue('West');

  // Mine as a copy: the changed file stays as it is, and later saves go to the copy.
  await change(file, doc => { doc.sheets[0].cells.A1 = { v: 'Pier' }; });
  const theirs = fs.readFileSync(file);
  await type('B3', '70'); await save(page);
  await dialog.getByRole('button', { name: /Keep mine as a copy/ }).click();
  await expect(line(page)).toContainText(/Saved to depths.*copy.*\.xlsx/);
  const copy = path.join(folder, fs.readdirSync(folder).find(name => /copy/.test(name))!);
  expect(fs.readFileSync(file).equals(theirs)).toBe(true); expect([read(copy).B3.v, read(copy).A1.v]).toEqual([70, 'Quay']);

  // The file's version: this sheet becomes what the file holds, and Undo brings mine back.
  await change(copy, doc => { doc.sheets[0].cells.B3 = { v: 71 }; });
  await type('B4', '40'); await save(page);
  await page.getByRole('dialog').getByRole('button', { name: /Take the file’s version/ }).click();
  await expect(line(page)).toContainText('as it is now');
  await goTo('B3'); await expect(bar).toHaveValue('71');
  await page.keyboard.press('Escape'); await panel(page).getByRole('button', { name: /^Undo take the file/ }).click();
  await goTo('B4'); await expect(bar).toHaveValue('40');
  expect(errors).toEqual([]);
});

test('a document: words of both sides are joined, and a file that cannot hold everything is asked about', async ({ page }, info) => {
  test.setTimeout(90_000);
  const errors = noErrors(page), folder = fs.realpathSync(path.dirname(info.outputPath('x'))), file = path.join(folder, 'harbour.docx'), table = path.join(folder, 'depths.csv');
  const made: StudioDocument = { ...emptyStudioDocument('made', 'Harbour review'), blocks: [
    { id: 'h', kind: 'heading', level: 1, runs: text('Harbour review') }, { id: 'a', kind: 'paragraph', runs: text('The north quay is deep.') },
    { id: 'b', kind: 'paragraph', runs: text('The south quay is shallow.') }, { id: 'c', kind: 'paragraph', runs: text('Ships wait outside.') },
  ] };
  fs.writeFileSync(file, (await saveDocxFile(made)).bytes); fs.writeFileSync(table, 'Quay,Depth\nNorth,9\nSouth,7\n');
  const read = () => openDocFile(fs.readFileSync(file), 'harbour.docx', 'read').blocks.map(block => ('runs' in block ? block.runs.map(run => run.text).join('') : block.kind));
  await start(page, folder, 'dark', { width: 1024, height: 720 });
  await page.getByLabel('Open a document file').setInputFiles(file);
  const words = panel(page).getByText('The north quay is deep.');
  await expect(words).toBeVisible({ timeout: 20_000 });
  const put = async (at: number, to: string) => { await panel(page).getByRole('textbox', { name: `paragraph block ${at}` }).click(); await page.keyboard.press('End'); await page.keyboard.type(to); };
  await put(4, ' Two came today.'); await save(page);
  await expect(line(page)).toContainText('Saved to harbour.docx');
  expect(read()).toEqual(['Harbour review', 'The north quay is deep.', 'The south quay is shallow.', 'Ships wait outside. Two came today.']);
  await shot(page, info, '04-document-saved');

  const other = openDocFile(fs.readFileSync(file), 'harbour.docx', 'other');
  (other.blocks[1] as { runs: unknown }).runs = text('The old north quay is deep.'); (other.blocks[2] as { runs: unknown }).runs = text('The south quay is dredged.');
  await elsewhere(file, (await saveDocxFile(other)).bytes);
  await put(2, ' It was measured in May.'); await save(page);
  await page.getByRole('dialog').getByRole('button', { name: /Compare and join/ }).click();
  const join = page.getByRole('dialog', { name: 'Join with harbour.docx' });
  await expect(join.getByText('Changed on both sides', { exact: true })).toHaveCount(1);
  await shot(page, info, '05-document-join');
  await join.getByRole('button', { name: 'Take 2 changes and save' }).click();
  await expect(line(page)).toContainText('Saved to harbour.docx');
  expect(read()).toEqual(['Harbour review', 'The old north quay is deep. It was measured in May.', 'The south quay is dredged.', 'Ships wait outside. Two came today.']);

  // A table of plain text holds no bold: the person is asked before the file is written.
  await page.getByLabel('Open a spreadsheet file').setInputFiles(table);
  const box = panel(page).getByLabel('Name box: the selected cell, or a cell or name to go to');
  await expect(box).toBeVisible({ timeout: 20_000 });
  await box.click(); await box.fill('B2'); await box.press('Enter'); await page.keyboard.type('10'); await page.keyboard.press('Enter');
  await box.click(); await box.fill('A1:B1'); await box.press('Enter'); await page.keyboard.press('ControlOrMeta+b'); await save(page);
  const ask = page.getByRole('dialog', { name: 'Before depths.csv is saved' });
  await expect(ask).toBeVisible(); expect(fs.readFileSync(table, 'utf8')).toBe('Quay,Depth\nNorth,9\nSouth,7\n');
  await shot(page, info, '06-not-everything-fits');
  await ask.getByRole('button', { name: 'Save to the file' }).click();
  await expect(line(page)).toContainText('Saved to depths.csv'); expect(fs.readFileSync(table, 'utf8')).toBe('Quay,Depth\nNorth,10\nSouth,7\n');
  expect(errors).toEqual([]);
});

test('a slide deck in a narrow window: save, join, and a file that is gone', async ({ page }, info) => {
  test.setTimeout(90_000);
  const errors = noErrors(page), folder = fs.realpathSync(path.dirname(info.outputPath('x'))), file = path.join(folder, 'briefing.pptx');
  const deck: DeckDocument = { ...emptyDeckDocument('made', 'Briefing'), slides: [
    { id: 'a', layout: 'title-body', title: 'The harbour', notes: '', elements: [{ id: 'a1', kind: 'text', text: 'Nine metres', x: 8, y: 30, w: 60, h: 12 }] },
    { id: 'b', layout: 'title-body', title: 'Depths', notes: '', elements: [{ id: 'b1', kind: 'text', text: 'Seven metres', x: 8, y: 30, w: 60, h: 12 }] },
  ] as DeckDocument['slides'] };
  fs.writeFileSync(file, (await savePptxFile(deck)).bytes);
  const read = () => openDeckFile(fs.readFileSync(file), 'briefing.pptx', 'read').slides;
  await start(page, folder, 'dark', { width: 1024, height: 720 });
  await page.getByLabel('Open a presentation file').setInputFiles(file);
  const title = panel(page).getByLabel('Slide title').first();
  await expect(title).toBeVisible({ timeout: 20_000 });
  const retitle = async (value: string) => { await title.click(); await page.keyboard.press('ControlOrMeta+a'); await page.keyboard.type(value); };
  await retitle('The harbour today'); await save(page);
  await expect(line(page)).toContainText('Saved to briefing.pptx'); expect(read()[0].title).toBe('The harbour today');
  await shot(page, info, '07-deck-saved');

  const other = openDeckFile(fs.readFileSync(file), 'briefing.pptx', 'other');
  other.slides[1].title = 'Depths in May'; await elsewhere(file, (await savePptxFile(other)).bytes);
  await retitle('The harbour now'); await page.setViewportSize({ width: 520, height: 820 }); await save(page);
  await expect(page.getByRole('dialog')).toBeVisible(); await shot(page, info, '08-deck-changed-narrow');
  await page.getByRole('dialog').getByRole('button', { name: /Compare and join/ }).click();
  await expect(page.getByRole('dialog', { name: 'Join with briefing.pptx' })).toBeVisible(); await shot(page, info, '09-deck-join-narrow');
  await page.getByRole('button', { name: 'Take 1 change and save' }).click();
  await expect(line(page)).toContainText('Saved to briefing.pptx'); expect(read().map(slide => slide.title)).toEqual(['The harbour now', 'Depths in May']);

  fs.rmSync(file);
  await retitle('The harbour at night'); await save(page);
  await expect(line(page).getByRole('button', { name: 'Save a copy beside it' })).toBeVisible();
  await shot(page, info, '10-deck-file-gone-narrow');
  await line(page).getByRole('button', { name: 'Save a copy beside it' }).click();
  await expect(line(page)).toContainText(/Saved to briefing/);
  expect(errors).toEqual([]);
});

test('a returned file never loses its changes, and typing during a save is saved too', async ({ page }, info) => {
  test.setTimeout(90_000);
  const errors = noErrors(page), folder = fs.realpathSync(path.dirname(info.outputPath('x'))), file = path.join(folder, 'report.docx');
  const made: StudioDocument = { ...emptyStudioDocument('made', 'Port report'), blocks: [
    { id: 'h', kind: 'heading', level: 1, runs: text('Port report') }, { id: 'a', kind: 'paragraph', runs: text('The north quay is deep.') }, { id: 'b', kind: 'paragraph', runs: text('Ships wait outside.') },
  ] };
  fs.writeFileSync(file, (await saveDocxFile(made)).bytes);
  const read = () => openDocFile(fs.readFileSync(file), 'report.docx', 'read').blocks.map(block => ('runs' in block ? block.runs.map(run => run.text).join('') : block.kind)).join(' | ');
  await start(page, folder, 'blue', { width: 1200, height: 800 });
  await page.getByLabel('Open a document file').setInputFiles(file);
  const field = (at: number) => panel(page).getByRole('textbox', { name: `paragraph block ${at}` });
  await expect(field(2)).toHaveValue('The north quay is deep.', { timeout: 20_000 });
  const put = async (at: number, to: string) => { await field(at).click(); await page.keyboard.press('End'); await page.keyboard.type(to); };

  // A slow save: what is typed meanwhile is not called saved, and a second press during it is not lost.
  let hold = 900; const sent: string[] = [];
  await page.route('**/api/studio-originals/*/save*', async route => { sent.push(route.request().method()); await new Promise(done => setTimeout(done, hold)); await route.continue(); });
  await put(2, ' One.'); await save(page); await expect.poll(() => sent.length).toBe(1); await put(2, ' Two.');
  await expect.poll(read).toContain('One.'); await expect(panel(page).locator('.ge-original-line', { hasText: 'Saved to' })).toHaveCount(0); expect(read()).not.toContain('Two.');
  await save(page); await expect.poll(() => sent.length).toBe(2); await put(2, ' Three.'); await save(page);
  await expect(line(page)).toContainText('Saved to report.docx', { timeout: 15_000 }); expect(read()).toBe('Port report | The north quay is deep. One. Two. Three. | Ships wait outside.');
  hold = 0;

  // A colleague changes the file. It is opened here again and reviewed; the review is closed without taking anything.
  const id = await page.evaluate(() => fetch('/api/studio-originals/none').then(() => Object.keys(localStorage).map(key => localStorage.getItem(key) ?? '').join(' ').match(/"id":"([^"]+)","title":"Port report"/)?.[1] ?? ''));
  expect(id).toBeTruthy();
  const other = openDocFile(fs.readFileSync(file), 'report.docx', id); (other.blocks[2] as { runs: unknown }).runs = text('Ships wait outside, a colleague says.');
  await elsewhere(file, (await saveDocxFile({ ...other, id })).bytes);
  await page.getByLabel('Open a document file').setInputFiles(file);
  await panel(page).getByRole('button', { name: 'Review & accept changes' }).click({ timeout: 20_000 });
  await expect(page.getByRole('dialog', { name: 'Review returning file changes' })).toBeVisible(); await page.keyboard.press('Escape');
  await field(2).click(); await save(page);
  await expect(page.getByRole('dialog', { name: 'report.docx was changed elsewhere' })).toBeVisible();
  expect(read()).toContain('a colleague says'); await shot(page, info, '11-returned-file-asks');
  await page.getByRole('dialog').getByRole('button', { name: /Compare and join/ }).click();
  await page.getByRole('dialog', { name: 'Join with report.docx' }).getByRole('button', { name: 'Take 1 change and save' }).click();
  await expect(line(page)).toContainText('Saved to report.docx'); expect(read()).toBe('Port report | The north quay is deep. One. Two. Three. | Ships wait outside, a colleague says.');
  expect(errors).toEqual([]);
});
