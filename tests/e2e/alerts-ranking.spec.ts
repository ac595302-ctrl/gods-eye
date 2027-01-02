import { expect, test, type Route } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AlertRankingState } from '../../src/features/alerts/shared/alertTypes';
import { createAlertEngine } from '../../src/features/alerts/server/alertEngine';
import { createAlertJudge } from '../../src/features/alerts/server/alertJudge';

// Alerts judged by importance (F-401 C and D, 21 Dec 2026) with SYNTHETIC alerts, names and a MOCKED model: the real
// engine and judge run in the test, which answers the alert routes. Checks the reasons for this person, the opinion beside
// the score, "less like this", and the judge's one switch, in both looks and three widths.
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const engines = { engines: [{ id: 'codex', label: 'Codex', installed: true, authenticated: true, available: true, models: [{ id: 'synthetic-model', name: 'Synthetic model', efforts: ['low', 'medium'], defaultEffort: 'low' }] }] };

for (const theme of ['blue', 'dark'] as const) test(`alerts show what counts for the person and a model's opinion (${theme})`, async ({ page }, info) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-alerts-ranking-')), errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const grants=new Set(['It names Northwind Ferries (NWFX), which you hold.']);
  const engine = createAlertEngine({ currentMarketReasons:()=>grants,file: path.join(dir, 'alerts.json'), writeDelayMs: 0, factuality: () => 'unknown',
    story: article => /harbour strike/i.test(article.title) ? { id: 'story-harbour', label: 'Synthetic harbour strike', topic: 'Business', firstSeenAt: minutesAgo(300), publishers: ['Wire', 'Daily', 'Ledger'].map((name, index) => ({ name: `Synthetic ${name}`, firstSeenAt: minutesAgo(200 - index * 30) })) } : null,
    personal: article => /Northwind/.test(article.summary) ? [{ id: 'you-hold', points: 14, text: 'It names Northwind Ferries (NWFX), which you hold.' }] : [] });
  engine.putRule(null, { name: 'Harbours', keywords: ['harbour'], topics: [], publishers: [], match: 'any', agent: 'intel-search', instructions: '', enabled: true, notifyAt: 'interrupt', sendTo: [] });
  const article = (index: number, title: string, summary: string) => ({ articleId: `synthetic-article-${index}`, revisionId: `r${index}`, title, summary, publisher: 'Synthetic Wire', publishedAt: minutesAgo(30 + index), url: `https://example.com/${index}`, topic: 'BUSINESS' });
  engine.evaluate(article(1, 'Harbour strike stops all container loading', 'Dock workers of Northwind Ferries stopped work on Monday.'));
  engine.evaluate(article(2, 'New harbour lights are switched on in the old town', 'The town switched on the lamps on Monday.'));
  engine.evaluate(article(3, 'A second harbour opens to small boats', 'The operator said that Northwind Ferries takes the first berth.'));
  let calls = 0, sent='';
  const models: any = { status: async () => engines, engine: () => ({ run: async (request: any) => { calls += 1; sent=request.prompt;const prompt = JSON.parse(request.prompt);
    return JSON.stringify({ alerts: prompt.alerts.map((alert: any) => ({ alert: alert.alert, importance: /strike/.test(alert.headline) ? 5 : 2, reason: /strike/.test(alert.headline) ? 'The strike stops container loading at the harbour.' : 'This is a local item without wider effect.', matters: /strike/.test(alert.headline) ? 'shipping companies and their customers' : 'people in the town', confidence: 'high', report: 1 })) }); } }) };
  const judge = createAlertJudge({ engine, models: () => models, gatherMs: 60_000_000, gapMs: 0 });
  const personal: AlertRankingState['personal'] = { follows: 12, holdings: 3, watched: 8, investigations: 2, decided: 5, meaning: 'on' };
  const state = () => ({ ...engine.snapshot(), ranking: { personal, judge: judge.state() } }), reply = (route: Route, body: unknown) => route.fulfill({ json: body });
  await page.route('**/api/connectors/research/engines', route => reply(route, engines));
  await page.route('**/api/alerts**', async route => {
    const url = new URL(route.request().url()), method = route.request().method(), item = url.pathname.match(/^\/api\/alerts\/item\/([^/]+)(\/actions)?$/);
    if (url.pathname === '/api/alerts' && method === 'GET') return reply(route, state());
    if (url.pathname === '/api/alerts/quality') return reply(route, engine.quality(7));
    if (url.pathname === '/api/alerts/events') return route.fulfill({ status: 204, body: '' });
    if (url.pathname === '/api/alerts/preview/stories') return reply(route, { from: minutesAgo(10_080), stories: [] });
    if (url.pathname === '/api/alerts/settings') { engine.putSettings(route.request().postDataJSON()); judge.settingsChanged(); return reply(route, state()); }
    if (item && !item[2]) return reply(route, { alert: engine.alert(item[1]), history: engine.history(item[1], 60) });
    if (item) { const alert = engine.act(item[1], route.request().postDataJSON().action); return reply(route, { alert, history: engine.history(item[1], 60), ...state() }); }
    return route.fulfill({ status: 404, json: { error: 'Outside the synthetic alerts fixture.' } });
  });
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/dashboard/alerts');
    if (theme === 'dark') await page.evaluate(() => document.documentElement.classList.add('theme-dark'));
    const window = page.locator('.alerts-host');
    const shot = async (name: string) => { await page.screenshot({ path: info.outputPath(`${name}-${theme}.png`) }); expect(await window.locator('.alerts-app').evaluate(element => element.scrollWidth - element.clientWidth), name).toBeLessThanOrEqual(1); };

    // The judge is off; its one switch says what a call sends and costs. Opening the page called no model.
    await window.getByRole('button', { name: /^Rules/ }).click();
    const ranking = window.getByRole('region', { name: 'What counts for you' }), toggle = ranking.getByRole('switch', { name: 'Let a model judge new alerts' });
    await ranking.scrollIntoViewIfNeeded();
    await expect(ranking).toContainText('This computer compares each alert with 12 records you follow, 3 stocks you hold, 8 stocks on your watchlist, 2 open investigations and 5 alerts you decided on.');
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await expect(toggle).toBeEnabled();
    await expect(ranking).toContainText('at most 10 calls a day, up to 8 alerts in a call');
    expect(calls).toBe(0);
    await shot('ranking-off-1440');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    expect(engine.settings().judge).toEqual({ enabled: true, engine: 'codex', model: 'synthetic-model', effort: 'low', callsPerDay: 10 });
    await ranking.getByLabel('Calls a day').selectOption('5');
    await expect(ranking).toContainText('0 of 5 calls used today. New alerts go together in the next call.');
    expect(calls).toBe(0);
    await judge.flushNow();
    expect(calls).toBe(1);
    expect(sent).not.toMatch(/you hold|NWFX|your watchlist/);

    // The opinion and the reasons for this person stand beside the score of the rules.
    await page.reload();
    if (theme === 'dark') await page.evaluate(() => document.documentElement.classList.add('theme-dark'));
    await expect(window.getByRole('region', { name: 'High priority' }).getByRole('button', { name: /Harbour strike stops all container loading/ })).toContainText('It names Northwind Ferries (NWFX), which you hold.');
    await shot('ranking-inbox-1440');
    await window.getByRole('button', { name: /Harbour strike stops all container loading/ }).click();
    const detail = window.getByRole('article', { name: 'Harbour strike stops all container loading' }), why = detail.getByRole('region', { name: 'Why it was raised' });
    await expect(why.getByRole('heading', { name: 'For you' })).toBeVisible();
    await expect(why).toContainText("A model's opinion: very important");
    await expect(why).toContainText('The strike stops container loading at the harbour.');
    await expect(why).toContainText('Confidence: high.');
    await expect(why).toContainText("The fixed rules alone put it in Digest. A model's opinion moved it up one lane.");
    await expect(why.getByText('The strike stops container loading', { exact: false })).toHaveCount(1); // the opinion stands once

    await shot('ranking-alert-1440');
    await detail.getByRole('button', { name: 'Less like this' }).click();
    await expect(detail).toContainText('Marked not important. With meaning search on, new alerts close to this one rank lower.');
    await expect(detail.getByRole('button', { name: 'Less like this' })).toHaveAttribute('aria-pressed', 'true');
    for (const [width, height] of [[1024, 720], [420, 800]]) {
      await page.setViewportSize({ width, height });
      await why.scrollIntoViewIfNeeded(); await shot(`ranking-alert-${width}`);
      await window.getByRole('button', { name: /^Rules/ }).click();
      await ranking.scrollIntoViewIfNeeded(); await expect(ranking).toContainText('1 of 5 calls used today.'); await shot(`ranking-rules-${width}`);
      await window.getByRole('button', { name: /^Inbox/ }).click();
    }
    grants.clear();
    await page.reload();
    await expect(window.getByRole('button',{name:/Harbour strike stops all container loading/})).toBeVisible();
    await expect(window).not.toContainText('which you hold');
    expect(errors).toEqual([]);
  } finally { judge.stop(); engine.flushNow(); fs.rmSync(dir, { recursive: true, force: true }); }
});
