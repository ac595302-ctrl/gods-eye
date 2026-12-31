import { expect, test, type Page } from '@playwright/test';
import { defaultFeedTopicSet } from '../../src/features/global-feed/shared/feedTopics';

// SYNTHETIC observations and feeds: no external provider, model, or operator profile is used.
const offset = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
async function timeline(page: Page) {
  const nav = page.getByRole('navigation', { name: 'Global Feed sections' });
  await expect(nav.getByRole('button').first()).toBeVisible({ timeout: 30_000 });
  const button = nav.getByRole('button', { name: 'Timeline', exact: true });
  if (await button.isVisible()) await button.click();
  else { await page.getByRole('button', { name: 'More sections' }).click(); await page.getByRole('menu', { name: 'More sections' }).getByRole('menuitem', { name: 'Timeline', exact: true }).or(page.getByRole('menuitemradio', { name: 'Timeline', exact: true })).click(); }
  return page.getByTestId('global-feed-timeline');
}

for (const look of ['blue', 'dark'] as const) test(`Timeline separates reported, scheduled and uncertain dates in ${look}`, async ({ page }, info) => {
  const errors: string[] = [], requests: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: look === 'dark' ? 700 : 1400, height: 900 });
  await page.addInitScript(chosen => { if (chosen === 'dark') localStorage.setItem('ge-app-look', 'dark'); }, look);
  const past = offset(-1), future = offset(9), streamAt = offset(4);
  await page.route('**/*', async route => {
    const url = new URL(route.request().url()), path = url.pathname;
    if (!['127.0.0.1', 'localhost'].includes(url.hostname)) return route.abort();
    if (path.startsWith('/api/')) requests.push(path);
    if (path === '/api/global-feed/topics') return route.fulfill({ json: { set: defaultFeedTopicSet(), versions: [] } });
    if (path === '/api/news/feed') return route.fulfill({ json: { articles: [
      { id: 'reported', title: 'Published today about the 2035 outlook', link: 'https://fixture.example/reported', pubDate: past, source: 'Fixture Wire', contentSnippet: 'A published article.', image: '', category: 'WORLD' },
      { id: 'future', title: 'Fixture webinar announcement with a future feed timestamp', link: 'https://fixture.example/webinar', pubDate: future, source: 'Fixture Security', contentSnippet: 'A source listing with a future publication field.', image: '', category: 'CYBERSECURITY' },
    ], pagination: { hasMore: false, imagesEnriched: true } } });
    if (path === '/api/global-feed/timeline/retained') return route.fulfill({ json: { videos: [{ id: 'video-1', title: 'Fixture scheduled stream', url: 'https://youtube.com/watch?v=fixture', publishedAt: past, source: 'Fixture Channel', meta: { key: 'video:youtube:fixture', platform: 'youtube', platformId: 'fixture', channel: { id: 'fixture', name: 'Fixture Channel', url: 'https://youtube.com' }, live: 'upcoming', knownAt: past, liveDetails: { scheduledStart: streamAt }, categories: ['WORLD'] } }], posts: [] } });
    if (path === '/api/global-feed/timeline/upcoming') return route.fulfill({ json: { incomplete: [], observations: [
      { id: 'earning', kind: 'earnings', title: 'Example Systems · earnings', source: 'Fixture calendar', sourceId: 'source-1', recordId: 'record-1', scheduledAt: future.slice(0, 10), precision: 'day', status: 'provider-estimate', knownAt: past },
      { id: 'release', kind: 'economic-release', title: 'Fixture economic release', source: 'Fixture official schedule', sourceId: 'source-2', recordId: 'record-2', scheduledAt: offset(6), precision: 'instant', status: 'official-schedule', knownAt: past, sourceUrl: 'https://fixture.example/schedule' },
      { id: 'uncertain', kind: 'sports', title: 'Fixture Away at Fixture Home', source: 'Fixture sports', sourceId: 'source-3', recordId: 'record-3', scheduledAt: offset(7), precision: 'instant', status: 'needs-review', knownAt: past },
    ] } });
    if (path.startsWith('/api/')) return route.fulfill({ json: { items: [], articles: [], sources: [], providers: [], engines: [], links: [] } });
    return route.fallback();
  });
  await page.goto('/dashboard/global-feed');
  const view = await timeline(page);
  await expect(view).toContainText('Published today about the 2035 outlook');
  await expect(view).not.toContainText('Fixture webinar announcement');
  await expect(view).not.toContainText('Fixture scheduled stream');
  expect(requests.filter(path => path === '/api/global-feed/timeline/upcoming')).toHaveLength(0);
  await expect(view).toHaveAttribute('data-source-fetches', 'none');
  const providerRequests = requests.filter(path => /^\/api\/(calendar|sports)\//.test(path)).length;
  await view.getByRole('button', { name: 'Upcoming', exact: true }).click();
  await expect(view).toHaveAttribute('data-source-fetches', 'memory');
  const upcoming = page.getByTestId('timeline-upcoming');
  await expect(upcoming.getByRole('heading', { name: 'Scheduled observations' })).toBeVisible();
  await expect(upcoming.getByRole('heading', { name: 'Dates to check' })).toBeVisible();
  await expect(upcoming).toContainText('Example Systems · earnings');
  await expect(upcoming).toContainText('Provider date · estimate');
  await expect(upcoming).toContainText('Fixture scheduled stream');
  await expect(upcoming.locator('[data-upcoming-kind="video"]')).toContainText('Source read');
  await expect(upcoming).toContainText('Fixture webinar announcement');
  await expect(upcoming).not.toContainText('Published today about the 2035 outlook');
  await expect(upcoming.locator('[data-upcoming-kind="publication-review"]')).toContainText('future publication time alone');
  expect(requests.filter(path => /^\/api\/(calendar|sports)\//.test(path))).toHaveLength(providerRequests);
  await upcoming.getByRole('group', { name: 'Upcoming categories' }).getByRole('button', { name: /^Dates to check/ }).click();
  await expect(upcoming).toContainText('Fixture Away at Fixture Home');
  await expect(upcoming).not.toContainText('Example Systems · earnings');
  await upcoming.getByRole('group', { name: 'Upcoming categories' }).getByRole('button', { name: /^All / }).click();
  const overflow = await upcoming.locator('.timeline-upcoming-card').evaluateAll(cards => cards.some(card => card.scrollWidth > card.clientWidth + 1));
  expect(overflow).toBe(false);
  await upcoming.screenshot({ path: info.outputPath(`synthetic-upcoming-${look}.png`) });
  await view.getByRole('button', { name: 'Reported', exact: true }).click();
  await expect(view).toHaveAttribute('data-source-fetches', 'none');
  await expect(upcoming).toHaveCount(0);
  await expect(view).toContainText('Published today about the 2035 outlook');
  expect(errors).toEqual([]);
});
