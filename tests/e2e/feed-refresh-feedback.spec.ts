import { expect, test } from '@playwright/test';

for (const surface of ['global-feed', 'command-center']) test(`${surface} manual refresh requests fresh data, keeps cards and shows progress/result`, async ({ page }) => {
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
  let refreshed = false, refreshRequests = 0;
  const articles = (fresh: boolean) => [{ id: fresh ? 'new' : 'old', title: fresh ? 'New refreshed report' : 'Existing report stays visible', link: fresh ? 'https://example.com/report-new' : 'https://example.com/report', pubDate: new Date().toISOString(), source: 'Fixture', category: 'WORLD', language: 'en', contentSnippet: 'A complete fixture preview.' }];
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/news/feed') {
      const force = url.searchParams.get('refresh') === '1';
      if (force) { refreshRequests++; await gate; refreshed = true; }
      // The server's report of what a forced refresh read (sources read now, reused, failed).
      return route.fulfill({ json: { articles: articles(refreshed), diagnostics: { errors: [], ...(force ? { refresh: { sourcesRead: 12, readsReused: 0, sourcesFailed: 0 } } : {}) }, pagination: { page: 0, pageSize: 48, hasMore: false, imagesEnriched: true } } });
    }
    if (url.pathname === '/api/sports/league/HOME') return route.fulfill({ json: { feed: { news: [], headlines: [], videos: [] } } });
    return route.fulfill({ json: { sources: [], keys: [], providers: [], items: [] } });
  });
  await page.goto(surface === 'global-feed' ? '/dashboard/global-feed' : '/dashboard');
  await expect(page.getByRole('heading', { name: 'Existing report stays visible', exact: true })).toBeVisible();
  const button = surface === 'global-feed' ? page.getByTitle('Read the sources again', { exact: true }) : page.getByRole('button', { name: 'Refresh Command Center feeds', exact: true });
  await button.click(); await expect(button).toHaveAttribute('aria-busy', 'true'); await expect(button).toBeDisabled();
  await expect(page.getByRole('heading', { name: 'Existing report stays visible', exact: true })).toBeVisible();
  await expect.poll(() => refreshRequests).toBe(1);
  release(); await expect(page.getByRole('heading', { name: 'New refreshed report', exact: true })).toBeVisible();
  await expect(button).toHaveAttribute('aria-busy', 'false'); await expect(button).toBeEnabled();
  // Global Feed says what the refresh did, not merely that a reply arrived (26 Nov 2026).
  await expect(page.getByText(surface === 'global-feed' ? '1 new story · 12 sources read now' : 'Refreshed', { exact: true })).toBeVisible();
});
