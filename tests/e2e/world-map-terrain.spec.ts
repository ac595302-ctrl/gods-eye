import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { mapProjector } from '../../src/features/world-map/runtime/mapProjection';
import { MAP_LAYERS } from '../../src/features/world-map/ui/layerRegistry';
import { mapProviders } from './helpers/mapProviders';
import { standInMaps } from './helpers/standInMaps';

// Synthetic camera, palette patches and SDK. Sample the composited picture, including the
// real SVG filter, grid and WebGL surface. Never read provider imagery or contact Google.
async function brightness(page: Page, points: { x: number; y: number }[]) {
  const left = Math.floor(Math.min(...points.map(p => p.x))) - 6;
  const top = Math.floor(Math.min(...points.map(p => p.y))) - 6;
  const width = Math.ceil(Math.max(...points.map(p => p.x))) - left + 7;
  const height = Math.ceil(Math.max(...points.map(p => p.y))) - top + 7;
  const image = await page.screenshot({ clip: { x: left, y: top, width, height }, scale: 'css' });
  const gray = await sharp(image).greyscale().raw().toBuffer();
  return points.map(point => {
    const offset = Math.round(point.y - top) * width + Math.round(point.x - left);
    // A median keeps a thin grid line from counting as the terrain beneath it.
    const values = [];
    for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) values.push(gray[offset + y * width + x]);
    return values.sort((a, b) => a - b)[40];
  });
}

