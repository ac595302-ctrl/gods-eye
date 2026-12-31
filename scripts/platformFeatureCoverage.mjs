// Readiness contracts for a fresh, credential-free preview profile. The World
// Map key prompt is a supported blocked state and is reported as such.
export const featureMarkers = {
  dashboard: '.command-widget-grid:not([data-held])',
  'neural-map': '.neural-map-shell [data-testid="neural-renderer-status"]',
  'world-map': '.world-map-root, button:has-text("Add Maps key")',
  'global-feed': '#global-feed-content .global-feed-header',
  alerts: '.alerts-top-state, .alerts-scroll',
  'intel-search': '[data-feature-id="intel-search"] .intel-search-toolbar',
  lens: '.lens-page .lens-drop',
  predictions: '.predictions-top',
  analytics: '.analytics-workbench-header',
  'report-studio': '.studio-header',
  files: '[data-testid="canonical-library"]',
  notepad: '.notepad-new',
  echo: '.echo-top',
  'recycle-bin': '.recycle-bin-empty:not([role="status"]), .recycle-bin-list',
  'flash-wire': '[aria-label="External Apps sections"]',
  tools: '.tools-shell',
};
export const featurePath = name => name === 'dashboard' ? '/dashboard' : `/dashboard/${name}`;
export function sidebarCoverage(ids) {
  const expected = Object.keys(featureMarkers).map(name => `sidebar-nav-${name}`);
  return { missing: expected.filter(id => !ids.includes(id)), unexpected: ids.filter(id => !expected.includes(id)), duplicates: ids.filter((id, index) => ids.indexOf(id) !== index) };
}
export async function waitForFeature(page, name, origin) {
  const marker = featureMarkers[name];
  if (!marker) throw Error(`No readiness contract for ${name}`);
  await page.waitForURL(origin + featurePath(name));
  await page.locator(`[data-testid="sidebar-nav-${name}"][aria-current="page"]`).waitFor({ timeout: 20_000 });
  await page.locator(marker).first().waitFor({ timeout: 45_000 });
  // Reject the generic route failure/loading states even if a retained view is present.
  const failed = page.getByText('This feature couldn’t load', { exact: true });
  const opening = page.getByText('Opening…', { exact: true });
  if (await failed.isVisible()) throw Error('Route error boundary is visible');
  if (await opening.isVisible()) throw Error('Route loader is still visible');
  return name === 'world-map' && await page.getByRole('button', { name: 'Add Maps key' }).isVisible() ? 'blocked: maps key required' : 'ready';
}
