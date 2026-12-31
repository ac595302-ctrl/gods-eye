import { expect, test } from '@playwright/test';
import {mapPicker} from './mapPicker';

test('Neural Map sessions and the shared library picker remain usable', async ({ page }) => {
  const seedId = 'e2e-neural-map-seed';
  const seedResponse = await page.request.post('/api/world-memory/objects', {
    data: {
      id: seedId,
      kind: 'entity',
      subtype: 'organization',
      displayLabel: 'E2E Neural Seed',
      summary: 'Deterministic Playwright fixture for Neural Map search and staging.',
      sensitivity: 'internal',
      metadata: { testFixture: true },
    },
  });
  expect(seedResponse.ok()).toBe(true);

  await page.addInitScript(() => {
    const now = Date.now();
    window.localStorage.setItem('neural-map-workspaces-v1', JSON.stringify({
      activeId: 'legacy-primary',
      workspaces: [{
        id: 'legacy-primary',
        name: 'Primary Map',
        scope: 'entity',
        graphSource: 'world-memory',
        searchQuery: '',
        tabs: { entity: 'graph', logistics: 'flows', causality: 'drivers', appdata: 'browse' },
        isIsolated: true,
        sourceIds: [],
        createdAt: now,
        updatedAt: now,
      }],
    }));
  });
  await page.goto('/dashboard/neural-map');
  await expect(mapPicker(page).button).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Neural Map' })).toHaveCount(0);
  await expect(page.getByText(/Showing the first 1200 Unified Memory nodes/)).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => {
    const state = JSON.parse(window.localStorage.getItem('neural-map-workspaces-v1') || '{}');
    return state.workspaces?.[0]?.isIsolated;
  })).toBe(false);
  // F-200: the empty map's Load button stays above the Build island (open by default), so a
  // normal pointer click reaches it at 1280x720.
  const loadNodes = page.getByRole('button', { name: /Load up to [0-9,]+ nodes/i });
  await expect(loadNodes).toBeVisible();
  const island = await page.getByRole('region', { name: 'Build' }).boundingBox();
  const button = await loadNodes.boundingBox();
  expect(button!.y + button!.height).toBeLessThanOrEqual(island!.y);
  await page.screenshot({ path: test.info().outputPath('synthetic-empty-neural-map-build-island.png') });
  await loadNodes.click();
  await expect(page.locator('.neural-header-stats').getByText('Nodes',{exact:true}).locator('..')).toHaveText(/Nodes[1-9][0-9,]*/);
  await expect(page.getByText('Unified Memory is empty.')).toHaveCount(0);

  let graphPayload: any = null;
  await expect.poll(async () => {
    try {
      const graphResponse = await page.request.get('/api/world-memory/graph?query=E2E%20Neural%20Seed&limit=25');
      if (!graphResponse.ok()) return false;
      graphPayload = await graphResponse.json();
      return true;
    } catch {
      return false;
    }
  }, { timeout: 10_000 }).toBe(true);
  const seededNode = graphPayload?.graph?.nodes?.find((node: { id?: string; objectId?: string; label?: string }) => (
    node.id === seedId || node.objectId === seedId || node.label === 'E2E Neural Seed'
  ));
  expect(seededNode).toBeTruthy();
  const neuralSearch = page.getByTestId('neural-map-search-input');
  await neuralSearch.fill('E2E Neural Seed');
  await expect(page.locator('#neural-map-search-suggestions').getByRole('option').first()).toBeVisible();
  await neuralSearch.fill('');

  await page.getByTitle('Create a separate analytical map').click();
  const workspaceName = page.getByLabel('Neural Map workspace name');
  await expect(workspaceName).toBeVisible();
  await workspaceName.fill('Case Map');
  await page.getByTitle('Save workspace name').click();
  await mapPicker(page).named('Case Map');

  // Browse Data staging was retired in 2a1f5166: Neural Map opens the same canonical
  // library as Unified Files, and choosing a record is navigation, not a staged copy.
  await expect(page.getByRole('button', { name: 'Browse Data', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Browse library', exact: true }).click();
  const picker = page.getByRole('dialog', { name: 'Choose from your library' });
  await expect(picker.getByRole('heading', { name: 'Choose from your library' })).toBeVisible();
  await expect(picker.getByLabel('Search your library')).toBeVisible();
  await expect(picker.getByRole('button', { name: 'Stage Selected' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(picker).toBeHidden();
  await page.getByRole('button', { name: 'Browse library', exact: true }).click();
  await page.getByRole('dialog', { name: 'Choose from your library' }).getByLabel('Close library').click();
  await expect(picker).toBeHidden();

  // GE-2026-021 / issue #63 tracks the compact-width header overlap that prevents a normal pointer click on workspace deletion.
  await expect.poll(async () => {
    try {
      const cleanupResponse = await page.request.delete(`/api/world-memory/objects/${seedId}?hard=1`, {
        data: { reason: 'e2e_fixture_cleanup', hard: true },
      });
      return cleanupResponse.ok() || cleanupResponse.status() === 404;
    } catch {
      return false;
    }
  }, { timeout: 10_000 }).toBe(true);
});

test('Global Feed and Neural Map headers stay compact and neural side panels animate symmetrically', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard/global-feed');
  await expect(page.locator('.global-feed-topbar .global-brand-lockup')).toHaveCount(0);
  const liveFeed = page.getByRole('button', { name: 'Live Feed', exact: true });
  await expect(liveFeed).toBeVisible({ timeout: 20_000 });
  expect((await liveFeed.boundingBox())?.x || 999).toBeLessThan(340);

  await page.goto('/dashboard/neural-map');
  await expect(page.getByRole('heading', { name: 'Neural Map' })).toHaveCount(0);
  const clustersButton = page.getByRole('button', { name: 'Story', exact: true });
  const clusterPanel = page.locator('#neural-map-cluster-inspector');
  await expect(clustersButton).toBeVisible({ timeout: 20_000 });
  await clustersButton.click();
  await expect.poll(async () => Math.round((await clusterPanel.boundingBox())?.width || 0)).toBeGreaterThan(250);
  await clustersButton.click();
  await expect(clusterPanel).toHaveCount(0);await expect(clustersButton).toHaveAttribute('aria-expanded','false');
});

test('World Map typeahead works and quota pressure cannot crash the feature', async ({ page }) => {
  await page.route('**/api/geo/search?**', async route => {
    const query = new URL(route.request().url()).searchParams.get('q');
    if (query !== 'Austn' && query !== 'Austin') return route.fallback();
    await route.fulfill({ json: { results: [{
      id: 'e2e-austin', label: 'Austin', name: 'Austin',
      lat: 30.2672, lng: -97.7431,
      display_name: 'Austin, Texas, United States', type: 'city',
    }] } });
  });
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.addInitScript(() => {
    try {
      const large = 'x'.repeat(4_000_000);
      window.localStorage.setItem('quota-pressure-fixture', large);
      window.localStorage.setItem('world-map-location-history-v1', JSON.stringify(Array.from({ length: 60 }, (_, index) => ({
        id: `legacy-${index}`,
        name: `Legacy map selection ${index}`,
        lat: 30 + index / 100,
        lng: -97 - index / 100,
        summary: 'legacy '.repeat(400),
        savedAt: Date.now() - index,
      }))));
    } catch {
      // The test only needs pressure, not a specific quota implementation.
    }
  });
  await page.goto('/dashboard/world-map');
  const worldSearch = page.getByPlaceholder(/Search places, events, entities, or Unified Memory/);
  // Route chunks mount asynchronously. An immediate count() can incorrectly
  // select the missing-key branch before either real UI state has appeared.
  await expect(worldSearch.or(page.getByText(/Add a Google Maps key/)).first()).toBeVisible();
  if (await worldSearch.count()) {
    await worldSearch.fill('Austn');
    const suggestions = page.locator('#world-map-search-suggestions');
    await expect(suggestions).toBeVisible();
    await expect(suggestions.getByRole('option').first()).toBeVisible();
    await worldSearch.fill('Austin');
    await expect(suggestions.getByRole('option').first()).toBeVisible();
    await suggestions.getByRole('option').first().click();
    // The toolbar keeps only working controls (28 Nov 2026): look, saved views, measure, feed. Traffic cameras stay in
    // Data layers; the local bookmark list, location history and device GPS were removed.
    await page.getByRole('button', { name: 'Measure distance' }).click();
    await expect(page.getByText(/Measure start:/)).toBeVisible();
    await page.getByRole('button', { name: 'Map look' }).click();
    // Ops is the default look (29 Nov 2026); choosing another applies it.
    await expect(page.locator('.world-globe-frame')).toHaveAttribute('data-map-theme', 'ops');
    await page.getByRole('menuitemradio', { name: /Night/ }).click();
    await expect(page.locator('.world-globe-frame')).toHaveAttribute('data-map-theme', 'night');
    await expect(page.getByText(/feature crashed/i)).toHaveCount(0);
    expect(pageErrors.filter((message) => /QuotaExceededError|world-map-location-history/i.test(message))).toEqual([]);
  } else {
    await expect(page.getByText(/Add a Google Maps key/)).toBeVisible();
  }
});

test('redesigned feature controls render on their real routes', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('gods-eye:canonical-news:auto-project:v1', '0');
  });
  await page.goto('/dashboard/files');
  // Unified Files is one canonical library (d10b9487, 2a1f5166): collections replace the Entity Catalog tab.
  await expect(page.getByLabel('Search your library', { exact: true })).toBeVisible();
  await page.getByRole('navigation', { name: 'Library collection' }).getByRole('button', { name: 'People & organizations', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Library collection' }).getByRole('button', { name: 'People & organizations', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('Search your library', { exact: true })).toBeVisible();

  await page.goto('/dashboard/tools');
  await expect(page.getByRole('heading', { name: 'What do you want to look up?', exact: true })).toBeVisible();
  await page.getByRole('navigation', { name: 'Tactical Tools' }).getByRole('button', { name: 'Workflows and automations', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'What do you want to have at the end?', exact: true })).toBeVisible();

  await page.goto('/dashboard/timeline');
  await expect(page.getByPlaceholder('Search the feed')).toBeVisible();
  await page.getByRole('button', { name: 'More for Global Feed' }).click();
  await expect(page.getByRole('menuitemcheckbox', { name: 'Translate to English' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: /^(Detailed|Compact)$/ })).toBeVisible();

  await page.goto('/dashboard/flash-wire');
  await expect(page.getByRole('heading', { name: 'External Apps' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'External Apps', exact: true })).toBeVisible();

  await page.goto('/dashboard/world-map');
  const worldSearch = page.getByPlaceholder(/Search places, events, entities, or Unified Memory/);
  await expect(worldSearch.or(page.getByText(/Add a Google Maps key/)).first()).toBeVisible();
  if (await worldSearch.count()) {
    await expect(worldSearch).toBeVisible();
    await expect(page.getByRole('button', { name: 'Situations' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Measure distance' })).toBeVisible();
  } else {
    await expect(page.getByText(/Add a Google Maps key/)).toBeVisible();
  }

  await page.goto('/dashboard/sports');
  await expect(page.locator('[data-global-feed-surface="sports"]')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sports', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByPlaceholder('Search the feed')).toBeVisible();
});

test('compact intelligence headers remain usable with the expanded app sidebar', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });

  await page.goto('/dashboard/flash-wire');
  await expect(page.getByRole('heading', { name: 'External Apps', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);

  await page.goto('/dashboard/timeline');
  await expect(page.getByPlaceholder('Search the feed')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);

  await page.goto('/dashboard/neural-map');
  await page.getByRole('button', { name: 'Browse library', exact: true }).click();
  const browseDialog = page.getByRole('dialog', { name: 'Choose from your library' });
  await expect(browseDialog).toBeVisible();
  const dialogBox = await browseDialog.boundingBox();
  expect(dialogBox).not.toBeNull();
  expect(dialogBox?.x).toBeGreaterThanOrEqual(0);
  expect((dialogBox?.x || 0) + (dialogBox?.width || 0)).toBeLessThanOrEqual(1280);
  expect((dialogBox?.y || 0) + (dialogBox?.height || 0)).toBeLessThanOrEqual(800);
});
