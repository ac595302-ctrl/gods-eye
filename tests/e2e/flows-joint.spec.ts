import { expect, test, type Page } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { flowFixture } from './helpers/flowFixture';

// The chosen step and its result are one surface with one line around both (22 Dec 2026). SYNTHETIC stories. The pictures
// are the full window at a scale of 2, and small crops of the corners at 3 and 1.8: the app's own zoom of 90% on a
// double-density screen.
/** The pointer rests on the card, not on a word of it. */
const CORNER = { position: { x: 10, y: 10 } };
const card = '.flow-steps :is(.flow-card[data-selected], .flow-add li[data-shown])';
/** The curves end exactly where the panel begins, and the card covers the panel's own line. */
async function joined(page: Page) {
  const at = await page.locator('.flow-edit').evaluate((edit, card) => {
    const chosen = edit.querySelector(card)!, panel = edit.querySelector(':scope > .flow-stage')!.getBoundingClientRect(), box = chosen.getBoundingClientRect(), curve = getComputedStyle(chosen, '::before');
    return { over: box.right - panel.left, curve: box.right + parseFloat(curve.marginLeft) + parseFloat(curve.width) - panel.left, top: box.top, bottom: box.bottom, left: panel.left };
  }, card);
  // Nothing of the app's own hover (a light line and a glow) lies on the chosen card.
  expect(await page.locator(`${card} > button`).first().evaluate(cover => getComputedStyle(cover).boxShadow)).toBe('none');
  expect(at.over).toBeCloseTo(3, 1); expect(at.curve).toBeCloseTo(0, 1);
  return at;
}
for (const scale of [2, 1.8, 3]) for (const look of ['blue', 'dark'] as const) test(`one line around the chosen step and its result: ${look}, scale ${scale}`, async ({ browser }, info) => {
  test.setTimeout(150_000);
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: scale, baseURL: info.project.use.baseURL }), page = await context.newPage();
  const { errors } = await flowFixture(page, { look, watchlist: ['AAPL', 'MSFT', 'NVDA', 'TSLA'] });
  const crop = (name: string, x: number, y: number, size = 100) => page.screenshot({ path: info.outputPath(`synthetic-${look}-${scale}-${name}.png`), clip: { x: x - size / 2, y: Math.max(0, Math.min(page.viewportSize()!.height - size, y - size / 2)), width: size, height: size } });
  // Every state is measured at every scale. The pictures are of the largest scale, and of the app's own on a double screen.
  const corners = async (name: string, picture = scale === 3) => {
    await page.waitForTimeout(320);
    const at = await joined(page);
    if (picture) for (const [end, y] of [['top', at.top], ['bottom', at.bottom]] as const) await crop(`${name}-${end}`, at.left, y);
    return at;
  };
  // The graphics software of a test computer can give a picture whose lower part is not painted yet: two in a row must be equal.
  const whole = async (name: string) => {
    if (scale !== 2) return;
    let last = await page.screenshot(), same = false;
    for (let turn = 0; turn < 5 && !same; turn += 1) { await page.waitForTimeout(400); const next = await page.screenshot(); same = next.equals(last); last = next; }
    expect(same, `two equal pictures of ${name}`).toBe(true);
    await writeFile(info.outputPath(`synthetic-${look}-window-${name}.png`), last);
  };
  await page.goto('/dashboard/tools');
  await page.getByRole('navigation', { name: 'Tactical Tools' }).getByRole('button', { name: 'Workflows and automations' }).click();
  const flows = page.locator('.flows'), step = (count: number) => flows.getByRole('button', { name: new RegExp(`^Step ${count}`) });
  await flows.getByLabel('Say what you want').fill('every morning find news about Panama ports, write a report and save it to Memory');
  await page.keyboard.press('Enter');
  await expect(flows.locator('.flow-steps ol > .flow-card')).toHaveCount(3);
  await expect(flows.locator('.flow-calendar')).toBeVisible();
  await corners('when');
  const wide = () => flows.locator('.flow-steps ol > .flow-card').first().locator('.flow-sentence').evaluate(node => node.getBoundingClientRect().width), before = await wide();
  await step(1).click(CORNER);
  await expect(flows.locator('.flow-stories li').first()).toBeVisible();
  const one = await corners('step-1', scale !== 2);
  // A chosen step keeps the width of its words, so none of them moves to another line.
  expect(await wide()).toBeCloseTo(before, 0);
  await page.waitForTimeout(900);
  await whole('step');
  if (scale === 3) {
    // The other ends of the same line: the chosen row's left corners, its right end in the middle, the panel's lower corners.
    const row = (await flows.locator('.flow-card[data-selected]').boundingBox())!, panel = (await flows.locator('.flow-stage').boundingBox())!;
    await crop('row-left-top', row.x + 20, row.y + 20); await crop('row-left-bottom', row.x + 20, row.y + row.height - 20);
    await crop('row-right', one.left, row.y + row.height / 2);
    await crop('panel-lower-left', panel.x + 20, panel.y + panel.height - 20); await crop('panel-lower-right', panel.x + panel.width - 20, panel.y + panel.height - 20);
  }
  await step(2).click(CORNER);
  await corners('step-2', false);
  const spot = (await flows.locator('.flow-card[data-selected]').boundingBox())!;
  await page.mouse.move(spot.x + spot.width - 30, spot.y + 12);
  await corners('hover');
  // The keyboard's mark on the same step.
  await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Tab');
  await expect(step(2)).toBeFocused();
  await corners('keyboard');
  if (scale === 3) await crop('keyboard-left', spot.x + 20, spot.y + 20);
  await whole('keyboard');
  await step(3).click(CORNER);
  await corners('step-3', false);
  await page.setViewportSize({ width: 1000, height: 650 });
  await step(2).click(CORNER);
  await flows.locator('.flow-steps').evaluate(list => { const chosen = list.querySelector<HTMLElement>('.flow-card[data-selected]')!; list.scrollTop += chosen.getBoundingClientRect().top + chosen.offsetHeight / 2 - list.getBoundingClientRect().top; });
  await corners('small-scrolled', false);
  // The open tab stands whole in the row of tabs, before the soft end of the row and before the button beside it.
  const tabs = await page.getByRole('navigation', { name: 'Tactical Tools', exact: true }).evaluate(row => { const open = row.querySelector('[aria-current]')!.getBoundingClientRect(), box = row.getBoundingClientRect(); return { left: open.left - box.left, right: box.right - open.right }; });
  expect(tabs.left).toBeGreaterThan(9); expect(tabs.right).toBeGreaterThan(21);
  await whole('1000x650');
  expect(errors).toEqual([]);
  await context.close();
});
