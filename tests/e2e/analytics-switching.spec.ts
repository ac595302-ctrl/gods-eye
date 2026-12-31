import { test, expect } from '@playwright/test';

test('Live data switches straight to the current screen without showing an empty list toolbar first', async ({ page }, info) => {
  test.setTimeout(60_000);
  const releases: Array<() => void> = [];
  await page.route(/\/api\/datasets(?:\?.*)?$/, async route => {
    await new Promise<void>(resolve => releases.push(resolve));
    await route.fulfill({ json: { datasets: [] } });
  });
  await page.goto('/dashboard/analytics');
  const tabs = page.getByRole('navigation', { name: 'Analytics workspace' });
  const tab = (name: string) => tabs.getByRole('button', { name, exact: true }).click();
  await tab('Live data');
  await expect.poll(() => releases.length).toBe(1);
  await expect(page.getByPlaceholder('Find live data')).toHaveCount(0);
  // Switching away while the first answer is pending keeps that request and view alive.
  await tab('Outputs');
  await tab('Live data');
  await expect.poll(() => releases.length).toBe(1);
  releases.shift()!();
  const empty = page.getByRole('heading', { name: 'No live data yet' });
  await expect(empty).toBeVisible();
  for (const from of ['Outputs', 'Sources']) {
    await tab(from);
    await expect(empty).toBeHidden();
    await tab('Live data');
    await expect(empty).toBeVisible();
    await expect(page.getByPlaceholder('Find live data')).toHaveCount(0);
    expect(releases).toHaveLength(0);
  }
  const toggle = page.getByTestId('sidebar-toggle');
  if ((await toggle.getAttribute('title'))?.startsWith('Collapse')) await toggle.click();
  await expect(toggle).toHaveAttribute('title', /Expand/);
  await page.getByTestId('sidebar-shortcuts').click();
  const add = page.getByRole('button', { name: 'Add record', exact: true });
  await expect(add).toBeVisible();
  const menu = page.locator('.sidebar-flyout .liquid-app-scope').first();
  expect(await menu.evaluate(el => getComputedStyle(el).boxShadow.includes('inset'))).toBe(false);
  await page.waitForTimeout(300);
  await page.screenshot({ path: process.env.GE_SHOTS ? process.env.GE_SHOTS + '/analytics.png' : info.outputPath('analytics.png') });
});

type Reply = { status?: number; json: unknown };

