import { chooseTool } from './helpers/toolRow';
import { writeFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { SYNTHETIC_HEADERS, SYNTHETIC_WALLET, stubTools } from './fixtures/toolLookups';

// Every look-up of Tactical Tools used once, as a first-time person would (21 Dec 2026). SYNTHETIC sources: the app's own
// code reads invented answers, so no outside request is made. Save goes to the isolated test server.
const SHOTS = process.env.GE_SHOTS;
const RUNS: Array<[name: string, id: string, value: string]> = [['Website or domain', 'domain', 'example.com'], ['Server address', 'host', '93.184.216.34'], ['Page history', 'history', 'example.com'],
  ['Username', 'username', 'example_user'], ['Company and sanctions', 'company', 'Example Shipping'], ['Crypto address', 'wallet', SYNTHETIC_WALLET],
  ['Government money', 'spending', 'Example Aerospace'], ['Nonprofit', 'nonprofit', 'Example Relief Fund'], ['Aircraft', 'aircraft', 'N100EX'], ['Security flaw', 'flaw', 'CVE-2026-10001']];
const tab = (page: Page, name: string) => page.getByRole('navigation', { name: 'Tactical Tools' }).getByRole('button', { name, exact: true });
const answer = (page: Page) => page.locator('.inv-answer');
/** Dates stand as "14 Feb 2015" everywhere on the page of an answer; only the copied text keeps the source's form. */
const readableDates = async (page: Page, name: string) => expect((await page.locator('.inv-result').innerText()).match(/\d{4}-\d{2}-\d{2}|[+-]0000|\d{1,2}\/\d{1,2}\/\d{4}/g), `${name}: dates are written with the month's name`).toBeNull();
/** Nothing of these look-ups stays unsent: no "Memory sync needs attention". */
const memorySettled = async (page: Page) => {
  // What waits to be sent goes now, so that a refusal shows here and not after the test.
  await page.evaluate(async () => { (await import(/* @vite-ignore */ '/src/features/unified-memory/searchHistory/searchHistory.ts' as string)).flushSearchHistory(); await new Promise(resolve => setTimeout(resolve, 50)); await (await import(/* @vite-ignore */ '/src/features/unified-memory/runtime/worldMemoryIngestBridge.ts' as string)).flushQueuedWorldMemoryNow(); });
  await expect.poll(() => page.evaluate(async () => { const bridge = await import(/* @vite-ignore */ '/src/features/unified-memory/runtime/worldMemoryIngestBridge.ts' as string), { persisted, recoverable, rejectedCaptures, failureCounts, error } = await bridge.getWorldMemoryDeliveryStatus(); return JSON.stringify({ persisted, recoverable, rejectedCaptures, failureCounts, error, paused: await bridge.inspectPausedMemoryChanges() }); }), { timeout: 15_000 }).toBe('{"persisted":0,"recoverable":0,"rejectedCaptures":0,"failureCounts":{},"error":null,"paused":[]}');
};
/** Nothing is wider than the page it sits in. */
const noSideways = (page: Page) => page.evaluate(() => [...document.querySelectorAll('.inv-main, .tools-home-scroll, .tools-make, .tools-shell')].every(element => element.scrollWidth <= element.clientWidth + 1));

test('from the Overview: an example, its tool, the answer in the first view, one request, and the field keeps the value', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const calls = await stubTools(page);
  await page.goto('/dashboard/tools');
  await page.getByRole('button', { name: 'example.com', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'What to look up' })).toHaveValue('example.com');
  expect(calls, 'an example fills the field and asks nobody').toEqual([]);
  await page.keyboard.press('Enter');
  await expect(answer(page)).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Website or domain' })).toHaveValue('example.com');
  expect(calls.map(call => call.path)).toEqual(['investigate/domain']);
  // The same look-up from the Overview again shows the answer that is already here.
  await tab(page, 'Overview').click();
  await page.getByRole('group', { name: 'Recent look-ups' }).getByRole('button', { name: 'example.com', exact: true }).click();
  await expect(answer(page)).toBeVisible();
  expect(calls).toHaveLength(1);
  for (const [name, , value] of RUNS.slice(1)) {
    await chooseTool(page, name);
    await page.getByRole('textbox', { name, exact: true }).fill(value);
    await page.keyboard.press('Enter');
    await expect(answer(page)).toBeVisible();
    const box = (await answer(page).boundingBox())!;
    expect(box.y + box.height, `${name}: the answer needs no scrolling`).toBeLessThan(560);
    const sizes = await page.locator('.inv-main').evaluate(root => { const size = (element: Element) => parseFloat(getComputedStyle(element).fontSize); return { answer: size(root.querySelector('.inv-answer')!), rest: Math.max(...[...root.querySelectorAll('h1,h2,h3,p,dd,td,strong')].filter(element => !element.classList.contains('inv-answer') && !element.closest('.sr-only')).map(size)) }; });
    expect(sizes.answer, `${name}: the answer is the largest text`).toBeGreaterThan(sizes.rest);
    for (const table of await page.locator('.inv-table tbody').all()) expect(await table.locator('tr').count(), `${name}: long tables start folded`).toBeLessThanOrEqual(10);
  }
  expect(calls.filter(call => call.path.startsWith('investigate/') && !call.path.includes('categories')), 'one request for each look-up').toHaveLength(10);
  await chooseTool(page, 'Message headers');
  await page.getByRole('button', { name: 'Try an example' }).click();
  await page.getByRole('button', { name: 'Read headers' }).click();
  await expect(answer(page)).toContainText('The sender could not be confirmed, and replies go to example.net.');
  await expect(page.getByRole('button', { name: /^Check \d/ }), 'the example address belongs to nobody, so it is not offered').toHaveCount(0);
  await chooseTool(page, 'Shadow clock');
  await page.getByRole('button', { name: 'Try an example' }).click();
  await expect(page.getByLabel('Local clock')).toContainText('Paris');
  await page.getByRole('button', { name: 'Find the time' }).click();
  await expect(answer(page)).toHaveText('The shadow fits 10:42 and 17:03 (UTC+2).');
  await chooseTool(page, 'More tools');
  await page.getByLabel('Search outside tools').fill('ships');
  await expect(page.getByRole('link', { name: /Map of ships/ })).toBeVisible();
});

