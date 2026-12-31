import { expect, test } from '@playwright/test';
import { openShare } from './reportStudioActions';
import fs from 'node:fs';

// SYNTHETIC: the External Apps fixture with no server; the Bot link below is an invented example. Grok Bot is never
// opened: window.open is recorded instead, so no link leaves the page.
test('Grok Bot in Connections: set up once, test link, persists, wrong link refused, remove', async ({ page }, info) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    (window as unknown as { opened: string[] }).opened = [];
    window.open = ((url?: string | URL) => { (window as unknown as { opened: string[] }).opened.push(String(url)); return null; }) as typeof window.open;
  });
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (!['localhost', '127.0.0.1'].includes(url.hostname)) return route.abort();
    return url.pathname.startsWith('/api/') ? route.fulfill({ status: 503, json: {} }) : route.continue();
  });
  await page.setViewportSize({ width: 1400, height: 950 });
  await page.goto('/tests/e2e/fixtures/external-apps.html?state=connected');
  await page.getByRole('button', { name: 'Connections', exact: true }).click();
  const tile = page.getByRole('region', { name: 'Connections' }).getByRole('button', { name: /Grok Bot/ });
  await expect(tile).toContainText('Set it up');
  await tile.click();
  const card = page.locator('[data-provider="grokbot"]');
  await expect(card).toHaveAttribute('data-state', 'setup');
  await expect(card).toContainText('nothing is sent until you press Send in Grok Bot');

  // Another site's link is refused with the way to find the right one; nothing is saved.
  const field = card.getByLabel(/Bot link/);
  await field.fill('https://example.org/bot/abc123');
  await card.getByRole('button', { name: 'Save' }).click();
  await expect(card.getByRole('alert')).toContainText('choose Share, then Copy link');
  await expect(card).toHaveAttribute('data-state', 'setup');

  await field.fill('https://x.ai/bot/b/demoBot_42');
  await card.getByRole('button', { name: 'Save' }).click();
  await expect(card).toHaveAttribute('data-state', 'connected');
  await expect(card).toContainText('The Bot from the link you saved');
  await page.screenshot({ path: info.outputPath('grok-bot-set-up.png') });

  await card.getByRole('button', { name: 'Test in Grok Bot' }).click();
  const opened = await page.evaluate(() => (window as unknown as { opened: string[] }).opened);
  expect(opened).toHaveLength(1);
  expect(opened[0]).toMatch(/^grokbot:\/\/app\/v1\/prompt\?id=demoBot_42&text=Test%20from%20God's%20Eye/);
  await expect(card.getByRole('status')).toContainText('press Send there');

  // The choice is one saved preference: a reload keeps it.
  await page.reload();
  await page.getByRole('button', { name: 'Connections', exact: true }).click();
  await expect(tile).toContainText('Send to');
  await tile.click();
  await expect(card).toHaveAttribute('data-state', 'connected');

  // Change Bot to the primary Bot (empty link), then remove after a confirmation.
  await card.getByRole('button', { name: 'Change Bot' }).click();
  await card.getByLabel(/Bot link/).fill('');
  await card.getByRole('button', { name: 'Save' }).click();
  await expect(card).toContainText('Your primary Bot');
  await card.getByRole('button', { name: 'Remove' }).click();
  await expect(card).toContainText('Remove the Grok Bot setup from this computer?');
  await card.getByRole('button', { name: 'Remove' }).click();
  await expect(card).toHaveAttribute('data-state', 'setup');
  await page.setViewportSize({ width: 520, height: 900 });
  await card.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('grok-bot-narrow.png') });
  expect(errors).toEqual([]);
});

// SYNTHETIC: the Report Studio fixture report; the saved Bot id is invented. window.open is recorded, never opened.
test('Report Studio Share hands the report to the chosen Grok Bot within its 1,000-character limit', async ({ page }, info) => {
  const sample = JSON.parse(fs.readFileSync('tests/fixtures/report-studio-example.json', 'utf8'));
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(report => {
    (window as unknown as { opened: string[] }).opened = [];
    window.open = ((url?: string | URL) => { (window as unknown as { opened: string[] }).opened.push(String(url)); return null; }) as typeof window.open;
    localStorage.setItem('gods-eye:report-studio:v1', JSON.stringify({ state: { reports: [report], selected: report.id }, version: 0 }));
    localStorage.setItem('gods-eye.grok-bot.v1', JSON.stringify({ botId: 'demoBot_42', setUpAt: '2026-12-14T12:00:00.000Z' }));
  }, sample);
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (!['localhost', '127.0.0.1'].includes(url.hostname)) return route.abort();
    if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 503, json: { error: 'Outside the isolated Grok Bot fixture' } });
    return route.continue();
  });
  await page.goto('/dashboard/report-studio');
  await expect(page.locator('.studio-tab-panel:not([hidden]) .studio-document').getByRole('heading', { name: sample.title, exact: true })).toBeVisible();
  const panel = await openShare(page, 'Agent');
  await panel.getByRole('combobox', { name: 'Agent for this report' }).selectOption('grokbot');
  await expect(panel.getByText(/Uses the Bot you chose/)).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Change Bot', exact: true })).toBeVisible();
  const ask = 'Send this report to my friends and tell me when it is done.';
  await panel.getByRole('textbox', { name: 'Instructions for the agent' }).fill(ask);
  await panel.getByRole('button', { name: 'Open in Grok Bot', exact: true }).click();
  await expect(panel.getByRole('status')).toContainText('press Send there');
  const opened = await page.evaluate(() => (window as unknown as { opened: string[] }).opened);
  expect(opened).toHaveLength(1);
  const link = new URL(opened[0]);
  expect(opened[0]).toMatch(/^grokbot:\/\/app\/v1\/prompt\?id=demoBot_42&text=/);
  const text = link.searchParams.get('text') ?? '';
  expect([...text].length).toBeLessThanOrEqual(1000);
  expect(text.startsWith(ask)).toBe(true);
  expect(text).toContain(`Report: ${sample.title}`);
  expect(text).not.toContain('…');
  await panel.getByRole('tab', { name: 'Agent', exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('grok-bot-report-studio.png') });
  expect(errors).toEqual([]);
});
