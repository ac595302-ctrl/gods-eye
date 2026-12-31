import { expect, test } from '@playwright/test';

test('ten synthetic cycles retire canvases, contexts and workers with search/control parity', async ({ page }) => {
  test.setTimeout(300000); // Fifty sequential renderer transitions; per-transition deadlines remain bounded.
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => {
    const contexts: Array<WeakRef<WebGLRenderingContext>> = [];
    const counts = { workers: 0, keydownListeners: 0, createdWorkers: 0, createdContexts: 0, connectedContextLosses: 0,
      // Context-loss events can be deferred on a detached canvas. Inspect the
      // actual context state without retaining the canvas/context in the probe.
      get contexts() { return contexts.reduce((total, ref) => {
        const context = ref.deref();
        return total + Number(Boolean(context && !context.isContextLost()));
      }, 0); },
    };
    (window as any).neuralOwnership = counts;
    const add = document.addEventListener, remove = document.removeEventListener;
    const keyboard = new Set<EventListenerOrEventListenerObject>();
    document.addEventListener = function (type: string, listener: any, options?: any) {
      if (type === 'keydown') { keyboard.add(listener); counts.keydownListeners = keyboard.size; }
      return Reflect.apply(add, this, [type, listener, options]);
    };
    document.removeEventListener = function (type: string, listener: any, options?: any) {
      if (type === 'keydown') { keyboard.delete(listener); counts.keydownListeners = keyboard.size; }
      return Reflect.apply(remove, this, [type, listener, options]);
    };
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      private retired = false;
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options); counts.workers += 1; counts.createdWorkers += 1;
      }
      terminate() {
        if (!this.retired) { this.retired = true; counts.workers -= 1; }
        super.terminate();
      }
    };
    const getContext = HTMLCanvasElement.prototype.getContext;
    const tracked = new WeakSet<HTMLCanvasElement>();
    const wrappedExtensions = new WeakSet<object>();
    HTMLCanvasElement.prototype.getContext = function (...args: any[]) {
      const context = Reflect.apply(getContext, this, args);
      if (context && String(args[0]).startsWith('webgl') && !tracked.has(this)) {
        tracked.add(this); counts.createdContexts += 1;
        contexts.push(new WeakRef(context as WebGLRenderingContext));
        const canvas = this;
        const getExtension = (context as WebGLRenderingContext).getExtension.bind(context);
        (context as WebGLRenderingContext).getExtension = ((name: string) => {
          const extension = getExtension(name);
          if (name === 'WEBGL_lose_context' && extension && !wrappedExtensions.has(extension)) {
            wrappedExtensions.add(extension);
            const lose = extension.loseContext.bind(extension);
            extension.loseContext = () => { if (canvas.isConnected) counts.connectedContextLosses++; lose(); };
          }
          return extension;
        }) as typeof getExtension;
      }
      return context;
    } as typeof getContext;
  });
  await page.goto('/tests/e2e/fixtures/neural-renderer.html?nodes=100');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const samples: Array<{ cycle: number; heap: number; nodes: number }> = [];
  let dense = false;
  const ownership = () => page.evaluate(() => (window as any).neuralOwnership as { workers: number; contexts: number });
  for (let cycle = 0; cycle < 10; cycle++) {
    if (cycle > 0) await page.getByRole('button', { name: 'Mount fixture', exact: true }).click();
    if (cycle % 2 === 1) {
      await page.getByRole('button', { name: 'Toggle fixture density' }).click();
      dense = !dense;
    }
    for (const count of [100, 1200, 2000, 2001, 5000]) {
      const before = await page.evaluate(() => performance.getEntriesByName('memory:first-rendered-frame').length);
      await page.getByRole('button', { name: `Fixture ${count}`, exact: true }).click();
      // A page update preserves the overview renderer. Await a real painted
      // geometry revision, not a remount that would reset its camera.
      if(count>2000){
        await expect.poll(()=>page.evaluate(()=>(performance.getEntriesByName('memory:graph-update-rendered').at(-1) as PerformanceMark|undefined)?.detail.nodeCount),{timeout:20000}).toBe(count);
      }else if(!(cycle===0&&count===100)){
        await expect.poll(()=>page.evaluate(()=>performance.getEntriesByName('memory:first-rendered-frame').length),{timeout:20000}).toBeGreaterThan(before);
      }else{
        await expect.poll(()=>page.evaluate(()=>performance.getEntriesByName('memory:first-rendered-frame').length),{timeout:20000}).toBeGreaterThan(0);
      }
      await expect(page.locator('canvas')).toHaveCount(1);
      const edgeCount = (count - 1) * (dense ? 4 : 1);
      await expect(page.getByTestId('edge-count')).toHaveText(String(edgeCount));
      if (count > 2000) {
        expect(await page.evaluate(() => (performance.getEntriesByName('memory:graph-update-rendered').at(-1) as PerformanceMark).detail.linkCount)).toBe(edgeCount);
      }
      await expect(page.locator('[data-renderer="batched-overview"]')).toHaveCount(count > 2000 ? 1 : 0);
      await page.getByRole('textbox', { name: 'Fixture search' }).fill('windruner');
      await expect(page.getByTestId('search-count')).toHaveText(String(count));
      await page.getByRole('textbox', { name: 'Fixture search' }).fill('storm texas');
      await expect(page.getByTestId('search-count')).toHaveText(String(count));
      await expect.poll(ownership).toEqual(expect.objectContaining({ workers: 1, contexts: 1, keydownListeners: 1 }));
      await page.getByRole('button', { name: 'Lock Neural Map navigation', exact: true }).click();
      await expect.poll(() => page.evaluate(() => (window as any).neuralFixtureEngine.current.controls().enabled)).toBe(false);
      await page.getByRole('button', { name: 'Unlock Neural Map navigation', exact: true }).click();
      await expect.poll(() => page.evaluate(() => (window as any).neuralFixtureEngine.current.controls().enabled)).toBe(true);
    }
    await page.getByRole('button', { name: 'Recenter main graph', exact: true }).click();
    await expect.poll(() => page.evaluate(() => Math.round((window as any).neuralFixtureEngine.current.cameraPosition().z))).toBe(400);
    await page.getByRole('button', { name: 'Zoom In', exact: true }).click();
    await expect.poll(() => page.evaluate(() => Math.round((window as any).neuralFixtureEngine.current.cameraPosition().z))).toBe(200);
    await page.getByRole('button', { name: 'Unmount fixture', exact: true }).click();
    await expect(page.locator('canvas')).toHaveCount(0);
    await expect.poll(ownership).toEqual(expect.objectContaining({ workers: 0, contexts: 0, keydownListeners: 0 }));
    expect(await page.evaluate(() => (window as any).neuralOwnership.connectedContextLosses), 'Retiring a visible canvas must not clear its live compositor surface.').toBe(0);
    // Explicit GC is diagnostic overhead, not a claim about normal idle timing.
    await cdp.send('HeapProfiler.collectGarbage');
    const { metrics } = await cdp.send('Performance.getMetrics');
    const value = (name: string) => metrics.find((metric: { name: string }) => metric.name === name)?.value || 0;
    samples.push({ cycle, heap: value('JSHeapUsedSize'), nodes: value('Nodes') });
  }
  console.log('Neural fixture post-retirement main-thread heap/DOM samples (explicit GC; excludes worker heaps/process/GPU bytes):', JSON.stringify(samples));
  expect(samples.at(-1)!.heap).toBeLessThan(samples[1].heap * 1.7 + 10 * 1024 * 1024);
  expect(samples.at(-1)!.nodes).toBeLessThan(samples[1].nodes + 100);
  expect(errors).toEqual([]);
});

