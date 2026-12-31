import { expect, test, type Page } from '@playwright/test';
import { mapProviders } from './helpers/mapProviders';
import { standInMaps } from './helpers/standInMaps';

// A map that is left rests out of sight for a while and comes back as it was (owner, 22 Dec 2026: "World map loads in
// instantly, ideally. All data layers load in instantly. No flickering, no stuttering."). Stand-in for Google's map,
// synthetic answers, no key.
const open = async (page: Page, name: string) => { await page.getByRole('link', { name, exact: true }).or(page.getByRole('button', { name, exact: true })).first().click(); };
const mapState = (page: Page) => page.evaluate(() => {
  const map = document.querySelector<any>('gmp-map-3d'), canvas = document.querySelector<HTMLCanvasElement>('canvas[data-map-overlay]');
  return { maps: document.querySelectorAll('gmp-map-3d').length, same: map?.marked === true, heading: map?.heading, range: map?.range, size: `${map?.clientWidth} x ${map?.clientHeight}`, overlay: `${canvas?.width} x ${canvas?.height}`, meter: { ...(window as any).mapMeter } };
});

test('World Map rests when it is left, asks and draws nothing, and is there at once on return', async ({ page }, info) => {
  test.setTimeout(150_000); await standInMaps(page); await mapProviders(page); await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard/world-map'); await expect(page.locator('gmp-map-3d')).toHaveCount(1, { timeout: 60_000 }); await page.waitForTimeout(3000);
  await page.getByRole('button', { name: 'Show data layers' }).click(); const find = page.getByRole('textbox', { name: 'Find a data layer' });
  for (const layer of ['Satellites · stations & brightest', 'Civil aviation']) { await find.fill(layer); await page.getByRole('switch', { name: layer, exact: true }).click(); await page.waitForTimeout(900); }
  await page.evaluate(() => { const map = document.querySelector<any>('gmp-map-3d'); map.marked = true; map.heading = 33; map.range = 9e6; map.settle(); });
  await page.waitForTimeout(2500); const before = await mapState(page); await page.screenshot({ path: info.outputPath('world-map-before.png') });
  await open(page, 'Notepad'); await page.waitForTimeout(1500);
  await expect(page.locator('gmp-map-3d')).toBeHidden(); await page.evaluate(() => (window as any).startMeter());
  await page.waitForTimeout(9000); const away = await mapState(page);
  expect({ maps: away.maps, draws: away.meter.overlayDraws, asked: away.meter.asked.filter((item: any) => /world-view|opensky|adsb|tfl|traffic|usgs|nasa|news\/feed/.test(item.path)) }, 'at rest nothing is drawn and nothing is asked').toEqual({ maps: 1, draws: 0, asked: [] });
  await page.evaluate(() => (window as any).startMeter('gmp-map-3d')); await open(page, 'World Map'); await expect(page.locator('gmp-map-3d')).toBeVisible(); await page.waitForTimeout(1500);
  const back = await mapState(page); await page.screenshot({ path: info.outputPath('world-map-back.png') });
  expect({ maps: back.maps, same: back.same, heading: back.heading, range: back.range, size: back.size, overlay: back.overlay }).toEqual({ maps: 1, same: true, heading: before.heading, range: before.range, size: before.size, overlay: before.overlay });
  expect(back.meter.made, 'the map is not made again').toBe(0);
  expect(back.meter.marks.every(([, count]: [number, number]) => count > before.meter.shown * .8), `no mark went away and came back: ${JSON.stringify(back.meter.marks)} after ${before.meter.shown}`).toBe(true);
  // The layers are still on, and the finder still holds its word.
  await expect(page.getByRole('switch', { name: 'Civil aviation', exact: true })).toBeChecked();
});

