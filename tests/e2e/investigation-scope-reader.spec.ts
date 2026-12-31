import { expect, test } from '@playwright/test';

const id = '10000000-0000-4000-8000-000000000001';
const chat = (focus: Record<string, unknown>, pinned = false) => ({ id, projectId: '20000000-0000-4000-8000-000000000001', title: 'Broadcast awards review', summary: '', updatedAt: '2026-10-16T00:00:00Z', turns: [], investigation: { version: 'intel-investigation/v1', revision: 3, annotations: pinned ? [{id:'30000000-0000-4000-8000-000000000001',kind:'claim',text:'Pinned fixture',evidence:[],context:{kind:'article',title:'Pinned source',url:'https://example.test/article'}}] : [], focus } });
const nab = { objectId: 'nab', label: 'National Association of Broadcasters', kind: 'entity' };
const evidence = (urls: string[]) => ({ graphRevision: 5, entities: [{ requestedId: 'nab', objectId: 'nab', state: 'active', label: 'National Association of Broadcasters', kind: 'entity', aliases: ['NAB'], urls, sourceCount: urls.length, truncated: false }] });

for (const scenario of [
  { name: 'linked evidence', focus: { terms: [], entities: [nab] }, urls: ['https://example.test/article'], expected: 'In scope · linked evidence: National Association of Broadcasters', basis: 'linked' },
  { name: 'pinned source only', focus: { terms: [] }, urls: [], pinned: true, expected: 'In scope · pinned source', basis: 'pinned' },
  { name: 'canonical alias', focus: { terms: [], entities: [nab] }, urls: [], expected: 'In scope · name match: National Association of Broadcasters', basis: 'name' },
  { name: 'linked-only exclusion', focus: { terms: [], entities: [nab], entityMatch: 'linked' }, urls: [], expected: 'Outside shared scope', basis: 'outside' },
  { name: 'publication precision', focus: { terms: ['Crystal Radio'], publicationRange: { start: '2026-10-02', end: '2026-10-05' } }, urls: [], expected: 'Outside shared scope', basis: 'outside' },
]) test(`Reader explains shared investigation scope: ${scenario.name}`, async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.addInitScript(value => localStorage.setItem('gods-eye:active-investigation', value), id);
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (!['127.0.0.1', 'localhost'].includes(url.hostname)) return route.abort();
    if (url.pathname.endsWith('/conversations/' + id)) return route.fulfill({ json: chat(scenario.focus, 'pinned' in scenario && scenario.pinned) });
    if (url.pathname === '/api/world-memory/entity-evidence') return route.fulfill({ json: evidence(scenario.urls) });
    if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 503, json: { error: 'Outside isolated Reader fixture' } });
    return route.continue();
  });
  await page.goto('/tests/e2e/fixtures/article-reader.html');
  const badge = page.locator('.reader-notices .investigation-scope-badge');
  await expect(badge).toHaveText(scenario.expected);
  await expect(badge).toHaveAttribute('data-basis', scenario.basis);
  await expect(badge).toHaveAttribute('title', scenario.expected + ' · Investigation: Broadcast awards review');
  const line = await page.locator('.reader-notices').boundingBox(), box = await badge.boundingBox();
  expect(box!.y).toBeGreaterThanOrEqual(line!.y);
  expect(box!.y + box!.height).toBeLessThanOrEqual(line!.y + line!.height);
  if (scenario.basis === 'linked') {
    await page.locator('.reader-notices').screenshot({ path: info.outputPath('reader-scope-linked.png') });
    await page.setViewportSize({ width: 390, height: 900 });
    await page.reload();
    await expect(badge).toHaveText(scenario.expected);
    const narrow = await badge.boundingBox();
    expect(narrow!.x).toBeGreaterThanOrEqual(0);
    expect(narrow!.x + narrow!.width).toBeLessThanOrEqual(390);
    await page.locator('.reader-notices').screenshot({ path: info.outputPath('reader-scope-linked-390.png') });
  }
  expect(errors).toEqual([]);
});

test('Reader shows no scope badge without an active investigation', async ({ page }) => {
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (!['127.0.0.1', 'localhost'].includes(url.hostname)) return route.abort();
    if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 503, json: { error: 'Outside isolated Reader fixture' } });
    return route.continue();
  });
  await page.goto('/tests/e2e/fixtures/article-reader.html');
  await expect(page.locator('.reader-toolbar')).toBeVisible();
  await expect(page.locator('.investigation-scope-badge')).toHaveCount(0);
});