test('a value that another tool takes opens that tool with the value filled in, and nothing is sent', async ({ page }) => {
  const calls = await stubTools(page);
  await page.goto('/dashboard/tools');
  const paste = (name: string, text: string) => page.getByRole('textbox', { name, exact: true }).evaluate((element, value) => { const data = new DataTransfer(); data.setData('text/plain', value); element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })); }, text);
  await paste('What to look up', SYNTHETIC_HEADERS);
  await expect(page.getByRole('textbox', { name: 'Message headers' })).toHaveValue(SYNTHETIC_HEADERS);
  await chooseTool(page, 'Company and sanctions');
  await paste('Company and sanctions', '  93.184.216.34 ');
  await expect(page.getByRole('textbox', { name: 'Server address' })).toHaveValue('93.184.216.34');
  await expect(page.getByRole('textbox', { name: 'Server address' })).toBeFocused();
  await chooseTool(page, 'Website or domain');
  await page.getByRole('textbox', { name: 'Website or domain' }).fill('48.8583, 2.2945');
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Place', { exact: true })).toHaveValue('48.8583, 2.2945');
  expect(calls.filter(call => !call.path.includes('categories'))).toEqual([]);
});

test('an answer is saved, sent on, found again after a restart, and removed from the recent ones', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const calls = await stubTools(page);
  await page.goto('/dashboard/tools');
  await page.getByRole('textbox', { name: 'What to look up' }).fill('93.184.216.34');
  await page.keyboard.press('Enter');
  // Send to saves first, then opens its menu: one press for the person.
  await page.getByRole('button', { name: 'Send to', exact: true }).click();
  const menu = page.getByRole('dialog', { name: 'Universal record handoff' });
  await expect(menu).toBeVisible({ timeout: 20000 });
  await expect(menu.getByRole('button', { name: /Report Studio/ }).first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Open saved record' })).toBeVisible();
  await page.waitForTimeout(1200);
  const before = calls.length;
  await page.reload();
  await tab(page, 'Overview').click();
  const recent = page.getByRole('group', { name: 'Recent look-ups' });
  await recent.getByRole('button', { name: '93.184.216.34', exact: true }).click();
  await expect(page.getByText(/^Opened from Unified Memory as it was saved\./)).toBeVisible({ timeout: 20000 });
  await expect(answer(page)).toBeVisible();
  expect(calls.length, 'a saved answer opens without a new look-up').toBe(before);
  await tab(page, 'Overview').click();
  await recent.getByRole('button', { name: 'Remove 93.184.216.34' }).click();
  await expect(recent).toHaveCount(0);
  // The same look-up after its removal is kept again, and Memory takes it.
  await page.getByRole('textbox', { name: 'What to look up' }).fill('93.184.216.34');
  await page.keyboard.press('Enter');
  await expect(answer(page)).toBeVisible();
  await memorySettled(page);
});

