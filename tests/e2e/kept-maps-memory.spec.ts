import { expect, test, type Page } from '@playwright/test';
import { countGraphics, readHolding, type Holding } from './helpers/graphicsMemory';
import { mapProviders } from './helpers/mapProviders';
import { standInMaps } from './helpers/standInMaps';

// What a map holds while it is open, while it rests out of sight, and after it was let go (owner, 22 Dec 2026: "be mindful
// of ram usage"). The window of a laptop at double density. Stand-in for Google's map, synthetic answers, no key: what
// Google's own map keeps for its ground is not in these numbers.
test.use({ deviceScaleFactor: 2, viewport: { width: 1470, height: 830 } });
const open = async (page: Page, name: string) => { await page.getByRole('link', { name, exact: true }).or(page.getByRole('button', { name, exact: true })).first().click(); };
const say = (what: string, holding: Holding) => console.log(`MEMORY ${what}: ${holding.heapMB} MB data, ${holding.graphicsMB} MB graphics, ${holding.nodes} nodes · ${holding.drawings.map(item => `${item.name} ${item.size}: picture ${item.pictureMB}, targets ${item.targetsMB}, textures ${item.texturesMB}, shapes ${item.shapesMB}`).join(' · ')}`);
const letGo = async (page: Page, route: string) => { await page.evaluate(() => window.dispatchEvent(new CustomEvent('gods-eye-presence', { detail: 'away' }))); await expect(page.locator(`[data-route-screen="${route}"]`)).toHaveCount(0, { timeout: 20_000 }); await page.waitForTimeout(3500); };

test('a resting World Map gives back its picture at once and holds little', async ({ page }) => {
  test.setTimeout(420_000); await countGraphics(page); await standInMaps(page); await mapProviders(page); const session = await page.context().newCDPSession(page);
  await page.goto('/dashboard/notepad'); await expect(page.locator('[data-route-screen="notepad"]')).toHaveCount(1, { timeout: 60_000 }); await page.waitForTimeout(4000);
  const before = await readHolding(page, session); say('before World Map', before);
  await open(page, 'World Map'); await expect(page.locator('gmp-map-3d')).toBeVisible({ timeout: 60_000 }); await page.waitForTimeout(3000);
  await page.getByRole('button', { name: 'Show data layers' }).click(); const find = page.getByRole('textbox', { name: 'Find a data layer' });
  for (const layer of ['Satellites · stations & brightest', 'Civil aviation', 'Earthquakes', 'Country borders', 'Airports']) { await find.fill(layer); const toggle = page.getByRole('switch', { name: layer, exact: true }); if (!await toggle.isChecked()) await toggle.click(); await page.waitForTimeout(900); }
  await page.waitForTimeout(3000); const shown = await readHolding(page, session); say('World Map open, five more layers', shown);
  await open(page, 'Notepad'); await expect(page.locator('[data-route-screen="world-map"][data-kept]')).toHaveCount(1); await page.waitForTimeout(2500);
  const resting = await readHolding(page, session); say('World Map resting', resting);
  await open(page, 'World Map'); await expect(page.locator('gmp-map-3d')).toBeVisible(); await page.waitForTimeout(1500);
  const back = await readHolding(page, session); say('World Map back', back);
  await open(page, 'Notepad'); await page.waitForTimeout(1500); await letGo(page, 'world-map');
  const after = await readHolding(page, session); say('World Map let go', after);
  console.log(`MEMORY a resting World Map: ${(resting.heapMB - after.heapMB).toFixed(1)} MB data and ${(resting.graphicsMB - after.graphicsMB).toFixed(1)} MB graphics; its visit leaves ${(after.heapMB - before.heapMB).toFixed(1)} MB (code included)`);
  // A second visit leaves nothing more: what the first one left is the feature's code.
  await open(page, 'World Map'); await expect(page.locator('gmp-map-3d')).toBeVisible({ timeout: 60_000 }); await page.waitForTimeout(5000);
  await open(page, 'Notepad'); await page.waitForTimeout(1500); await letGo(page, 'world-map');
  const second = await readHolding(page, session); say('World Map let go again', second); console.log(`MEMORY a second visit to World Map leaves ${(second.heapMB - after.heapMB).toFixed(1)} MB more`);
  expect(second.heapMB - after.heapMB, 'a second visit leaves nothing more').toBeLessThan(6);
  const overlay = (holding: Holding) => holding.drawings.find(item => item.name === 'World Map overlay');
  expect(overlay(shown)!.pictureMB, 'the picture of an open map').toBeGreaterThan(40);
  expect(overlay(resting)!.pictureMB, 'the picture goes at once').toBe(0);
  expect(overlay(back)!.size, 'and comes back in its size').toBe(overlay(shown)!.size);
  expect(resting.heapMB - after.heapMB + resting.graphicsMB - after.graphicsMB, 'all that rests').toBeLessThan(80);
  expect(overlay(after), 'nothing is drawn or held after it was let go').toBeUndefined();
});

