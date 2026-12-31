import { expect, test, type Page } from '@playwright/test';
import { openLiveFeed } from './liveFeed';

// Owner, 6 Dec 2026: "make sure that every app feature saves your last view/status whenever u leave it and come back
// (this should be a standard already, i dont want to lose what i was viewing in global feed after checking an intel
// search)". A feature's route unmounts when another feature opens; its place is kept for the window. Synthetic records.

const articles = Array.from({ length: 36 }, (_, index) => ({
  id: 'place-' + index, title: `Synthetic place record ${index}`, source: 'Synthetic Desk', publisherDisplayName: 'Synthetic Desk', publisherResolution: 'item-source', sourceId: 'fixture-place',
  link: `https://example.com/place-${index}`, url: `https://example.com/place-${index}`, pubDate: new Date(Date.now() - (index + 1) * 60_000).toISOString(), contentSnippet: 'Synthetic fixture text.', topic: 'WORLD', category: 'WORLD',
}));

async function isolate(page: Page) {
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/news/feed') return route.fulfill({ json: { articles, analysis: { sourceMix: {}, factualityMix: {}, clusters: [] }, pagination: { hasMore: false, imagesEnriched: true, page: 0 } } });
    return route.fulfill({ json: { items: [], articles: [], objects: [], sources: [], engines: [], providers: [], keys: [], conversations: [], projects: [], reports: [] } });
  });
}
const openFeature = (page: Page, type: string) => page.getByTestId(`sidebar-nav-${type}`).click();

test('Global Feed returns to its tab, search and scroll position after Intel Search', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await isolate(page);
  await openLiveFeed(page);
  const feed = page.locator('.global-feed-scroll');
  await expect(page.getByRole('heading', { name: 'Synthetic place record 30', exact: true })).toBeAttached();
  await feed.evaluate(element => element.scrollTo({ top: 700 }));
  await expect.poll(() => feed.evaluate(element => element.scrollTop)).toBeGreaterThan(650);
  await page.waitForTimeout(300);

  await openFeature(page, 'intel-search');
  await expect(page.getByRole('navigation', { name: 'Intel workspace' })).toBeVisible();
  await openFeature(page, 'global-feed');
  await expect(page.getByRole('navigation', { name: 'Global Feed sections' }).getByRole('button', { name: 'Live Feed', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect.poll(() => feed.evaluate(element => element.scrollTop)).toBeGreaterThan(650);

  const search = page.getByPlaceholder('Search the feed');
  await search.fill('record 7');
  await expect(page.getByRole('heading', { name: 'Synthetic place record 12', exact: true })).toHaveCount(0);
  await openFeature(page, 'intel-search');
  await openFeature(page, 'global-feed');
  await expect(search).toHaveValue('record 7');
  await expect(page.getByRole('heading', { name: 'Synthetic place record 7', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Synthetic place record 12', exact: true })).toHaveCount(0);
});

test('Intel Search, the Library and Report Studio return to their view after another feature was open', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await isolate(page);
  await page.goto('/dashboard/intel-search');
  const intel = page.getByRole('navigation', { name: 'Intel workspace' });
  await intel.getByRole('button', { name: 'Workflow', exact: true }).click();
  await expect(intel.getByRole('button', { name: 'Workflow', exact: true })).toHaveAttribute('aria-current', 'page');

  await openFeature(page, 'files');
  const library = page.getByLabel('Search your library', { exact: true });
  await library.fill('harbor survey');

  await openFeature(page, 'report-studio');
  const tabs = page.getByRole('button', { name: /^Tabs:/ });
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Research report/ }).click();
  await expect(tabs).toHaveAccessibleName(/2 open$/);
  await tabs.click();
  await page.locator('.studio-tabs-open').first().click();

  await openFeature(page, 'global-feed');
  await openFeature(page, 'intel-search');
  await expect(intel.getByRole('button', { name: 'Workflow', exact: true })).toHaveAttribute('aria-current', 'page');
  await openFeature(page, 'files');
  await expect(library).toHaveValue('harbor survey');
  await openFeature(page, 'report-studio');
  await expect(tabs).toHaveAccessibleName(/2 open$/);
  await tabs.click();
  await expect(page.locator('.studio-tabs-open').first()).toHaveAttribute('aria-current', 'true');
});

test('a new window starts each feature fresh', async ({ page }) => {
  await isolate(page);
  await page.goto('/dashboard/intel-search');
  await page.getByRole('navigation', { name: 'Intel workspace' }).getByRole('button', { name: 'Workflow', exact: true }).click();
  const fresh = await page.context().newPage();
  await isolate(fresh);
  await fresh.goto('/dashboard/intel-search');
  await expect(fresh.getByRole('navigation', { name: 'Intel workspace' }).getByRole('button', { name: 'Chat', exact: true })).toHaveAttribute('aria-current', 'page');
});
