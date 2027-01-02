import { expect, test, type Page, type Route } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAlertEngine } from '../../src/features/alerts/server/alertEngine';
import { alertStoryLinks } from '../../src/features/alerts/server/alertCoverage';

// Alerts and Coverage Lens, both ways (22 Dec 2026), with SYNTHETIC reports ranked by the real engine: an alert opens its
// whole story in Coverage Lens; a story there says that it has an alert, and leads back to it.
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const TITLE = 'Synthetic harbour strike stops container loading';
const REPORTS: Array<[string, string, string]> = [['Synthetic Wire', TITLE, 'left'], ['Synthetic Daily', TITLE, 'center'], ['Synthetic Ledger', 'Dockers stop work at the synthetic harbour', 'right'], ['Synthetic Courier', 'Harbour strike: ships wait outside the synthetic port', 'center']];
const report = ([source, title, biasRating]: [string, string, string], index: number) => ({ id: `synthetic-article-${index}`, canonicalArticleId: `synthetic-article-${index}`, canonicalRevisionId: `synthetic-revision-${index}`, title, source,
  link: `https://example.com/synthetic-${index}`, pubDate: minutesAgo(20 + index * 12), contentSnippet: 'Dock workers stopped loading at the synthetic harbour on Tuesday.', image: '', biasRating, category: 'WORLD', topics: ['WORLD'] });
const OTHER = { ...report(['Synthetic Gazette', 'Orchard growers plan an autumn market', 'center'], 9), contentSnippet: 'The growers of the valley meet in October.' };

async function open(page: Page) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-alert-coverage-'));
  const engine = createAlertEngine({ file: path.join(dir, 'alerts.json'), writeDelayMs: 0, factuality: () => 'high',
    story: article => /harbour/i.test(article.title) ? { id: 'synthetic-story-1', label: TITLE, topic: 'Business', firstSeenAt: minutesAgo(70), publishers: REPORTS.map(([name, title], index) => ({ name, firstSeenAt: minutesAgo(60 - index * 12), text: title.toLowerCase() })) } : null });
  engine.putRule(null, { name: 'Port strikes', keywords: ['harbour'], topics: [], publishers: [], match: 'any', agent: 'intel-search', instructions: '', enabled: true, notifyAt: 'interrupt', sendTo: [] });
  engine.evaluate({ articleId: 'synthetic-article-0', revisionId: 'synthetic-revision-0', title: TITLE, summary: 'Dock workers stopped loading.', publisher: 'Synthetic Wire', publishedAt: minutesAgo(20), url: 'https://example.com/synthetic-0', topic: 'Business' });
  const reply = (route: Route, body: unknown) => route.fulfill({ json: body }), models: string[] = [], errors: string[] = [];
  let coverageReads = 0;
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => { if (/generate|research\/start|light-outlook$|summarize/.test(new URL(request.url()).pathname)) models.push(request.url()); });
  await page.addInitScript(() => localStorage.setItem('gods-eye:canonical-news:auto-project:v1', '0'));
  await page.route('**/api/news/**', route => route.fulfill({ status: 404, json: { error: 'Outside the synthetic fixture.' } }));
  await page.route('**/api/news/feed**', route => reply(route, { articles: [OTHER, report(REPORTS[2], 2)], analysis: { sourceMix: { left: 0, center: 0, right: 0, unknown: 0 }, factualityMix: {}, clusters: [] }, generatedAt: minutesAgo(0), pagination: { page: 0, pageSize: 60, hasMore: false, nextPage: null, imagesEnriched: true } }));
  await page.route('**/api/alerts**', route => {
    const url = new URL(route.request().url()), item = url.pathname.match(/^\/api\/alerts\/item\/([^/]+)(\/\w+)?$/);
    if (url.pathname === '/api/alerts') return reply(route, engine.snapshot());
    if (url.pathname === '/api/alerts/quality') return reply(route, engine.quality(7));
    if (url.pathname === '/api/alerts/events') return route.fulfill({ status: 204, body: '' });
    if (url.pathname === '/api/alerts/stories') return reply(route, { alerts: alertStoryLinks(engine.snapshot().alerts) });
    const alert = item && engine.alert(decodeURIComponent(item[1]));
    // The first read of the story fails once, as with a busy database.
    if (alert && item[2] === '/coverage' && url.searchParams.has('photo')) return reply(route, { photo: null });
    if (alert && item[2] === '/coverage') { coverageReads += 1; return coverageReads === 1 ? route.fulfill({ status: 503, json: { error: 'Memory is busy.' } }) : reply(route, { articles: REPORTS.map(report) }); }
    if (alert && item[2] === '/actions') { engine.act(alert.id, 'seen', {}); return reply(route, { alert: engine.alert(alert.id), history: engine.history(alert.id, 60), ...engine.snapshot() }); }
    return alert ? reply(route, { alert, history: engine.history(alert.id, 60) }) : route.fulfill({ status: 404, json: { error: 'Outside the synthetic alerts fixture.' } });
  });
  return { models, errors, close: () => { engine.flushNow(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

test('an alert opens its whole story in Coverage Lens, and the story leads back to the alert', async ({ page }, info) => {
  const app = await open(page);
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/dashboard/alerts');
    await page.locator('.alerts-host').getByRole('region', { name: 'High priority' }).getByRole('button', { name: new RegExp(TITLE) }).click();
    const alert = page.getByRole('article', { name: TITLE });
    await expect(alert.getByRole('region', { name: 'Why it was raised' })).toContainText('4 publishers carry this story');
    await expect(alert.getByRole('region', { name: 'Why it was raised' })).toContainText('they count as 3 independent sources');
    await page.screenshot({ path: info.outputPath('synthetic-alert.png') });
    await alert.getByRole('button', { name: 'Open in Coverage Lens' }).click();

    // A failed read says so, and the person tries again in the same place.
    const lens = page.getByRole('region', { name: 'Coverage Lens' });
    await expect(page.getByText('The story of this alert is unavailable')).toBeVisible();
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(lens.getByRole('heading', { name: TITLE })).toBeVisible();
    await expect(lens).toContainText('4 publishers cover this');
    await page.screenshot({ path: info.outputPath('synthetic-alert-story.png') });

    // In the list, the story carries its mark, and the box shows only such stories.
    await lens.getByRole('button', { name: /^All .*stories$/ }).click();
    const stories = lens.getByRole('navigation', { name: 'Coverage stories' });
    await expect(stories.getByRole('button')).toHaveCount(2);
    await expect(stories.getByRole('button', { name: new RegExp(TITLE) })).toContainText('You have an alert on this');
    await lens.getByRole('checkbox', { name: 'With an alert (1)' }).check();
    await expect(stories.getByRole('button')).toHaveCount(1);
    await page.screenshot({ path: info.outputPath('synthetic-alert-stories.png') });

    // Back to the alert: the window that stands over it goes to the dock.
    await stories.getByRole('button', { name: new RegExp(TITLE) }).click();
    await lens.getByRole('button', { name: 'Open your alert' }).click();
    await expect(alert.getByRole('button', { name: 'Open in Coverage Lens' })).toBeInViewport();
    await expect.poll(() => alert.getByRole('button', { name: 'Open in Coverage Lens' }).evaluate(node => { const box = node.getBoundingClientRect(); return node.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)); })).toBe(true);
    await page.screenshot({ path: info.outputPath('synthetic-alert-back.png') });
    expect(app.models).toEqual([]);
    expect(app.errors).toEqual([]);
  } finally { app.close(); }
});
