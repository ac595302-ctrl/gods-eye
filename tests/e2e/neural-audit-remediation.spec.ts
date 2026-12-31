import { test, expect } from '@playwright/test';
import { loadMap, setNodeLimit } from './helpers/neuralMapBar';

test('actual map reuses retained small views, reloads raised caps and never invents a source boundary', async ({ page },info) => {
  const calls: Array<{ cursor: number; query?: string; sourceIds?: string[] }> = [];
  const errors: string[] = [];
  let failConnections = true;
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/world-memory/revision') return route.fulfill({ json: { graphRevision: 1 } });
    if (url.pathname === '/api/world-memory/status') return route.fulfill({ json: { status: { objectCount: 200, sourceCount: 200, relationCount: 0 } } });
    if (url.pathname === '/api/world-memory/graph-edges') return failConnections
      ? route.fulfill({ status: 403, json: { error: 'Fixture connection read failed' } })
      : route.fulfill({ json: { edges: [], graphRevision: 1 } });
    if (url.pathname === '/api/world-memory/graph-v2') {
      const body = route.request().method() === 'POST' ? route.request().postDataJSON() : Object.fromEntries(url.searchParams);
      const sourceIds = Array.isArray(body.sourceIds) ? body.sourceIds : body.sourceIds?.split(',');
      const cursor = Number(body.cursor || 0);
      calls.push({ cursor, sourceIds, query: body.query });
      const length = Math.min(Number(body.limit || 100), 200 - cursor);
      const nodes = Array.from({ length }, (_, i) => ({ id: `o${i + cursor}`, nodeKey: `object:o${i + cursor}`, sourceId: 's0', label: `Hurricane record ${i + cursor}`, kind: 'entity', weight: .8, metadata: { canonicalObjectId: `o${i + cursor}`, objectType: 'person', sourceCount: 8, aliases: ['Polo'] } }));
      return route.fulfill({ json: { graph: { graphRevision: 1, queryFingerprint: sourceIds ? 'scoped' : 'global', policyFingerprint: 'investigative', cursor: cursor + length < 200 ? String(cursor + length) : undefined,
        seedNodes: nodes, contextNodes: [], edges: [], counts: { returnedSeeds: length, returnedContext: 0, returnedNodes: length, returnedEdges: 0, totalMatchingSeeds: 200, hasMore: cursor + length < 200, supportingSources: 1, seedClassificationExact: true }, diagnostics: { integrity: 'sparse', returnedNodes: length, returnedEdges: 0 }, quality: { connectivity: 'sparse' } } } });
    }
    return route.fulfill({ json: { settings: {}, entries: [], entities: [], connections: [], sources: [], projects: [], artifacts: [], runs: [] } });
  });
  await page.goto('/tests/e2e/fixtures/neural-audit.html');
  const load = loadMap(page);
  await load.click();
  await expect(page.locator('.neural-header-stats').getByText('Nodes',{exact:true}).locator('..')).toHaveText('Nodes100');
  await expect(page.getByText(/Connection loading did not finish/)).toBeVisible();
  await page.screenshot({path:info.outputPath('synthetic-neural-connection-retry.png'),fullPage:true});
  failConnections = false;
  await page.getByRole('button', { name: 'Retry connections', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Retry connections', exact: true })).toHaveCount(0);
  expect(calls.length, 'resuming edges must not replace retained node pages').toBe(1);
  await setNodeLimit(page, '50');
  await expect(page.locator('.neural-header-stats').getByText('Nodes',{exact:true}).locator('..')).toHaveText('Nodes50');
  await setNodeLimit(page, '100');
  await expect(page.locator('.neural-header-stats').getByText('Nodes',{exact:true}).locator('..')).toHaveText('Nodes100');
  expect(calls.length).toBe(1);
  await setNodeLimit(page, '250');
  await expect(page.locator('.neural-header-stats').getByText('Nodes',{exact:true}).locator('..')).toHaveText('Nodes200');
  await expect.poll(()=>calls.length).toBe(2);
  expect(calls[1].cursor).toBe(0);
  expect(calls[1].query).toBeUndefined();
  await page.getByTitle('Create a separate analytical map').click();
  await load.click();
  await expect.poll(() => calls.length).toBe(3);
  expect(calls[2].sourceIds).toBeUndefined();
  expect(calls[2].cursor).toBe(0);
  expect(errors).toEqual([]);
});

