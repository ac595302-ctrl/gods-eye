import { standInMaps } from './helpers/standInMaps';
import { mapProviders } from './helpers/mapProviders';
import { chooseTool } from './helpers/toolRow';
import { expect, test, type Page, type Route } from '@playwright/test';

// Tactical Tools > Investigate with its public sources stubbed (synthetic fixture): no outside request is made.
const at = '2026-11-30T12:00:00.000Z';
const base = { retrievedAt: at, sources: [{ name: 'Registration (RDAP)', url: 'https://rdap.org/domain/example.org', retrievedAt: at }], failed: [], entities: [{ key: 'domain:example.org', kind: 'domain', label: 'example.org' }], links: [] };
const domain = { ...base, tool: 'domain', subject: 'example.org', title: 'example.org', summary: 'example.org: registered 2026-10-01.', failed: [{ source: 'urlscan.io', reason: 'busy' }], sections: [{ id: 'registration', title: 'Registration', facts: [{ label: 'Registered', value: '2026-10-01', warn: true, note: '60 days ago' }] }], extra: { scans: [], names: [], archive: { years: [['2020', 3], ['2021', 9]] } } };
const company = { ...base, tool: 'company', subject: 'Acme', title: 'Acme', summary: '1 registered company named like “Acme”.', sections: [{ id: 'sanctions', title: 'US sanctions list', note: 'No listed name is spelled like “Acme”.' }], extra: { candidates: [{ lei: '5493001KJTIIGC8Y1R12', name: 'Acme Corp', country: 'US', city: 'Reno', status: 'ACTIVE' }], tree: [], childrenTotal: 0, sanctions: [] } };
const owned = { ...company, subject: '5493001KJTIIGC8Y1R12', title: 'Acme Corp', summary: 'Acme Corp (US): owned by Parent Corp.', extra: { candidates: [], tree: [{ lei: 'P', name: 'Parent Corp', country: 'US', status: 'ACTIVE', level: 'direct parent' }, { lei: 'A', name: 'Acme Corp', country: 'US', status: 'ACTIVE', level: 'company' }], childrenTotal: 0, sanctions: [] } };
// Page history (synthetic): a quiet page from 2019, then a busy November and December 2026 in which it shrank to an
// outage notice on 6 December and moved away for two captures.
const stamp = (date: Date) => date.toISOString().replace(/[-:T]/g, '').slice(0, 14);
const historyCaptures = [
  ...Array.from({ length: 40 }, (_, index) => ({ timestamp: stamp(new Date(Date.UTC(2019, 7, 23) + index * 63 * 86_400_000)), status: '200', digest: `q${index}`, length: 38_000 + (index % 5) * 900 })),
  ...Array.from({ length: 60 }, (_, index) => ({ timestamp: stamp(new Date(Date.UTC(2026, 10, 12) + index * 9 * 3_600_000)), status: index === 22 || index === 23 ? '301' : '200', digest: `b${index}`, length: index < 40 ? 41_000 + (index % 3) * 300 : 3_100 + (index % 4) * 40 })),
];
const history = { ...base, tool: 'history', subject: 'labor.example.gov', title: 'labor.example.gov', summary: '100 different versions of labor.example.gov.', sections: [], sources: [{ name: 'Wayback Machine', url: 'https://web.archive.org/web/*/labor.example.gov', retrievedAt: at }], extra: { url: 'labor.example.gov', captures: historyCaptures, truncated: false } };
async function stub(page: Page) {
  const calls: Array<{ path: string; body: any }> = [];
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route('**/api/tools/**', async route => {
    const path = new URL(route.request().url()).pathname.replace('/api/tools/', ''), body = route.request().method() === 'POST' ? route.request().postDataJSON() : null;
    calls.push({ path, body });
    if (path === 'investigate/domain') return json(route, domain);
    if (path === 'investigate/company') return json(route, body.lei ? owned : company);
    if (path === 'investigate/host') return json(route, { error: 'That is a private or reserved address. Enter a public one.' }, 400);
    if (path === 'investigate/save') return json(route, { recordId: 'object-1', sourceId: 's', objects: 2, relations: 1 });
    if (path === 'investigate/username/categories') return json(route, { total: 3, categories: [['coding', 2], ['social', 1]] });
    if (path === 'investigate/username') {
      const hit = { site: 'GitHub', category: 'coding', url: 'https://github.com/sam', state: 'found' };
      const result = { ...base, tool: 'username', subject: 'sam', title: '@sam', summary: '1 of 2 sites have a public page for “sam”. The same handle can belong to different people.', sections: [], extra: { checked: 2, total: 2, hits: [hit], categories: [] } };
      return route.fulfill({ contentType: 'application/x-ndjson', body: [{ type: 'progress', checked: 1, total: 2, hit }, { type: 'progress', checked: 2, total: 2 }, { type: 'result', result }].map(event => JSON.stringify(event)).join('\n') + '\n' });
    }
    if (path === 'investigate/history') return json(route, history);
    if (path === 'investigate/history/compare') return json(route, { url: 'labor.example.gov', from: body.from, to: body.to, added: ['This site is offline while we restore service.'], removed: ['File a weekly claim', 'Find a job near you'], kept: 12, truncated: false });
    if (path === 'directory') return json(route, { total: 1, all: 2, categories: [['Archives', 1], ['Blockchain', 1]], tools: [{ name: 'Wayback', url: 'https://web.archive.org/', path: ['Archives'], description: '', bestFor: 'Old pages', input: '', output: '', pricing: 'free', status: 'live', opsec: 'passive', opsecNote: '', account: false, local: false }] });
    return json(route, { error: 'unexpected' }, 500);
  });
  return calls;
}
const start = async (page: Page, tool?: string) => {
  await page.goto('/dashboard/tools');
  await page.getByRole('navigation', { name: 'Tactical Tools' }).getByRole('button', { name: 'Investigate' }).click();
  if (tool) await chooseTool(page, tool);
};

