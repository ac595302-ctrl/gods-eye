import { test, expect, type Page } from '@playwright/test';

// Owner, 6 Dec 2026: "add a search history system (that feeds into unified memory e2e as organized searches per feature,
// but also show freq of search and the entity/thing in memory that relates to the search (and option to turn off overall
// or per feature and clear both in the app feature in question and overall in settings---MAKE THIS INTUITIVE".

/** Isolated: no account or provider read. Memory writes are captured, never sent to a store. */
async function isolate(page: Page) {
  const ingested: string[] = [];
  await page.route('**/api/**', (route) => {
    const body = route.request().postData() || '';
    if (route.request().method() === 'POST' && body.includes('search_history')) ingested.push(body);
    return route.fulfill({ status: 503, json: { error: 'Isolated search history qualification; no account/provider read' } });
  });
  return ingested;
}
const stored = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('gods-eye.search-history.v1') || 'null'));

test('Global Feed keeps recent searches with how often, runs one again, removes one, and turns history off and on in place', async ({ page }, info) => {
  await isolate(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard/global-feed');
  const field = page.getByRole('combobox', { name: 'Search Global Feed and Memory' });
  await field.click();
  // Nothing kept yet: a click in the empty field shows no list.
  await expect(page.locator('.unified-search-popover')).toHaveCount(0);

  for (const words of ['port strike', 'Ukraine grain', 'Port  Strike']) {
    await field.fill(words);
    await field.press('Enter');
  }
  await expect.poll(async () => (await stored(page))?.features?.['global-feed']?.entries?.map((entry: { query: string; count: number }) => [entry.query, entry.count])).toEqual([['Port Strike', 2], ['Ukraine grain', 1]]);

  // A click in the empty field lists them, newest first, with how often and when.
  await field.fill('');
  await field.click();
  const recent = page.locator('.unified-search-option.is-recent');
  await expect(recent).toHaveCount(2);
  await expect(page.locator('.unified-search-group').first()).toHaveText('Recent searches');
  await expect(recent.first()).toContainText('Port Strike');
  await expect(recent.first()).toContainText('Searched 2 times · just now');
  await expect(page.locator('.unified-search-history')).toContainText('Global Feed');
  await page.waitForTimeout(200);
  await page.screenshot({ path: info.outputPath('global-feed-recent-searches.png'), clip: { x: 0, y: 0, width: 1440, height: 520 } });

  // Typing shows matching earlier searches above the results.
  await field.fill('grai');
  await expect(recent).toHaveCount(1);
  await expect(recent).toContainText('Ukraine grain');

  // Choosing one runs it again: the words return to the field and the count rises.
  await recent.first().click();
  await expect(field).toHaveValue('Ukraine grain');
  await expect.poll(async () => (await stored(page)).features['global-feed'].entries[0]).toMatchObject({ query: 'Ukraine grain', count: 2 });

  // Remove one row.
  await field.fill('');
  await field.click();
  await recent.filter({ hasText: 'Port Strike' }).hover();
  await page.getByRole('button', { name: 'Remove “Port Strike” from search history' }).click();
  await expect(recent).toHaveCount(1);

  // Turn off for this feature, in place; it says so and offers to turn it on again.
  await page.locator('.unified-search-history').getByRole('button', { name: 'Turn off' }).click();
  await expect(page.locator('.unified-search-note[role=status]')).toContainText('Search history is off for Global Feed.');
  await field.fill('shipping rates'); await field.press('Enter');
  expect((await stored(page)).features['global-feed'].entries.map((entry: { query: string }) => entry.query)).toEqual(['Ukraine grain']);
  await field.fill(''); await field.click();
  await expect(recent).toHaveCount(0);
});

test('Settings › Memory shows search history per feature, with switches and Clear that asks once more', async ({ page }) => {
  await isolate(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard/global-feed');
  const field = page.getByRole('combobox', { name: 'Search Global Feed and Memory' });
  for (const words of ['port strike', 'port strike', 'grain exports']) { await field.fill(words); await field.press('Enter'); }

  await page.getByTestId('sidebar-settings').click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await dialog.getByRole('tab', { name: 'Memory' }).click();
  const section = dialog.getByRole('region', { name: 'Search history' });
  await expect(section).toBeVisible();
  const row = section.getByRole('row', { name: /Global Feed/ });
  await expect(row).toContainText('Most searched: port strike (2), grain exports (1)');
  await expect(row.getByRole('cell').first()).toHaveText('2');

  // Per feature off, then on.
  const keep = section.getByRole('switch', { name: 'Keep Global Feed search history' });
  await keep.click();
  await expect(keep).toHaveAttribute('aria-checked', 'false');
  await keep.click();
  await expect(keep).toHaveAttribute('aria-checked', 'true');

  // Clear asks once more, in place.
  await row.getByRole('button', { name: 'Clear' }).click();
  await row.getByRole('button', { name: 'Clear 2 searches' }).click();
  await expect(row.getByRole('cell').first()).toHaveText('0');
  await expect(section).toContainText('No searches kept yet.');

  // Off overall: the feature switches wait, and a new search is not kept.
  await section.getByRole('switch', { name: 'Keep search history', exact: true }).click();
  await expect(keep).toBeDisabled();
  await page.getByRole('button', { name: 'Close Settings', exact: true }).click();
  await field.fill('container ships'); await field.press('Enter');
  expect((await stored(page)).features['global-feed'].entries).toEqual([]);
});

test('Stock Desk lists recent instruments with how often, opens one, and clears them in place', async ({ page }) => {
  await isolate(page);
  await page.addInitScript(() => {
    if (localStorage.getItem('gods-eye.search-history.v1')) return;
    const hour = 3_600_000, now = Date.now();
    localStorage.setItem('gods-eye.search-history.v1', JSON.stringify({ version: 1, enabled: true, features: { 'stock-desk': { enabled: true, entries: [
      { query: 'NVDA', count: 3, firstAt: now - 24 * hour, lastAt: now - hour, related: [] },
      { query: 'AAPL', count: 1, firstAt: now - 2 * hour, lastAt: now - 2 * hour, related: [] },
    ] } } }));
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard/alco');
  // The desk has one search (20 Dec 2026): the round button or ⌘K.
  const openSearch = () => page.getByRole('button', { name: 'Search instruments and commands', exact: true }).click();
  const field = page.getByRole('combobox', { name: 'Search instruments and commands' });
  await openSearch(); await expect(field).toBeFocused();
  const rows = page.locator('.stock-symbol-recent');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('NVDA');
  await expect(rows.first()).toContainText('Searched 3 times · 1 h ago');
  // Keyboard reaches them too.
  await expect(rows.first()).toHaveAttribute('aria-selected', 'true');
  await field.press('ArrowDown'); await expect(rows.nth(1)).toHaveAttribute('aria-selected', 'true');
  await field.press('ArrowUp'); await field.press('Enter');
  await expect.poll(async () => (await stored(page)).features['stock-desk'].entries[0]).toMatchObject({ query: 'NVDA', count: 4 });
  await openSearch();
  await page.locator('.stock-palette-history').getByRole('button', { name: 'Clear', exact: true }).click();
  await page.locator('.stock-palette-history').getByRole('button', { name: 'Clear all Stock Desk searches' }).click();
  await expect(rows).toHaveCount(0);
  expect((await stored(page)).features['stock-desk'].entries).toEqual([]);
});
