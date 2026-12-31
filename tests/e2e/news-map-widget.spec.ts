import { expect, test } from '@playwright/test';
import { overviewAnswers, STORIES } from './overviewAnswers';

/** Command Center, Where the news is (owner, 23 Dec 2026): a place opens and closes again, close places come apart, and
 * the map zooms and moves without taking the page's own scrolling. SYNTHETIC stories. */
test.describe.configure({ timeout: 25_000 });
for (const look of ['blue', 'dark'] as const) test(`the news map opens and closes places, zooms and moves (${look})`, async ({ page }, info) => {
  page.setDefaultTimeout(6_000); const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await overviewAnswers(page); await page.setViewportSize({ width: 1440, height: 900 });
  if (look === 'dark') await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => document.documentElement.classList.add('theme-dark')));
  await page.goto('/dashboard'); await page.addStyleTag({ content: '*{caret-color:transparent!important}' });
  const map = page.locator('[data-widget-id="world-map"]'), frame = map.locator('.cw-map-frame'), rows = map.locator('.cw-map-ranked button'), back = map.getByRole('button', { name: 'All places' });
  await map.scrollIntoViewIfNeeded(); await expect(rows).toHaveCount(3); await expect(back).toHaveCount(0);
  const scale = () => frame.locator('svg').first().evaluate(node => 720 / (node as SVGSVGElement).viewBox.baseVal.width);
  const shot = async (name: string) => { await page.waitForTimeout(420); await map.screenshot({ path: info.outputPath(`${look}-${name}.png`) }); };
  await shot('1-whole');
  // Marks never lie on each other; places close together are one mark that says how many stories it has.
  const apart = () => frame.locator('.cw-map-place i').evaluateAll(nodes => { const boxes = nodes.map(node => node.getBoundingClientRect()); return boxes.every((a, i) => boxes.every((b, j) => i === j || Math.hypot(a.x + a.width / 2 - b.x - b.width / 2, a.y + a.height / 2 - b.y - b.height / 2) >= (a.width + b.width) / 2 - .5)); });
  expect(await apart()).toBe(true);
  const joined = frame.locator('[data-group]').first(); await expect(joined).toBeVisible(); const before = await frame.locator('.cw-map-place').count();
  await joined.click(); await page.waitForTimeout(420); expect(await scale()).toBeGreaterThan(1.5); expect(await apart()).toBe(true); await expect(back).toBeVisible();
  await shot('2-near'); await back.click(); await page.waitForTimeout(420); expect(await scale()).toBeCloseTo(1, 2); await expect(frame.locator('.cw-map-place')).toHaveCount(before); await expect(back).toHaveCount(0);
  // A place: open, then the same press closes it; and the way back beside the stories closes it too.
  const hobart = frame.getByRole('button', { name: /^Hobart/ }); await hobart.click(); await expect(map.getByRole('button', { name: 'Open Hobart, Australia on World Map' })).toBeVisible(); await shot('3-place');
  await hobart.click(); await expect(map.locator('.cw-map-shown')).toHaveCount(0);
  await back.click(); await rows.first().click(); await expect(map.locator('.cw-map-shown')).toBeVisible(); await back.click(); await expect(map.locator('.cw-map-shown')).toHaveCount(0); await expect(rows).toHaveCount(3);
  await rows.first().click(); await page.keyboard.press('Escape'); await expect(map.locator('.cw-map-shown')).toHaveCount(0); await page.waitForTimeout(420);
  // A scroll that begins on the map zooms toward the pointer; zoomed out again, the page scrolls.
  const board = page.locator('.command-center-feature'), top = () => board.evaluate(node => node.scrollTop), box = (await frame.boundingBox())!, start = await top();
  await page.waitForTimeout(260); await page.mouse.move(box.x + box.width * .55, box.y + box.height * .4); await page.mouse.move(box.x + box.width * .53, box.y + box.height * .38);
  for (let step = 0; step < 4; step++) await page.mouse.wheel(0, -100);
  await expect.poll(scale).toBeGreaterThan(3); expect(await top()).toBe(start);
  // Drag moves the map, and the end of a drag presses nothing.
  const middle = () => frame.locator('svg').first().evaluate(node => (node as SVGSVGElement).viewBox.baseVal.x), was = await middle();
  await page.mouse.down(); await page.mouse.move(box.x + box.width * .33, box.y + box.height * .4, { steps: 6 }); await page.mouse.up(); expect(await middle()).toBeGreaterThan(was + 10); await expect(map.locator('.cw-map-shown')).toHaveCount(0);
  await shot('4-scrolled');
  for (let step = 0; step < 8; step++) await page.mouse.wheel(0, 100);
  await expect.poll(scale).toBeLessThan(1.01);
  // A page that is being scrolled goes on scrolling when the map comes under the pointer.
  await board.evaluate(node => node.scrollTo(0, 0)); await page.waitForTimeout(300); await page.mouse.move(700, 850);
  for (let step = 0; step < 12; step++) await page.mouse.wheel(0, 140);
  await expect.poll(top).toBeGreaterThan(200); expect(await scale()).toBeCloseTo(1, 2);
  await frame.scrollIntoViewIfNeeded(); await map.getByRole('button', { name: 'Zoom in', exact: true }).click(); await expect.poll(scale).toBeGreaterThan(1.9); await map.getByRole('button', { name: 'Zoom out', exact: true }).click(); await expect.poll(scale).toBeLessThan(1.01); await expect(map.getByRole('button', { name: 'Zoom out', exact: true })).toBeDisabled();
  expect(errors).toEqual([]); expect(STORIES.length).toBeGreaterThan(5);
});
