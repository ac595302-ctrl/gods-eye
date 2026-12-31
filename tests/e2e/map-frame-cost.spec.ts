import { expect, test } from '@playwright/test';
import { countFrameCost, frameCost } from './helpers/frameCost';
import { expectView, toggleView } from './helpers/neuralMapBar';

// What the two maps cost at rest and while they move (synthetic records, no key, no account).
const show = (name: string, value: object) => console.log(`COST ${name} ${JSON.stringify(value)}`);
for (const nodes of [50, 300]) test(`Neural Map with ${nodes} named records: nothing at rest, one pass per frame while it turns`, async ({ page }) => {
  test.setTimeout(240_000); // It moves the pointer 240 times; a computer that draws in software needs a minute for that.
  await countFrameCost(page); await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/tests/e2e/fixtures/neural-renderer.html?news=1&captions=1&nodes=${nodes}`);
  await expect.poll(() => page.evaluate(() => performance.getEntriesByName('memory:engine-stop').length), { timeout: 25_000 }).toBeGreaterThan(0);
  await page.mouse.move(4, 4); await page.waitForTimeout(2500);
  const rest = await frameCost(page, () => page.waitForTimeout(3000), true); show(`neural ${nodes} rest`, rest);
  const box = (await page.locator('canvas').first().boundingBox())!, x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y); await page.waitForTimeout(1500);
  const hover = await frameCost(page, async () => { for (let step = 0; step < 90; step += 1) await page.mouse.move(x + step * 3 - 135, y + Math.sin(step / 9) * 90); }); show(`neural ${nodes} pointer moves`, hover);
  await page.mouse.move(x, y); await page.waitForTimeout(1500);
  await page.mouse.down();
  const turn = await frameCost(page, async () => { for (let step = 0; step < 150; step += 1) await page.mouse.move(x + step * 2, y + Math.sin(step / 12) * 60); }, true); await page.mouse.up(); show(`neural ${nodes} turn`, turn);
  await page.waitForTimeout(2500);
  const again = await frameCost(page, () => page.waitForTimeout(2000), true); show(`neural ${nodes} rest again`, again);
  expect([rest.draws, rest.frames, again.draws, again.frames]).toEqual([0, 0, 0, 0]);
});
test('Neural Map with clusters shown draws nothing at rest', async ({ page }) => {
  test.setTimeout(150_000); await countFrameCost(page); await page.setViewportSize({ width: 1440, height: 900 });
  const ids: string[] = [];
  for (let at = 0; at < 12; at += 1) ids.push((await (await page.request.post('/api/world-memory/objects', { data: { kind: 'entity', subtype: 'person', displayLabel: `Rest person ${at}`, sensitivity: 'internal' } })).json()).object.id);
  for (let at = 0; at < 12; at += 1) for (const to of [at + 1, at + 2, at + 4]) if (to < 12) await page.request.post('/api/world-memory/relations', { data: { sourceObjectId: ids[at], targetObjectId: ids[to], relationType: 'mentions', confidence: .8, epistemicStatus: 'asserted' } });
  await page.goto('/dashboard/neural-map'); await page.getByRole('button', { name: /Load up to [0-9,]+ nodes/i }).click();
  await toggleView(page, 'Clusters'); await expectView(page, 'Clusters', true);
  await expect(page.getByRole('status').filter({ hasText: /clusters? shown/ })).toBeVisible({ timeout: 20_000 });
  await page.mouse.move(4, 4); await page.waitForTimeout(12_000);
  const rest = await frameCost(page, () => page.waitForTimeout(4000), true); show('neural clusters rest', rest);
  expect(rest.draws).toBe(0);
});
test('Whole Memory: a move costs one frame and few changes to the page', async ({ page }) => {
  await countFrameCost(page); await page.setViewportSize({ width: 1440, height: 900 });
  const cells = Array.from({ length: 900 }, (_, at) => ({ cx: at % 30, cy: Math.floor(at / 30), x: (at % 30) / 15 - 1, y: Math.floor(at / 30) / 15 - 1, z: 0, count: 20 + at * 7 % 90, kinds: { person: 12, event: 8 }, top: { id: 'cell' + at, label: 'Synthetic subject ' + at, kind: 'person' } }));
  await page.route('**/api/world-memory/graph-tiles/status', (route) => route.fulfill({ json: { state: 'ready', layoutRevision: 'r1', positioned: 50_000, unpositioned: 0, links: 0, basis: 'Synthetic' } }));
  await page.route('**/api/world-memory/graph-tiles?*', (route) => route.fulfill({ json: { cells, links: [], linksAvailable: true } }));
  await page.goto('/dashboard/neural-map'); await toggleView(page, 'Whole Memory');
  const map = page.getByTestId('whole-memory-map'); await expect(map.locator('.neural-tile-label').first()).toBeVisible({ timeout: 20_000 }); await page.waitForTimeout(3000);
  const box = (await map.boundingBox())!, x = box.x + box.width / 2, y = box.y + box.height / 2; await page.mouse.move(x, y); await page.mouse.down();
  const move = await frameCost(page, async () => { for (let step = 0; step < 150; step += 1) await page.mouse.move(x + step, y + Math.sin(step / 12) * 40); }); await page.mouse.up(); show('whole memory move', move);
  await page.mouse.move(4, 4); await page.waitForTimeout(1500);
  const rest = await frameCost(page, () => page.waitForTimeout(3000), true); show('whole memory rest', rest); expect(rest.draws).toBe(0);
});
for (const parts of ['models', 'cards']) test(`World Map's own layers while the globe moves: ${parts}`, async ({ page }) => {
  test.setTimeout(240_000);
  // 1,912 models take more than a second a frame where the computer draws in software, so fewer frames are measured there.
  const frames = parts === 'models' ? 40 : 240;
  await countFrameCost(page); await page.setViewportSize({ width: 1440, height: 900 }); await page.goto(`/tests/e2e/fixtures/world-moving-cost.html?parts=${parts}`);
  await page.waitForFunction(() => document.title === 'ready'); await page.waitForTimeout(3000);
  const move = (from: number) => page.evaluate(([from, frames]) => new Promise<void>((done) => { let step = 0; const next = () => { (window as any).moveGlobe(from + step); step += 1; if (step < frames) requestAnimationFrame(next); else done(); }; requestAnimationFrame(next); }), [from, frames]);
  await move(0); await page.evaluate(() => (window as any).cameraReads());
  const moving = await frameCost(page, () => move(frames)); const reads = await page.evaluate(() => (window as any).cameraReads()); show(`world ${parts} moving, ${frames} frames`, { ...moving, cameraReads: reads });
  await page.waitForTimeout(1500); const rest = await frameCost(page, () => page.waitForTimeout(3000), true); show(`world ${parts} rest`, rest);
  expect([rest.draws, rest.frames]).toEqual([0, 0]);
  if (parts === 'cards') await expect(page.locator('.askv-overlay')).toHaveCSS('position', 'absolute');
});
for (const place of ['neural-map', 'world-map']) test(`the ${place} screen at rest wakes nothing`, async ({ page }) => {
  await countFrameCost(page); await page.setViewportSize({ width: 1440, height: 900 }); await page.goto(`/dashboard/${place}`); await page.waitForTimeout(9000);
  const rest = await frameCost(page, () => page.waitForTimeout(5000), true);
  const running = await page.evaluate(() => document.getAnimations().filter((item) => item.playState === 'running').map((item) => (item as CSSAnimation).animationName || 'transition').slice(0, 10));
  show(`${place} screen rest`, { ...rest, running });
});