test('opening the tools asks nobody; a look-up runs on request, shows what was missing, and saves on request', async ({ page }) => {
  const calls = await stub(page);
  await start(page);
  await expect(page.getByRole('heading', { name: 'Look up a website' })).toBeVisible();
  expect(calls).toEqual([]);
  await page.getByRole('textbox', { name: 'Website or domain' }).fill('example.org');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'example.org' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Registration' })).toContainText('60 days ago');
  await expect(page.getByText('Not available this time: urlscan.io (busy)')).toBeVisible();
  expect(calls.map(call => call.path)).toEqual(['investigate/domain']);
  expect(calls[0].body).toEqual({ subject: 'example.org', visit: false });
  await page.getByRole('button', { name: 'Save to Memory' }).click();
  await expect(page.getByRole('button', { name: 'Open saved record' })).toBeVisible();
  // The data the result's visuals are drawn from goes with the finding (17 Dec 2026), so it can open again as it was.
  expect(calls[1].body).toMatchObject({ tool: 'domain', subject: 'example.org', extra: domain.extra });
});

test('a refused subject keeps its reason, and results stay when the operator moves between tools', async ({ page }) => {
  await stub(page);
  await start(page, 'Server address');
  await page.getByRole('textbox', { name: 'Server address' }).fill('10.0.0.1');
  await page.getByRole('button', { name: 'Look up' }).click();
  await expect(page.getByRole('alert')).toContainText('private or reserved');
  await chooseTool(page, 'Company and sanctions');
  await page.getByRole('textbox', { name: 'Company and sanctions' }).fill('Acme');
  await page.getByRole('button', { name: 'Look up' }).click();
  await page.getByRole('button', { name: /Acme Corp/ }).click();
  await expect(page.getByText('Owned by Parent Corp.')).toBeVisible();
  await expect(page.getByRole('button', { name: /Parent Corp/ })).toBeEnabled();
  await page.getByRole('group', { name: 'Recent look-ups' }).getByRole('button', { name: 'Acme', exact: true }).click();
  await expect(page.getByText('1 registered company named like “Acme”.')).toBeVisible();
  await chooseTool(page, 'Server address');
  await expect(page.getByRole('alert')).toContainText('private or reserved');
});

