import { expect, test } from '@playwright/test';
import { openFeatureWindow } from './helpers/sidebarWindow';

// Owner, 6 Dec 2026: examples to "review and apply in a custom and perf-mindful way" (glass materials, a React liquid glass
// library's lens, notification stack, switch and action button), and "do everything left": the window dock covered the
// last field of Command Center. SYNTHETIC fixture and test profile: no account, provider or model.

test('each glass surface gets a lens made for its shape, bending the backdrop only at its rim', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 760 });
  await page.goto('/tests/e2e/fixtures/loading-glass.html?part=lens');
  const dock = page.locator('.window-dock');
  await expect.poll(() => dock.evaluate(element => getComputedStyle(element).backdropFilter)).toMatch(/^url\("#ge-lens-\d+x\d+r\d+"\) blur\(6px\)/);
  const cards = page.locator('.app-notification');
  await expect(cards).toHaveCount(3);
  await expect.poll(() => cards.first().evaluate(element => getComputedStyle(element).backdropFilter)).toMatch(/^url\("#ge-lens-\d+x\d+r\d+"\) blur\(14px\)/);
  // The dock's map: still in the middle, reading inward at each rim (red is across, green is up and down; 128 is none).
  const reading = await dock.evaluate(async element => {
    const id = getComputedStyle(element).getPropertyValue('--ge-lens').match(/#([\w-]+)/)![1];
    const filter = document.getElementById(id)!;
    const href = filter.querySelector('feImage')!.getAttribute('href')!;
    const scale = Number(filter.querySelector('feDisplacementMap')!.getAttribute('scale'));
    const image = new Image(); image.src = href; await image.decode();
    const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
    const context = canvas.getContext('2d')!; context.drawImage(image, 0, 0);
    const at = (x: number, y: number) => [...context.getImageData(Math.round(x), Math.round(y), 1, 1).data].slice(0, 2);
    const w = image.width - 1, h = image.height - 1;
    return { scale, href: href.slice(0, 22), middle: at(w / 2, h / 2), left: at(0.5, h / 2), right: at(w - 0.5, h / 2), top: at(w / 2, 0.5), bottom: at(w / 2, h - 0.5), inset: at(w / 2, h * 0.3) };
  });
  expect(reading.href).toBe('data:image/png;base64,');
  expect(reading.scale).toBeGreaterThan(4);
  expect(reading.middle.map(value => Math.abs(value - 128)).every(gap => gap <= 1)).toBe(true);
  expect(reading.left[0]).toBeGreaterThan(150); // reads to the right, into the glass
  expect(reading.right[0]).toBeLessThan(106);
  expect(reading.top[1]).toBeGreaterThan(150);
  expect(reading.bottom[1]).toBeLessThan(106);
  expect(Math.abs(reading.inset[1] - 128)).toBeLessThan(12); // falls off fast away from the rim
  // One filter per shape in use; nothing animates while the page rests.
  expect(await page.locator('filter[id^="ge-lens-"]').count()).toBeLessThanOrEqual(4);
});

test('notifications stack as a deck that opens on pointing and closes again', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 760 });
  await page.goto('/tests/e2e/fixtures/loading-glass.html?part=lens');
  const stack = page.locator('.app-notification-stack');
  await expect(stack).toHaveAttribute('data-deck', 'stacked');
  await expect(stack.locator('.app-notification[data-behind]')).toHaveCount(2);
  // Cards behind cannot be reached or read; the newest card on top can.
  expect(await stack.locator('.app-notification[data-behind]').evaluateAll(cards => cards.every(card => (card as HTMLElement).inert && card.getAttribute('aria-hidden') === 'true'))).toBe(true);
  await expect(stack.getByRole('status').first()).toContainText('Saved to Unified Memory');
  await page.screenshot({ path: test.info().outputPath('deck-stacked.png'), clip: { x: 1000, y: 0, width: 440, height: 300 } });

  await stack.locator('.app-notification').first().hover();
  await expect(stack).toHaveAttribute('data-deck', 'open');
  const bar = stack.locator('.app-notification-deck-bar');
  await expect(bar).toContainText('3 notifications');
  // The bar is its own glass strip: in the packaged app its words had sat straight on the page header and ran into the
  // buttons there. The strip must cover what is behind it (a tint and a blur).
  const strip = await bar.evaluate(element => ({ image: getComputedStyle(element).backgroundImage, blur: getComputedStyle(element).backdropFilter }));
  expect(strip.image).toContain('linear-gradient');
  expect(strip.blur).toContain('blur(14px)');
  // The cards move by transform only, then stand as a list, top to bottom without overlap.
  // (Script-made animations only: hover colour transitions of the buttons are CSS transitions.)
  const moved = await page.evaluate(() => document.getAnimations().filter(animation => !(animation instanceof CSSTransition) && !(animation instanceof CSSAnimation))
    .map(animation => Object.keys((animation.effect as KeyframeEffect).getKeyframes()[0] ?? {}).filter(key => !['offset', 'easing', 'composite', 'computedOffset'].includes(key))));
  expect(moved.length).toBeGreaterThan(0);
  expect(moved.flat()).toEqual(moved.flat().map(() => 'transform'));
  await page.waitForTimeout(500);
  const rows = await stack.locator('.app-notification').evaluateAll(cards => cards.map(card => card.getBoundingClientRect()).map(box => [box.top, box.bottom]));
  for (let index = 1; index < rows.length; index += 1) expect(rows[index][0]).toBeGreaterThanOrEqual(rows[index - 1][1] - 1);
  await page.screenshot({ path: test.info().outputPath('deck-open.png'), clip: { x: 1000, y: 0, width: 440, height: 420 } });
  // A pointer that rests in a gap between the bar and a card, or between two cards, keeps the deck open (no flicker).
  const [barBox, firstBox, secondBox] = [(await bar.boundingBox())!, (await stack.locator('.app-notification').nth(0).boundingBox())!, (await stack.locator('.app-notification').nth(1).boundingBox())!];
  await page.mouse.move(firstBox.x + firstBox.width / 2, (barBox.y + barBox.height + firstBox.y) / 2);
  await page.waitForTimeout(700);
  await expect(stack).toHaveAttribute('data-deck', 'open');
  await page.mouse.move(secondBox.x + secondBox.width / 2, (firstBox.y + firstBox.height + secondBox.y) / 2);
  await page.waitForTimeout(700);
  await expect(stack).toHaveAttribute('data-deck', 'open');

  await bar.getByRole('button', { name: 'Show less' }).click();
  await page.mouse.move(400, 600);
  await expect(stack).toHaveAttribute('data-deck', 'stacked');
  await stack.locator('.app-notification').first().hover();
  await bar.getByRole('button', { name: 'Dismiss all' }).click();
  await expect(stack.locator('.app-notification')).toHaveCount(0);
});

