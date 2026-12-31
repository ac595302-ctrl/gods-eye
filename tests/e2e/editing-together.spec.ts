import { expect, test, type Browser, type BrowserContext, type Locator, type Page, type TestInfo } from '@playwright/test';
import { fixtureDateStorage } from './helpers/fixtureDates';

// Editing together (22 Dec 2026), with two running copies of the app on two data folders: Ann shares, Ben joins with the
// code she reads to him. Invented names and text; both copies run on this computer and nothing goes out.
const [ANN, BEN] = (process.env.TOGETHER_PORTS ?? '3107,3117').split(',').map(port => `http://127.0.0.1:${port}`);
const open = new Set<BrowserContext>();
test.afterEach(async () => { for (const context of open) await context.close(); open.clear(); });

async function person(browser: Browser, base: string, look: 'blue' | 'dark', size = { width: 1440, height: 900 }) {
  const context = await browser.newContext({ baseURL: base, viewport: size, deviceScaleFactor: Number(process.env.GE_SHARP || 1), storageState: fixtureDateStorage(base) }), errors: string[] = [];
  open.add(context);
  await context.addInitScript(theme => { if (theme === 'dark') localStorage.setItem('ge-app-look', 'dark'); }, look);
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (!['localhost', '127.0.0.1'].includes(url.hostname)) return route.abort();
    if (url.pathname.endsWith('/research/engines')) return route.fulfill({ json: { engines: [], scope: {} } });
    if (url.pathname.includes('/research/preferences/')) return route.fulfill({ json: { text: '', enabled: false } });
    if (url.pathname.endsWith('/research/conversations')) return route.fulfill({ json: { projects: [], conversations: [] } });
    if (url.pathname.startsWith('/api/research/')) return route.fulfill({ status: 503, json: { error: 'No research in this fixture' } });
    return route.continue();
  });
  const page = await context.newPage(); page.on('pageerror', error => errors.push(error.message));
  await studio(page);
  return { context, page, errors };
}
async function studio(page: Page) { await page.goto('/dashboard/report-studio'); await expect(page.getByRole('button', { name: 'New', exact: true })).toBeVisible({ timeout: 60_000 }); }
const panel = (page: Page) => page.locator('.studio-tab-panel:not([hidden])');
const chip = (page: Page) => panel(page).locator('.ge-together > .ge-btn');
const people = (page: Page) => panel(page).getByRole('dialog', { name: 'Edited together' });
const make = async (page: Page, what: RegExp) => { await page.getByRole('button', { name: 'New', exact: true }).click(); await page.getByRole('menuitem', { name: what }).click(); };
const file = async (page: Page, item: RegExp) => { await panel(page).getByRole('button', { name: 'File', exact: true }).or(panel(page).getByRole('menuitem', { name: 'File', exact: true })).first().click(); await panel(page).getByRole('menuitem', { name: item }).click(); };
/** To the start or the end of the text: on a Mac the End key can scroll the page and leave the place for writing where it is. */
const go = (page: Page, to: 'start' | 'end') => page.keyboard.press(process.platform === 'darwin' ? `Meta+Arrow${to === 'end' ? 'Down' : 'Up'}` : `Control+${to === 'end' ? 'End' : 'Home'}`);
const place = (field: Locator) => field.evaluate(node => (node as HTMLTextAreaElement).selectionStart);
/** A picture is taken again until two in a row are the same. */
async function shot(page: Page, info: TestInfo, name: string) {
  let last = await page.screenshot({ animations: 'disabled' });
  for (let n = 0; n < 5; n++) { const next = await page.screenshot({ animations: 'disabled', path: info.outputPath(`${name}.png`) }); if (next.equals(last)) return; last = next; }
}
async function share(page: Page, name: string): Promise<string> {
  await file(page, /^Edit together/);
  await page.getByLabel('Your name, for the others').fill(name); await page.getByRole('button', { name: 'Make a code' }).click();
  const code = people(page).getByLabel('Code', { exact: true }); await expect(code).toHaveText(/^[0-9A-Z]{5}(-[0-9A-Z]{5}){5}$/, { timeout: 15_000 });
  return (await code.textContent())!;
}
async function join(page: Page, name: string, code: string) {
  await make(page, /^Join with a code/);
  await page.getByLabel('Code', { exact: true }).fill(code); await page.getByLabel('Your name, for the others').fill(name); await page.getByRole('button', { name: 'Join', exact: true }).click();
}
/** Milliseconds from now until the page shows it. */
async function until(page: Page, selector: string, words: string) {
  return page.evaluate(([where, text]) => new Promise<number>((done, fail) => {
    const from = performance.now(), look = () => { if ([...document.querySelectorAll<HTMLTextAreaElement>(where)].some(node => (node.value ?? node.textContent ?? '').includes(text))) done(performance.now() - from); else if (performance.now() - from > 15_000) fail(new Error(`${text} did not arrive`)); else requestAnimationFrame(look); };
    look();
  }), [selector, words] as const);
}

