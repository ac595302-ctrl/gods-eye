import assert from 'node:assert/strict';
import { expect } from '@playwright/test';

// Synthetic public reporting, admitted through the real canonical owner. The
// desktop smoke can exercise the renderer and exact Reader handoff offline.
const source = {
  id: 'desktop-feed-qualification',
  title: 'Synthetic harbor council publishes bridge inspection report',
  link: 'https://desktop-fixture.example.test/bridge-inspection',
  source: 'Synthetic Harbor Journal',
  sourceId: 'desktop-feed-qualification',
  provider: 'rss',
  category: 'world',
  language: 'en',
  contentSnippet: 'The harbor council published its scheduled bridge inspection report. Engineers examined four support joints and recorded no structural damage.',
  image: '',
};

async function post(page, url, body) {
  const response = await page.evaluate(async ({ url, body }) => {
    const reply = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: reply.status, body: await reply.json() };
  }, { url, body });
  assert.ok(response.status >= 200 && response.status < 300, `${url}: ${response.status} ${JSON.stringify(response.body)}`);
  return response.body;
}

export async function installPackagedFeedFixture(page) {
  const article = { ...source, pubDate: new Date().toISOString() };
  const admitted = await post(page, '/api/news/canonical/admit', { article, topic: 'WORLD' });
  const reference = { articleId: admitted.article.id, revisionId: admitted.revision.id };
  assert.ok(reference.articleId && reference.revisionId, 'Canonical admission returned exact IDs');
  const resolved = await post(page, '/api/news/canonical/handoff', { version: 1, origin: 'global-feed', records: [reference] });
  assert.equal(resolved.items.length, 1);
  const retained = resolved.items[0].article;
  assert.deepEqual(resolved.items[0].reference, reference);
  assert.equal(retained.title, article.title);
  assert.equal(retained.source, article.source);
  assert.equal(retained.link, article.link);
  assert.equal(retained.contentSnippet, article.contentSnippet);
  assert.equal(retained.pubDate, article.pubDate);
  assert.equal(retained.canonicalArticleId, reference.articleId);
  assert.equal(retained.canonicalRevisionId, reference.revisionId);

  // Substitute the network-dependent live-feed transport only in this test.
  // The card content and IDs are the server's actual retained revision; the
  // Reader's canonical handoff stays on the real backend. No publisher access
  // or photo requests are needed to qualify this native surface.
  await page.route(url => url.pathname === '/api/news/feed', route => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get('coverage') === '1' && params.get('marks') === '1') return route.fulfill({ json: { stories: [], generatedAt: article.pubDate } });
    const pageNumber = Number(params.get('page') || '0');
    const articles = pageNumber === 0 && ['WORLD', 'ALL'].includes((params.get('topic') || 'WORLD').toUpperCase()) ? [retained] : [];
    return route.fulfill({ json: { articles, generatedAt: article.pubDate, pagination: { page: pageNumber, hasMore: false, imagesEnriched: true } } });
  });
  await page.route(url => url.pathname === '/api/news/reader-bundle', route => {
    if (route.request().postDataJSON()?.url !== source.link) return route.fallback();
    return route.fulfill({ status: 503, json: { error: 'Synthetic publisher unavailable in offline qualification' } });
  });
  await page.route(url => url.pathname === '/api/news/feed/articles/media', route => {
    const ids = route.request().postDataJSON()?.ids || [];
    if (ids.some(id => id !== reference.articleId)) return route.fallback();
    return route.fulfill({ json: { images: ids.map(id => ({ id, image: '', revision: reference.revisionId })) } });
  });
  await page.route(url => url.pathname === '/api/news/publisher-mark/desktop-fixture.example.test', route => route.fulfill({ status: 404 }));

  return { article, reference };
}

export async function checkPackagedFeedReader(page, fixture, capture) {
  const { article, reference } = fixture;
  const card = page.locator('.global-article-card').filter({ has: page.getByRole('button', { name: `Read: ${article.title}`, exact: true }) });
  await expect(card).toBeVisible({ timeout: 15_000 });
  await expect(card.locator('.global-article-source')).toContainText(article.source);
  const [response] = await Promise.all([page.waitForResponse(response => {
    if (new URL(response.url()).pathname !== '/api/news/canonical/handoff') return false;
    const request = response.request().postDataJSON();
    return request?.origin === 'article-reader' && request.records?.some(record => record.articleId === reference.articleId);
  }, { timeout: 15_000 }), card.getByRole('button', { name: `Read: ${article.title}`, exact: true }).click()]);
  assert.equal(response.status(), 200);
  assert.deepEqual(response.request().postDataJSON().records, [reference]);
  const body = await response.json();
  assert.deepEqual(body.items[0].reference, reference);
  const reader = page.locator('[data-window-app="reader"]');
  await expect(reader.getByRole('heading', { name: article.title, exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(reader.getByText('The publisher could not be checked. Try again or open its website.', { exact: true })).toBeVisible();
  await expect(reader.locator('.reader-article')).toContainText(article.contentSnippet);
  if (capture) await capture();
  await reader.getByRole('button', { name: /^Close / }).click();
  await expect(reader).toHaveCount(0);
  await expect(card).toBeVisible();
}
