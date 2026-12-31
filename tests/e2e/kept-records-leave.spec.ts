import { expect, test, type Page } from '@playwright/test';

// SYNTHETIC RECORDS on the isolated fixture server. What a screen keeps for its next first frame may not outlive the
// record: moved to Trash, withdrawn (404, 410) or not permitted (403) means that it leaves the screen and is in no frame
// of the next opening. A read that only failed (500) keeps what was on the screen beside the reason.
const make = async (page: Page, displayLabel: string) => {
  const response = await page.request.post('/api/world-memory/objects', { data: { kind: 'entity', subtype: 'organization', displayLabel, description: `Kept words about ${displayLabel}`, sensitivity: 'internal' } });
  expect(response.ok(), await response.text()).toBeTruthy();
  return (await response.json()).object as { id: string };
};
const row = (page: Page, name: string) => page.getByRole('region', { name: 'Library results' }).getByText(name);
const record = (page: Page) => page.getByRole('complementary', { name: 'Selected library record' });
const open = async (page: Page, feature: string) => { await page.getByTestId(`sidebar-nav-${feature}`).click(); await expect(page).toHaveURL(new RegExp(`/dashboard/${feature}`)); };
/** Every text of the main area in every frame from now on. */
const watch = (page: Page, words: string) => page.evaluate((text) => {
  const state = { frames: 0, seen: 0, on: true }; (window as any).__kept = state;
  const look = () => { if (!state.on) return; state.frames++; if (document.querySelector('main')?.textContent?.includes(text)) state.seen++; requestAnimationFrame(look); };
  requestAnimationFrame(look);
}, words);
const watched = (page: Page) => page.evaluate(() => { const state = (window as any).__kept; state.on = false; return state as { frames: number; seen: number }; });

const library = async (page: Page, name: string) => {
  await page.goto('/dashboard/files');
  await page.getByRole('navigation', { name: 'Library collection' }).getByRole('button', { name: 'All records', exact: true }).click();
  await page.getByPlaceholder(/Search your library/).fill(name);
  await row(page, name).first().click({ timeout: 30_000 });
  await expect(record(page)).toContainText(`Kept words about ${name}`, { timeout: 30_000 });
};

test('a record moved to Trash is in no frame of the next opening', async ({ page }) => {
  test.setTimeout(120_000);
  const name = `Kept Quay ${Date.now().toString(36)}`, { id } = await make(page, name);
  await library(page, name);
  await open(page, 'notepad');
  // Taken away by another window of the app, so this window does not hear of it before it reads.
  await page.route(`**/api/world-memory/records/${id}**`, route => route.fulfill({ status: 404, json: { error: 'Canonical record not found or unavailable.' } }));
  await page.route('**/api/world-memory/objects?**', route => route.fulfill({ json: { objects: [], relations: [], hasMore: false } }));
  await page.route('**/api/world-memory/objects/by-ids**', route => route.fulfill({ json: { objects: [] } }));
  await open(page, 'files');
  await expect(page.getByText(`Kept words about ${name}`)).toHaveCount(0, { timeout: 15_000 });
  await expect(row(page, name)).toHaveCount(0);
  await open(page, 'notepad');
  await watch(page, `Kept words about ${name}`);
  await open(page, 'files');
  await expect(page.getByPlaceholder(/Search your library/)).toBeVisible();
  await page.waitForTimeout(1_000);
  const frames = await watched(page);
  expect(frames.frames).toBeGreaterThan(10);
  expect(frames.seen, 'frames that show the removed record').toBe(0);
});

