import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test, type Page, type Route } from '@playwright/test';
import { createAlertEngine } from '../../src/features/alerts/server/alertEngine';
import type { FirstPost } from '../../src/features/alerts/shared/firstReports';

// First reports (26 Dec 2026): quick accounts on X, before a publisher. SYNTHETIC posts, accounts and publishers, ranked
// by the real engine; the test answers the alert routes, and nothing here reads X or runs a model.
const SHOTS = process.env.GE_SHOTS || '';
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const post = (id: string, handle: string, text: string, minutes: number): FirstPost => ({ id, handle, name: handle, text, url: `https://x.com/${handle}/status/${id}`, at: minutesAgo(minutes), standing: 'quick' });
const snap = async (page: Page, name: string) => { if (!SHOTS) return; mkdirSync(SHOTS, { recursive: true }); for (const look of ['blue', 'dark']) { await page.evaluate(dark => document.documentElement.classList.toggle('theme-dark', dark), look === 'dark'); await page.waitForTimeout(450); await page.screenshot({ path: path.join(SHOTS, `${look}-${name}.png`) }); } await page.evaluate(() => document.documentElement.classList.remove('theme-dark')); };

test('social alerts separate post accounts, publication times and the alert clock', async ({ page }) => {
  test.setTimeout(75_000); page.setDefaultTimeout(8_000);
  const dir = mkdtempSync(path.join(os.tmpdir(), 'godseye-first-reports-')), engine = createAlertEngine({ file: path.join(dir, 'alerts.json'), writeDelayMs: 0 });
  let readingX = false, turned = 0;
  const opened: string[] = [], saved: unknown[] = [];
  // One story that a publisher followed later, and one that only accounts tell.
  engine.raiseFirst({ voices: 3, rule: null, terms: [], posts: [post('11', 'syntheticradar', 'Seven synthetic ferries leave Port Alder for the island of Norrland after the bridge collapse.', 190), post('12', 'madeupdesk', 'The road bridge to Norrland has collapsed, ferries from Port Alder take people over, the harbour master says', 181), post('13', 'inventedwire', 'Video of the collapsed Norrland bridge as ferries depart Port Alder', 170)] });
  engine.evaluate({ articleId: 'synthetic-a1', revisionId: 'synthetic-r1', title: 'Bridge to Norrland collapses, ferries sail from Port Alder', summary: 'The harbour master of Port Alder said that the bridge fell.', publisher: 'Synthetic Gazette', url: 'https://example.test/a1', topic: 'WORLD', publishedAt: minutesAgo(35) } as never);
  engine.raiseFirst({ voices: 2, rule: null, terms: [], posts: [post('21', 'syntheticradar', 'BREAKING: The synthetic airport of Mirefjord closes its runway after an ash cloud from the volcano.', 16), post('22', 'madeupdesk', 'Volcano ash cloud: the runway at Mirefjord airport is closed until further notice', 9)] });
  const original = 'The Port Barlow observatory will open at9 a.m. for a demonstration of the new radio telescope and the first public tour of the solar instrument gallery, with the chief astronomer and the public science team in attendance';
  engine.raiseFirst({ voices: 3, rule: null, terms: [], posts: [
    post('31', 'observatory', original, 100), post('32', 'observatory', 'Port Barlow public tour information', 99),
    post('33', 'scienceclub', 'See the telescope at Port Barlow', 97), post('34', 'citydesk', 'Public tour of the solar gallery', 96),
    post('35', 'scienceclub', 'More details about Port Barlow', 95),
  ] });
  await page.context().route('https://x.com/**', route => route.abort());
  const state = () => ({ readingX, accounts: ['syntheticradar', 'madeupdesk', 'inventedwire'], officials: ['syntheticministry'], followed: readingX ? ['afriend'] : [], everySeconds: 150, last: readingX ? { at: minutesAgo(1), answered: 4, asked: 5 } : null });
  await page.route('**/api/alerts**', async (route: Route) => {
    const url = new URL(route.request().url()), method = route.request().method(), item = url.pathname.match(/^\/api\/alerts\/item\/([^/]+)(\/actions|\/coverage)?$/);
    if (url.pathname === '/api/alerts' && method === 'GET') return route.fulfill({ json: engine.snapshot() });
    if (url.pathname === '/api/alerts/settings' && method === 'PUT') { saved.push(route.request().postDataJSON()); engine.putSettings(route.request().postDataJSON()); return route.fulfill({ json: engine.snapshot() }); }
    if (url.pathname === '/api/alerts/first-reports') return route.fulfill({ json: state() });
    if (url.pathname === '/api/alerts/quality') return route.fulfill({ json: engine.quality(7) });
    if (url.pathname === '/api/alerts/events') return route.fulfill({ status: 204, body: '' });
    if (url.pathname === '/api/alerts/seen') { engine.markSeen('all'); return route.fulfill({ json: engine.snapshot() }); }
    if (url.pathname === '/api/alerts/preview/stories') return route.fulfill({ json: { days: 7, until: Date.now(), stories: [], limited: false } });
    if (item?.[2] === '/coverage') return route.fulfill({ json: { photo: null } });
    if (item && !item[2]) { const alert = engine.alert(decodeURIComponent(item[1])); return route.fulfill({ json: { alert, history: engine.history(alert!.id, 60) } }); }
    if (item && method === 'POST') { const id = decodeURIComponent(item[1]), alert = engine.act(id, route.request().postDataJSON().action, {}); return route.fulfill({ json: { alert, history: engine.history(id, 60), ...engine.snapshot() } }); }
    return route.fulfill({ status: 404, json: { error: 'Outside the synthetic fixture.' } });
  });
  await page.route('**/api/social/x/reading', async route => { turned += 1; readingX = true; await route.fulfill({ json: { on: true, people: [] } }); });
  page.on('popup', popup => { opened.push(popup.url()); void popup.close(); });
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/dashboard/alerts');
    const window = page.locator('.alerts-host');
    await expect(window.getByRole('heading', { name: 'Alerts', level: 1 })).toBeVisible();
    await expect(window.getByText('1 report, 3 posts on X · 3 accounts')).toBeVisible();
    await expect(window.getByText('2 posts on X · 2 accounts')).toBeVisible();
    await snap(page, '01-overview');

    await window.getByRole('button', {name: /The Port Barlow observatory/}).first().click();
    const long = window.getByRole('article', { name: /The Port Barlow observatory/ });
    await expect(long.locator('h2')).toContainText('at 9 a.m.');
    await expect(long.locator('h2')).not.toContainText('chief astronomer');
    await expect(long.locator('.alerts-sources')).toContainText(original);
    await expect(long.locator('.alerts-account-list a')).toHaveCount(3);
    await expect(long).toContainText('5 posts on X · 3 accounts');
    await expect(long).toContainText('Alert created');
    await expect(long).toContainText('Earliest post');
    await expect(long.locator('.alerts-sources > li')).toHaveCount(5);
    await expect(long.locator('.alerts-original')).toHaveAttribute('href', 'https://x.com/observatory/status/31');
    await page.setViewportSize({width: 914, height: 620});
    await snap(page, '06-two-columns');
    await page.setViewportSize({width: 802, height: 620});
    await snap(page, '05-compact');
    expect(await long.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.setViewportSize({width: 1440, height: 900});
    await page.goto('/dashboard/alerts');
    // Only accounts tell of it: the alert says so, and it offers no coverage of publishers.
    await window.getByRole('button', { name: /The synthetic airport of Mirefjord closes its runway/ }).first().click();
    const detail = window.getByRole('article', { name: /The synthetic airport of Mirefjord/ });
    await expect(detail).toContainText('Public posts on X');
    await expect(detail).toContainText('No publisher report linked.');
    await expect(detail).toContainText('2 posts on X · 2 accounts');
    await expect(detail.locator('.alerts-account-list a')).toHaveCount(2);
    await expect(detail.getByRole('button', { name: 'Open in Coverage Lens' })).toHaveCount(0);
    await expect(detail.getByRole('link', { name: /Publisher page/ })).toHaveCount(0);
    await snap(page, '02-unconfirmed');
    // A post opens where it was written.
    await detail.getByRole('button', { name: 'Open the post of @madeupdesk on X' }).click();
    await expect.poll(() => opened.length).toBe(1);

    await page.goto('/dashboard/alerts');
    await window.getByRole('button', { name: /The road bridge to Norrland has collapsed/ }).first().click();
    const led = window.getByRole('article', { name: /The road bridge to Norrland/ });
    await expect(led.locator('.alerts-lead')).toContainText('@syntheticradar'); await expect(led.locator('.alerts-evidence')).toContainText('Synthetic Gazette · Published');
    await expect(led).toContainText('1 report, 3 posts on X · 3 accounts');
    await expect(led.getByRole('button', { name: 'Open in Coverage Lens' })).toBeVisible();
    await snap(page, '03-led');

    // The rule: reading X is off, so nothing is read; one press turns it on, and the check says what happens now.
    await page.goto('/dashboard/alerts');
    await window.getByRole('button', { name: /^Rules/ }).first().click();
    const row = window.getByRole('button', { name: '2 quick accounts on X tell of one event', exact: true });
    await row.click();
    const card = window.getByRole('region', { name: 'First reports from X settings' }).or(window.getByLabel('First reports from X settings')).first();
    await expect(card).toContainText('Reading X is off, so nothing is read.');
    await snap(page, '04-rule-off');
    await card.getByRole('button', { name: 'Turn on reading X' }).click();
    await expect(card).toContainText('Read every 2.5 minutes while God’s Eye is open.'); expect(turned).toBe(1);
    await expect(card).toContainText('4 of 5 accounts answered');
    await expect(card).toContainText('An X post preceded the linked publisher report in 1 of 1 timed match · Median lead 2 h 35 min');
    await card.getByLabel('Accounts', { exact: true }).selectOption('3');
    await card.getByRole('button', { name: 'Save changes' }).click();
    await expect.poll(() => saved.at(-1)).toMatchObject({ firstReports: { enabled: true, minVoices: 3, notifyAt: 'interrupt' } });
    await expect(window.getByRole('button', { name: '3 quick accounts on X tell of one event', exact: true })).toBeVisible();
    await card.locator('.alerts-more > summary').click(); await expect(card).toContainText('@syntheticministry');
    await snap(page, '05-rule-on');
    await window.getByRole('switch', { name: '3 quick accounts on X tell of one event' }).click();
    await expect.poll(() => saved.at(-1)).toMatchObject({ firstReports: { enabled: false } });
    await expect(card).toContainText('This rule is off.');

    // A narrow window: nothing is wider than the window.
    await page.setViewportSize({ width: 430, height: 900 }); await snap(page, '06-narrow-rule');
    expect(await window.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    await page.goto('/dashboard/alerts'); await window.getByRole('button', { name: /The road bridge to Norrland has collapsed/ }).first().click();
    await expect(window.locator('.alerts-lead')).toBeVisible(); await snap(page, '07-narrow-led');
    const lead = await window.locator('.alerts-lead').evaluate(node => node.scrollWidth - node.clientWidth); expect(lead).toBeLessThanOrEqual(1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