test('Sources shows loading and retry, then discards a stale reply after Memory changes', async ({ page }) => {
  const pending: Array<(reply: Reply) => void> = [];
  await page.route(/\/api\/analytics\/sources(?:\?.*)?$/, async route => {
    const reply = await new Promise<Reply>(resolve => pending.push(resolve));
    await route.fulfill({ status: reply.status ?? 200, json: reply.json }).catch(() => undefined);
  });
  await page.goto('/dashboard/analytics');
  await expect.poll(() => pending.length).toBe(1);
  await expect(page.getByRole('status').filter({ hasText: 'Opening sources' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Drop files here' })).toHaveCount(0);
  pending.shift()!({ status: 503, json: { error: 'Synthetic source outage' } });
  await expect(page.getByRole('alert')).toContainText('Synthetic source outage');
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect.poll(() => pending.length).toBe(1);
  const synthetic = { id: 'synthetic-source', name: 'Synthetic source.txt', format: 'text', bytes: 100,
    sourceRevision: 'a'.repeat(64), status: 'ready', unitCount: 0, headers: [], coverage: '', progress: '',
    generation: 1, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' };
  pending.shift()!({ json: { sources: [synthetic] } });
  await expect(page.getByRole('button', { name: 'Open Synthetic source.txt' })).toBeVisible();

  const tabs = page.getByRole('navigation', { name: 'Analytics workspace' });
  await tabs.getByRole('button', { name: 'Outputs', exact: true }).click();
  await tabs.getByRole('button', { name: 'Sources', exact: true }).click();
  await expect.poll(() => pending.length).toBe(1);
  await expect(page.getByRole('button', { name: 'Open Synthetic source.txt' })).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event('world-memory:invalidated')));
  await expect.poll(() => pending.length).toBe(2);
  pending[1]({ json: { sources: [] } });
  await expect(page.getByRole('heading', { name: 'Drop files here' })).toBeVisible();
  pending[0]({ json: { sources: [synthetic] } });
  await page.waitForTimeout(100);
  await expect(page.getByRole('button', { name: 'Open Synthetic source.txt' })).toHaveCount(0);
});

test('Memory invalidation hides an old live dataset during retry even while its tab is away', async ({ page }) => {
  const pending: Array<(reply: Reply) => void> = [];
  await page.route(/\/api\/datasets(?:\?.*)?$/, async route => {
    const reply = await new Promise<Reply>(resolve => pending.push(resolve));
    await route.fulfill({ status: reply.status ?? 200, json: reply.json }).catch(() => undefined);
  });
  await page.goto('/dashboard/analytics');
  const tabs = page.getByRole('navigation', { name: 'Analytics workspace' });
  await tabs.getByRole('button', { name: 'Live data', exact: true }).click();
  await expect.poll(() => pending.length).toBe(1);
  const synthetic = { id: 'ds_synthetic', name: 'Synthetic dataset', status: 'active', latestRevision: 1,
    acceptedRevision: 1, updatedAt: '2026-01-01T00:00:00Z', transaction: 'snapshot', source: 'upload',
    rows: 2, columns: 1, held: 0, stale: false, bindings: 0, mapReady: false, hasPoint: false };
  pending.shift()!({ json: { datasets: [synthetic] } });
  await expect(page.getByRole('button', { name: 'Open Synthetic dataset' })).toBeVisible();
  await tabs.getByRole('button', { name: 'Sources', exact: true }).click();
  await tabs.getByRole('button', { name: 'Live data', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Open Synthetic dataset' })).toBeVisible();
  expect(pending).toHaveLength(0);
  await tabs.getByRole('button', { name: 'Outputs', exact: true }).click();
  await page.evaluate(() => window.dispatchEvent(new Event('world-memory:invalidated')));
  await expect.poll(() => pending.length).toBe(1);
  await tabs.getByRole('button', { name: 'Live data', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Open Synthetic dataset' })).toHaveCount(0);
  pending.shift()!({ status: 503, json: { error: 'Synthetic dataset outage' } });
  await expect(page.getByRole('alert')).toContainText('Synthetic dataset outage');
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect.poll(() => pending.length).toBe(1);
  pending.shift()!({ json: { datasets: [{ ...synthetic, status: 'withdrawn' }] } });
  await expect(page.getByRole('button', { name: 'Open Synthetic dataset' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Show 1 withdrawn dataset' })).toBeVisible();
});

test('switching tabs by keyboard closes a live-data column dialog', async ({ page }) => {
  const summary = { id: 'ds_synthetic_menu', name: 'Synthetic menu dataset', status: 'active', latestRevision: 1,
    acceptedRevision: 1, updatedAt: '2026-01-01T00:00:00Z', transaction: 'snapshot', source: 'upload',
    rows: 1, columns: 1, held: 0, stale: false, bindings: 0, mapReady: false, hasPoint: false };
  const column = { id: 'c1', name: 'Region', sourceHeader: 'Region', type: 'text', role: 'dimension', confirmed: true };
  await page.route(/\/api\/datasets(?:\?.*)?$/, route => route.fulfill({ json: { datasets: [summary] } }));
  await page.route('**/api/datasets/ds_synthetic_menu', route => route.fulfill({ json: {
    dataset: { ...summary, source: { kind: 'upload' }, sourceState: {}, columns: [column], key: ['c1'] },
    revisions: [{ revision: 1, status: 'accepted', rows: 1, receivedAt: '2026-01-01T00:00:00Z' }],
    held: [], bindings: [], memory: null, graph: null,
  } }));
  await page.route('**/api/datasets/ds_synthetic_menu/rows?*', route => route.fulfill({ json: {
    page: { datasetId: summary.id, revision: 1, total: 1, offset: 0, columns: [column], rows: [{ key: 'one', values: { c1: 'Example' }, since: 1 }] },
  } }));
  await page.goto('/dashboard/analytics');
  const tabs = page.getByRole('navigation', { name: 'Analytics workspace' });
  await tabs.getByRole('button', { name: 'Live data', exact: true }).click();
  await page.getByRole('button', { name: 'Open Synthetic menu dataset' }).click();
  await page.getByRole('button', { name: /Region: .*Change column/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Column Region' });
  await expect(dialog).toBeVisible();
  await tabs.getByRole('button', { name: 'Outputs', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
});

test('A reopened Analytics workspace shows only currently authorized source names, including both pickers', async ({ page }, info) => {
  const source = { id: 'synthetic-open', name: 'Open synthetic report.txt', format: 'text', bytes: 100,
    sourceRevision: 'a'.repeat(64), status: 'ready', unitCount: 0, headers: [], coverage: '', progress: 'Ready',
    generation: 1, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' };
  const other = { ...source, id: 'synthetic-revoked', name: 'Restricted synthetic title.txt' };
  const pending: Array<(reply: Reply) => void> = [];
  await page.route('**/api/**', route => route.fulfill({ status: 503, json: { error: 'Isolated source fixture' } }));
  await page.route('**/api/analytics/sources/synthetic-open', route => route.fulfill({ json: { source, candidates: [] } }));
  await page.route(/\/api\/analytics\/sources(?:\?.*)?$/, async route => {
    const reply = await new Promise<Reply>(resolve => pending.push(resolve));
    await route.fulfill({ status: reply.status ?? 200, json: reply.json }).catch(() => undefined);
  });
  await page.setViewportSize({ width: 1520, height: 940 });
  await page.goto('/dashboard/analytics');
  await expect.poll(() => pending.length).toBe(1);
  pending.shift()!({ json: { sources: [source, other] } });
  await page.getByRole('button', { name: 'Open ' + source.name }).click();
  const heading = page.getByRole('heading', { name: source.name });
  const otherOption = page.locator('select[aria-label="Source shown"] option').filter({ hasText: other.name });
  const otherButton = page.locator('.analytics-source-library button').filter({ hasText: other.name });
  await expect(heading).toBeVisible();
  await expect(otherOption).toHaveCount(1);
  await page.getByRole('button', { name: 'Toggle source list' }).click();
  await expect(otherButton).toBeVisible();

  await page.getByTestId('sidebar-nav-global-feed').click();
  await expect(heading).toHaveCount(0);
  await page.getByTestId('sidebar-nav-analytics').click();
  await expect.poll(() => pending.length).toBe(1);
  await expect(heading).toBeVisible();
  await expect(otherOption).toHaveCount(0);
  await expect(otherButton).toHaveCount(0);
  pending.shift()!({ status: 403, json: { error: 'Source listing is restricted' } });
  await expect(page.getByRole('alert')).toContainText('Source listing is restricted');
  await expect(heading).toBeVisible();
  await expect(page.locator('.analytics-workbench')).not.toContainText(other.name);
  await page.screenshot({ path: info.outputPath('analytics-denied-list.png') });

  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect.poll(() => pending.length).toBe(1);
  pending.shift()!({ json: { sources: [source, other] } });
  await expect(otherOption).toHaveCount(1);
  await page.getByRole('button', { name: 'Toggle source list' }).click();
  await expect(otherButton).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('world-memory:invalidated')));
  await expect(otherOption).toHaveCount(0);
  await expect(otherButton).toHaveCount(0);
  await expect.poll(() => pending.length).toBe(1);
  pending.shift()!({ status: 403, json: { error: 'Source listing is restricted' } });
  await page.setViewportSize({ width: 640, height: 900 });
  await expect(page.getByRole('alert')).toContainText('Source listing is restricted');
  await expect(page.locator('.analytics-workbench')).not.toContainText(other.name);
  await page.screenshot({ path: info.outputPath('analytics-denied-narrow.png') });
});
