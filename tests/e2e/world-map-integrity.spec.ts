import { expect, test, type Locator, type Page } from '@playwright/test';
import { mapProviders } from './helpers/mapProviders';
import { standInMaps } from './helpers/standInMaps';

// Synthetic SDK and providers; this exercises reachable chrome, not real imagery or visual fidelity.
async function usable(control: Locator) {
  await expect(control).toBeVisible();
  await expect(control).toBeInViewport({ ratio: 1 });
  // Visibility alone accepts a button behind another panel. Check the point a pointer would actually hit.
  expect(await control.evaluate(element => {
    const box = element.getBoundingClientRect();
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return !!hit && (hit === element || element.contains(hit));
  })).toBe(true);
}

async function prepare(page: Page, look: string, width: number) {
  await page.route(/^https?:\/\/(?!(?:localhost|127\.0\.0\.1):)/, route => route.abort());
  await standInMaps(page, { frameMs: 30, steadyMs: 60 });
  await mapProviders(page);
  await page.addInitScript(value => localStorage.setItem('world-map-theme-v2', value), look);
  await page.setViewportSize({ width, height: 900 });
  await page.goto('/dashboard/world-map');
  await expect(page.getByRole('toolbar', { name: 'Map camera' })).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
}

for (const { width, look } of [
  { width: 1600, look: 'construct' }, { width: 1600, look: 'realistic' },
  { width: 720, look: 'construct' }, { width: 720, look: 'realistic' },
]) {
  test(`World Map controls remain reachable at ${width}px with ${look} look`, async ({ page }) => {
    test.setTimeout(90_000);
    await prepare(page, look, width);
    const toolbar = page.getByRole('toolbar', { name: 'Map tools' });
    const search = page.getByRole('combobox', { name: 'Search places, events, entities, or Unified Memory' });
    await usable(search);
    await search.fill('Lagos');
    await expect(search).toHaveValue('Lagos');
    await page.getByRole('button', { name: 'Clear map search' }).click();
    await expect(search).toHaveValue('');
    await search.press('Escape');

    await usable(page.getByRole('button', { name: 'Show data layers' }));
    await page.getByRole('button', { name: 'Show data layers' }).click();
    await expect(page.getByRole('region', { name: 'Data layers' })).toBeVisible();
    await page.getByRole('button', { name: 'Hide data layers' }).click();

    for (const name of ['Situations', 'Map look', 'Capture', 'Measure distance']) {
      await usable(toolbar.getByRole('button', { name, exact: true }));
    }
    await usable(toolbar.getByRole('button', { name: /Live Geo Feed/ }));
    await toolbar.getByRole('button', { name: 'Situations' }).click();
    const situations = page.getByRole('dialog', { name: 'Situations' });
    await expect(situations).toBeVisible();
    await situations.getByRole('button', { name: 'Close situations' }).click();

    const lookButton = toolbar.getByRole('button', { name: 'Map look' });
    await lookButton.focus();
    await page.keyboard.press('Enter');
    const menu = page.getByRole('menu', { name: 'Map look' });
    await expect(menu.getByRole('menuitemradio')).toHaveCount(5);
    await expect(menu.getByRole('menuitemradio', { checked: true })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(menu.getByRole('menuitemradio', { checked: true })).not.toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(lookButton).toBeFocused();

    await toolbar.getByRole('button', { name: 'Measure distance' }).click();
    await expect(page.getByRole('button', { name: 'Close measure' })).toBeVisible();
    await page.getByRole('button', { name: 'Close measure' }).click();
    const feed = page.getByRole('region', { name: 'Live Geo Feed' });
    await expect(feed).toBeVisible();
    for (const name of ['Stories', 'Watch', 'Radio', 'Social']) {
      await usable(feed.getByRole('button', { name, exact: true }));
    }
    await toolbar.getByRole('button', { name: 'Hide Live Geo Feed' }).click();
    await expect(feed).toBeHidden();
    await toolbar.getByRole('button', { name: 'Show Live Geo Feed' }).click();
    await expect(feed).toBeVisible();

    const camera = page.getByRole('toolbar', { name: 'Map camera' });
    for (const name of ['Zoom in', 'Zoom out']) await usable(camera.getByRole('button', { name, exact: true }));
    const range = () => page.locator('gmp-map-3d').evaluate(node => (node as HTMLElement & { range: number }).range);
    const before = await range();
    await camera.getByRole('button', { name: 'Zoom in' }).click();
    await expect.poll(range).toBeLessThan(before);
    await camera.getByRole('button', { name: /Fit/ }).click();
    await expect.poll(range).toBeCloseTo(before);
  });
}
