import { expect, test } from '@playwright/test';

// Owner, 6 Dec 2026: "more intuitive loading UI (i love the loading animation in unified files so apply that similar
// animation in more needed place and more unique loading animations per feature that look GORGEOUS)", "Apple-like liquid
// glass", and every change "perf free". SYNTHETIC fixture: no account, provider or model.

const COMPOSITOR_ONLY = new Set(['transform', 'opacity', 'translate', 'scale', 'rotate', 'offset', 'composite', 'easing', 'computedOffset']);

test('every loading shape draws in its panel and moves on the compositor only', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1900 });
  await page.goto('/tests/e2e/fixtures/loading-glass.html?part=loading');
  const shapes = page.locator('figure[data-shape]');
  await expect(shapes).toHaveCount(10);
  // The feature shapes come with their own small chunk (shared/ui/loadingShapes.tsx): wait until every panel has its parts.
  await expect(page.locator('figure[data-shape] .ge-skeleton:not(:has(.ge-bone, .ge-sk-bar, .ge-sk-node))')).toHaveCount(0);
  for (const figure of await shapes.all()) {
    const shape = await figure.getAttribute('data-shape');
    const skeleton = figure.locator('.ge-skeleton');
    await expect(skeleton, `${shape} has a status for screen readers`).toHaveAttribute('role', 'status');
    // It draws something and stays inside the panel its feature gives it (no sideways overflow, nothing cut).
    const box = await skeleton.evaluate(element => ({ width: element.clientWidth, scroll: element.scrollWidth, height: element.clientHeight, parts: element.querySelectorAll('.ge-bone, .ge-sk-bar, .ge-sk-node, .ge-sk-link').length }));
    expect(box.parts, `${shape} draws its parts`).toBeGreaterThan(2);
    expect(box.height, `${shape} has height`).toBeGreaterThan(40);
    expect(box.scroll, `${shape} fits its panel`).toBeLessThanOrEqual(box.width + 1);
  }
  // The graph's links run between its records: each link's ends sit on two records' centres (within a few pixels).
  const linkEnds = await page.locator('[data-shape=graph] .ge-sk-graph').evaluate(graph => {
    const nodes = [...graph.querySelectorAll<HTMLElement>('.ge-sk-node')].map(node => { const r = node.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
    const near = (x: number, y: number) => Math.min(...nodes.map(([nx, ny]) => Math.hypot(nx - x, ny - y)));
    return [...graph.querySelectorAll<HTMLElement>('.ge-sk-link')].map(link => {
      const style = getComputedStyle(link), angle = Math.atan2(Number(new DOMMatrix(`rotate(${style.rotate})`).b), Number(new DOMMatrix(`rotate(${style.rotate})`).a));
      const parent = graph.getBoundingClientRect(), x1 = parent.left + link.offsetLeft + graph.clientLeft, y1 = parent.top + link.offsetTop + graph.clientTop;
      const length = link.offsetWidth;
      return Math.max(near(x1, y1), near(x1 + Math.cos(angle) * length, y1 + Math.sin(angle) * length));
    });
  });
  expect(linkEnds.length).toBe(10);
  for (const gap of linkEnds) expect(gap).toBeLessThan(4);

  // Every running loop animates only what the compositor draws without the page's main thread.
  const moved = await page.evaluate(() => document.getAnimations().filter(animation => animation.effect?.getTiming().iterations === Infinity)
    .map(animation => (animation.effect as KeyframeEffect).getKeyframes().flatMap(frame => Object.keys(frame))));
  expect(moved.length).toBeGreaterThan(40);
  for (const properties of moved) for (const property of properties) expect(COMPOSITOR_ONLY.has(property), `loop animates ${property}`).toBe(true);
  await page.screenshot({ path: test.info().outputPath('loading-shapes.png'), fullPage: true });
});

test('the card shape shows whole rows at every width, never a lone card on a last row', async ({ page }) => {
  // Packaged app, 6 Dec: Global Feed's first opening showed five cards and then one alone on a second row.
  await page.setViewportSize({ width: 1440, height: 1900 });
  await page.goto('/tests/e2e/fixtures/loading-glass.html?part=loading');
  const grid = page.locator('[data-shape=cards] .ge-sk-cards');
  await expect(grid).toHaveCount(1);
  for (const width of [1300, 1100, 820, 560, 300]) {
    const shown = await grid.evaluate((element, wide) => {
      element.style.width = `${wide}px`;
      const box = element.getBoundingClientRect();
      const columns = getComputedStyle(element).gridTemplateColumns.split(' ').length;
      const visible = [...element.querySelectorAll('.ge-sk-card')].filter(card => { const rect = card.getBoundingClientRect(); return rect.height > 1 && rect.bottom <= box.bottom + 0.5; }).length;
      return { columns, visible };
    }, width);
    // Six cards by default (Global Feed): two whole rows of as many cards as the width holds.
    expect(shown.visible, `${width}px shows two whole rows`).toBe(shown.columns * 2);
  }
});

test('loading shapes stay still under reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/tests/e2e/fixtures/loading-glass.html?part=loading');
  await expect(page.locator('figure[data-shape]')).toHaveCount(10);
  // The feature shapes come with their own small chunk (shared/ui/loadingShapes.tsx): wait until every panel has its parts.
  await expect(page.locator('figure[data-shape] .ge-skeleton:not(:has(.ge-bone, .ge-sk-bar, .ge-sk-node))')).toHaveCount(0);
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
});

test('floating surfaces are liquid glass that bends what is behind them', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 760 });
  await page.goto('/tests/e2e/fixtures/loading-glass.html?part=glass');
  await expect(page.locator('filter#ge-liquid-lens feDisplacementMap')).toHaveCount(1);
  for (const selector of ['.window-dock', '.app-notification', '.sidebar-rail-label-body', '.research-catalog-popover']) {
    const backdrop = await page.locator(selector).first().evaluate(element => getComputedStyle(element).backdropFilter);
    expect(backdrop, selector).toContain('url("#ge-liquid-lens")');
  }
  // Reading text keeps a thick tint: the notification's own colour is mostly opaque.
  const tint = await page.locator('.app-notification').evaluate(element => getComputedStyle(element).backgroundImage);
  expect(tint).toMatch(/rgba\(26, 58, 88, 0\.72\)/);
  // A press gives and springs back on scale only: transform stays with whoever places the control.
  const tab = page.locator('.window-dock-tab').first();
  await tab.hover();
  await page.mouse.down();
  await expect.poll(() => tab.evaluate(element => getComputedStyle(element).scale)).not.toBe('none');
  await page.mouse.up();
  await expect.poll(() => tab.evaluate(element => getComputedStyle(element).scale), { timeout: 2000 }).toBe('none');
  await page.waitForTimeout(600);
  await page.screenshot({ path: test.info().outputPath('liquid-glass.png') });
});
