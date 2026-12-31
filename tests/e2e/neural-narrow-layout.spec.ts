import { test, expect, type Page } from '@playwright/test';
import { showWorkspaceView, openBuild } from './helpers/neuralMapBar';
// Neural Map at the widths testers used (F-320): nothing in the toolbar is cut off, the legend and the map's view
// buttons do not overlap, the Build island leaves the map usable, and its collapse control stays on screen.
// Real fixture server; no model call.
type Box = { left: number; right: number; top: number; bottom: number; text: string };
const clipped = (page: Page) => page.evaluate(() => {
  const header = document.querySelector('.neural-map-header'); if (!header) return ['no header'];
  const edge = header.getBoundingClientRect().right;
  return [...header.querySelectorAll<HTMLElement>('button,select,input,[role="status"]')].filter((element) => {
    const box = element.getBoundingClientRect(); return box.width > 0 && box.right > edge + 1;
  }).map((element) => (element.getAttribute('aria-label') || element.textContent || element.tagName).trim().slice(0, 40));
});
const boxes = (page: Page, selector: string) => page.locator(selector).evaluateAll((elements) => elements.filter((element) => (element as HTMLElement).offsetParent).map((element) => { const r = element.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, text: (element.textContent || '').trim().slice(0, 30) }; })) as Promise<Box[]>;
const overlaps = (a: Box[], b: Box[]) => a.flatMap((x) => b.filter((y) => x.left < y.right - 1 && y.left < x.right - 1 && x.top < y.bottom - 1 && y.top < x.bottom - 1).map((y) => `${x.text} × ${y.text}`));

for (const size of [{ width: 1440, height: 813 }, { width: 1000, height: 700 }, { width: 760, height: 700 }]) {
  test(`Neural Map toolbar, legend and Build fit at ${size.width}×${size.height}`, async ({ page }, info) => {
    test.setTimeout(90_000); await page.setViewportSize(size);
    await page.goto('/dashboard/neural-map');
    await expect(page.getByLabel('Active Neural Map workspace')).toBeVisible({ timeout: 30_000 });
    await page.screenshot({ path: info.outputPath(`neural-${size.width}-idle.png`) });
    expect(await clipped(page), 'toolbar controls cut off at the right edge').toEqual([]);
    const legend = await boxes(page, '.neural-type-legend'), views = await boxes(page, '.neural-bar button, .neural-build-arrangements button');
    expect(overlaps(legend, views), 'legend overlaps the map view buttons').toEqual([]);
    // Build open: the island must leave a usable map and keep its collapse control on screen.
    const island = page.getByRole('region', { name: 'Build', exact: true });
    await page.waitForTimeout(1500);
    if (!(await island.isVisible().catch(() => false))) await page.locator('.neural-map-header').getByRole('button', { name: 'Build', exact: true }).click();
    await expect(island).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Unified Memory is ready to load.')).toBeVisible();
    expect(await page.locator('.neural-type-legend').count(), 'no legend or mouse help on an empty map').toBe(0);
    await page.screenshot({ path: info.outputPath(`neural-${size.width}-build.png`) });
    const stage = await page.locator('[data-neural-workspace]').first().boundingBox(), islandBox = await island.boundingBox();
    const mapHeight = stage && islandBox ? Math.max(0, islandBox.y - stage.y) : 0, hidden = await island.evaluate((element) => element.scrollHeight - element.clientHeight);
    info.annotations.push({ type: 'measure', description: JSON.stringify({ size, mapHeight, stageHeight: stage?.height, islandHeight: islandBox?.height, hidden }) });
    console.log('neural-narrow ' + JSON.stringify({ size, mapHeight, stageHeight: stage?.height, islandHeight: islandBox?.height, hidden }));
    expect(hidden, 'the open Build island hides none of its controls below a scroll').toBeLessThanOrEqual(1);
    // The open island takes at most 54 percent of the stage (270 px on a short one) and always leaves 180 px of it.
    expect(mapHeight, 'map height left above the Build island').toBeGreaterThanOrEqual(Math.min(160, (stage?.height || 0) * 0.45));
    const controls = await island.locator('button').evaluateAll((elements) => elements.filter((element) => (element as HTMLElement).offsetParent).map((element) => { const r = element.getBoundingClientRect(); return { label: element.getAttribute('aria-label') || element.textContent?.trim() || '', inside: r.left >= 0 && r.right <= window.innerWidth + 1 && r.top >= 0 && r.bottom <= window.innerHeight + 1 }; }));
    expect(controls.filter((control) => !control.inside).map((control) => control.label), 'Build controls off screen').toEqual([]);
  });
}

