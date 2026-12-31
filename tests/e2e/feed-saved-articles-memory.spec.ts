import { expect, test, type Route } from '@playwright/test';

// Global Feed's saved articles are read back from Unified Memory (18 Dec 2026: the Saved list read only this device's
// store, which keeps 40 items and is lost with the browser store). Two SYNTHETIC articles are admitted through the app's
// own canonical route on the isolated test server and saved on this device the way the Reader saves an analyzed article.
// The Feed sends its saved list to Memory; one article is then withdrawn by review. The device store is cleared and the
// page loaded again: the Saved list shows the kept article from Memory, lists the withdrawn one as unavailable (with its
// missing date still missing), and opens the kept one in the Reader by its canonical article. No provider and no model.
const KEPT = 'Synthetic harbour crane inspection report';
const GONE = 'Synthetic ferry timetable notice';

test('saved articles come back from Unified Memory after this device lost its store', async ({ page, request }, info) => {
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  const admit = async (title: string, slug: string, pubDate?: string) => {
    const article = { title, id: 'saved-list-' + slug, link: 'https://example.test/saved-list-' + slug, source: 'Synthetic Wire', provider: 'rss', category: 'world', ...(pubDate ? { pubDate } : {}), contentSnippet: 'Synthetic reporting for the saved-list check.' };
    const response = await request.post('/api/news/canonical/admit', { data: { article, topic: 'WORLD' } });
    expect(response.ok(), await response.text()).toBeTruthy();
    const admission = await response.json();
    return { article: { ...article, pubDate: pubDate || '', canonicalArticleId: admission.article.id, canonicalRevisionId: admission.revision.id }, projectionId: String(admission.projection.id) };
  };
  const kept = await admit(KEPT, 'kept', '2026-12-17T09:00:00Z');
  const gone = await admit(GONE, 'gone');

  // Outside hosts are refused. Publisher and model routes are counted: opening the Saved list must call none of them.
  // The live feed is empty here; the cards' shared picture owner gets no picture.
  const outside: string[] = [];
  await page.route('**/*', async (route: Route) => {
    const url = new URL(route.request().url());
    if (!/^(127\.0\.0\.1|localhost)$/.test(url.hostname)) { outside.push(url.href); return route.abort(); }
    if (url.pathname === '/api/news/feed') return route.fulfill({ json: { articles: [], pagination: { page: 0, hasMore: false, imagesEnriched: true } } });
    if (url.pathname === '/api/news/feed/articles/media') return route.fulfill({ json: { images: [] } });
    // Memory Review opens on its newest records: news that the test server collected by itself, with the publishers' photos.
    if (url.pathname === '/api/news/canonical/projections' && url.searchParams.get('status') === 'projected') return route.fulfill({ json: { articles: [], projections: [], total: 0, visible: 0, hasNext: false, nextCursor: null } });
    if (/^\/api\/(news\/(parse|source-frame|reader-bundle|reader-media)|ai\/|connectors\/research\/(reader-summary|feed\/run))/.test(url.pathname)) { outside.push(url.pathname); return route.fulfill({ status: 503, json: { error: 'Outside the saved-list check' } }); }
    return route.continue();
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/dashboard/global-feed');
  await expect(page.getByRole('navigation', { name: 'Global Feed sections' })).toBeVisible({ timeout: 60_000 });

  // Saved on this device the way the Reader saves an analyzed article: its `articles` store, with the canonical IDs.
  await page.evaluate(async items => {
    const { useAppStore } = await import(/* @vite-ignore */ String('/src/store/useAppStore.ts'));
    for (const article of items) useAppStore.getState().addAppData('articles', { scope: article.link, type: 'parsed_article', content: { article, parsed: { title: article.title, content: 'Synthetic body kept on this device.' }, summary: { strategicImpact: [] }, memoryProjection: 'none' } }, { projectToWorldMemory: false });
  }, [kept.article, gone.article]);

  const openSaved = async () => {
    await page.getByRole('navigation', { name: 'Global Feed sections' }).getByRole('button', { name: 'Memory Review', exact: true }).click();
    await page.getByRole('navigation', { name: 'Memory Review sections' }).getByRole('button', { name: /^Saved articles/ }).click();
    return page.getByRole('region', { name: 'Saved articles', exact: true });
  };
  let saved = await openSaved();
  await expect(saved.getByRole('heading', { name: KEPT })).toBeVisible();
  // The list record reaches Unified Memory: one record of references, under its readable title.
  await expect.poll(async () => ((await (await page.request.get('/api/world-memory/objects?' + new URLSearchParams({ query: 'Global Feed saved articles', limit: '10' }))).json()).objects || [])
    .some((object: { displayLabel?: string }) => String(object.displayLabel || '').includes('Global Feed saved articles (2)')), { timeout: 30_000 }).toBe(true);

  // One article is withdrawn from Memory by review.
  expect((await request.post('/api/news/canonical/projections/' + gone.projectionId + '/review', { data: { decision: 'reject', reason: 'Synthetic withdrawal for the saved-list check' } })).ok()).toBeTruthy();

  // This device loses its store: its saved items and its copy of the list. The app is left first (a plain JSON page on
  // the same origin), so no write from the open Feed can put them back; then the Feed is loaded again.
  await page.goto('/api/news/canonical/projections/summary');
  await page.evaluate(() => { for (const key of ['app-store', 'gods-eye:global-feed:saved-articles-memory:v1', 'gods-eye:global-feed:saved-articles-local-seen:v1']) localStorage.removeItem(key); });
  // Looked at before the app starts: it reads the list back within a second or two.
  expect(await page.evaluate(() => [localStorage.getItem('gods-eye:global-feed:saved-articles-memory:v1'), JSON.parse(localStorage.getItem('app-store') || '{}').state?.storage?.articles?.length || 0])).toEqual([null, 0]);
  await page.goto('/dashboard/global-feed');
  await expect(page.getByRole('navigation', { name: 'Global Feed sections' })).toBeVisible({ timeout: 60_000 });
  const before = outside.length;

  saved = await openSaved();
  await expect(saved.getByRole('status')).toHaveText('1 saved article read back from Unified Memory.', { timeout: 30_000 });
  await expect(saved.getByRole('heading', { name: KEPT })).toBeVisible();
  const unavailable = saved.getByRole('region', { name: 'Saved articles that are unavailable' });
  await expect(unavailable.getByRole('listitem').filter({ hasText: GONE })).toContainText('Withdrawn from Unified Memory.');
  await expect(unavailable.getByRole('listitem').filter({ hasText: GONE })).toContainText('Date unavailable');
  await expect(page.getByRole('navigation', { name: 'Memory Review sections' }).getByRole('button', { name: /^Saved articles/ })).toContainText('2');
  expect(outside.slice(before), 'opening the Saved list calls no publisher and no model').toEqual([]);
  await page.screenshot({ path: info.outputPath('synthetic-saved-articles-read-back.png') });

  // The kept article opens in the Reader through its canonical article.
  const handoff = page.waitForResponse(response => response.url().endsWith('/api/news/canonical/handoff'));
  await saved.locator('.global-article-card').filter({ hasText: KEPT }).getByRole('button', { name: /^Read: / }).click();
  expect((await handoff).ok()).toBeTruthy();
  const reader = page.locator('[data-window-app="reader"]');
  await expect(reader).toContainText(KEPT, { timeout: 30_000 });
  // The Reader shows the canonical article's own text (the publisher page is refused in this check).
  await expect(reader).toContainText('Synthetic reporting for the saved-list check.');
  // The capture waits until the window has faded in fully.
  await expect.poll(() => reader.evaluate(element => { let opacity = 1; for (let node: Element | null = element; node; node = node.parentElement) opacity *= Number(getComputedStyle(node).opacity); return opacity; })).toBe(1);
  await page.screenshot({ path: info.outputPath('synthetic-saved-article-reader.png') });
  expect(errors).toEqual([]);
});
