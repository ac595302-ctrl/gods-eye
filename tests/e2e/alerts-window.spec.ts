import { expect, test, type Route } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAlertEngine } from '../../src/features/alerts/server/alertEngine';

// The Alerts feature (7 Dec 2026) with SYNTHETIC alerts ranked by the real engine: the test answers the alert routes
// from an engine in a temporary file, and the rest of the app is the isolated fixture server. Checks the tiers, the
// reasons, the sidebar count, a typed decision recorded in the history, and a narrow window.
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const publishers = ['Synthetic Wire', 'Synthetic Daily', 'Synthetic Ledger', 'Synthetic Courier'];

function syntheticEngine() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-alerts-window-'));
  const engine = createAlertEngine({
    file: path.join(dir, 'alerts.json'), writeDelayMs: 0,
    // A story carried by four independent publishers in the last hour, for the harbour articles only.
    story: article => /harbour/i.test(article.title) ? { id: 'synthetic-story-1', label: 'Synthetic harbour strike', topic: 'Business', firstSeenAt: minutesAgo(70), publishers: publishers.map((name, index) => ({ name, firstSeenAt: minutesAgo(60 - index * 12) })) } : null,
    factuality: () => 'high',
  });
  engine.putRule(null, { name: 'Port strikes', keywords: ['port strike', 'harbour'], topics: [], publishers: [], match: 'any', agent: 'intel-search', instructions: '', enabled: true, notifyAt: 'interrupt', sendTo: [] });
  const article = (index: number, title: string, summary: string) => ({ articleId: `synthetic-article-${index}`, revisionId: `synthetic-revision-${index}`, title, summary, publisher: publishers[index % publishers.length], publishedAt: minutesAgo(30 + index), url: `https://example.com/synthetic-${index}`, topic: 'Business' });
  engine.evaluate(article(1, 'Synthetic harbour strike stops container loading', 'Dock workers stopped loading at the synthetic harbour on Tuesday.'));
  engine.evaluate(article(2, 'Port strike talks resume at a synthetic terminal', 'Negotiators met again after the port strike vote.'));
  const alerts = engine.alerts(10);
  const digest = alerts.find(alert => alert.tier !== 'interrupt');
  if (digest) engine.act(digest.id, 'important', { actor: 'agent', note: 'Talks affect the same terminal.' });
  return { engine, dir };
}