test('100k rich-record search runs in its worker and rejects stale generations', async ({ page }) => {
  await page.goto('/tests/e2e/fixtures/neural-renderer.html?nodes=100');
  const result = await page.evaluate(async () => {
    const worker = (window as any).neuralFixtureSearchWorker();
    let ticks = 0;
    const timer = setInterval(() => ticks++, 10);
    const records = Array.from({ length: 100_000 }, (_, i) => ({ id: `r${i}`, name: `Hurricane ${i}`, description: 'Storm evidence from Texas. '.repeat(36), source: 'Fixture', tags: 'weather', values: [`Hurricane ${i}`, 'Storm evidence from Texas. '.repeat(36), 'Polo'] }));
    const started = performance.now();
    worker.postMessage({ records, generation: 1 });
    worker.postMessage({ query: 'hurricnae', generation: 2 });
    worker.postMessage({ query: 'Polo', generation: 3 });
    try {
      const delivered = await new Promise<{ generation: number; count: number }>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Fixture search deadline exceeded')), 30_000);
        worker.onerror = (error) => { clearTimeout(timeout); reject(new Error(error.message)); };
        worker.onmessage = (event) => { clearTimeout(timeout); resolve({ generation: event.data.generation, count: event.data.result.ids.length }); };
      });
      return { ...delivered, ticks, elapsedMs: Math.round(performance.now() - started), heapMiB: Math.round(((performance as any).memory?.usedJSHeapSize || 0) / 1024 ** 2) };
    } finally { clearInterval(timer); worker.terminate(); }
  });
  console.log(JSON.stringify({ fixture: '100k worker search only, not full-app heap', ...result }));
  expect(result.generation).toBe(3);
  expect(result.count).toBe(100_000);
  expect(result.ticks).toBeGreaterThan(5);
});

test('oversized graph snapshots restore without retaining an unbounded RAM cache', async ({ page }) => {
  await page.goto('/tests/e2e/fixtures/neural-renderer.html?nodes=100');
  const result = await page.evaluate(async () => {
    const cache = (window as any).neuralFixtureCache;
    const nodes = Array.from({ length: 13_000 }, (_, i) => ({ id: `n${i}`, nodeKey: `object:n${i}`, sourceId: 's', kind: 'entity', label: `Node ${i}`, weight: 0, metadata: { aliases: ['Saved alias'], summary: 'Full canonical projection' } }));
    const meta = { totalEligible: 13_000, hasMore: false, graphRevision: 9, requestKey: 'fixture' };
    cache.rememberNeuralGraphWorkspace('oversize-test', { graph: { nodes, edges: [] }, meta, hasLoaded: true });
    let restored;
    for (let i = 0; i < 50; i++) {
      restored = await cache.restoreNeuralGraphSnapshot('oversize-test', { graphRevision: 9, requestKey: 'fixture' });
      if (restored) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const wrong = await cache.restoreNeuralGraphSnapshot('oversize-test', { requestKey: 'other' });
    const stale = await cache.restoreNeuralGraphSnapshot('oversize-test', { graphRevision: 10, requestKey: 'fixture' });
    cache.forgetNeuralGraphWorkspace('oversize-test');
    return { memory: cache.neuralGraphCacheUsage(), count: restored?.graph.nodes.length, alias: restored?.graph.nodes[0].metadata?.aliases, wrong: wrong === null, freshness: stale?.freshness };
  });
  expect(result.memory.items).toBe(0);
  expect(result.count).toBe(13_000);
  expect(result.alias).toEqual(['Saved alias']);
  expect(result.wrong).toBe(true);
  expect(result.freshness).toBe('stale-revision');
});