// A loaded map: the legend stays clear of the map's view buttons and of the toolbar with Story and Analysis open, and
// the Data flows view leaves no empty box behind when the map comes back. Synthetic records on the fixture server.
for (const size of [{ width: 1440, height: 813 }, { width: 1000, height: 700 }]) {
  test(`a loaded Neural Map keeps the legend clear with Story and Analysis open at ${size.width}×${size.height}`, async ({ page }, info) => {
    test.setTimeout(120_000); await page.setViewportSize(size);
    const errors: string[] = []; page.on('pageerror', (error) => errors.push(error.message));
    const ids: string[] = [];
    for (const [index, subtype] of ['person', 'organization', 'event', 'place', 'person', 'organization'].entries()) {
      const response = await page.request.post('/api/world-memory/objects', { data: { kind: 'entity', subtype, displayLabel: `Layout ${subtype} ${index}`, sensitivity: 'internal' } });
      ids.push((await response.json()).object.id);
    }
    for (let index = 1; index < ids.length; index++) await page.request.post('/api/world-memory/relations', { data: { sourceObjectId: ids[0], targetObjectId: ids[index], relationType: 'mentions', confidence: 0.8, epistemicStatus: 'asserted' } });
    await page.goto('/dashboard/neural-map');
    const island = page.getByRole('region', { name: 'Build', exact: true });
    await page.getByRole('button', { name: /Load up to [0-9,]+ nodes/i }).click();
    await expect(page.locator('.neural-header-stats').getByText('Nodes', { exact: true }).locator('..')).toHaveText(/Nodes[1-9][0-9,]*/, { timeout: 30_000 });
    if (await island.getByRole('button', { name: 'Collapse Build' }).isVisible().catch(() => false)) await island.getByRole('button', { name: 'Collapse Build' }).click();
    await expect(page.locator('.neural-type-legend')).toBeVisible({ timeout: 15_000 });
    const views = () => boxes(page, '.neural-bar button, .neural-build-arrangements button');
    expect(overlaps(await boxes(page, '.neural-type-legend'), await views()), 'legend overlaps the map view buttons').toEqual([]);
    await page.screenshot({ path: info.outputPath(`neural-${size.width}-loaded.png`) });
    for (const name of ['Story', 'Analysis']) await page.locator('.neural-map-header').getByRole('button', { name, exact: true }).click();
    await page.waitForTimeout(800);
    // The map keeps its width: on a narrow window the panel opened first (Story) closes for the one opened last.
    const mapWidth = (await page.locator('[data-neural-workspace]').first().boundingBox())?.width || 0;
    expect(mapWidth, 'map width with Story and Analysis requested').toBeGreaterThanOrEqual(300);
    await expect(page.locator('.neural-map-header').getByRole('button', { name: 'Analysis', exact: true })).toHaveAttribute('aria-expanded', 'true');
    if (size.width < 1200) await expect(page.locator('.neural-map-header').getByRole('button', { name: 'Story', exact: true })).toHaveAttribute('aria-expanded', 'false');
    const pane = await page.locator('.neural-research-pane').boundingBox();
    expect(pane && pane.x + pane.width <= size.width + 1, 'the Analysis pane stays inside the window').toBe(true);
    expect(await clipped(page), 'toolbar controls cut off with Story and Analysis open').toEqual([]);
    const legend = await boxes(page, '.neural-type-legend');
    expect(overlaps(legend, await boxes(page, '.neural-map-header')), 'legend overlaps the toolbar').toEqual([]);
    expect(overlaps(legend, await views()), 'legend overlaps the map view buttons with panels open').toEqual([]);
    await page.screenshot({ path: info.outputPath(`neural-${size.width}-story-analysis.png`) });
    for (const name of ['Story', 'Analysis']) { const button = page.locator('.neural-map-header').getByRole('button', { name, exact: true }); if ((await button.getAttribute('aria-pressed')) === 'true' || (await button.getAttribute('aria-expanded')) === 'true') await button.click(); }
    await showWorkspaceView(page, 'flows');
    // Records exist, so the view never says that nothing is retained.
    await expect(page.getByTestId('neural-data-flows').or(page.getByText(/Unified Memory holds [0-9,]+ records?/))).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/^Nothing is retained yet/)).toHaveCount(0);
    await page.screenshot({ path: info.outputPath(`neural-${size.width}-flows.png`) });
    await page.getByRole('button', { name: 'Back to map', exact: true }).click(); await page.waitForTimeout(800);
    await expect(page.getByTestId('neural-data-flows')).toHaveCount(0);
    await page.screenshot({ path: info.outputPath(`neural-${size.width}-back-to-map.png`) });
    expect(errors).toEqual([]);
  });
}

