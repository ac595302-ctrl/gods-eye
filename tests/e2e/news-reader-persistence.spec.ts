import { expect, test } from '@playwright/test';

test('News and Reader Intel burst updates encode at flush and retain their data after reload', async ({ page }) => {
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/auth/')) return route.fulfill({ status: 503, json: { error: 'Synthetic offline fixture' } });
    if (!['127.0.0.1', 'localhost'].includes(url.hostname)) return route.abort();
    return route.continue();
  });
  await page.goto('/dashboard/flash-wire');
  await expect(page.getByRole('heading', { name: 'External Apps', exact: true })).toBeVisible();
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 1_000);
  const foregroundEncodes = await page.evaluate(async () => {
    const newsPath = '/src/store/useNewsStore.ts';
    const readerPath = '/src/store/useReaderIntelStore.ts';
    const { useNewsStore } = await import(/* @vite-ignore */ newsPath);
    const { useReaderIntelStore } = await import(/* @vite-ignore */ readerPath);
    const original = JSON.stringify;
    const counts = { news: 0, reader: 0 };
    Reflect.set(window, '__persistenceFixtureCounts', counts);
    JSON.stringify = ((...args: unknown[]) => {
      const value = args[0] as { state?: Record<string, unknown> } | undefined;
      if (value?.state && 'globalNews' in value.state) counts.news++;
      if (value?.state && 'tabs' in value.state) counts.reader++;
      return Reflect.apply(original, JSON, args);
    }) as typeof JSON.stringify;
    for (let update = 0; update < 100; update++) {
      useNewsStore.getState().setGlobalNews(Array.from({ length: 60 }, (_, index) => ({
        id: `fixture-${index}`, title: `Fixture ${index} update ${update}`, link: `https://example.com/${index}`,
        source: 'Synthetic', pubDate: '2026-01-01T00:00:00Z', contentSnippet: 'x'.repeat(600), image: '',
      })), 'WORLD');
    }
    useReaderIntelStore.getState().upsertTab({
      id: 'fixture-tab', readerKey: 'fixture-reader', readerKind: 'article', readerData: null,
      title: 'Synthetic analysis', query: 'Fixture', sourceTitle: 'Synthetic', status: 'running',
      statusDetail: 'Working', answer: 'x'.repeat(60_000), logs: [], sourceSnapshot: { title: 'Synthetic' },
      createdAt: 1, updatedAt: 1,
    });
    for (let update = 0; update < 100; update++) useReaderIntelStore.getState().updateTab('fixture-tab', { statusDetail: `Progress ${update}` });
    return counts;
  });
  expect(foregroundEncodes).toEqual({ news: 0, reader: 0 });
  await page.clock.runFor(500);
  const durable = await page.evaluate(() => ({
    counts: Reflect.get(window, '__persistenceFixtureCounts'),
    news: JSON.parse(localStorage.getItem('news-feed-cache-v4') || 'null'),
    reader: JSON.parse(localStorage.getItem('reader-intel-store') || 'null'),
  }));
  // The news copy is bounded once per write (19 Dec 2026), so one flush encodes it once; it was encoded twice before.
  expect(durable.counts).toEqual({ news: 1, reader: 2 });
  expect(durable.news.state.globalNews.WORLD).toHaveLength(35);
  expect(durable.news.state.globalNews.WORLD[0].title).toBe('Fixture 0 update 99');
  expect(durable.reader.state.tabs[0].answer).toHaveLength(60_000);
  expect(durable.reader.state.tabs[0].status).toBe('error');
  expect(durable.reader.state.tabs[0].statusDetail).toContain('Interrupted by reload');
  await page.clock.resume();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'External Apps', exact: true })).toBeVisible();
  const hydrated = await page.evaluate(async () => {
    const newsPath = '/src/store/useNewsStore.ts';
    const readerPath = '/src/store/useReaderIntelStore.ts';
    const { useNewsStore } = await import(/* @vite-ignore */ newsPath);
    const { useReaderIntelStore } = await import(/* @vite-ignore */ readerPath);
    return { articles: useNewsStore.getState().globalNews.WORLD, tabs: useReaderIntelStore.getState().tabs };
  });
  // The topic record is made again from the saved text on loading, so its text digests differ from the saved ones.
  const withoutTopics = (articles: { articleTopics?: unknown }[]) => articles.map(({ articleTopics, ...article }) => article);
  expect(withoutTopics(hydrated.articles)).toEqual(withoutTopics(durable.news.state.globalNews.WORLD));
  expect(hydrated.articles.every((article: { articleTopics?: { status: string } }, index: number) =>
    article.articleTopics?.status === durable.news.state.globalNews.WORLD[index].articleTopics.status)).toBe(true);
  expect(hydrated.tabs).toEqual(durable.reader.state.tabs);
});
