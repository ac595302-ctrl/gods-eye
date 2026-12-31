import { expect, test, type Page } from '@playwright/test';
import { appendFileSync, writeFileSync } from 'node:fs';
import { keepStrips, openingDetail, openingHead, openingRow, recordOpening, type OpeningResult } from './helpers/openingRecorder';

/** A feature in a window: opened, minimised and restored, made full, dragged to another size and set beside the edge.
 * The rules are those of feature-opening.spec.ts: one picture that stays, nothing that comes and goes, never mounted again
 * by a change of size. WINDOW_ONLY=notepad,files   OPENING_TABLE=<file>   OPENING_REPORT=1 (measures, no limits) */
const only = process.env.WINDOW_ONLY?.split(','), look = process.env.OPENING_LOOK === 'dark' ? 'dark' : 'blue';
const FEATURES = ['notepad', 'intel-search', 'files', 'predictions', 'alerts', 'global-feed'].filter(feature => !only || only.includes(feature));
const [width, height] = (process.env.OPENING_SIZE || '1111x722').split('x').map(Number);
test.use({ viewport: { width, height } });
test.describe.configure({ timeout: 90_000 });

async function centre(page: Page, selector: string) {
  const box = (await page.locator(selector).first().boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}
async function click(page: Page, selector: string) {
  const at = await centre(page, selector);
  await page.mouse.move(at.x, at.y); await page.waitForTimeout(90); await page.mouse.down(); await page.mouse.up();
}

for (const feature of FEATURES) test(`a window with ${feature} keeps one picture through open, restore and every size (${look})`, async ({ page }, info) => {
  await page.addInitScript(look => { if (look === 'dark') localStorage.setItem('ge-app-look', 'dark'); }, look);
  await page.goto('/dashboard/recycle-bin');
  await expect(page.getByTestId('sidebar-settings')).toBeVisible();
  await page.waitForTimeout(1_500);
  await page.evaluate(async feature => {
    const [{ preloadRouteModule }, { preloadWindowContent }] = await Promise.all([import(/* @vite-ignore */ String('/src/platform/navigation/routePreloader.ts')), import(/* @vite-ignore */ String('/src/components/windows/WindowManager.tsx'))]);
    await Promise.all([preloadRouteModule(feature), preloadWindowContent()]);
  }, feature);
  await page.waitForTimeout(400);
  const client = await page.context().newCDPSession(page), results: OpeningResult[] = [];
  const frame = `.window-container[data-window-app="${feature}"]`, body = `${frame} .window-body`, minimise = `${frame} button[aria-label^="Minimize "]`, full = `${frame} button[aria-label^="Maximize "]`, back = `${frame} button[aria-label^="Restore "]`;
  const record = async (visit: string, ms: number, act: () => Promise<void>) => {
    const result = await recordOpening(page, client, feature, visit, act, ms, body);
    results.push(result);
    await keepStrips(result, info.outputPath(`${feature}-${visit.replaceAll(' ', '-')}`));
  };
  const drag = async (from: { x: number; y: number }, to: { x: number; y: number }) => {
    await page.mouse.move(from.x, from.y); await page.mouse.down();
    await page.evaluate(() => (window as any).__opening.begin());
    await page.mouse.move(to.x, to.y, { steps: 14 }); await page.mouse.up();
  };
  const row = `[data-testid="sidebar-nav-${feature}"]`;
  const open = async () => {
    await page.locator(row).scrollIntoViewIfNeeded(); await page.locator(row).hover(); await page.waitForTimeout(250);
    await click(page, `.sidebar-nav-row:has(${row}) .sidebar-window-bead`);
  };
  // The very first opening of this start: until the first answer the window may say that it waits. After that it has
  // nothing to wait for, and the rules are strict.
  await record('first open', 1_800, open);
  await click(page, `${frame} button[aria-label^="Close "]`); await expect(page.locator(frame)).toHaveCount(0); await page.waitForTimeout(400);
  await record('open', 1_200, open);
  await expect(page.locator(frame)).toBeVisible();
  await click(page, minimise); await expect(page.locator(frame)).toHaveCount(0); await page.waitForTimeout(400);
  await record('restore', 1_200, () => click(page, 'nav[aria-label="Minimized windows"] button[aria-label^="Restore "]'));
  await record('full', 900, () => click(page, full));
  await record('from full', 900, () => click(page, back));
  const box = (await page.locator(frame).boundingBox())!;
  await record('resize', 900, () => drag({ x: box.x + box.width - 6, y: box.y + box.height - 6 }, { x: box.x + box.width - 180, y: box.y + box.height - 60 }));
  const bar = (await page.locator(`${frame} .window-bar`).boundingBox())!;
  await record('split', 900, () => drag({ x: bar.x + bar.width - 80, y: bar.y + 10 }, { x: 3, y: 120 }));
  const table = [openingHead, ...results.map(openingRow)].join('\n'), detail = results.map(result => `${result.feature}, ${result.visit}\n${openingDetail(result) || '  nothing moved'}`).join('\n');
  console.log(`\n${table}\n\n${detail}`);
  writeFileSync(info.outputPath('windows.md'), `${table}\n\n${detail}\n`);
  if (process.env.OPENING_TABLE) appendFileSync(process.env.OPENING_TABLE, `\nwindows ${width}x${height} ${look}\n${table}\n\n${detail}\n`);
  if (process.env.OPENING_REPORT) return;
  for (const result of results) {
    const first = result.visit === 'first open', waited = first && result.flashes.some(flash => flash.waits);
    if (first || result.visit === 'open' || result.visit === 'restore') expect.soft(result.shift, `${feature}, ${result.visit}: layout shift after the first picture`).toBeLessThan(.01);
    if (['full', 'from full', 'split'].includes(result.visit)) expect.soft(result.widths, `${feature}, ${result.visit}: the content goes from one width to the next in one step`).toHaveLength(2);
    expect.soft(result.roots, `${feature}, ${result.visit}: the screen was mounted again`).toBe(0);
    if (!waited) expect.soft(result.blank, `${feature}, ${result.visit}: time without content after the first picture`).toBeLessThan(first ? 200 : 60);
    expect.soft(result.flashes.filter(flash => flash.box[2] * flash.box[3] > 2_000 && !(first && flash.waits)).map(flash => `${flash.part} ${flash.from}-${flash.to} ms`), `${feature}, ${result.visit}: parts that appeared and went`).toEqual([]);
  }
});