// A built construct at a narrow width: its title wraps beside the Save controls and never runs behind them.
for (const size of [{ width: 1000, height: 700 }, { width: 760, height: 700 }]) test(`the construct title and Save controls share the Build header at ${size.width}×${size.height}`, async ({ page }, info) => {
  test.setTimeout(120_000); await page.setViewportSize(size);
  await page.goto('/dashboard/neural-map');
  const build = page.getByRole('region', { name: 'Build', exact: true });
  await expect(build.getByLabel('What should the nodes build?')).toBeVisible({ timeout: 30_000 });await openBuild(page);
  await build.getByRole('button', { name: /Examples & saved constructs/ }).click(); await build.getByRole('button', { name: /Rubber duck/ }).click();
  await expect(page.getByTestId('node-engine').getByTestId('node-count')).toContainText('nodes', { timeout: 30_000 });
  await expect(build.locator('.node-build-save')).toBeVisible();
  const title = await boxes(page, '.node-studio > header > p'), save = await boxes(page, '.node-build-save > *');
  expect(overlaps(title, save), 'title runs behind the Save controls').toEqual([]);
  const header = await build.locator(':scope > header').evaluate((element) => { const edge = element.getBoundingClientRect(); return [...element.querySelectorAll<HTMLElement>('*')].filter((child) => { const box = child.getBoundingClientRect(); return box.width > 0 && (box.right > edge.right + 1 || box.left < edge.left - 1); }).length; });
  expect(header, 'header items outside the island').toBe(0);
  await page.waitForTimeout(1500);
  // At 1000×700 everything fits. At 760×700 a scene's last row can sit under the island's edge, which then fades.
  const constructHidden = await build.evaluate((element) => element.scrollHeight - element.clientHeight);
  console.log('construct-hidden ' + JSON.stringify({ size, constructHidden }));
  if (size.width >= 1000) expect(constructHidden, 'island rows under a scroll with a construct').toBeLessThanOrEqual(1);
  else if (constructHidden > 1) await expect(build).toHaveAttribute('data-more-below', '');
  await page.screenshot({ path: info.outputPath(`neural-${size.width}-construct-header.png`) });
  await build.getByRole('button', { name: 'Collapse Build' }).click();
  await page.waitForTimeout(1200);
  await page.screenshot({ path: info.outputPath(`neural-${size.width}-construct-collapsed.png`) });
});
