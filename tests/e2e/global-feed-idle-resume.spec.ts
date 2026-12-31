import { expect, test } from '@playwright/test';
import { returnToLiveFeed } from './liveFeed';

test('scrolling after a long foreground idle does not cancel the visible stale-page refresh', async ({ page }) => {
  await page.setViewportSize({ width: 1800, height: 1050 });
  await page.addInitScript(() => {
    const originalNow = Date.now.bind(Date);
    let offset = 0;
    Date.now = () => originalNow() + offset;
    (window as any).advanceFeedFixtureTime = (milliseconds: number) => { offset += milliseconds; };
  });
  const articles = Array.from({ length: 36 }, (_, index) => ({
    id: `idle-${index}`, title: `Idle recovery story ${index}`, source: 'Fixture News',
    link: `https://publisher.test/idle/${index}`, pubDate: '2026-10-08T17:00:00Z',
    image: '', contentSnippet: 'A deterministic news fixture for foreground freshness recovery.',
    category: 'WORLD', provider: 'configured-feed',
  }));
  let visibleTopic = '';
  let holdRefresh = false;
  let refreshRequests = 0;
  let abortedRefreshes = 0;
  let releaseRefresh!: () => void;
  const pendingRefresh = new Promise<void>(resolve => { releaseRefresh = resolve; });
  page.on('requestfailed', request => {
    const url = new URL(request.url());
    if (holdRefresh && url.pathname === '/api/news/feed' && url.searchParams.get('topic') === visibleTopic) abortedRefreshes++;
  });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (!['127.0.0.1', 'localhost'].includes(url.hostname)) return route.abort();
    if (url.pathname === '/api/news/feed') {
      visibleTopic ||= url.searchParams.get('topic') || 'ALL';
      if (holdRefresh && url.searchParams.get('topic') === visibleTopic) {
        refreshRequests++;
        await pendingRefresh;
      }
      await route.fulfill({ json: {
        articles: articles.map(article => ({ ...article, title: holdRefresh ? `${article.title} refreshed` : article.title })),
        pagination: { page: 0, pageSize: 36, hasMore: false, nextPage: null, imagesEnriched: true },
      } }).catch(() => undefined); // A deliberately aborted pre-fix request has no live transport.
      return;
    }
    if (url.pathname.startsWith('/api/')) return route.fulfill({ json: {
      articles: [], items: [], projects: [], conversations: [], engines: [],
      scope: { gmail: { granted: false, labelIds: [] }, x: { granted: false } },
      sources: [], nodes: [], edges: [], status: 'ok', enabled: false,
    } });
    return route.continue();
  });
  await returnToLiveFeed(page);
  await expect(page.locator('.global-article-card').first()).toBeVisible();
  const feed = page.locator('.global-feed-scroll');
  await feed.hover();
  holdRefresh = true;
  await page.evaluate(() => (window as any).advanceFeedFixtureTime(6 * 60_000));
  await page.mouse.wheel(0, 250);
  await expect.poll(() => refreshRequests).toBe(1);
  for (let index = 0; index < 4; index++) {
    await page.evaluate(() => (window as any).advanceFeedFixtureTime(1_500));
    await page.mouse.wheel(0, 100);
  }
  expect(refreshRequests).toBe(1);
  expect(abortedRefreshes).toBe(0);
  // An explicit user refresh supersedes the stale read, but subsequent
  // scrolling must not cancel that manual owner or erase its progress state.
  await page.getByRole('button', { name: 'Refresh Global Feed' }).click();
  await expect.poll(() => refreshRequests).toBe(2);
  await expect.poll(() => abortedRefreshes).toBe(1);
  for (let index = 0; index < 4; index++) {
    await page.evaluate(() => (window as any).advanceFeedFixtureTime(1_500));
    await page.mouse.wheel(0, 100);
  }
  expect(refreshRequests).toBe(2);
  expect(abortedRefreshes).toBe(1);
  await expect(page.getByRole('button', { name: 'Refreshing Global Feed' })).toBeDisabled();
  await expect(page.getByRole('status').filter({ hasText: 'Refreshing sources' })).toBeVisible();
  const scrollBefore = await feed.evaluate(element => element.scrollTop);
  expect(scrollBefore).toBeGreaterThan(100);
  releaseRefresh();
  await expect(page.locator('.global-article-card').first()).toContainText('refreshed');
  expect(await feed.evaluate(element => element.scrollTop)).toBeGreaterThan(100);
  // A fresh page still stays fresh; resuming interaction does not sweep topics.
  await page.evaluate(() => (window as any).advanceFeedFixtureTime(1_500));
  await page.mouse.wheel(0, -100);
  expect(refreshRequests).toBe(2);
});
