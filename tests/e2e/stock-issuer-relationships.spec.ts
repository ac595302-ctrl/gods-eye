import { test, expect, type Page } from '@playwright/test';

// F-331 (7 Dec 2026). The Issuer card lists the company's reported business relationships from Unified Memory with
// quote and source, and offers a same-name company record for a decision; it never links one by name.
// SYNTHETIC: the app's own routes are mocked; no network, no model.
type Calls = { merge: unknown[]; separate: unknown[]; reverse: number; reads: number };
const link = (group: string, objectId: string, label: string, text: string, extra: Record<string, unknown> = {}) => ({
  group, counterpart: { objectId, label, subtype: 'organization' },
  statements: [{ relationId: 'rel-' + objectId, text, reviewed: false, ...extra }],
});
async function fixture(page: Page, options: { empty?: boolean } = {}) {
  const calls: Calls = { merge: [], separate: [], reverse: 0, reads: 0 };
  let merged = false, separated = false;
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url()), method = route.request().method();
    if (url.pathname === '/api/market/issuer') return route.fulfill({ json: { symbol: 'AAPL', instrument: { objectId: 'wm-instrument', label: 'AAPL' }, issuer: { objectId: 'wm-issuer', label: 'Apple Inc', basis: 'The retained equity profile associates Apple Inc with AAPL. Provider-reported, not a verified legal-entity identity.' }, identifiers: {} } });
    if (url.pathname === '/api/market/issuer/relationships') {
      calls.reads += 1;
      const links = options.empty ? [] : [
        link('suppliers', 'wm-harbor', 'Harbor Foundry', 'Harbor Foundry supplies Apple Inc', { quote: 'Harbor Foundry will make the next generation of the company’s chips at its new plant.', source: { title: 'Harbor Foundry signs a long wafer agreement', url: 'https://wire.example.test/harbor', publisher: 'Synthetic Wire', publishedAt: '2026-11-30T12:00:00Z' } }),
        link('customers', 'wm-summit', 'Summit Motors', 'Apple Inc supplies Summit Motors', { reviewed: true }),
        link('competitors', 'wm-eastgate', 'Eastgate Devices', 'Apple Inc competes with Eastgate Devices'),
        ...(merged ? [link('customers', 'wm-bluecloud', 'Bluecloud Systems', 'Apple supplies Bluecloud Systems')] : []),
      ];
      return route.fulfill({ json: { symbol: 'AAPL', issuer: { objectId: 'wm-issuer', label: 'Apple Inc' }, links, candidates: options.empty || merged || separated ? [] : [{ objectId: 'wm-apple-reported', label: 'Apple', subtype: 'organization', businessLinks: 3 }] } });
    }
    if (method === 'POST' && url.pathname === '/api/world-memory/objects/wm-issuer/merge') { calls.merge.push(route.request().postDataJSON()); merged = true; return route.fulfill({ json: { object: { id: 'wm-issuer' }, report: { mergeId: 'merge-1', primaryObjectId: 'wm-issuer', secondaryObjectId: 'wm-apple-reported', rewiredRelations: 3, removedSelfRelations: 0 } } }); }
    if (method === 'POST' && url.pathname === '/api/world-memory/merges/merge-1/reverse') { calls.reverse += 1; merged = false; return route.fulfill({ json: { reversed: true } }); }
    if (method === 'POST' && url.pathname === '/api/world-memory/identity/keep-separate') { calls.separate.push(route.request().postDataJSON()); separated = true; return route.fulfill({ json: { ok: true } }); }
    return route.fulfill({ status: 503, json: { error: 'Isolated fixture' } });
  });
  return calls;
}

test('reported suppliers, customers and competitors show with quote, source and review state', async ({ page }, info) => {
  const calls = await fixture(page);
  await page.setViewportSize({ width: 760, height: 1100 });
  await page.goto('/tests/e2e/fixtures/issuer-chain.html');
  const panel = page.getByRole('region', { name: 'Apple Inc business relationships' });
  await expect(panel.getByRole('heading', { name: /Suppliers/ })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Open Harbor Foundry in Neural Map' })).toBeVisible();
  await expect(panel).toContainText('“Harbor Foundry will make the next generation of the company’s chips at its new plant.”');
  await expect(panel.getByRole('button', { name: 'Read Harbor Foundry signs a long wafer agreement in Reader' })).toBeVisible();
  await expect(panel).toContainText('Synthetic Wire');
  await expect(panel.getByRole('heading', { name: /Customers/ })).toBeVisible();
  await expect(panel.getByRole('heading', { name: /Competitors/ })).toBeVisible();
  await expect(panel.getByText('Reviewed', { exact: true })).toHaveCount(1);
  await expect(panel.getByText('As reported, not reviewed', { exact: true })).toHaveCount(2);
  // The same-name record is offered, not linked; opening the card decides nothing.
  const offer = panel.getByRole('group', { name: 'Possible match: Apple' });
  await expect(offer).toContainText('Same name as Apple Inc, not verified.');
  expect(calls.merge.length + calls.separate.length + calls.reverse).toBe(0);
  await page.screenshot({ path: info.outputPath('issuer-relationships.png'), fullPage: true });

  // "This is Apple Inc": the existing reversible merge; the reported customer then shows; Undo reverses it.
  await offer.getByRole('button', { name: 'This is Apple Inc' }).click();
  await expect(panel.getByRole('status')).toContainText('Apple is now part of Apple Inc');
  expect(calls.merge).toEqual([{ secondaryObjectId: 'wm-apple-reported', reason: 'stock_desk_issuer_identity_review', actor: 'operator' }]);
  await expect(panel.getByRole('button', { name: 'Open Bluecloud Systems in Neural Map' })).toBeVisible();
  await expect(panel.getByRole('group', { name: 'Possible match: Apple' })).toHaveCount(0);
  await panel.getByRole('button', { name: 'Undo' }).click();
  await expect(panel.getByRole('status')).toContainText('The merge is undone');
  expect(calls.reverse).toBe(1);
  await expect(panel.getByRole('group', { name: 'Possible match: Apple' })).toBeVisible();

  // "Not this company": a keep-separate decision; the offer goes away.
  await panel.getByRole('button', { name: 'Not this company' }).click();
  await expect(panel.getByRole('status')).toContainText('kept apart from Apple Inc');
  expect(calls.separate).toEqual([{ leftId: 'wm-issuer', rightId: 'wm-apple-reported', reason: 'stock_desk_issuer_identity_review' }]);
  await expect(panel.getByRole('group', { name: 'Possible match: Apple' })).toHaveCount(0);
});

test('no reported links: a plain empty state, readable at 390 px', async ({ page }, info) => {
  await fixture(page, { empty: true });
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto('/tests/e2e/fixtures/issuer-chain.html');
  const panel = page.getByRole('region', { name: 'Apple Inc business relationships' });
  await expect(panel).toContainText('No supplier, customer or competitor links in Memory yet. They come from articles that Reader or background extraction has read.');
  const overflow = await panel.evaluate((element) => element.scrollWidth - element.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await page.screenshot({ path: info.outputPath('issuer-relationships-empty-390.png'), fullPage: true });
});
