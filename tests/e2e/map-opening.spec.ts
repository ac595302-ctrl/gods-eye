import { expect, test, type Page } from '@playwright/test';
import { mapProviders } from './helpers/mapProviders';
import { readOpening, standInMaps } from './helpers/standInMaps';

// What opening a map and switching a layer on costs a person, with a stand-in for Google's map (no key, no account) and
// every provider answering after 400 ms. Synthetic records only.
const open = async (page: Page, name: string) => { await page.getByRole('link', { name, exact: true }).or(page.getByRole('button', { name, exact: true })).first().click(); };
const show = (name: string, value: object) => console.log(`OPEN ${name} ${JSON.stringify(value)}`);
/** Milliseconds in which the page's main thread worked since the last call: steadier on a busy computer than any clock time. */
async function work(page: Page) {
  const session = await page.context().newCDPSession(page); await session.send('Performance.enable', { timeDomain: 'threadTicks' }); let last = 0;
  return async () => { const { metrics } = await session.send('Performance.getMetrics'), now = metrics.find((item) => item.name === 'TaskDuration')!.value * 1000, spent = Math.round(now - last); last = now; return spent; };
}

test('World Map: the first opening, and coming back from another feature', async ({ page }, info) => {
  test.setTimeout(170_000); await standInMaps(page); await mapProviders(page); await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard'); await page.waitForTimeout(6000); const spent = await work(page);
  for (const [name, wait] of [['first', 0], ['back after 4 s', 4000], ['back after 1 s', 1000], ['after a restart', 0]] as const) {
    if (wait) { await open(page, 'Notepad'); await page.waitForTimeout(wait); }
    // The page starts again with what the app keeps on this computer: a new start of the app.
    if (name === 'after a restart') { await page.waitForTimeout(3000); await page.goto('/dashboard'); await page.waitForTimeout(10_000); }
    const started = await page.evaluate(() => (window as any).startMeter('gmp-map-3d')); await spent(); await open(page, 'World Map');
    show(`world-map ${name}`, { ...await readOpening(page, started), work: await spent() }); await page.screenshot({ path: info.outputPath(`world-map-${name.replaceAll(' ', '-')}.png`) });
  }
});
test('World Map: each data layer, the first time and again', async ({ page }) => {
  test.setTimeout(170_000); await standInMaps(page); await mapProviders(page); await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard/world-map'); await expect(page.locator('gmp-map-3d')).toHaveCount(1, { timeout: 60_000 }); await page.waitForTimeout(5000);
  await page.getByRole('button', { name: 'Show data layers' }).click(); const find = page.getByRole('textbox', { name: 'Find a data layer' }), spent = await work(page);
  for (const [label, off] of [['London · TfL', true], ['Earthquakes'], ['Natural events'], ['Active fires'], ['Cyber · botnet C2 servers'], ['Internet outages'], ['Civil aviation'], ['Military aviation'], ['Satellites · stations & brightest'], ['Country borders'], ['Airports'], ['Submarine cables'], ['Tectonic plates']] as Array<[string, boolean?]>) {
    await find.fill(label); const toggle = page.getByRole('switch', { name: label, exact: true }); if (off) { await toggle.click(); await page.waitForTimeout(700); }
    for (const time of ['first', 'again']) {
      const started = await page.evaluate(() => (window as any).startMeter()); await spent(); await toggle.click(); const cost = await readOpening(page, started, 900, 6000);
      show(`layer ${label} ${time}`, { work: await spent(), firstMark: cost.firstMark, marks: cost.marks, lastMark: cost.lastMark, longTasks: cost.longTasks, longest: cost.longest, requests: cost.requests, kilobytes: cost.kilobytes, slow: cost.slow.slice(0, 2) });
      await toggle.click(); await page.waitForTimeout(500);
    }
  }
});
test('Neural Map: the first opening, and coming back from another feature', async ({ page }, info) => {
  test.setTimeout(170_000); await standInMaps(page); await mapProviders(page); await page.setViewportSize({ width: 1440, height: 900 });
  const ids: string[] = [];
  for (let at = 0; at < 60; at += 1) ids.push((await (await page.request.post('/api/world-memory/objects', { data: { kind: 'entity', subtype: at % 3 ? 'person' : 'organization', displayLabel: `Opening record ${at}`, sensitivity: 'internal' } })).json()).object.id);
  for (let at = 0; at < 60; at += 1) for (const to of [at + 1, at + 7]) if (to < 60) await page.request.post('/api/world-memory/relations', { data: { sourceObjectId: ids[at], targetObjectId: ids[to], relationType: 'mentions', confidence: 1 } });
  await page.addInitScript(() => { const meter = () => (window as any).neuralMeter ??= { draws: [] as number[], canvases: 0 }; for (const prototype of [WebGLRenderingContext.prototype, WebGL2RenderingContext.prototype] as any[]) for (const name of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) { const own = prototype[name]; prototype[name] = function (...input: unknown[]) { if (this.canvas?.closest?.('[data-neural-workspace]')) { this.canvas.drawnOnce = true; meter().draws.push(performance.now()); } return own.apply(this, input); }; } });
  await page.goto('/dashboard'); await page.waitForTimeout(5000);
  for (const [name, wait] of [['first', 0], ['back after 4 s', 4000], ['back after 1 s', 1000]] as const) {
    if (wait) { await open(page, 'Notepad'); await page.waitForTimeout(wait); }
    const started = await page.evaluate(() => { (window as any).neuralMeter = { draws: [] }; return (window as any).startMeter('[data-neural-workspace] canvas'); }); await open(page, 'Neural Map');
    if (name === 'first') { const load = page.getByRole('button', { name: /Load up to [0-9,]+ nodes/i }); await load.click({ timeout: 20_000 }).catch(() => undefined); }
    const cost = await readOpening(page, started, 1500, 12_000); const draws = await page.evaluate((started) => (window as any).neuralMeter.draws.map((at: number) => Math.round(at - started)) as number[], started);
    show(`neural-map ${name}`, { seen: cost.seen, firstDraw: draws[0] ?? null, lastDraw: draws.at(-1) ?? null, draws: draws.length, requests: cost.requests, kilobytes: cost.kilobytes, longTasks: cost.longTasks, longMs: cost.longMs, longest: cost.longest, slow: cost.slow }); await page.screenshot({ path: info.outputPath(`neural-map-${name.replaceAll(' ', '-')}.png`) });
  }
});