for (const status of [403, 404, 410]) test(`a record that answers ${status} leaves the screen with its row, its facts and its follow`, async ({ page }) => {
  test.setTimeout(120_000);
  const name = `Kept Mole ${status} ${Date.now().toString(36)}`, { id } = await make(page, name);
  await library(page, name);
  await expect(record(page).getByRole('region', { name: `Follow ${name}` })).toBeVisible({ timeout: 20_000 });
  await open(page, 'notepad');
  // The list still names the record here: the refusal of the record decides, whichever answer comes first.
  await page.route(`**/api/world-memory/records/${id}**`, route => route.fulfill({ status, json: { error: 'This record cannot be read.' } }));
  await open(page, 'files');
  await expect(row(page, name)).toHaveCount(0, { timeout: 15_000 });
  await expect(page.locator('main').getByText(`Kept words about ${name}`)).toHaveCount(0);
  await expect(page.getByRole('region', { name: `Follow ${name}` })).toHaveCount(0);
  // The next opening does not know it either: the record gets no answer at all, and the list has it no more.
  await open(page, 'notepad');
  await page.unroute(`**/api/world-memory/records/${id}**`);
  await page.route(`**/api/world-memory/records/${id}**`, () => new Promise<void>(() => undefined));
  await page.route('**/api/world-memory/objects?**', async route => { await new Promise(done => setTimeout(done, 700)); await route.fulfill({ json: { objects: [], relations: [], hasMore: false } }); });
  await watch(page, `Kept words about ${name}`);
  await open(page, 'files');
  await page.waitForTimeout(1_500);
  const frames = await watched(page);
  expect(frames.frames).toBeGreaterThan(10);
  expect(frames.seen, 'frames that show the refused record').toBe(0);
});

test('a refused record that the person opens says why; the other rows stay', async ({ page }) => {
  test.setTimeout(120_000);
  const word = `Berth ${Date.now().toString(36)}`; await make(page, `${word} near`);
  const far = await make(page, `${word} far`);
  await page.goto('/dashboard/files');
  await page.getByRole('navigation', { name: 'Library collection' }).getByRole('button', { name: 'All records', exact: true }).click();
  await page.getByPlaceholder(/Search your library/).fill(word);
  await row(page, `${word} near`).first().click({ timeout: 30_000 });
  await expect(record(page)).toContainText(`Kept words about ${word} near`, { timeout: 30_000 });
  // Refused from now on: the list opens its newest record by itself, and a refusal then takes the row before a click.
  await page.route(`**/api/world-memory/records/${far.id}**`, route => route.fulfill({ status: 410, json: { error: 'This record was withdrawn.' } }));
  await row(page, `${word} far`).first().click();
  await expect(page.getByText('This record was withdrawn.')).toBeVisible({ timeout: 15_000 });
  await expect(row(page, `${word} far`)).toHaveCount(0);
  await row(page, `${word} near`).first().click();
  await expect(record(page)).toContainText(`Kept words about ${word} near`, { timeout: 30_000 });
  await expect(page.getByText('This record was withdrawn.')).toHaveCount(0);
});

test('a record that only failed to be read stays beside the reason', async ({ page }) => {
  test.setTimeout(120_000);
  const name = `Kept Sluice ${Date.now().toString(36)}`, { id } = await make(page, name);
  await library(page, name);
  await open(page, 'notepad');
  await page.route(`**/api/world-memory/records/${id}**`, route => route.fulfill({ status: 500, json: { error: 'The library is busy.' } }));
  await open(page, 'files');
  await expect(record(page)).toContainText('The library is busy.', { timeout: 15_000 });
  await expect(record(page)).toContainText(`Kept words about ${name}`);
});

test('a refused list leaves the screen; a list that only failed stays beside the reason', async ({ page }) => {
  test.setTimeout(120_000);
  const name = `Kept Weir ${Date.now().toString(36)}`; await make(page, name);
  await library(page, name);
  await open(page, 'notepad');
  await page.route('**/api/world-memory/objects?**', route => route.fulfill({ status: 500, json: { error: 'The library is busy.' } }));
  await open(page, 'files');
  // It says that the list is an older one, in the server's words or in its own.
  await expect(page.getByRole('alert').filter({ hasText: /The library is busy\.|The list could not be read again\./ })).toBeVisible({ timeout: 15_000 });
  await expect(row(page, name).first()).toBeVisible();
  await open(page, 'notepad');
  await page.unroute('**/api/world-memory/objects?**');
  await page.route('**/api/world-memory/objects?**', route => route.fulfill({ status: 403, json: { error: 'The library is closed.' } }));
  await open(page, 'files');
  await expect(page.getByText('The library is closed.')).toBeVisible({ timeout: 15_000 });
  await expect(row(page, name)).toHaveCount(0);
});