test('a refusal, a limit and no connection each say what to do next, and a wait says who is asked', async ({ page }) => {
  const refuse: Record<string, { status: number; error: string }> = { history: { status: 429, error: 'The source is limiting requests. Wait a minute, then try again.' }, wallet: { status: 503, error: 'No source could be reached. This computer looks offline: connect it, then try again.' } };
  const calls = await stubTools(page, { refuse, delayMs: 700 });
  await page.goto('/dashboard/tools');
  await tab(page, 'Investigate').click();
  await chooseTool(page, 'Page history');
  await page.getByRole('textbox', { name: 'Page history' }).fill('example.com');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('status').filter({ hasText: 'Asking the web archive' })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveText(refuse.history.error);
  await expect(page.getByRole('link', { name: 'Open it at the source' })).toHaveAttribute('href', /web\.archive\.org\/web\/\*\/example\.com/);
  delete refuse.history;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(answer(page)).toBeVisible();
  await chooseTool(page, 'Crypto address');
  await page.getByRole('textbox', { name: 'Crypto address' }).fill(SYNTHETIC_WALLET);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alert')).toContainText('offline');
  await chooseTool(page, 'Website or domain');
  await page.getByRole('textbox', { name: 'Website or domain' }).fill('example.com');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(page.getByRole('alert')).toHaveText('You stopped this look-up.');
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  expect(calls.map(call => call.path)).toEqual(['investigate/history', 'investigate/history', 'investigate/wallet', 'investigate/domain']);
});

/** Every control of the page can be brought into view and pressed: nothing lies over it or outside the window. */
const outOfReach = (page: Page) => page.evaluate(() => {
  const view = { width: innerWidth, height: innerHeight }, bad: string[] = [];
  for (const element of document.querySelectorAll<HTMLElement>('.tools-shell :is(button, a[href], input, select, textarea)')) {
    if (!element.checkVisibility({ visibilityProperty: true, opacityProperty: true }) || (element as HTMLButtonElement).disabled) continue;
    element.scrollIntoView({ block: 'center', inline: 'center' });
    const box = element.getClientRects()[0];
    if (!box || box.width < 2) continue;
    const x = box.x + Math.min(box.width / 2, 40), y = box.y + box.height / 2, hit = document.elementFromPoint(x, y);
    if (x < 0 || y < 0 || x > view.width || y > view.height || !hit || !(element.contains(hit) || hit.contains(element) || hit.closest('label')?.contains(element))) bad.push(`${element.getAttribute('aria-label') || element.textContent?.trim().slice(0, 60) || element.tagName} at ${Math.round(x)}, ${Math.round(y)} under ${hit?.className || hit?.tagName}`);
  }
  return bad;
});
/** The same picture twice in a row: GitHub's computers draw without a graphics chip, and a single one can be half drawn. */
async function steadyPicture(page: Page, path: string) {
  let last = await page.screenshot({ type: 'png' });
  for (let turn = 0; turn < 4; turn++) {
    await page.waitForTimeout(250);
    const next = await page.screenshot({ type: 'png' }), same = next.equals(last);
    last = next;
    if (same) break;
  }
  await writeFile(path, last);
}