test('a report: two computers write in one paragraph, one goes offline and comes back, the owner ends it', async ({ browser }, info) => {
  const ann = await person(browser, ANN, 'blue'), ben = await person(browser, BEN, 'dark'), field = (page: Page) => panel(page).locator('.ge-doc-textarea').first();
  await make(ann.page, /^Blank document/); await field(ann.page).fill('The quay is deep.');
  await file(ann.page, /^Edit together/); await expect(ann.page.getByRole('dialog', { name: 'Edit this document together' })).toBeVisible(); await shot(ann.page, info, '01-share'); await ann.page.keyboard.press('Escape');
  const code = await share(ann.page, 'Ann'); await shot(ann.page, info, '02-code');

  // A wrong code lets nobody in, and says so.
  await make(ben.page, /^Join with a code/); await ben.page.getByLabel('Code', { exact: true }).fill('HELLO'); await ben.page.getByLabel('Your name, for the others').fill('Ben'); await ben.page.getByRole('button', { name: 'Join', exact: true }).click();
  await expect(ben.page.getByRole('dialog', { name: 'Join with a code' }).getByRole('alert')).toContainText('not a complete code'); await shot(ben.page, info, '03-join');
  expect(await ben.page.getByRole('dialog', { name: 'Join with a code' }).evaluate(node => { const { backgroundImage, backgroundColor } = getComputedStyle(node); return backgroundImage !== 'none' || backgroundColor; })).not.toBe('rgba(0, 0, 0, 0)');
  await expect(ben.page.getByLabel('Code', { exact: true })).toBeFocused(); await ben.page.keyboard.press('Escape'); await expect(ben.page.getByRole('dialog')).toHaveCount(0);
  await join(ben.page, 'Ben', code);
  await expect(field(ben.page)).toHaveValue('The quay is deep.', { timeout: 30_000 }); await expect(chip(ben.page)).toHaveText('Ann is here'); await expect(chip(ann.page)).toHaveText('Ben is here');
  await expect(people(ann.page).getByLabel('Code', { exact: true })).toHaveCount(0); await ann.page.keyboard.press('Escape');

  // A change is at the other computer within a second.
  await field(ben.page).click(); await go(ben.page, 'end');
  const seen = until(ann.page, '.ge-doc-textarea', 'Ships wait.'); await ben.page.keyboard.insertText(' Ships wait.'); const took = await seen;
  console.log(`a change arrived after ${Math.round(took)} ms`); expect(took).toBeLessThan(1_000);

  // Both write in the same paragraph at the same time, one at its start and one at its end: every letter stays, in order.
  await field(ann.page).click(); expect(await place(field(ann.page)), 'a click puts the writing place where it was').toBeGreaterThan(5); await go(ann.page, 'start'); await field(ben.page).click(); await go(ben.page, 'end');
  await Promise.all([ann.page.keyboard.type('On the north side: ', { delay: 45 }), ben.page.keyboard.type(' Low water is at six.', { delay: 40 })]);
  const both = 'On the north side: The quay is deep. Ships wait. Low water is at six.';
  await expect(field(ann.page)).toHaveValue(both); await expect(field(ben.page)).toHaveValue(both);

  // Who is here, and where; Undo takes back only one's own words.
  await chip(ann.page).click(); await expect(people(ann.page)).toContainText('Ben'); await expect(people(ann.page)).toContainText('Paragraph 1'); await expect(people(ann.page)).toContainText('Ben: Edit text'); await shot(ann.page, info, '04-here'); await ann.page.keyboard.press('Escape');
  await ben.page.keyboard.press('ControlOrMeta+z'); await expect(field(ann.page)).not.toHaveValue(/Low water/); await expect(field(ann.page)).toHaveValue(/^On the north side: The quay is deep\./); await ben.page.keyboard.press('ControlOrMeta+Shift+z'); await expect(field(ann.page)).toHaveValue(both);

  // Ben's window loses its line: he goes on, Ann goes on, and both have everything afterwards.
  await ben.context.setOffline(true); await field(ben.page).click(); await go(ben.page, 'end'); await ben.page.keyboard.type(' Written offline.');
  await expect(chip(ben.page)).toHaveText('Offline: changes are kept', { timeout: 20_000 }); await chip(ben.page).click(); await expect(people(ben.page)).toContainText('You are offline: your changes are kept and will be sent.'); await shot(ben.page, info, '05-offline'); await ben.page.keyboard.press('Escape');
  await field(ann.page).click(); await go(ann.page, 'start'); await ann.page.keyboard.type('Report. ');
  await ben.context.setOffline(false);
  const after = `Report. ${both} Written offline.`; await expect(field(ann.page)).toHaveValue(after, { timeout: 30_000 }); await expect(field(ben.page)).toHaveValue(after, { timeout: 30_000 });

  // Ann closes the document: her app lets nobody in, Ben goes on alone, and she gets it when she comes back.
  await ann.page.goto('about:blank'); await expect(chip(ben.page)).toHaveText('Offline: changes are kept', { timeout: 90_000 });
  await field(ben.page).click(); await go(ben.page, 'end'); await ben.page.keyboard.type(' Ann was away.');
  await studio(ann.page); await expect(field(ann.page)).toHaveValue(`${after} Ann was away.`, { timeout: 60_000 }); await expect(chip(ben.page)).toHaveText('Ann is here', { timeout: 40_000 });

  // The owner ends it: both keep the text, and nothing is shared any more.
  await chip(ann.page).click(); await people(ann.page).getByRole('button', { name: 'Stop sharing' }).click(); await shot(ann.page, info, '06-stop'); await ann.page.locator('dialog.ge-ask').getByRole('button', { name: 'Stop sharing' }).click();
  await expect(panel(ben.page).locator('.ge-together-said')).toContainText('Ann ended the shared session', { timeout: 20_000 }); await expect(chip(ben.page)).toHaveCount(0); await expect(chip(ann.page)).toHaveCount(0); await shot(ben.page, info, '07-ended');
  await field(ben.page).click(); await go(ben.page, 'end'); await ben.page.keyboard.type(' Mine now.'); await expect(field(ben.page)).toHaveValue(`${after} Ann was away. Mine now.`); await ann.page.waitForTimeout(500); await expect(field(ann.page)).toHaveValue(`${after} Ann was away.`);
  expect(ann.errors).toEqual([]); expect(ben.errors).toEqual([]);
});