test('a resting Neural Map gives back its picture at once and holds little', async ({ page }) => {
  test.setTimeout(420_000); await countGraphics(page); await standInMaps(page); await mapProviders(page); const session = await page.context().newCDPSession(page);
  const ids: string[] = [];
  for (let at = 0; at < 300; at += 1) ids.push((await (await page.request.post('/api/world-memory/objects', { data: { kind: 'entity', subtype: at % 3 ? 'person' : 'organization', displayLabel: `Resting record ${at}`, sensitivity: 'internal' } })).json()).object.id);
  for (let at = 1; at < 300; at += 1) await page.request.post('/api/world-memory/relations', { data: { sourceObjectId: ids[at % 12], targetObjectId: ids[at], relationType: 'mentions', confidence: 1 } });
  await page.goto('/dashboard/notepad'); await expect(page.locator('[data-route-screen="notepad"]')).toHaveCount(1, { timeout: 60_000 }); await page.waitForTimeout(4000);
  const before = await readHolding(page, session); say('before Neural Map', before);
  await open(page, 'Neural Map'); await page.getByRole('button', { name: /Load up to [0-9,]+ nodes/i }).click({ timeout: 60_000 });
  const canvas = page.locator('[data-neural-stage] canvas').first(); await expect(canvas).toBeVisible({ timeout: 60_000 }); await page.waitForTimeout(9000);
  const shown = await readHolding(page, session); say('Neural Map open, 300 records', shown);
  await open(page, 'Notepad'); await expect(page.locator('[data-route-screen="neural-map"][data-kept]')).toHaveCount(1); await page.waitForTimeout(2500);
  const resting = await readHolding(page, session); say('Neural Map resting', resting);
  // The first picture after the return is a whole one: the canvas is not empty when it is painted.
  await page.evaluate(() => { const canvas = document.querySelector<HTMLCanvasElement>('[data-neural-stage] canvas')!; (window as any).firstPicture = null;
    const look = () => { if (canvas.checkVisibility({ visibilityProperty: true, contentVisibilityAuto: true }) && !canvas.closest('[data-kept]')) { const copy = document.createElement('canvas'); copy.width = 64; copy.height = 36; const pen = copy.getContext('2d')!; pen.drawImage(canvas, 0, 0, 64, 36); const data = pen.getImageData(0, 0, 64, 36).data, tones = new Set<number>(); for (let at = 0; at < data.length; at += 4) tones.add(data[at] << 16 | data[at + 1] << 8 | data[at + 2]); (window as any).firstPicture = { size: `${canvas.width} x ${canvas.height}`, tones: tones.size }; } else requestAnimationFrame(look); }; requestAnimationFrame(look); });
  await open(page, 'Neural Map'); await expect(canvas).toBeVisible(); await page.waitForTimeout(2500);
  const first = await page.evaluate(() => (window as any).firstPicture); console.log(`MEMORY first picture on return: ${JSON.stringify(first)}`);
  const back = await readHolding(page, session); say('Neural Map back', back);
  await open(page, 'Notepad'); await page.waitForTimeout(1500); await letGo(page, 'neural-map');
  const after = await readHolding(page, session); say('Neural Map let go', after);
  console.log(`MEMORY a resting Neural Map: ${(resting.heapMB - after.heapMB).toFixed(1)} MB data and ${(resting.graphicsMB - after.graphicsMB).toFixed(1)} MB graphics; its visit leaves ${(after.heapMB - before.heapMB).toFixed(1)} MB (code included)`);
  await open(page, 'Neural Map'); await expect(page.locator('[data-route-screen="neural-map"]')).toHaveCount(1, { timeout: 60_000 }); await page.waitForTimeout(7000);
  await open(page, 'Notepad'); await page.waitForTimeout(1500); await letGo(page, 'neural-map');
  const second = await readHolding(page, session); say('Neural Map let go again', second); console.log(`MEMORY a second visit to Neural Map leaves ${(second.heapMB - after.heapMB).toFixed(1)} MB more`);
  expect(second.heapMB - after.heapMB, 'a second visit leaves nothing more').toBeLessThan(6);
  const stage = (holding: Holding) => holding.drawings.find(item => item.name === 'Neural Map');
  expect(stage(shown)!.pictureMB).toBeGreaterThan(40); expect(stage(resting)!.pictureMB + stage(resting)!.targetsMB, 'the picture goes at once').toBeLessThan(1);
  expect(stage(back)!.size).toBe(stage(shown)!.size); expect(first.tones, 'the first picture on return shows the records').toBeGreaterThan(4);
  expect(resting.heapMB - after.heapMB + resting.graphicsMB - after.graphicsMB, 'all that rests').toBeLessThan(80);
});