// Pictures: tests/e2e/tools-pictures.config.ts takes every screen at two sizes in both looks.
for (const look of SHOTS ? ['blue', 'dark'] : ['blue']) for (const [width, height] of SHOTS ? [[1440, 900], [1024, 720]] : [[1024, 720], [800, 600], [420, 900]]) test(`every screen fits ${width} px (${look})`, async ({ page }, info) => {
  test.setTimeout(SHOTS ? 600_000 : 240_000);
  await page.addInitScript(value => localStorage.setItem('ge-app-look', value), look);
  await page.setViewportSize({ width, height });
  await stubTools(page);
  const check = async (name: string) => {
    if (SHOTS) { await page.mouse.move(2, height - 2); await page.waitForTimeout(400); await steadyPicture(page, info.outputPath(`${name}-${look}-${width}.png`)); }
    expect(await noSideways(page), `${name} fits its width`).toBe(true);
    if (!SHOTS) expect(await outOfReach(page), `${name}: every control can be reached`).toEqual([]);
  };
  await page.goto('/dashboard/tools');
  await expect(page.getByRole('textbox', { name: 'What to look up' })).toBeVisible();
  await check('00-overview');
  await page.getByRole('textbox', { name: 'What to look up' }).fill('48.8583, 2.2945');
  await check('01-overview-guess');
  await tab(page, 'Investigate').click();
  await page.locator('.inv-main').waitFor();
  await check('02-domain-empty');
  // One of the two, never both: the Send menu loads the Investigations styles, which once showed the chooser under the row.
  const oneChooser = async () => expect(await page.locator('.inv-strip, .inv-tool-choice').evaluateAll(all => all.filter(element => getComputedStyle(element).display !== 'none').length)).toBe(1);
  await oneChooser();
  for (const [name, id, value] of RUNS) {
    await chooseTool(page, name);
    await page.getByRole('textbox', { name, exact: true }).fill(value);
    await page.keyboard.press('Enter');
    await expect(answer(page)).toBeVisible({ timeout: 15000 });
    await readableDates(page, name);
    await check(`03-${id}`);
    const more = await page.locator('.inv-main').evaluate(element => { const more = element.scrollHeight - element.clientHeight; element.scrollTo(0, element.clientHeight - 90); return more; });
    if (SHOTS && more > 120) await check(`03-${id}-below`);
    if (id === 'company') { await page.getByRole('button', { name: /Example Shipping/ }).filter({ hasText: /Netherlands|Rotterdam|Kingdom|States/ }).first().click(); await expect(page.getByRole('heading', { name: 'Who owns whom' })).toBeVisible(); await check('03-company-tree'); }
    // Three of them are saved, so that Transformations has records to show at the end.
    if (['domain', 'host', 'company'].includes(id)) { await page.getByRole('button', { name: 'Save to Memory' }).click(); await expect(page.getByRole('button', { name: 'Open saved record' })).toBeVisible({ timeout: 20000 }); }
  }
  await page.evaluate(() => { const mark = document.createElement('style'); mark.textContent = '.inv-chooser{display:flex}'; document.head.append(mark); });
  await oneChooser();
  await chooseTool(page, 'Message headers');
  await page.getByRole('textbox', { name: 'Message headers' }).fill(SYNTHETIC_HEADERS);
  await page.getByRole('button', { name: 'Read headers' }).click();
  await expect(answer(page)).toBeVisible();
  await readableDates(page, 'Message headers');
  await check('04-mail');
  await chooseTool(page, 'Shadow clock');
  await check('05-shadow-empty');
  await page.getByRole('button', { name: 'Try an example' }).click();
  await page.getByRole('button', { name: 'Find the time' }).click();
  await expect(answer(page)).toBeVisible();
  await readableDates(page, 'Shadow clock');
  await check('06-shadow');
  await chooseTool(page, 'More tools');
  await expect(page.getByRole('link').first()).toBeVisible();
  await check('07-directory');
  // Nothing saved yet: one line and one button say what to do, without a search field for nothing.
  await page.route(/\/api\/world-memory\/objects\?/, route => route.fulfill({ json: { objects: [], relations: [], total: 0, hasMore: false, graphRevision: 0 } }));
  await tab(page, 'Transformations').click();
  await expect(page.getByRole('radio', { name: /Market comparison/ })).toBeVisible();
  await expect(page.locator('.tools-make').getByRole('button', { name: 'Open Global Feed' })).toBeVisible();
  await expect(page.getByRole('searchbox', { name: 'Search your saved records' })).toHaveCount(0);
  await check('08-transformations-empty');
  await page.unroute(/\/api\/world-memory\/objects\?/);
  await tab(page, 'Overview').click();
  await expect(page.getByRole('group', { name: 'Recent look-ups' })).toBeVisible();
  await check('09-overview-recent');
  await tab(page, 'Transformations').click();
  await expect(page.getByRole('checkbox').first()).toBeVisible({ timeout: 20000 });
  await page.getByRole('checkbox').first().check();
  await check('10-transformations');
  await memorySettled(page);
});