test('failed search worker falls back without losing aliases or stale-query protection', async ({ page }) => {
  await page.addInitScript(() => {
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      constructor(url: string | URL, options?: WorkerOptions) {
        if (String(url).includes('neuralSearch')) throw new Error('synthetic worker failure');
        super(url, options);
      }
    };
  });
  await page.goto('/tests/e2e/fixtures/neural-renderer.html?nodes=100');
  await page.getByRole('textbox', { name: 'Fixture search' }).fill('cyclnoe');
  await expect(page.getByTestId('search-count')).toHaveText('100');
  await page.getByRole('textbox', { name: 'Fixture search' }).fill('zzzzzzzzz');
  await expect(page.getByTestId('search-count')).toHaveText('0');
  await page.getByRole('button', { name: 'Unmount fixture', exact: true }).click();
  await expect(page.locator('canvas')).toHaveCount(0);
});

for (const count of [100, 5000]) test(`cold ${count}-node fixture requests only its chosen renderer`, async ({ page }) => {
  const loaded: string[] = [];
  page.on('request', (request) => loaded.push(request.url()));
  await page.goto(`/tests/e2e/fixtures/neural-renderer.html?nodes=${count}`);
  await expect.poll(() => page.evaluate(() => performance.getEntriesByName('memory:first-rendered-frame').length),{timeout:25000}).toBeGreaterThan(0);
  expect(loaded.some((url) => url.includes('NeuralForceCanvas-'))).toBe(count <= 2000);
  expect(loaded.some((url) => url.includes('NeuralOverviewCanvas-'))).toBe(count > 2000);
});

test('blocked renderer chunk stays local and preserves the fixture search state', async ({ page }) => {
  let blocked = true;
  await page.route('**/NeuralOverviewCanvas-*.js', (route) => blocked ? route.abort('failed') : route.continue());
  await page.goto('/tests/e2e/fixtures/neural-renderer.html?nodes=5000');
  const retry = page.getByRole('button', { name: 'Retry Neural Map renderer' });
  await expect(retry).toBeVisible();
  await page.getByRole('textbox', { name: 'Fixture search' }).fill('Cyclone');
  await expect(page.getByTestId('search-count')).toHaveText('5000');
  blocked = false;
  await retry.click();
  // A fresh lazy owner cannot evict a browser's native failed-module cache.
  // Either genuine recovery or the explicit local error remains acceptable;
  // silently reloading the document and losing graph state is not.
  await expect(page.locator('[data-renderer="batched-overview"]').or(retry)).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Fixture search' })).toHaveValue('Cyclone');
  // The failed overview never prevents the other rendering mode from loading.
  await page.getByRole('button', { name: 'Fixture 100', exact: true }).click();
  await expect(page.locator('canvas')).toHaveCount(1);
  await expect(page.getByTestId('search-count')).toHaveText('100');
});
