import { expect, test } from '@playwright/test';
import { openLiveFeed } from './liveFeed';
import { openFeatureWindow } from './helpers/sidebarWindow';

for (const surface of ['global-feed', 'command-center']) test(`cold ${surface} reader shows a closeable shell before its delayed module or extraction arrives`, async ({ page }, info) => {
  let releaseModule!: () => void, releaseBundle!: () => void;
  const moduleGate = new Promise<void>(resolve => { releaseModule = resolve; });
  const bundleGate = new Promise<void>(resolve => { releaseBundle = resolve; });
  await page.route(/\/src\/components\/modals\/ReaderModal\.tsx(?:\?.*)?$/, async route => { await moduleGate; await route.continue(); });
  let aiCalls = 0;
  const title = 'Synthetic full publisher report';
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/news/feed') return route.fulfill({ json: { articles: [{ id: 'fixture-reader', title, link: 'https://example.com/report', source: 'Fixture News', contentSnippet: 'Feed preview visible immediately.', pubDate: new Date().toISOString(), category: 'WORLD', language: 'en' }], pagination: { page: 0, pageSize: 48, hasMore: false, imagesEnriched: true } } });
    if (path === '/api/news/reader-bundle') {
      await bundleGate;
      return route.fulfill({ json: { parsed: { title, content: 'Full publisher closing paragraph.', htmlContent: '<p>Full publisher closing paragraph.</p>', excerpt: '', extractionMethod: 'readability', length: 34 }, frame: { title, text: 'Full publisher closing paragraph.', html: '<p>Full publisher closing paragraph.</p>', extractionMethod: 'readability' } } });
    }
    if (path.startsWith('/api/ai/')) aiCalls++;
    return route.fulfill({ json: { keys: [], providers: [], sources: [], items: [] } });
  });
  if (surface === 'global-feed') await openLiveFeed(page); else await page.goto('/dashboard');
  // A press on a feed card opens that article (20 Dec 2026); "View coverage" opens the story's coverage.
  if (surface === 'global-feed') { await page.locator('.global-article-card').getByRole('heading', { name: title }).click(); }
  // On the overview a story's headline opens the reader (18 Dec 2026: the card is the action; no separate Read button).
  else await page.getByTestId('for-you-signal-carousel').locator('h3 button').first().click();
  const dialog = page.getByRole('dialog', { name: 'Article Reader', exact: true });
  await expect(dialog).toBeVisible({ timeout: 1500 });
  await expect(dialog).toContainText('Feed preview visible immediately.');
  await expect(dialog.getByRole('button', { name: 'Close Article Reader', exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('instant-reader-shell.png') });
  releaseModule();
  await expect(dialog.locator('.article-reader')).toBeVisible();
  releaseBundle();
  await expect(dialog.locator('.prose')).toContainText('Full publisher closing paragraph.');
  await expect(dialog.getByRole('textbox', { name: 'Question about this article', exact: true })).toBeVisible();
  await expect(dialog.getByText('ANALYSIS COMPLETE', { exact: true })).toHaveCount(0);
  expect(aiCalls).toBe(0);
  await page.screenshot({ path: info.outputPath('loaded-reader.png') });
  await dialog.getByRole('button', { name: 'Close Article Reader', exact: true }).click();
  await expect(dialog).toBeHidden();
});

for (const feature of ['notepad', 'tools', 'files', 'intel-search', 'analytics', 'report-studio', 'echo', 'recycle-bin', 'global-feed', 'neural-map', 'world-map', 'lens']) {
  test(`${feature} floating window keeps its controls and content host in a narrow viewport`, async ({ page }) => {
    await page.setViewportSize({ width: 700, height: 800 });
    await page.route('**/api/**', route => route.fulfill({ status: 503, json: { error: 'Isolated modal fixture' } }));
    await page.goto('/dashboard/notepad');
    await openFeatureWindow(page, `${feature}`);
    const host = page.locator(`[role="dialog"][data-window-app="${feature}"]`);
    await expect(host).toBeVisible();
    const rect = await host.boundingBox();
    expect(rect!.x).toBeGreaterThanOrEqual(0); expect(rect!.y).toBeGreaterThanOrEqual(0);
    expect(rect!.x + rect!.width).toBeLessThanOrEqual(700); expect(rect!.y + rect!.height).toBeLessThanOrEqual(800);
    await expect(host.getByRole('button', { name: /^Close / }).first()).toBeVisible();
    await expect(host.locator('[data-module-error]')).toHaveCount(0);
    await host.getByRole('button', { name: /^Close / }).first().click();
    await expect(host).toBeHidden();
  });
}

test('Tools and Intel respond to their 800px modal width on a wide desktop', async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.route('**/api/**', route => route.fulfill({ status: 503, json: { error: 'Isolated modal fixture' } }));
  await page.goto('/dashboard/notepad');
  await openFeatureWindow(page, 'tools');
  const tools = page.locator('[data-window-app="tools"]');
  await expect(tools.getByText('TACTICAL OS', { exact: true })).toHaveCount(0);
  await tools.getByRole('button', { name: /^Close / }).first().click();
  await openFeatureWindow(page, 'intel-search');
  const intel = page.locator('[data-window-app="intel-search"]');
  // The bar is one row at this width since 20 Dec 2026; every control must stay inside it.
  await expect(intel.locator('.intel-search-toolbar')).toBeVisible();
  expect(await intel.locator('.intel-search-toolbar').evaluate(el => { const bar = el.getBoundingClientRect(); return [...el.querySelectorAll('button, a, input')].filter(item => (item as HTMLElement).offsetParent).every(item => { const box = item.getBoundingClientRect(); return box.left >= bar.left - 1 && box.right <= bar.right + 1; }); })).toBe(true);
  const overflow = await intel.locator('.intel-search-toolbar').evaluate(el => el.scrollWidth - el.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await page.screenshot({ path: info.outputPath('compact-intel-modal-wide-desktop.png') });
});
