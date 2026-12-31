import { expect, test } from '@playwright/test';
import { MAP_LAYERS } from '../../src/features/world-map/ui/layerRegistry';
import { mapProviders } from './helpers/mapProviders';
import { standInMaps } from './helpers/standInMaps';

// Synthetic Maps host. This checks UI work and event ordering, not the provider's painted tile rate.
test('drag and wheel do not measure the frame, camera controls follow a burst and settle once', async ({ page }) => {
  test.setTimeout(90_000);
  const timings: Array<{ shownMs: number; readyMs: number }> = [];
  await page.route(/^https?:\/\/(?!(?:localhost|127\.0\.0\.1):)/, route => route.abort());
  await standInMaps(page, { frameMs: 150, steadyMs: 1100 });
  await mapProviders(page);
  const cameras = Array.from({ length: 900 }, (_, id) => ({
    id: String(id), commonName: 'Synthetic camera ' + id, lat: id ? 45 + (id % 30) / 10 : 20,
    lon: id ? -96 + (id % 23) / 10 : 0, additionalProperties: [],
  }));
  let loads = 0;
  await page.route('**/api/tfl/Place/Type/JamCam', route => {
    loads++;
    return route.fulfill({ json: cameras });
  });
  await page.route('**/api/diagnostics/ui-timing', route => {
    const timing = route.request().postDataJSON();
    if (timing.feature === 'world-map-steady') timings.push(timing);
    return route.fulfill({ status: 204 });
  });
  await page.addInitScript(layers => {
    localStorage.setItem('world-map-active-layers-v1', JSON.stringify(layers));
    localStorage.setItem('world-map-theme-v2', 'realistic');
  }, Object.fromEntries(MAP_LAYERS.map(layer => [layer.id, layer.kind === 'setting' || layer.id === 'cctv'])));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard/world-map');
  const controls = page.getByRole('toolbar', { name: 'Map camera' });
  await expect(controls).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
  await expect.poll(() => timings.length, { timeout: 15_000 }).toBe(1);
  expect(timings[0].shownMs).toBeGreaterThanOrEqual(0);
  expect(timings[0].readyMs).toBeGreaterThan(timings[0].shownMs);
  const picture = await page.evaluate(() => {
    const { frameAt, steadyAt } = (window as any).mapMeter;
    return { frameAt, steadyAt };
  });
  expect(picture.frameAt).toBeGreaterThan(0);
  expect(picture.steadyAt).toBeGreaterThan(picture.frameAt);
  await expect(page.locator('[data-drawn-records]')).toHaveAttribute('data-drawn-records', '80');
  const tip = page.locator('.world-record-tip');
  const pointAtCentre = (...events: string[]) => page.locator('gmp-map-3d').evaluate((map, events) => {
    const box = map.getBoundingClientRect();
    for (const type of events) map.dispatchEvent(new PointerEvent(type, {
      bubbles: true, clientX: box.left + box.width / 2, clientY: box.top + box.height / 2, button: 0,
    }));
  }, events);
  await pointAtCentre('pointermove');
  await expect(tip).toBeVisible();
  await expect(tip).toHaveText('Synthetic camera 0');

  const reads = await page.evaluate(async () => {
    const frame = document.querySelector<HTMLElement>('.world-globe-frame')!;
    const map = frame.querySelector('gmp-map-3d')!;
    const tick = () => new Promise<void>(done => requestAnimationFrame(() => done()));
    const measure = frame.getBoundingClientRect;
    let reads = 0;
    frame.getBoundingClientRect = () => { reads++; return measure.call(frame); };
    const mark = document.createElement('span');
    try {
      map.append(mark);
      // A wheel can arrive between hover and its scheduled hit test.
      map.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, buttons: 0 }));
      map.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 5 }));
      await tick();
      for (let i = 0; i < 8; i++) {
        mark.textContent = String(i);
        map.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, buttons: 1, clientX: 200 + i }));
        await tick();
      }
      return reads;
    } finally {
      frame.getBoundingClientRect = measure;
      mark.remove();
    }
  });
  expect(reads).toBe(0);
  await expect(tip).toBeHidden();

  const compass = controls.locator('.world-map-compass');
  await expect(compass).toBeHidden();
  const updates = await page.evaluate(async () => {
    const map = document.querySelector('gmp-map-3d') as HTMLElement & { heading: number; tilt: number };
    const button = document.querySelector('.world-map-compass')!;
    let changes = 0;
    const observer = new MutationObserver(records => { changes += records.length; });
    observer.observe(button, { attributes: true, attributeFilter: ['aria-label'] });
    for (let degree = 1; degree <= 90; degree++) {
      map.heading = degree;
      map.tilt = degree / 2;
    }
    await new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done())));
    observer.disconnect();
    return changes;
  });
  expect(updates).toBe(1);
  await expect(compass).toHaveAccessibleName('Facing 90 degrees. Turn to face north');
  await expect(controls.getByRole('button', { name: 'Look straight down' })).toHaveAttribute('aria-pressed', 'true');
  await controls.getByRole('button', { name: 'Turn the map right' }).click();
  await expect(compass).toHaveAccessibleName('Facing 135 degrees. Turn to face north');
  const range = () => page.locator('gmp-map-3d').evaluate(node => (node as HTMLElement & { range: number }).range);
  const initial = await range();
  await controls.getByRole('button', { name: 'Zoom in' }).click();
  await expect.poll(range).toBeCloseTo(initial / 1.8);
  await controls.getByRole('button', { name: 'Fit: show the whole globe' }).click();
  await expect(compass).toBeHidden();
  await expect.poll(range).toBe(initial);
  await pointAtCentre('pointerdown', 'pointerup');
  const detail = page.getByRole('dialog', { name: 'Map location details' });
  await expect(detail).toContainText('Synthetic camera 0');
  await detail.getByRole('button', { name: 'Close location details' }).click();
  await page.locator('gmp-map-3d').dispatchEvent('gmp-error');
  await page.getByRole('button', { name: 'Retry 3D map' }).click();
  await expect(controls).toHaveAttribute('data-ready', 'true');
  await pointAtCentre('pointermove');
  await expect(tip).toBeVisible();
  await expect(tip).toHaveText('Synthetic camera 0');
  expect(loads).toBe(1);
  expect(timings).toHaveLength(1);
});
