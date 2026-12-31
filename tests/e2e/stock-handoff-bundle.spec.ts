import { expect, test } from '@playwright/test';

// SYNTHETIC: the desk's Memory receipt is mocked; no network. The current view hands off by canonical IDs (§4 #16).
const receipt = { sourceId: 'source-fixture', snapshotId: 'wmobj_snapshot_fixture', instruments: [{ symbol: 'KSTL', objectId: 'wmobj_kstl' }, { symbol: 'NWND', objectId: 'wmobj_nwnd' }], graphRevision: 3 };
for (const width of [1400, 1340, 1300, 1260, 1220, 1180]) test(`the desk header hands the current view to other features at ${width}px`, async ({ page }, info) => {
  const errors: string[] = []; page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (!['localhost', '127.0.0.1'].includes(url.hostname)) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    if (url.pathname === '/api/alco/market/workspace-memory') return route.fulfill({ json: receipt });
    return route.fulfill({ status: 503, json: { error: 'Outside the isolated fixture' } });
  });
  await page.setViewportSize({ width, height: 900 });
  await page.goto('/tests/e2e/fixtures/portfolio.html?view=watchlist');
  const header = page.locator('.stock-desk-header');
  const tools = header.getByRole('button', { name: /^Desk tools/ });
  await expect(tools).toBeVisible();
  for (const section of ['Overview', 'Terminal', 'Screener', 'Strategies', 'Watchlist', 'Portfolio']) await expect(header.getByRole('button', { name: section, exact: true })).toBeVisible();
  // Nothing in the header is cut off or pushed out of reach at this width.
  expect(await header.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  // The sections row fades at its edge rather than wrapping, so check it too: no section is cut off (native finding 24 Nov).
  expect(await header.locator('.stock-desk-sections').evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  const box = await tools.boundingBox(), bounds = await header.boundingBox();
  expect(box!.x + box!.width).toBeLessThanOrEqual(bounds!.x + bounds!.width);
  await header.screenshot({ path: info.outputPath(`header-${width}.png`) });
  // Handoff is in the desk's tools (20 Dec 2026), with the view's records counted on it.
  await tools.click();
  await page.getByRole('dialog', { name: 'Desk tools' }).getByRole('button', { name: 'Handoff (3)' }).click();
  const menu = page.getByRole('dialog', { name: 'Universal record handoff' });
  await expect(menu).toBeVisible();
  await expect(menu).toContainText('Neural Map');
  await page.screenshot({ path: info.outputPath(`handoff-menu-${width}.png`) });
  expect(errors).toEqual([]);
});