test('a sheet: rows put in while the other writes, two windows of one app, someone is taken out', async ({ browser }, info) => {
  const ann = await person(browser, ANN, 'dark', { width: 1024, height: 720 }), ben = await person(browser, BEN, 'blue', { width: 1024, height: 720 });
  const box = (page: Page) => panel(page).getByLabel('Name box: the selected cell, or a cell or name to go to'), bar = (page: Page) => panel(page).getByLabel('Formula bar: the content of the selected cell');
  const goTo = async (page: Page, address: string) => { await box(page).click(); await box(page).fill(address); await box(page).press('Enter'); };
  const type = async (page: Page, address: string, value: string) => { await goTo(page, address); await page.keyboard.type(value); await page.keyboard.press('Enter'); };
  const holds = async (page: Page, address: string, value: string) => { await expect(async () => { await goTo(page, address); await expect(bar(page)).toHaveValue(value, { timeout: 500 }); }).toPass({ timeout: 15_000 }); };
  await make(ann.page, /^Blank sheet/); await expect(bar(ann.page)).toBeVisible({ timeout: 20_000 });
  for (const [address, value] of [['A1', 'Quay'], ['B1', 'Depth'], ['A2', 'North'], ['B2', '9'], ['A3', 'South'], ['B3', '7'], ['B4', '=SUM(B2:B3)']]) await type(ann.page, address, value);
  const code = await share(ann.page, 'Ann'); await ann.page.keyboard.press('Escape'); await join(ben.page, 'Ben', code);
  await expect(chip(ben.page)).toHaveText('Ann is here', { timeout: 30_000 }); await holds(ben.page, 'B4', '=SUM(B2:B3)');

  // Ben writes in C3 while Ann puts a row in above it: his words end up beside South, not one row too high.
  await goTo(ben.page, 'C3'); await ben.page.keyboard.type('checked');
  await goTo(ann.page, 'A2'); await ann.page.keyboard.press('Shift+Space'); await panel(ann.page).getByRole('menuitem', { name: 'Insert', exact: true }).or(panel(ann.page).getByRole('button', { name: 'Insert', exact: true })).first().click(); await panel(ann.page).getByRole('menuitem', { name: /row.*above/i }).first().click();
  await expect(box(ben.page)).toHaveValue('C4', { timeout: 10_000 }); await shot(ben.page, info, '11-row-put-in'); await ben.page.keyboard.press('Enter');
  await holds(ann.page, 'C4', 'checked'); await holds(ann.page, 'A4', 'South'); await holds(ann.page, 'B5', '=SUM(B3:B4)');
  await type(ben.page, 'B2', '4'); await holds(ann.page, 'B2', '4');

  // A second window of Ann's app takes part through her own app.
  const second = await ann.context.newPage(); await studio(second);
  if (!await bar(second).isVisible().catch(() => false)) { await second.getByRole('button', { name: 'Reports', exact: true }).click(); await second.locator('.studio-library').getByRole('button', { name: /Untitled sheet/ }).first().click(); }
  await expect(chip(second)).toHaveText('Ben is here', { timeout: 30_000 }); await type(second, 'D1', 'second window'); await holds(ben.page, 'D1', 'second window'); await holds(ann.page, 'D1', 'second window'); await second.close();

  await ann.page.bringToFront(); await goTo(ben.page, 'B4'); await chip(ann.page).click(); await expect(people(ann.page)).toContainText('B4 in Sheet1'); await shot(ann.page, info, '12-people');
  // The whole panel is inside the editor, also in a small window.
  const inside = async () => { const own = (await people(ann.page).boundingBox())!, room = (await panel(ann.page).locator('.ge-studio-editor').boundingBox())!; expect(own.x).toBeGreaterThanOrEqual(room.x); expect(own.x + own.width).toBeLessThanOrEqual(room.x + room.width + 1); expect(own.y + own.height).toBeLessThanOrEqual(room.y + room.height + 1); };
  await inside(); await ann.page.setViewportSize({ width: 700, height: 520 }); await expect(async () => { await inside(); }).toPass({ timeout: 5_000 }); await shot(ann.page, info, '13-small'); await ann.page.setViewportSize({ width: 1024, height: 720 });
  await people(ann.page).getByRole('button', { name: 'Go to where Ben is' }).click(); await expect(box(ann.page)).toHaveValue('B4');
  await chip(ann.page).click(); await people(ann.page).getByRole('button', { name: 'Take Ben out' }).click(); await ann.page.locator('dialog.ge-ask').getByRole('button', { name: 'Take out' }).click();
  await expect(panel(ben.page).locator('.ge-together-said')).toContainText('Ann took you out of the shared session', { timeout: 20_000 }); await type(ben.page, 'A9', 'only here'); await holds(ann.page, 'A9', '');
  await holds(ben.page, 'B2', '4');
  expect(ann.errors).toEqual([]); expect(ben.errors).toEqual([]);
});

