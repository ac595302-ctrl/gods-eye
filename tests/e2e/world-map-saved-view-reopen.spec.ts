import { expect, test, type Route } from '@playwright/test';

// A saved World Map view is read back from Unified Memory (18 Dec 2026: views were written to Unified Memory but read
// back only from this device's own list): the Saved views panel lists it again after the device list is cleared, and
// Unified Files opens it in World Map with its layers. The view is saved through the map's own Saved views
// panel on the isolated test server. Browser fixture with a placeholder Maps key and a SYNTHETIC cable layer: the
// Google globe does not draw here, so the check is the restored layer, not imagery. No provider and no model.
const NAME = 'Synthetic harbour view';
const cables = { state: 'ready', revision: 'synthetic-view-check', attribution: 'Synthetic cable fixture', licence: 'fixture', inMemory: true, details: { read: 1, total: 1 },
  cables: [{ id: 'synthetic-cable', name: 'Synthetic Cable One', color: '#3fa9f5', lengthKm: 1200, lengthText: '1,200 km', rfsYear: 2020, rfs: '2020', planned: false, owners: 'Synthetic Owner', suppliers: null, url: null,
    landingIds: ['synthetic-a', 'synthetic-b'], parts: [[5.4, 43.3, 9, 38]], objectId: 'wmobj_synthetic_cable' }],
  landings: [{ id: 'synthetic-a', name: 'Synthetic Port A', country: 'Synthetic', lat: 43.3, lng: 5.4, cableIds: ['synthetic-cable'], objectId: 'wmobj_synthetic_a' },
    { id: 'synthetic-b', name: 'Synthetic Port B', country: 'Synthetic', lat: 38, lng: 9, cableIds: ['synthetic-cable'], objectId: 'wmobj_synthetic_b' }] };

test('a saved map view opens again in World Map from its record, with its layers', async ({ page }, info) => {
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', async (route: Route) => {
    const url = new URL(route.request().url());
    if (!/^(127\.0\.0\.1|localhost)$/.test(url.hostname)) return route.abort();
    if (url.pathname === '/api/config/client-env.json') return route.fulfill({ json: { GOOGLE_MAPS_API_KEY: 'world-map-e2e-not-a-real-key' } });
    if (url.pathname === '/api/world-map/layers/cables') return route.fulfill({ json: cables });
    return route.continue();
  });
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/dashboard/world-map');
  await expect(page.getByRole('toolbar', { name: 'Map tools' })).toBeVisible({ timeout: 60_000 });
  const cableSwitch = () => page.getByRole('region', { name: 'Data layers' }).getByRole('switch', { name: 'Submarine cables' });
  const openLayers = async () => {
    if (!(await page.getByRole('region', { name: 'Data layers' }).isVisible())) await page.getByRole('button', { name: 'Show data layers' }).click();
    const group = page.getByRole('region', { name: 'Data layers' }).getByRole('button', { name: /World data/ });
    if ((await group.getAttribute('aria-expanded')) !== 'true') await group.click();
  };
  await openLayers();
  await cableSwitch().click();
  await expect(cableSwitch()).toHaveAttribute('aria-checked', 'true');

  await page.getByRole('toolbar', { name: 'Map tools' }).getByRole('button', { name: 'Situations' }).click();
  const views = page.getByRole('dialog', { name: 'Situations' });
  await views.getByRole('button', { name: 'Save map settings' }).click();
  await views.getByLabel('View name').fill(NAME);
  await views.getByRole('button', { name: 'Save current view' }).click();
  await expect(views.getByRole('status')).toHaveText('View saved and queued for Unified Memory.', { timeout: 15_000 });
  await expect.poll(async () => ((await (await page.request.get('/api/world-memory/objects?' + new URLSearchParams({ query: NAME, limit: '10' }))).json()).objects || [])
    .some((object: { displayLabel?: string }) => String(object.displayLabel || '').includes(NAME)), { timeout: 30_000 }).toBe(true);
  await views.getByRole('button', { name: 'Close situations' }).click();

  // The map moves on: the layer is turned off (kept off on this device), so only the saved view can turn it on again.
  await openLayers();
  await cableSwitch().click();
  await expect(cableSwitch()).toHaveAttribute('aria-checked', 'false');

  // This device's list is cleared. Opening Saved views reads the view back from Unified Memory.
  await page.evaluate(() => window.localStorage.removeItem('world-map-scenes-v1'));
  await page.getByRole('toolbar', { name: 'Map tools' }).getByRole('button', { name: 'Situations' }).click();
  const reopened = page.getByRole('dialog', { name: 'Situations' });
  // Other specs on this test server keep saved views too, so one or more come back.
  await expect(reopened.getByText(/^(A saved view|\d+ saved views) from Unified Memory added to this list\./)).toBeVisible({ timeout: 30_000 });
  await expect(reopened.getByRole('article').filter({ hasText: NAME })).toBeVisible();
  await page.screenshot({ path: info.outputPath('synthetic-map-views-read-back.png') });
  await reopened.getByRole('button', { name: 'Close situations' }).click();

  await page.goto('/dashboard/files');
  await page.getByRole('button', { name: 'All records', exact: true }).click();
  await page.getByLabel('Search your library').fill(NAME);
  const library = page.getByTestId('canonical-library');
  await library.getByRole('button', { name: new RegExp(NAME) }).first().click({ timeout: 25_000 });
  await page.screenshot({ path: info.outputPath('synthetic-map-view-record.png') });
  await library.getByRole('button', { name: 'Open in World Map', exact: true }).click();

  await expect(page.getByRole('status').filter({ hasText: `Showing the saved view “${NAME}” from Unified Memory.` })).toBeVisible({ timeout: 60_000 });
  await openLayers();
  await expect(cableSwitch()).toHaveAttribute('aria-checked', 'true');
  await page.screenshot({ path: info.outputPath('synthetic-map-view-reopened.png') });
  expect(errors).toEqual([]);
});
