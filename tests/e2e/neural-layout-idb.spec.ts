import { expect, test, type Page } from '@playwright/test';

async function fixture(page: Page) {
  await page.addInitScript(() => {
    const calls = { getAll: [] as string[], openCursor: [] as string[] };
    (window as any).layoutIdbCalls = calls;
    for (const method of ['getAll', 'openCursor'] as const) {
      const original = IDBObjectStore.prototype[method];
      (IDBObjectStore.prototype as any)[method] = function (this: IDBObjectStore, ...args: unknown[]) {
        calls[method].push(this.name);
        return Reflect.apply(original, this, args);
      };
    }
  });
  // No restore flag: the synthetic renderer exposes the real layout owner,
  // but it must not open its IDB before the test creates a legacy database.
  await page.goto('/tests/e2e/fixtures/neural-renderer.html?nodes=16');
  await expect.poll(() => page.evaluate(() => !!(window as any).neuralFixtureLayoutCache)).toBe(true);
}

async function contents(page: Page) {
  return page.evaluate(() => new Promise<{ version: number; ids: string[]; metadata: { workspaceId: string; bytes: number; savedAt: number }[] }>((resolve, reject) => {
    const request = indexedDB.open('gods-eye-neural-layout-cache', 2);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result, tx = db.transaction(['layouts', 'metadata']);
      const keys = tx.objectStore('layouts').getAllKeys(), metadata = tx.objectStore('metadata').getAll();
      tx.oncomplete = () => { resolve({ version: db.version, ids: keys.result.map(String).sort(), metadata: metadata.result }); db.close(); };
      tx.onerror = () => { reject(tx.error); db.close(); };
    };
  }));
}

test('v1 saved coordinates survive upgrade and LRU reads only compact metadata', async ({ page }) => {
  await fixture(page);
  const expected = await page.evaluate(() => new Promise<{ ids: string[]; topology: string; positions: number[]; bytes: number; spacing?: number }>((resolve, reject) => {
    const owner = (window as any).neuralFixtureLayoutCache;
    const request = indexedDB.open('gods-eye-neural-layout-cache', 1);
    request.onupgradeneeded = () => { request.result.createObjectStore('layouts', { keyPath: 'workspaceId' }); };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result, tx = db.transaction('layouts', 'readwrite'), store = tx.objectStore('layouts');
      let expected: any;
      for (let index = 0; index < 8; index++) {
        const captured = owner.capture('legacy-' + index, 'query', [{ id: 'a', x: index, y: -2, z: 3 }, { id: 'b', x: 4, y: 5, z: 6 }], [{ source: 'a', target: 'b', label: 'mentions' }]);
        captured.savedAt = index + 1;
        store.put(captured);
        if (index === 7) expected = { ids: captured.ids, topology: captured.topology, positions: Array.from(captured.positions), bytes: captured.bytes, spacing: captured.spacing };
      }
      tx.oncomplete = () => { db.close(); resolve(expected); };
      tx.onerror = () => { db.close(); reject(tx.error); };
    };
  }));
  const restored = await page.evaluate(async () => {
    const owner = (window as any).neuralFixtureLayoutCache;
    owner.clear();
    const saved = await owner.restore('legacy-7', 'query');
    return { ids: saved?.ids, topology: saved?.topology, positions: Array.from(saved?.positions || []), typed: saved?.positions instanceof Float32Array, bytes: saved?.bytes, spacing: saved?.spacing, wrongQuery: await owner.restore('legacy-7', 'other') };
  });
  expect(restored).toEqual({ ...expected, typed: true, wrongQuery: null });
  const afterUpgrade = await contents(page);
  expect(afterUpgrade.version).toBe(2);
  expect(afterUpgrade.ids).toEqual(Array.from({ length: 8 }, (_, index) => 'legacy-' + index));
  expect(afterUpgrade.metadata).toHaveLength(8);
  const savedMetadata = afterUpgrade.metadata.find(item => item.workspaceId === 'legacy-7');
  expect(savedMetadata).toEqual({ workspaceId: 'legacy-7', bytes: expected.bytes, savedAt: 8 });
  await page.evaluate(async () => {
    const owner = (window as any).neuralFixtureLayoutCache;
    const value = owner.capture('new', 'query', [{ id: 'new-1', x: -99, y: 2, z: 3 }], []);
    value.savedAt = 100;
    await owner.remember(value);
  });
  await expect.poll(async () => (await contents(page)).ids).toEqual([...Array.from({ length: 7 }, (_, index) => 'legacy-' + (index + 1)), 'new'].sort());
  const final = await contents(page);
  expect(final.metadata.map(item => item.workspaceId).sort()).toEqual(final.ids);
  const calls = await page.evaluate(() => (window as any).layoutIdbCalls);
  expect(calls.openCursor).toContain('layouts');
  expect(calls.getAll).not.toContain('layouts');
  expect(calls.getAll).toContain('metadata');
});

test('layout-byte cap remains exact and newest saved layout survives', async ({ page }) => {
  await fixture(page);
  const individualBytes = await page.evaluate(async () => {
    const owner = (window as any).neuralFixtureLayoutCache;
    const nodes = Array.from({ length: 25_000 }, (_, index) => ({ id: 'generated-' + index + '-' + 'x'.repeat(90), x: index, y: index % 17, z: -index }));
    const sizes = [];
    for (let index = 0; index < 3; index++) {
      nodes[0].x = index;
      const value = owner.capture('large-' + index, 'query', nodes, []);
      value.savedAt = index + 1;
      sizes.push(value.bytes);
      await owner.remember(value);
    }
    owner.clear();
    return sizes;
  });
  expect(individualBytes.reduce((a: number, b: number) => a + b, 0)).toBeGreaterThan(16 * 1024 * 1024);
  await expect.poll(async () => (await contents(page)).ids, { timeout: 20_000 }).toEqual(['large-1', 'large-2']);
  const final = await contents(page);
  expect(final.metadata.reduce((sum, item) => sum + item.bytes, 0)).toBeLessThanOrEqual(16 * 1024 * 1024);
  await expect.poll(() => page.evaluate(async () => {
    const owner = (window as any).neuralFixtureLayoutCache;
    owner.clear();
    const expected = await owner.restore('large-2', 'query');
    return { count: expected?.ids.length, x: expected?.positions[0], evicted: !!(await owner.restore('large-0', 'query')) };
  })).toEqual({ count: 25_000, x: 2, evicted: false });
});

test('blocked upgrade leaves valid session coordinates and releases abandoned connection', async ({ page }) => {
  await fixture(page);
  const saved = await page.evaluate(async () => {
    const old = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('gods-eye-neural-layout-cache', 1);
      request.onupgradeneeded = () => { request.result.createObjectStore('layouts', { keyPath: 'workspaceId' }); };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    // Hold the legacy connection deliberately until the v2 request reports blocked.
    old.onversionchange = () => {};
    try {
      const owner = (window as any).neuralFixtureLayoutCache;
      const value = owner.capture('blocked', 'query', [{ id: 'a', x: 10, y: -4, z: 6 }], []);
      await owner.remember(value);
      const restored = await owner.restore('blocked', 'query');
      return Array.from(restored?.positions || []);
    } finally { old.close(); }
  });
  expect(saved).toEqual([10, -4, 6]);
  await expect.poll(async () => (await contents(page)).version, { timeout: 20_000 }).toBe(2);
});