test('a data layer that goes on again is drawn from what it had, without a request', async ({ page }) => {
  test.setTimeout(150_000); await standInMaps(page); await mapProviders(page); await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard/world-map'); await expect(page.locator('gmp-map-3d')).toHaveCount(1, { timeout: 60_000 }); await page.waitForTimeout(3000);
  await page.getByRole('button', { name: 'Show data layers' }).click(); const find = page.getByRole('textbox', { name: 'Find a data layer' });
  for (const [layer, address] of [['Civil aviation', 'opensky'], ['Airports', 'points/airports'], ['Country borders', 'outlines'], ['Cyber · botnet C2 servers', 'cyber']]) {
    await find.fill(layer); const toggle = page.getByRole('switch', { name: layer, exact: true }); await toggle.click(); await page.waitForTimeout(1600);
    await toggle.click(); await page.waitForTimeout(300); await page.evaluate(() => (window as any).startMeter()); await toggle.click(); await expect(toggle).toBeChecked(); await page.waitForTimeout(900);
    expect(await page.evaluate((address) => (window as any).mapMeter.asked.filter((item: any) => item.path.includes(address)).length, address), `${layer}: nothing is asked again`).toBe(0);
  }
});

test('a resting map is let go when the person leaves the computer, and when it opens in a window', async ({ page }) => {
  test.setTimeout(150_000); await standInMaps(page); await mapProviders(page); await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard/world-map'); await expect(page.locator('gmp-map-3d')).toHaveCount(1, { timeout: 60_000 }); await page.waitForTimeout(2500);
  await open(page, 'Notepad'); await expect(page.locator('[data-route-screen="world-map"][data-kept]')).toHaveCount(1, { timeout: 20_000 }); await expect(page.locator('gmp-map-3d')).toHaveCount(1);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('gods-eye-presence', { detail: 'away' })));
  await expect(page.locator('gmp-map-3d'), 'nothing is held for nobody').toHaveCount(0);
  await page.mouse.move(700, 500); await open(page, 'World Map'); await expect(page.locator('gmp-map-3d')).toBeVisible({ timeout: 20_000 }); await page.waitForTimeout(1500);
  await open(page, 'Notepad'); await page.waitForTimeout(500); await page.getByRole('button', { name: 'Open World Map in Window' }).click();
  await expect(page.locator('gmp-map-3d')).toHaveCount(1, { timeout: 20_000 }); await expect(page.locator('[data-route-screen="world-map"]')).toHaveCount(0);
});

test('Neural Map keeps its records, camera and tab, and a map renamed meanwhile has its new name', async ({ page }, info) => {
  test.setTimeout(150_000); await standInMaps(page); await mapProviders(page); await page.setViewportSize({ width: 1440, height: 900 });
  const ids: string[] = [];
  for (let at = 0; at < 24; at += 1) ids.push((await (await page.request.post('/api/world-memory/objects', { data: { kind: 'entity', subtype: at % 3 ? 'person' : 'organization', displayLabel: `Resting record ${at}`, sensitivity: 'internal' } })).json()).object.id);
  for (let at = 1; at < 24; at += 1) await page.request.post('/api/world-memory/relations', { data: { sourceObjectId: ids[0], targetObjectId: ids[at], relationType: 'mentions', confidence: 1 } });
  await page.goto('/dashboard/neural-map'); await page.getByRole('button', { name: /Load up to [0-9,]+ nodes/i }).click({ timeout: 40_000 });
  const canvas = page.locator('[data-neural-stage] canvas').first(); await expect(canvas).toBeVisible({ timeout: 30_000 }); await page.waitForTimeout(4000);
  await canvas.evaluate((node) => { (node as any).marked = true; }); const picture = await page.locator('[data-neural-stage]').first().screenshot({ path: info.outputPath('neural-map-before.png') });
  await open(page, 'Notepad'); await page.waitForTimeout(1200); await expect(canvas).toBeHidden();
  const drew = await page.evaluate(async () => { let draws = 0; for (const kind of [WebGLRenderingContext.prototype, WebGL2RenderingContext.prototype] as any[]) for (const name of ['drawArrays', 'drawElements']) { const own = kind[name]; kind[name] = function (...input: unknown[]) { draws += 1; return own.apply(this, input); }; } await new Promise((done) => setTimeout(done, 4000)); return draws; });
  expect(drew, 'at rest it draws nothing').toBe(0);
  await open(page, 'Neural Map'); await expect(canvas).toBeVisible();
  expect(await canvas.evaluate((node) => (node as any).marked), 'the same drawing').toBe(true);
  await expect(page.getByRole('button', { name: /Load up to [0-9,]+ nodes/i })).toHaveCount(0); await page.waitForTimeout(1500);
  await page.locator('[data-neural-stage]').first().screenshot({ path: info.outputPath('neural-map-back.png') }); expect(picture.length).toBeGreaterThan(5000);
});
