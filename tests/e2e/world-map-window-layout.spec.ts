import { expect, test, type Locator, type Page } from '@playwright/test';

/** The route and floating World Map share a single toolbar. Resizing its own frame must keep the search and
 * every action inside that frame, independently of the Command Center's wider browser viewport. */
async function expectMapBar(host: Locator) {
  const bar = host.locator('.world-map-bar');
  await expect(bar).toBeVisible({ timeout: 60_000 });
  for (const name of [/data layers/i, 'Situations', 'World activity', 'Open the map timeline', 'Map look', 'Capture', 'Measure distance', /Live Geo Feed/]) {
    await expect(bar.getByRole('button', { name }).first()).toBeVisible();
  }
  const search = bar.getByRole('combobox');
  await expect(search).toBeVisible();
  await expect.poll(() => bar.evaluate(element => {
    const root = element.closest('.world-map-root')!.getBoundingClientRect();
    const rect = element.getBoundingClientRect();
    const controls = [...element.querySelectorAll<HTMLElement>('.unified-search-field, .world-bar-button, .world-timeline-toggle, .world-conditions-panel > header > button')];
    const inside = (outer: DOMRect, inner: DOMRect) => inner.left >= outer.left - 1 && inner.right <= outer.right + 1 && inner.top >= outer.top - 1 && inner.bottom <= outer.bottom + 1;
    return {
      fits: inside(root, rect),
      overflows: controls.filter(control => {
        const box = control.getBoundingClientRect();
        return box.width > 0 && box.height > 0 && !inside(rect, box);
      }).map(control => control.getAttribute('aria-label') || control.className),
    };
  })).toEqual({ fits: true, overflows: [] });
  return bar;
}

async function resizeWindow(page: Page, window: Locator, width: number, height: number) {
  const box = (await window.boundingBox())!;
  const corner = { x: box.x + box.width - 15, y: box.y + box.height - 15 };
  await page.mouse.move(corner.x, corner.y);
  await page.mouse.down();
  await page.mouse.move(corner.x + width - box.width, corner.y + height - box.height, { steps: 12 });
  await page.mouse.up();
  await expect.poll(async () => {
    const actual = (await window.boundingBox())!;
    return Math.abs(actual.width - width) + Math.abs(actual.height - height);
  }).toBeLessThan(3);
}

test('World Map keeps all toolbar controls reachable in a resized Command Center window and route', async ({ page }, info) => {
  test.setTimeout(90_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (!/^(127\.0\.0\.1|localhost)$/.test(url.hostname)) return route.abort();
    if (url.pathname === '/api/config/client-env.json') return route.fulfill({ json: { GOOGLE_MAPS_API_KEY: 'world-map-e2e-not-a-real-key' } });
    if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 503, json: { error: 'Outside the isolated map layout fixture' } });
    return route.continue();
  });
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/dashboard');
  const world = page.getByRole('link', { name: 'World Map', exact: true });
  await world.hover();
  await page.getByRole('button', { name: 'Open World Map in Window', exact: true }).click();
  const frame = page.locator('.window-container[data-window-app="world-map"]');
  await expectMapBar(frame);

  await resizeWindow(page, frame, 800, 600);
  const bar = await expectMapBar(frame);
  const search = bar.getByRole('combobox');
  await search.click();
  await expect(search).toBeFocused();
  await bar.getByRole('button', { name: 'Map look' }).click();
  const menu = frame.getByRole('menu', { name: 'Map look' });
  await expect(menu).toBeVisible();
  const bounds = (await frame.boundingBox())!;
  const menuBounds = (await menu.boundingBox())!;
  expect(menuBounds.x).toBeGreaterThanOrEqual(bounds.x);
  expect(menuBounds.x + menuBounds.width).toBeLessThanOrEqual(bounds.x + bounds.width);
  await menu.getByRole('menuitemradio', { name: /Night/ }).click();
  await expect(frame.locator('.world-globe-frame')).toHaveAttribute('data-map-theme', 'night');
  await frame.screenshot({ path: info.outputPath('world-map-800x600.png') });

  await resizeWindow(page, frame, 560, 600);
  await expectMapBar(frame);
  await frame.screenshot({ path: info.outputPath('world-map-560x600.png') });
  await resizeWindow(page, frame, 360, 600);
  await expectMapBar(frame);
  await bar.getByRole('button', { name: 'Map look' }).click();
  await expect(menu).toBeVisible();
  const compactFrame = (await frame.boundingBox())!;
  const compactMenu = (await menu.boundingBox())!;
  expect(compactMenu.x).toBeGreaterThanOrEqual(compactFrame.x);
  expect(compactMenu.x + compactMenu.width).toBeLessThanOrEqual(compactFrame.x + compactFrame.width);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await frame.getByRole('button', { name: 'Maximize World Map', exact: true }).click();
  await expectMapBar(frame);
  await frame.getByRole('button', { name: 'Restore World Map', exact: true }).click();
  await expectMapBar(frame);
  await frame.getByRole('button', { name: 'Close World Map', exact: true }).click();
  await expect(frame).toHaveCount(0);

  await world.click();
  await expect(page).toHaveURL(/\/dashboard\/world-map$/);
  await expectMapBar(page.locator('.world-map-root'));
  await page.setViewportSize({ width: 800, height: 750 });
  await expectMapBar(page.locator('.world-map-root'));
});