test('a switch thumb stretches into glass under the finger, and an action shows its work', async ({ page }) => {
  await page.goto('/tests/e2e/fixtures/loading-glass.html?part=lens');
  const toggle = page.getByRole('switch', { name: 'Fixture switch' });
  const thumb = toggle.locator('span');
  await toggle.hover();
  await page.mouse.down();
  await expect.poll(() => thumb.evaluate(element => getComputedStyle(element).scale)).toBe('1.36 1');
  await page.mouse.up();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await expect.poll(() => thumb.evaluate(element => getComputedStyle(element).scale)).toBe('none');
  // Right side: the stretch is anchored at the outer edge (the thumb's travel added to its own width).
  expect(await thumb.evaluate(element => getComputedStyle(element).transformOrigin)).toBe('28px 7px');

  const action = page.getByRole('button', { name: 'Save to Unified Memory' });
  await action.click();
  await expect(action.locator('.ge-action-ring')).toHaveCount(1);
  await action.click();
  await expect(action).toHaveAttribute('data-action-state', 'done');
  await expect(action.locator('svg path')).toHaveCount(1);
  await page.waitForTimeout(700);
  expect(await page.evaluate(() => document.getAnimations().filter(animation => animation.effect?.getTiming().iterations === Infinity).length)).toBe(0);
});

test('the window dock keeps clear of a screen\'s last row, and map screens keep their size', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard');
  const main = page.locator('main[data-dock-room]');
  await expect(main).toHaveAttribute('data-dock-room', 'reserve');
  const before = await main.evaluate(element => parseFloat(getComputedStyle(element).paddingBottom));
  await openFeatureWindow(page, 'notepad');
  await page.getByRole('button', { name: /Minimize Notepad/i }).click();
  const dock = page.locator('nav.window-dock');
  await expect(dock).toBeVisible();
  const room = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ge-dock-room')));
  const box = await dock.boundingBox();
  expect(room).toBeGreaterThanOrEqual(Math.round(900 - box!.y) - 1);
  await expect.poll(() => main.evaluate(element => parseFloat(getComputedStyle(element).paddingBottom))).toBeCloseTo(before + room, 0);
  // Nothing in the screen ends below the dock's top edge: the last row of every panel stays above it.
  const lastRow = () => main.evaluate(element => {
    const bottom = element.getBoundingClientRect().bottom - parseFloat(getComputedStyle(element).paddingBottom);
    // A control in a list that scrolls inside its panel counts only as far as that list shows it.
    const shown = (node: Element) => {
      const rect = node.getBoundingClientRect(); let { top, bottom: end } = rect;
      for (let parent = node.parentElement; parent && parent !== element; parent = parent.parentElement) {
        if (!/auto|scroll|hidden|clip/.test(getComputedStyle(parent).overflowY)) continue;
        const clip = parent.getBoundingClientRect(); top = Math.max(top, clip.top); end = Math.min(end, clip.bottom);
      }
      return rect.height > 0 && end > top ? end : -Infinity;
    };
    return { bottom, deepest: Math.max(...[...element.querySelectorAll('input, textarea, button')].map(shown)) };
  });
  // The board scrolls through the screen's own rim (22 Dec 2026), never into the dock's room.
  let lowest = await lastRow();
  expect(lowest.deepest).toBeLessThanOrEqual(lowest.bottom + before + 1);
  expect(lowest.deepest).toBeLessThanOrEqual(box!.y);
  await page.locator('.command-center-feature').evaluate(element => { element.scrollTop = element.scrollHeight; });
  lowest = await lastRow();
  expect(lowest.deepest).toBeLessThanOrEqual(box!.y);
  await page.screenshot({ path: test.info().outputPath('dock-room-command-center.png') });

  await page.goto('/dashboard/world-map');
  await expect(main).toHaveAttribute('data-dock-room', 'overlay');
  expect(await main.evaluate(element => parseFloat(getComputedStyle(element).paddingBottom))).toBeLessThanOrEqual(before + 1);
});