test('terrain separates coastal colours and defers camera and orbit work until needed', async ({ page }) => {
  test.setTimeout(90_000);
  await page.route(/^https?:\/\/(?!(?:localhost|127\.0\.0\.1):)/, route => route.abort());
  // The SDK is still painting beyond the old two-second opening deadline.
  await standInMaps(page, { frameMs: 2_600, steadyMs: 700 });
  await mapProviders(page);
  const center = { lat: 22.48, lng: -79.74 };
  const layers = Object.fromEntries(MAP_LAYERS.map(layer => [layer.id, layer.kind === 'setting' || layer.id === 'cctv']));
  await page.addInitScript(({ layers, center }) => {
    localStorage.setItem('world-map-active-layers-v1', JSON.stringify(layers));
    localStorage.setItem('world-map-theme-v2', 'construct');
    localStorage.removeItem('ge-app-look');
    sessionStorage.setItem('gods-eye:place:world-map:camera', JSON.stringify({ ...center, heading: 0, tilt: 0, range: 1_268_000 }));
    const fill = CanvasRenderingContext2D.prototype.fill;
    const meter = (window as any).terrainMeter = { maskPaints: 0 };
    CanvasRenderingContext2D.prototype.fill = function (this: CanvasRenderingContext2D, ...args: unknown[]) {
      if (this.canvas.width === 2048 && this.canvas.height === 1024 && args[0] instanceof Path2D) {
        meter.maskPaints++;
        if (meter.maskPaints <= 3) throw new Error('Synthetic coastline preparation failure');
      }
      Reflect.apply(fill, this, args);
    };
  }, { layers, center });
  let towns = 0, cameras = 0;
  const maskPaints = () => page.evaluate(() => (window as any).terrainMeter.maskPaints as number);
  await page.route('**/api/tfl/Place/Type/JamCam', route => { cameras++; return route.fulfill({ json: [] }); });
  await page.route('**/api/world-map/layers/points/towns**', async route => {
    const attempt = ++towns;
    // The mask and town failures coincide to exercise cancellation on zoom and visibility.
    if (attempt <= 2) await page.waitForFunction(at => (window as any).terrainMeter.maskPaints >= at, attempt);
    if (attempt <= 3) return route.fulfill({ status: 503, json: { error: 'Synthetic temporary failure' } }).catch(() => undefined);
    return route.fulfill({ json: { rows: [] } });
  });
  await page.route('**/api/world-map/layers/outlines**', route => route.fulfill({ json: { features: [] } }));
  await page.setViewportSize({ width: 1600, height: 950 });
  await page.goto('/dashboard/world-map');
  const map = page.locator('gmp-map-3d');
  await expect(map).toBeVisible({ timeout: 60_000 });
  await page.waitForFunction(() => (window as any).mapMeter.asked.some((r: { path: string }) => r.path.endsWith('/JamCam')));
  const started = await page.evaluate(() => {
    const meter = (window as any).mapMeter;
    return { cameraAt: meter.asked.find((r: { path: string }) => r.path.endsWith('/JamCam')).at,
      frameAt: meter.frameAt, steadyAt: meter.steadyAt };
  });
  expect(started.frameAt).toBeGreaterThan(0);
  expect(started.steadyAt).toBeGreaterThan(started.frameAt);
  expect(started.cameraAt).toBeGreaterThanOrEqual(Math.floor(started.steadyAt));

  const pixels = map.locator(':scope > canvas');
  const patches = await pixels.evaluate((node: HTMLCanvasElement) => {
    const pen = node.getContext('2d')!, box = node.getBoundingClientRect();
    return ['#23416c', '#2b361f', '#4a5a32', '#208f9e', '#072060', '#142a60'].map((colour, index) => {
      const x = node.width / 2 + (index - 2.5) * 50, y = node.height / 2;
      pen.fillStyle = colour;
      pen.fillRect(x - 20, y - 20, 40, 40);
      return { x: box.left + x, y: box.top + y };
    });
  });
  const select = async (name: RegExp) => {
    await page.getByRole('button', { name: 'Map look' }).click();
    await page.getByRole('menuitemradio', { name }).click();
  };
  for (const look of ['construct', 'ops'] as const) {
    if (look === 'ops') await select(/Ops/);
    await expect(map).toHaveCSS('filter', new RegExp('map-look-' + look));
    const [water, forest, ridge, turquoise, darkSea, brightSea] = await brightness(page, patches);
    expect(forest - water, look + ' coast').toBeGreaterThan(20);
    expect(ridge - forest, look + ' relief').toBeGreaterThan(25);
    expect(forest - turquoise, look + ' turquoise coast').toBeGreaterThan(16);
    expect(brightSea - darkSea, look + ' saturated water detail').toBeGreaterThan(5);
  }
  expect(towns, 'regional views do not request orbital city lights').toBe(0);
  expect(await maskPaints()).toBe(0);

  await select(/Construct/);
  await pixels.evaluate((node: HTMLCanvasElement) => {
    const pen = node.getContext('2d')!;
    pen.fillStyle = '#192d46';
    pen.fillRect(0, 0, node.width, node.height);
  });
  const fit = page.getByRole('button', { name: 'Fit: show the whole globe' });
  const nextTownFailure = () => page.waitForResponse(response => response.url().includes('/api/world-map/layers/points/towns') && response.status() === 503);
  const failedTowns = nextTownFailure();
  await fit.click();
  await expect.poll(maskPaints).toBe(1);
  await failedTowns;
  // Fly back to the saved Cuba range using the synthetic SDK's normal camera events.
  await map.evaluate(node => (node as any).flyCameraTo({ endCamera: { range: 1_268_000 } }));
  await expect(page.locator('.world-camera-readout')).toContainText('1,268 km');
  await page.waitForTimeout(2_300); // Both failed requests had a retry due after two seconds.
  expect(towns).toBe(1);
  expect(await maskPaints()).toBe(1);
  expect(cameras).toBe(1);

  const hiddenTownFailure = nextTownFailure();
  await fit.click();
  await expect.poll(maskPaints).toBe(2);
  await hiddenTownFailure;
  const setDocumentHidden = (hidden: boolean) => page.evaluate(hidden => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => hidden ? 'hidden' : 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
  await setDocumentHidden(true);
  await page.waitForTimeout(2_300);
  expect(towns).toBe(2);
  expect(await maskPaints()).toBe(2);
  expect(cameras).toBe(1);

  // Resuming the same orbital view allows a new bounded attempt without changing camera or controls.
  await setDocumentHidden(false);
  await expect.poll(() => towns, { timeout: 10_000 }).toBe(4);
  await expect.poll(maskPaints, { timeout: 10_000 }).toBe(4);
  const box = (await map.boundingBox())!;
  const project = mapProjector({ center, range: 20_000_000 }, box.width, box.height)!;
  // With a uniform synthetic base only the Natural Earth overlay can separate inland
  // North America and the Atlantic. Inverting the latitude or failing the GPU upload loses it.
  const samples = [-92, -66].map(lng => {
    const point = project(35, lng)!;
    return { x: box.x + point.x, y: box.y + point.y };
  });
  await expect.poll(async () => {
    const [land, sea] = await brightness(page, samples);
    return land - sea;
  }, { timeout: 10_000 }).toBeGreaterThan(12);
  await expect.poll(() => cameras).toBe(2); // Existing layer visibility scheduler refreshes once on resume.
  expect(towns).toBe(4);
  expect(await maskPaints()).toBe(4);

  const shots = process.env.GE_SHOTS;
  if (shots) {
    mkdirSync(shots, { recursive: true });
    await page.mouse.move(2, 2);
    await page.waitForTimeout(1_200); // Finish the surface's orbital reveal before capturing.
    await page.screenshot({ path: join(shots, 'synthetic-terrain-cuba-blue.png'), animations: 'disabled' });
  }
  // The actual application look is a storage-backed choice with a change event. A class-only
  // override would leave the SVG tables and WebGL palette in Blue.
  const matrix = page.locator('#map-look-construct feColorMatrix');
  const blueMatrix = await matrix.getAttribute('values');
  await page.evaluate(() => {
    localStorage.setItem('ge-app-look', 'dark');
    window.dispatchEvent(new StorageEvent('storage', { key: 'ge-app-look', newValue: 'dark', storageArea: localStorage }));
  });
  await expect(page.locator('html')).toHaveClass(/theme-dark/);
  await expect.poll(() => matrix.getAttribute('values')).not.toBe(blueMatrix);
  await expect.poll(async () => {
    const [land, sea] = await brightness(page, samples);
    return land - sea;
  }).toBeGreaterThan(12);
  if (shots) {
    await page.waitForTimeout(250);
    await page.screenshot({ path: join(shots, 'synthetic-terrain-cuba-dark.png'), animations: 'disabled' });
  }
});

for (const mode of ['timeout', 'error'] as const) {
  test(`camera layer startup releases with a ${mode} and spreads its held requests`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.route(/^https?:\/\/(?!(?:localhost|127\.0\.0\.1):)/, route => route.abort());
    await standInMaps(page, { frameMs: 100, steadyMs: 60_000 });
    await mapProviders(page);
    const enabled = ['cctv', 'publicTrafficCams', 'austinMobilityCams', ...(mode === 'timeout' ? ['txdot'] : [])];
    const layers = Object.fromEntries(MAP_LAYERS.map(layer => [layer.id, layer.kind === 'setting' || enabled.includes(layer.id)]));
    await page.addInitScript(layers => {
      localStorage.setItem('world-map-active-layers-v1', JSON.stringify(layers));
      localStorage.setItem('world-map-theme-v2', 'realistic');
    }, layers);
    await page.route('**/api/tfl/Place/Type/JamCam', route => route.fulfill({ json: [] }));
    await page.route('**/api/txdot/districts', route => route.fulfill({ json: [] }));
    await page.route('**/api/public-traffic-cameras**', route => {
      const providers = (new URL(route.request().url()).searchParams.get('providers') || '').split(',');
      return route.fulfill({ json: { cameras: [], providers: providers.map(id => ({ id, label: id, status: 'ok', count: 0 })), generatedAt: new Date().toISOString() } });
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/dashboard/world-map');
    const map = page.locator('gmp-map-3d');
    await expect(map).toBeVisible({ timeout: 60_000 });
    const reads = () => page.evaluate(() => {
      const { asked, madeAt, steadyAt, frameAt } = (window as any).mapMeter;
      const requests: { path: string; at: number }[] = asked;
      const first = (matches: (path: string) => boolean) => requests.find(row => matches(row.path))?.at ?? 0;
      return { madeAt, frameAt, steadyAt, london: first(path => path.endsWith('/JamCam')),
        public: first(path => path.startsWith('/api/public-traffic-cameras?') && !path.includes('austin-mobility')),
        austin: first(path => path.startsWith('/api/public-traffic-cameras?') && path.includes('austin-mobility')),
        texas: first(path => path === '/api/txdot/districts') };
    });
    let failedAt = 0;
    if (mode === 'error') {
      // The operator's explicit switch is independent of the held defaults.
      await page.getByRole('button', { name: 'Show data layers' }).click();
      await page.getByRole('textbox', { name: 'Find a data layer' }).fill('Texas · TxDOT');
      await page.getByRole('switch', { name: 'Texas · TxDOT', exact: true }).click();
      await expect.poll(async () => (await reads()).texas).toBeGreaterThan(0);
      expect((await reads()).london).toBe(0);
      failedAt = await page.evaluate(() => performance.now());
      await map.dispatchEvent('gmp-error');
      await expect(page.getByRole('button', { name: 'Retry 3D map' })).toBeVisible();
    }
    await expect.poll(async () => (await reads()).austin, { timeout: 15_000 }).toBeGreaterThan(0);
    const starts = await reads();
    expect(starts.steadyAt).toBe(0);
    expect(starts.london).toBeGreaterThan(0);
    expect(starts.public - starts.london).toBeGreaterThan(100);
    expect(starts.austin - starts.public).toBeGreaterThan(100);
    if (mode === 'timeout') {
      await expect.poll(async () => (await reads()).texas).toBeGreaterThan(0);
      expect(starts.london - starts.madeAt).toBeGreaterThan(5_500);
      expect((await reads()).texas - starts.austin).toBeGreaterThan(100);
    } else {
      expect(starts.london).toBeGreaterThanOrEqual(Math.floor(failedAt));
      expect(starts.london - failedAt).toBeLessThan(3_000);
    }
  });
}
