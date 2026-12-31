import assert from 'node:assert/strict';
import { VALID_LAUNCH_APP_IDS } from '../src/constants/windowAppIds';
import { currentFeatureLabel, currentWindowTitle } from '../src/platform/featureCompatibility';
import { getWindowIcon, SIDEBAR_PRESENTATION_SECTIONS } from '../src/platform/featurePresentationRegistry';

for (const id of VALID_LAUNCH_APP_IDS) {
  assert.notEqual(currentFeatureLabel(id), id, `${id} has a readable current label`);
  assert.notEqual(getWindowIcon(id), getWindowIcon('unknown-host'), `${id} has a specific icon`);
  assert.equal(currentWindowTitle(id, 'Retained custom title | October sources'), 'Retained custom title | October sources');
}
for (const entry of SIDEBAR_PRESENTATION_SECTIONS.flatMap(section => section.items)) {
  const id = entry.path === '/dashboard' ? 'dashboard' : entry.path.replace('/dashboard/', '');
  assert.equal(currentFeatureLabel(id), entry.name);
  assert.equal(getWindowIcon(id), entry.icon, `${id} reuses its actual sidebar icon`);
}
for (const [id, previous, current] of [
  ['reader', 'SECURE READER PROTOCOL', 'Article Reader'],
  ['reader', 'Reader', 'Article Reader'],
  ['gmail-reader', 'GMAIL SECURE READER', 'Gmail Reader'],
  ['settings', 'SYSTEM CONFIGURATION', 'Settings'],
  ['analytics', 'ANALYTICS ENGINE', 'Analytics'],
  ['intel-search', 'INTEL SEARCH', 'Intel Search'],
  ['flash-wire', 'FlashWire', 'External Apps'],
  ['dossier', 'DOSSIER BUILDER', 'Report Studio'],
  ['database', 'UNIFIED MEMORY', 'Unified Memory · Entity Catalog'],
  ['terminal', 'LEGACY TERMINAL', 'Global Feed · Stock Desk'],
]) assert.equal(currentWindowTitle(id, previous), current);

console.log('Every launchable host has current labels, sidebar-aligned icons and preserved custom titles.');
