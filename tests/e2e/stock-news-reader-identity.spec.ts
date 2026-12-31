import { expect, test } from '@playwright/test';

test('Stock Desk opens the selected reviewed news edition in Reader and retires unavailable editions', async ({ page, request }, info) => {
  const title = 'Quayside Northwind opens an audited production site';
  const url = 'https://synthetic.example.test/issuer-reader-edition';
  const contentSnippet = 'Quayside Northwind Corporation reports that an audited production site opened.';
  const article = { id: 'stock-reader-edition', title, link: url, source: 'Synthetic Wire', provider: 'rss', category: 'market',
    pubDate: new Date(Date.now() - 3600000).toISOString(), contentSnippet };
  async function mutate(path: string, data: unknown) {
    const response = await request.post(path, { data });
    expect(response.ok(), await response.text()).toBeTruthy();
    return response.json();
  }
  async function promote(projectionId: string) {
    await mutate('/api/news/canonical/projections/' + projectionId + '/review', { decision: 'approve', reason: 'Synthetic reviewed article' });
    await mutate('/api/news/canonical/projections/' + projectionId + '/promote', { reason: 'Synthetic promotion' });
  }
  const admitted = await mutate('/api/news/canonical/admit', { article, topic: 'BUSINESS' });
  await promote(admitted.projection.id);
  const name = 'Quayside Northwind Corporation';
  const quote = { symbol: 'QNWI', name, c: 100, pc: 99, d: 1, dp: 1.0101, currency: 'USD', sourceQuality: 'delayed',
    attribution: 'Synthetic Exchange', marketTimestamp: Date.now() - 60000, receivedAt: Date.now() };
  const issuerNews = await request.get('/api/market/issuer/news?symbol=QNWI&name=' + encodeURIComponent(name));
  const selected = (await issuerNews.json()).items.find((item: { title: string }) => item.title === title);
  expect(selected).toMatchObject({ canonicalArticleId: admitted.article.id, canonicalRevisionId: admitted.revision.id, url, match: 'named' });
  expect(selected.objectId).toMatch(/^wmobj_/);
  expect(selected.sourceId).toMatch(/^wm_news_/);
  const publicTitle = 'Quayside Northwind announces a separate public event';
  const publicUrl = 'https://synthetic.example.test/public-news';
  const checked: Array<{ records: Array<{ articleId: string; revisionId: string }> }> = [];
  const publisherReads: string[] = [];
  let modelCalls = 0;
  await page.route('**/*', async route => {
    const uri = new URL(route.request().url());
    if (!['localhost', '127.0.0.1'].includes(uri.hostname)) return route.abort();
    if (!uri.pathname.startsWith('/api/')) return route.continue();
    if (uri.pathname === '/api/market/issuer/news') return route.continue();
    if (uri.pathname === '/api/news/canonical/handoff') {
      checked.push(route.request().postDataJSON());
      return route.continue();
    }
    if (uri.pathname === '/api/news/reader-bundle') {
      publisherReads.push(route.request().postDataJSON().url);
      return route.fulfill({ status: 503, json: { error: 'Publisher disabled in synthetic fixture' } });
    }
    if (uri.pathname === '/api/ai/generate' || uri.pathname.includes('reader-summary')) modelCalls++;
    if (uri.pathname === '/api/alco/market/quote') return route.fulfill({ json: quote });
    if (uri.pathname === '/api/alco/market/quotes') return route.fulfill({ json: { QNWI: quote } });
    if (uri.pathname === '/api/profile') return route.fulfill({ json: { name, ticker: 'QNWI', currency: 'USD' } });
    if (uri.pathname === '/api/news') return route.fulfill({ json: [{ id: 4, title: publicTitle, url: publicUrl, summary: name + ' announced a separate event.', source: 'Public Wire', pubDate: article.pubDate }] });
    return route.fulfill({ status: 503, json: { error: 'Outside synthetic fixture' } });
  });
  await page.goto('/tests/e2e/fixtures/portfolio.html?view=asset&symbol=QNWI&reader=1');
  const brief = page.getByRole('region', { name: 'QNWI news brief' });
  await brief.getByRole('button', { name: title, exact: true }).first().click();
  const reader = page.locator('[data-window-app="reader"]');
  await expect(reader.getByRole('heading', { name: title, exact: true }).first()).toBeVisible();
  await expect(reader).toContainText(contentSnippet);
  expect(checked[0].records).toEqual([{ articleId: admitted.article.id, revisionId: admitted.revision.id }]);
  await reader.screenshot({ path: info.outputPath('retained-edition.png') });

  const revisedTitle = 'Quayside Northwind revises its audited production site report';
  const revised = await mutate('/api/news/canonical/admit', {
    article: { ...article, title: revisedTitle, contentSnippet: 'Quayside Northwind Corporation issued a corrected report.' }, topic: 'BUSINESS',
  });
  expect(revised.article.id).toBe(admitted.article.id);
  expect(revised.revision.id).not.toBe(admitted.revision.id);
  await promote(revised.projection.id);
  const readsBeforeRevisionCheck = publisherReads.length;
  await page.evaluate(() => window.dispatchEvent(new Event('world-memory:invalidated')));
  await expect(reader.getByRole('alert')).toContainText('An article changed after you selected it.');
  expect(publisherReads).toHaveLength(readsBeforeRevisionCheck);
  await reader.screenshot({ path: info.outputPath('changed-edition.png') });
  await reader.getByRole('button', { name: /^Close / }).click();

  await page.reload();
  await brief.getByRole('button', { name: revisedTitle, exact: true }).first().click();
  await expect(reader.getByRole('heading', { name: revisedTitle, exact: true }).first()).toBeVisible();
  const readsBeforeWithdrawal = publisherReads.length;
  await mutate('/api/news/canonical/projections/' + revised.projection.id + '/review', { decision: 'revoke', reason: 'Synthetic withdrawal' });
  await page.evaluate(() => window.dispatchEvent(new Event('world-memory:invalidated')));
  await expect(reader.getByRole('alert')).toContainText(/withdrawn|unavailable/i);
  expect(publisherReads).toHaveLength(readsBeforeWithdrawal);
  await reader.screenshot({ path: info.outputPath('withdrawn-edition.png') });
  await reader.getByRole('button', { name: /^Close / }).click();

  const checksBeforeProvider = checked.length;
  await brief.getByRole('button', { name: publicTitle, exact: true }).first().click();
  await expect(reader.getByRole('heading', { name: publicTitle, exact: true }).first()).toBeVisible();
  expect(checked).toHaveLength(checksBeforeProvider);
  expect(modelCalls).toBe(0);
});