test('usernames stream in, and the offline tools work without a request', async ({ page }) => {
  await standInMaps(page);
  await mapProviders(page);
  const calls = await stub(page);
  await start(page, 'Username');
  await page.getByRole('button', { name: /^coding/ }).click();
  await page.getByRole('textbox', { name: 'Username' }).fill('sam');
  await page.getByRole('button', { name: 'Look up' }).click();
  await expect(page.getByRole('link', { name: 'GitHub' })).toHaveAttribute('href', 'https://github.com/sam');
  expect(calls.find(call => call.path === 'investigate/username')!.body).toEqual({ subject: 'sam', categories: ['coding'] });
  const before = calls.length;
  await chooseTool(page, 'Message headers');
  await page.getByRole('textbox', { name: 'Message headers' }).fill('Received: from [93.184.216.34] by mail.x.net with ESMTP; Mon, 30 Nov 2026 18:00:01 +0000\nFrom: A <a@x.org>\nReply-To: b@y.org\nSubject: Hello');
  await page.getByRole('button', { name: 'Read headers' }).click();
  await expect(page.getByRole('region', { name: 'Worth checking' })).toContainText('Replies go to y.org, not to x.org.');
  await expect(page.getByRole('button', { name: 'Check 93.184.216.34' })).toBeVisible();
  await chooseTool(page, 'Shadow clock');
  await page.getByLabel('Place').fill('48.8583, 2.2945');
  await page.getByLabel('Date').fill('2026-06-21');
  // The clock follows the place and the date (summer time included); nobody has to know the hours from UTC.
  await expect(page.getByLabel('Local clock')).toContainText('Paris');
  await page.getByLabel('Height of the object').fill('1.8');
  await page.getByLabel('Length of its shadow').fill('1.8');
  await page.getByRole('button', { name: 'Find the time' }).click();
  await expect(page.getByText('The shadow fits 10:42 and 17:03 (UTC+2).')).toBeVisible();
  expect(calls.length).toBe(before);
  await page.getByRole('button', {name:'Show on World Map'}).click();
  const path=page.getByRole('region',{name:'Sun path from Tactical Tools'});
  await expect(path).toContainText('2026-06-21');
  await expect(path).toContainText('UTC+02:00');
  if(process.env.GE_SHOTS)await page.screenshot({path:process.env.GE_SHOTS+'/solar-map.png'});
  await page.getByRole('button',{name:'Close location details'}).click();
  await expect(path).toHaveCount(0);
});

test('the directory lists outside tools as links, and a narrow window keeps the tools reachable', async ({ page }) => {
  await stub(page);
  await start(page, 'More tools');
  await expect(page.getByRole('link', { name: /Wayback/ })).toHaveAttribute('href', 'https://web.archive.org/');
  await page.setViewportSize({ width: 760, height: 900 });
  // The row of tools gives way to one chooser.
  await page.getByLabel('Investigation tool', { exact: true }).selectOption({ label: 'Shadow clock' });
  await expect(page.getByRole('heading', { name: 'Tell the time from a shadow' })).toBeVisible();
  expect(await page.locator('.inv-main').evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
});

test('page history plots every version, names the busiest stretch and the largest change, and compares that pair on request', async ({ page }) => {
  const calls = await stub(page);
  await start(page, 'Page history');
  await page.getByRole('textbox', { name: 'Page history' }).fill('labor.example.gov');
  await page.keyboard.press('Enter');
  const chart = page.getByRole('region', { name: 'Every version' });
  await expect(chart.getByRole('img', { name: /100 versions by date and stored size/ })).toBeVisible();
  await expect(chart).toContainText('Busiest 30 days');
  await expect(chart).toContainText('40 KB on 26 Nov 2026 to 3.0 KB on 27 Nov 2026 (−92 %)');
  await expect(chart).toContainText('60 in 30 days');
  if (process.env.GE_SHOT) { await page.waitForTimeout(1600); await chart.screenshot({ path: process.env.GE_SHOT.replace('.png', '-all.png') }); const box = (await chart.getByRole('img').boundingBox())!; await page.mouse.move(box.x + box.width * 0.62, box.y + box.height * 0.5); await page.waitForTimeout(300); await chart.screenshot({ path: process.env.GE_SHOT.replace('.png', '-hover.png') }); }
  expect(calls.map(call => call.path)).toEqual(['investigate/history']);
  await chart.getByRole('button', { name: 'Busiest 30 days' }).click();
  await expect(chart.getByRole('button', { name: 'Busiest 30 days' })).toHaveAttribute('aria-pressed', 'true');
  await chart.getByRole('button', { name: 'Compare these two' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'line added' })).toContainText('1 line added, 2 removed, 12 unchanged');
  const compare = calls.find(call => call.path === 'investigate/history/compare')!;
  expect([compare.body.from, compare.body.to]).toEqual([historyCaptures[79].timestamp, historyCaptures[80].timestamp]);
  if (process.env.GE_SHOT) { await page.mouse.move(0, 0); await page.waitForTimeout(1600); await page.screenshot({ path: process.env.GE_SHOT, fullPage: true }); }
});