test('ranked alerts show their tier, reasons and decisions, and the sidebar counts new alerts', async ({ page }, info) => {
  const { engine, dir } = syntheticEngine();
  const actions: string[] = [], errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const reply = (route: Route, body: unknown) => route.fulfill({ json: body });
  await page.route('**/api/alerts**', async route => {
    const url = new URL(route.request().url()), method = route.request().method();
    const item = url.pathname.match(/^\/api\/alerts\/item\/([^/]+)(\/actions)?$/);
    if (url.pathname === '/api/alerts' && method === 'GET') return reply(route, engine.snapshot());
    if (url.pathname === '/api/alerts/quality') return reply(route, engine.quality(7));
    if (url.pathname === '/api/alerts/events') return route.fulfill({ status: 204, body: '' });
    if (url.pathname === '/api/alerts/seen') { const body = route.request().postDataJSON() as { all?: boolean; ids?: string[] }; engine.markSeen(body.all ? 'all' : body.ids || []); return reply(route, engine.snapshot()); }
    if (item && !item[2]) { const alert = engine.alert(decodeURIComponent(item[1])); return alert ? reply(route, { alert, history: engine.history(alert.id, 60) }) : route.fulfill({ status: 404, json: { error: 'No such alert.' } }); }
    if (item && item[2] && method === 'POST') {
      const id = decodeURIComponent(item[1]), body = route.request().postDataJSON() as { action: 'seen' | 'handled'; until?: string; note?: string };
      actions.push(body.action);
      const alert = engine.act(id, body.action, { until: body.until, note: body.note });
      return reply(route, { alert, history: engine.history(id, 60), ...engine.snapshot() });
    }
    return route.fulfill({ status: 404, json: { error: 'Outside the synthetic alerts fixture.' } });
  });
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/dashboard/alerts');
    const window = page.locator('.alerts-host');
    await expect(window.getByRole('heading', { name: 'Alerts', level: 1 })).toBeVisible();
    await expect(window.getByRole('region', { name: 'High priority' })).toBeVisible();
    await expect(window.getByRole('heading', { name: 'What needs your attention' })).toBeVisible();
    // Four independent publishers in an hour interrupt. The developing-story rule joins the rule's alert of the same
    // story: one story, one alert. The single word match from one publisher stays in the Log.
    const start = engine.snapshot();
    const interrupts = start.alerts.filter(alert => alert.tier === 'interrupt');
    expect(interrupts.map(alert => `${alert.kind}:${alert.storyId}`)).toEqual(['rule:synthetic-story-1']);
    expect(start.alerts.find(alert => alert.title === 'Port strike talks resume at a synthetic terminal')?.tier).toBe('log');
    await expect(window.getByRole('region', { name: 'High priority' }).getByRole('button')).toHaveCount(1);
    // The sidebar shows the new alerts, amber while an interrupt is new.
    expect(start.unseenInterrupts).toBe(1);
    const count = page.locator('.sidebar-nav-count');
    await expect(count).toHaveText(String(start.unseen));
    await expect(count).toHaveAttribute('data-interrupt', 'true');
    await expect(window.getByRole('region', { name: "Today's digest" })).toContainText('1 alert at high priority or Digest');
    await page.screenshot({ path: info.outputPath('alerts-overview-1440.png') });
    const disclosure = window.getByRole('button', { name: 'View activity analysis' });
    const analysis = window.getByRole('region', { name: 'Activity analysis' });
    await expect(disclosure).toHaveAttribute('aria-expanded', 'false');
    await expect(analysis).toHaveCount(0);
    await expect(window.locator('canvas')).toHaveCount(0);
    // Primary alert and digest are available before the secondary charts mount.
    const heading = await window.getByRole('heading',{name:'What needs your attention'}).boundingBox();
    const firstAlert = await window.getByRole('region',{name:'High priority'}).boundingBox();
    expect(firstAlert!.y - heading!.y).toBeLessThan(100);
    await disclosure.click();
    await expect(analysis).toBeVisible();
    await expect(analysis.getByRole('region',{name:'Last 30 days'})).toBeVisible();
    await expect(analysis.getByRole('region',{name:'What opened them'})).toBeVisible();
    await expect(analysis.getByRole('region',{name:'Last 7 days'})).toBeVisible();
    await analysis.getByRole('button',{name:'Show values'}).click();
    await expect(analysis.getByRole('table')).toBeVisible();
    await page.screenshot({path:info.outputPath('alerts-analysis-1440.png')});
    await analysis.getByRole('button',{name:'Close analysis'}).click();
    await expect(analysis).toHaveCount(0);
    await expect(disclosure).toBeFocused();
    await page.setViewportSize({width:900,height:800});
    await expect(window.getByRole('region',{name:'High priority'})).toBeVisible();
    expect(await window.locator('.alerts-app').evaluate(element=>element.scrollWidth-element.clientWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({path:info.outputPath('alerts-overview-900.png')});
    await page.setViewportSize({width:1440,height:900});

    // One alert: why it was raised, its reports, and the agent's earlier decision in the history.
    await window.getByRole('region', { name: 'High priority' }).getByRole('button', { name: /Synthetic harbour strike stops container loading/ }).click();
    const detail = window.getByRole('article', { name: 'Synthetic harbour strike stops container loading' });
    await expect(detail.getByRole('region', { name: 'Why it was raised' })).toContainText(/independent publishers/i);
    await expect(detail.getByRole('region', { name: 'Reports' })).toContainText('Synthetic harbour strike stops container loading');
    await page.screenshot({ path: info.outputPath('alerts-detail-1440.png') });
    await detail.getByRole('group', { name: 'Decide' }).getByRole('button', { name: 'Handled' }).click();
    await expect(detail.getByRole('group', { name: 'Decide' }).getByRole('button', { name: 'Reopen' })).toBeVisible();
    await expect(detail).toContainText('You marked it handled');
    // Opening an unseen alert records that it was seen; the decision follows.
    expect(actions).toEqual(['seen', 'handled']);
    const handled = engine.alerts(10).find(alert => alert.kind === 'rule' && alert.title === 'Synthetic harbour strike stops container loading')!;
    expect(handled.state).toBe('handled');
    expect(engine.history(handled.id, 1)[0].actor).toBe('operator');

    // The agent's decision on the other alert reads as the agent's.
    await window.getByRole('radio', { name: 'All, 30 days' }).check();
    const other = engine.alerts(10).find(alert => alert.tier !== 'interrupt');
    if (other) {
      if (other.tier === 'log') await window.getByRole('button', { name: /logged match/ }).click();
      await window.getByRole('button', { name: new RegExp(other.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) }).first().click();
      await expect(window.getByRole('article', { name: other.title })).toContainText('An agent marked it important: Talks affect the same terminal.');
    }

    // A narrower window: nothing spills sideways.
    await page.setViewportSize({ width: 900, height: 800 });
    await expect(window.getByRole('heading', { name: 'Alerts', level: 1 })).toBeVisible();
    const overflow = await window.locator('.alerts-app').evaluate(element => element.scrollWidth - element.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    await page.screenshot({ path: info.outputPath('alerts-detail-900.png') });
    expect(errors).toEqual([]);
  } finally { engine.flushNow(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a saved rule stands in the list, and can be switched off and deleted there', async ({ page }, info) => {
  const { engine, dir } = syntheticEngine();
  await page.route('**/api/alerts**', async route => {
    const url = new URL(route.request().url()), method = route.request().method(), id = decodeURIComponent(url.pathname.split('/')[4] || '');
    const ok = (extra: object = {}) => route.fulfill({ json: { ...engine.snapshot(), ...extra } });
    if (url.pathname === '/api/alerts') return ok();
    if (url.pathname === '/api/alerts/quality') return route.fulfill({ json: engine.quality(7) });
    if (url.pathname === '/api/alerts/events') return route.fulfill({ status: 204, body: '' });
    if (url.pathname === '/api/alerts/preview/stories') return route.fulfill({ json: { days: 7, until: Date.now(), stories: [], limited: false } });
    if (url.pathname === '/api/alerts/preview') return route.fulfill({ json: engine.preview(route.request().postDataJSON(), []) });
    if (url.pathname.startsWith('/api/alerts/story-rules')) { if (method === 'DELETE') { engine.deleteStoryRule(id); return ok(); } const storyRule = engine.putStoryRule(id || null, route.request().postDataJSON()); return ok({ storyRule }); }
    if (url.pathname.startsWith('/api/alerts/rules')) { if (method === 'DELETE') { engine.deleteRule(id); return ok(); } const rule = engine.putRule(id || null, route.request().postDataJSON()); return ok({ rule }); }
    return route.fulfill({ status: 404, json: { error: 'Outside the synthetic alerts fixture.' } });
  });
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/dashboard/alerts');
    const window = page.locator('.alerts-host'), mine = window.getByRole('region', { name: 'Your rules' });
    await window.getByRole('button', { name: /^Rules/ }).first().click();
    await expect(mine.getByRole('listitem')).toHaveCount(4);
    // The page opens on a new rule, never on the one that is already saved.
    const editor = window.getByRole('region', { name: 'New rule' });
    await editor.getByText('More choices', { exact: true }).click();
    const publisher = editor.getByLabel('Only these news publishers');
    const writer = window.getByRole('form', { name: 'Draft an alert rule' });
    await expect(writer.getByRole('button', { name: 'Draft rule' })).toBeDisabled();
    await expect(writer.getByRole('button', { name: 'Model and reasoning' })).toBeVisible();
    for (const width of [390, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      // A placeholder can be clipped even when the input fits. Measure it in the actual font.
      expect(await publisher.evaluate((input: HTMLInputElement) => {
        const style = getComputedStyle(input), context = document.createElement('canvas').getContext('2d')!;
        context.font = style.font;
        return context.measureText(input.placeholder).width <= input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      })).toBe(true);
      expect(await writer.evaluate(form => form.scrollWidth <= form.clientWidth + 1)).toBe(true);
    }
    await publisher.fill('Synthetic Wire');
    await publisher.press('Enter');
    await editor.getByRole('button', { name: 'Remove Synthetic Wire' }).click();
    await expect(publisher).toHaveAttribute('placeholder', 'Any publisher');
    await editor.getByText('More choices', { exact: true }).click();
    await editor.getByRole('combobox', { name: 'Publishers' }).selectOption('6');
    await editor.getByRole('button', { name: 'Save rule' }).click();
    await expect(mine.getByRole('listitem')).toHaveCount(5);
    await expect(mine.getByRole('button', { name: '6 publishers on one story in 2 hours', exact: true })).toHaveAttribute('aria-current', 'true');
    const off = mine.getByRole('switch', { name: '6 publishers on one story in 2 hours' });
    await off.click(); await expect(off).toHaveAttribute('aria-checked', 'false');
    await expect.poll(() => engine.settings().stories.find(rule => rule.minPublishers === 6)?.enabled).toBe(false);
    await page.screenshot({ path: info.outputPath('rules-saved.png') });
    await mine.getByRole('button', { name: 'Delete Port strikes' }).click();
    await expect(mine.getByRole('group', { name: 'Confirm deleting Port strikes' })).toBeVisible();
    await page.screenshot({ path: info.outputPath('rules-confirm.png') });
    await mine.getByRole('group', { name: 'Confirm deleting Port strikes' }).getByRole('button', { name: 'Delete' }).click();
    await expect(mine.getByRole('listitem')).toHaveCount(4);
    for (const name of ['6 publishers on one story in 2 hours', '4 publishers on one story in 2 hours']) {
      await mine.getByRole('button', { name: `Delete ${name}` }).click();
      await mine.getByRole('group', { name: `Confirm deleting ${name}` }).getByRole('button', { name: 'Delete' }).click();
      await expect(mine.getByRole('button', { name, exact: true })).toHaveCount(0);
    }
    // The two built-in rules remain when all user-created rules are removed.
    await expect(mine.getByRole('listitem')).toHaveCount(2);
    await expect(mine).toContainText('quick accounts on X');
    await expect(mine).toContainText('Breaking news and reported sightings');
    expect([engine.rules().length, engine.settings().stories.length]).toEqual([0, 0]);
  } finally { engine.flushNow(); fs.rmSync(dir, { recursive: true, force: true }); }
});