test('a deck: two people on one slide', async ({ browser }, info) => {
  const ann = await person(browser, ANN, 'blue', { width: 1024, height: 720 }), ben = await person(browser, BEN, 'dark', { width: 1024, height: 720 }), title = (page: Page) => panel(page).getByLabel('Slide title');
  await make(ann.page, /^Blank deck/); await title(ann.page).fill('Harbour'); const code = await share(ann.page, 'Ann'); await ann.page.keyboard.press('Escape'); await join(ben.page, 'Ben', code);
  await expect(title(ben.page)).toHaveValue('Harbour', { timeout: 30_000 });
  await title(ann.page).click(); await go(ann.page, 'start'); await title(ben.page).click(); await go(ben.page, 'end');
  await Promise.all([ann.page.keyboard.type('North ', { delay: 45 }), ben.page.keyboard.type(' in winter', { delay: 40 })]);
  await expect(title(ann.page)).toHaveValue('North Harbour in winter'); await expect(title(ben.page)).toHaveValue('North Harbour in winter'); await shot(ben.page, info, '21-slide');
  await chip(ben.page).click(); await people(ben.page).getByRole('button', { name: 'Leave' }).click(); await ben.page.locator('dialog.ge-ask').getByRole('button', { name: 'Leave' }).click(); await expect(chip(ben.page)).toHaveCount(0); await expect(chip(ann.page)).toHaveText('Shared', { timeout: 15_000 });
  await expect(title(ben.page)).toHaveValue('North Harbour in winter'); expect(ann.errors).toEqual([]); expect(ben.errors).toEqual([]);
});
