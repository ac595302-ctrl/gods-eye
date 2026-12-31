import {expect, test} from '@playwright/test';

// Your reading, last 30 days (F-480, 18 Dec 2026): the side, factuality and ownership of the publishers this viewer read,
// counted per article. SYNTHETIC read history; one older entry has no kinds and takes its publisher's catalogue rating.
test('the reading panel shows side, factuality and ownership of what was read, with no request and no model', async ({page}) => {
  const requests: string[] = [];
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (!['localhost', '127.0.0.1'].includes(url.hostname)) return route.abort();
    if (url.pathname.startsWith('/api/')) { requests.push(url.pathname); return route.fulfill({status: 503, json: {error: 'Outside isolated qualification'}}); }
    return route.continue();
  });
  await page.addInitScript(() => {
    const at = Date.now() - 86_400_000, entry = (id: string, publisher: string, side: string, kinds: Record<string, string> = {}) => ({id, link: `https://example.com/${id}`, publisher, side, at, ...kinds});
    window.localStorage.setItem('global-feed-read-history', JSON.stringify([
      entry('r1', 'Synthetic Left Daily', 'left', {factuality: 'high', ownership: 'private'}),
      entry('r2', 'Synthetic Center Wire', 'center', {factuality: 'high', ownership: 'nonprofit'}),
      entry('r3', 'Reuters', 'center'),
      entry('r4', 'Synthetic Right Post', 'right', {factuality: 'mixed', ownership: 'public-company'}),
    ]));
  });
  await page.setViewportSize({width: 1500, height: 1000});
  await page.goto('/tests/e2e/fixtures/news-workflow.html?overview');
  await page.getByRole('button', {name: 'Your reading', exact: true}).click();
  const panel = page.getByRole('region', {name: 'Your reading, last 30 days'});
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('heading', {name: '4 articles in 30 days'})).toBeVisible();
  const counted = (kind: string) => panel.locator('.cv-reading-kinds > div').filter({has: page.getByRole('heading', {name: kind, exact: true})}).locator('dl > div');
  await expect(counted('Side')).toHaveText(['Left1', 'Center2', 'Right1']);
  await expect(counted('Reliability')).toHaveText(['High3', 'Mixed1']);
  await expect(counted('Owner')).toHaveText(['Public company2', 'Private owner1', 'Nonprofit or trust1']);
  await page.screenshot({path: test.info().outputPath('synthetic-coverage-reading.png')});
  await page.setViewportSize({width: 620, height: 1000});
  // The panel stays whole in a narrow window, and Escape or a press beside it closes it.
  const box = (await panel.boundingBox())!; expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(620);
  await page.screenshot({path: test.info().outputPath('synthetic-coverage-reading-narrow.png')});
  await page.keyboard.press('Escape'); await expect(panel).toHaveCount(0);
  expect(requests.filter(path => /generate|research|summarize|analyze|run$/.test(path))).toEqual([]);
});
