import { expect, test, type Route } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAlertEngine } from '../../src/features/alerts/server/alertEngine';

/** External Apps, Inbox (owner, 23 Dec 2026: "whenever I click on an alert" it opened a window): an alert opens where it
 * stands, with its reports, Accept, Edit and Remove, and a decision can be undone. SYNTHETIC alerts from the real engine. */
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
for (const look of ['blue', 'dark'] as const) test(`an alert opens, is edited, accepted and removed in the inbox (${look})`, async ({ page }, info) => {
  page.setDefaultTimeout(8_000); const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-inbox-alert-')), publishers = ['Synthetic Wire', 'Synthetic Daily', 'Synthetic Ledger', 'Synthetic Courier'];
  const engine = createAlertEngine({ file: path.join(dir, 'alerts.json'), writeDelayMs: 0, factuality: () => 'high',
    story: article => ({ id: /harbour/i.test(article.title) ? 'story-1' : 'story-2', label: 'Synthetic story', topic: 'Business', firstSeenAt: minutesAgo(70), publishers: publishers.map((name, index) => ({ name, firstSeenAt: minutesAgo(60 - index * 12) })) }) });
  engine.putRule(null, { name: 'Port strikes', keywords: ['harbour', 'terminal'], topics: [], publishers: [], match: 'any', agent: 'intel-search', instructions: '', enabled: true, notifyAt: 'interrupt', sendTo: [] });
  ['The harbour strike stops all container loading for a second day', 'Rail terminal opens again after the storm'].forEach((title, index) => engine.evaluate({ articleId: `a-${index}`, revisionId: `r-${index}`, title, summary: `${title}. A longer text.`, publisher: publishers[index], publishedAt: minutesAgo(20 + index), url: `https://example.com/${index}`, topic: 'Business' }));
  const reply = (route: Route, body: unknown) => route.fulfill({ json: body }), acts: string[] = [];
  await page.route('**/api/alerts**', async route => {
    const url = new URL(route.request().url()), method = route.request().method(), item = url.pathname.match(/^\/api\/alerts\/item\/([^/]+)(\/actions)?$/), rule = url.pathname.match(/^\/api\/alerts\/rules\/([^/]+)$/);
    if (url.pathname === '/api/alerts') return reply(route, engine.snapshot());
    if (url.pathname.endsWith('/events')) return route.fulfill({ status: 204, body: '' });
    if (url.pathname.endsWith('/preview')) return reply(route, { checked: 0, matched: 0, byTier: { interrupt: 0, digest: 0, log: 0 }, examples: [] });
    if (rule && method === 'PUT') { const saved = engine.putRule(decodeURIComponent(rule[1]), route.request().postDataJSON()); return reply(route, { ...engine.snapshot(), rule: saved }); }
    if (item?.[2]) { const id = decodeURIComponent(item[1]), body = route.request().postDataJSON(); acts.push(body.action); const alert = engine.act(id, body.action, body); return reply(route, { alert, history: engine.history(id, 60), ...engine.snapshot() }); }
    if (item) return reply(route, { alert: engine.alert(decodeURIComponent(item[1])), history: [] });
    return route.fulfill({ status: 404, json: { error: 'Outside the synthetic alerts fixture.' } });
  });
  await page.route('**/api/hub/inbox**', route => reply(route, { rows: [], states: [], settings: { interrupt: { direct: true, people: false, mail: false, mentions: false }, people: [] }, counts: { total: 0, mail: 0, messages: 0, mentions: 0 } }));
  try {
    await page.setViewportSize({ width: 1440, height: 900 }); await page.goto('/dashboard/flash-wire');
    if (look === 'dark') await page.evaluate(() => document.documentElement.classList.add('theme-dark'));
    const inbox = page.getByRole('region', { name: 'Inbox' }), list = inbox.getByRole('list', { name: 'New and recent' }), first = list.locator('.hub-item', { hasText: 'harbour strike' }), second = list.locator('.hub-item', { hasText: 'Rail terminal' });
    await expect(list.locator('.hub-alert-open')).toHaveCount(2);
    await first.locator('.hub-alert-open').click();
    await expect(first.getByRole('list', { name: 'Reports' }).getByRole('button')).toHaveCount(1); await expect(first.locator('.hub-alert-open')).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('[data-window-app]')).toHaveCount(0); await expect(page).toHaveURL(/flash-wire/); expect(acts).toEqual(['seen']);
    await page.waitForTimeout(250); await page.screenshot({ path: info.outputPath(`${look}-1-open.png`) });
    // Edit: the rule that raised it, changed and saved here.
    await first.getByRole('button', { name: 'Edit' }).click(); const rule = first.getByRole('region', { name: 'Port strikes settings' }); await expect(rule).toBeVisible();
    await rule.getByText('More choices').click(); await rule.getByLabel('Name', { exact: true }).fill('Harbour news'); await rule.getByRole('button', { name: 'Save changes' }).click();
    await expect.poll(() => engine.snapshot().rules[0].name).toBe('Harbour news'); await expect(first.getByText(/^Saved\./)).toBeVisible();
    await page.waitForTimeout(250); await page.screenshot({ path: info.outputPath(`${look}-2-edit.png`) });
    // Accept, undo, then remove: the line stays with its Undo, and the record has the decision.
    await first.getByRole('button', { name: 'Accept' }).click(); const line = list.getByRole('status'); await expect(line).toContainText('Accepted'); expect(engine.snapshot().alerts.find(item => /harbour/.test(item.title))!.state).toBe('handled');
    await line.getByRole('button', { name: 'Undo' }).click(); await expect(first.getByRole('button', { name: 'Accept' })).toBeVisible(); expect(engine.snapshot().alerts.find(item => /harbour/.test(item.title))!.state).toBe('open');
    await first.locator('.hub-alert-open').click(); await expect(first.locator('.alert-in-place')).toHaveCount(0);
    await second.locator('.hub-alert-open').click(); await second.getByRole('button', { name: 'Remove' }).click(); await expect(list.getByRole('status')).toContainText('Removed'); expect(engine.snapshot().alerts.find(item => /Rail/.test(item.title))!.state).toBe('dismissed');
    await page.screenshot({ path: info.outputPath(`${look}-3-removed.png`) });
    await inbox.getByRole('tab', { name: /^Alerts/ }).click(); await expect(second).toHaveCount(0); await expect(first).toHaveCount(1);
    expect(await list.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true); expect(errors).toEqual([]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
