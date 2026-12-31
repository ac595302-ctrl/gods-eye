import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  FEATURE_MANIFEST,
  type FeatureManifestEntry,
  validateFeatureManifestEntries,
} from '../src/platform/featureManifest';

const entry = (id: string): FeatureManifestEntry => {
  const found = FEATURE_MANIFEST.find((feature) => feature.id === id);
  assert.ok(found, `expected manifest entry ${id}`);
  return found;
};

const copy = (feature: FeatureManifestEntry, changes: Partial<FeatureManifestEntry>): FeatureManifestEntry => ({
  ...feature,
  ...changes,
  hostBindings: (changes.hostBindings || feature.hostBindings).map((binding) => ({ ...binding })),
  graphContract: { ...feature.graphContract },
  requiredCapabilityIds: [...feature.requiredCapabilityIds],
  producedArtifactKinds: [...feature.producedArtifactKinds],
  consumedArtifactKinds: [...feature.consumedArtifactKinds],
  knownLimitations: [...feature.knownLimitations],
});

const issueCodes = (feature: FeatureManifestEntry): string[] => (
  validateFeatureManifestEntries([feature]).map((issue) => issue.code)
);

assert.deepEqual(validateFeatureManifestEntries(FEATURE_MANIFEST), []);
assert.equal(issueCodes(entry('automation')).includes('primary_host_without_binding'), false);
assert.equal(issueCodes(entry('unified-memory')).includes('primary_host_without_binding'), false);

const routeFeature = entry('neural-map');
assert.deepEqual(validateFeatureManifestEntries([copy(routeFeature, {
  hostBindings: [...routeFeature.hostBindings, { host: 'window', hostId: 'legacy-neural-map' }],
})]), []);
assert.ok(issueCodes(copy(routeFeature, {
  routePath: '/dashboard/neural-map-renamed',
})).includes('route_binding_path_mismatch'));
assert.ok(issueCodes(copy(routeFeature, {
  hostBindings: routeFeature.hostBindings.filter((binding) => binding.host !== 'route'),
})).includes('route_path_without_binding'));
assert.ok(issueCodes(copy(routeFeature, {
  hostBindings: routeFeature.hostBindings.map((binding) => binding.host === 'window'
    ? { ...binding, hostId: 'wrong-window-id' }
    : binding),
})).includes('window_binding_id_mismatch'));

const modalFeature = entry('reader');
assert.ok(issueCodes(copy(modalFeature, { modalType: 'wrong-modal-type' })).includes('modal_binding_id_mismatch'));
assert.ok(issueCodes(copy(modalFeature, {
  hostBindings: modalFeature.hostBindings.map((binding) => ({ ...binding, host: 'window' as const })),
})).includes('primary_host_without_binding'));

const automationFeature = entry('automation');
assert.ok(issueCodes(copy(automationFeature, {
  hostBindings: automationFeature.hostBindings.map((binding) => binding.parentFeatureId
    ? { ...binding, parentFeatureId: 'missing-feature' }
    : binding),
})).includes('unknown_parent_feature'));
assert.ok(issueCodes(copy(automationFeature, {
  hostBindings: automationFeature.hostBindings.map((binding) => binding.host === 'embedded'
    ? { ...binding, parentFeatureId: 'automation' }
    : binding),
})).includes('self_parent_feature'));
assert.ok(issueCodes(copy(automationFeature, {
  hostBindings: automationFeature.hostBindings.map((binding) => binding.host === 'background'
    ? { ...binding, hostId: ' ' }
    : binding),
})).includes('empty_host_binding_id'));

assert.ok(issueCodes(copy(entry('session-creator'), { host: 'route' })).includes('planned_status_host_mismatch'));
assert.ok(issueCodes(copy(entry('pipeline-builder'), { host: 'planned' })).includes('planned_host_status_mismatch'));
assert.ok(issueCodes(copy(entry('terminal'), { modelLaunchable: true })).includes('disabled_feature_exposed'));
assert.ok(issueCodes(copy(routeFeature, {
  hostBindings: routeFeature.hostBindings.map((binding) => binding.host === 'window'
    ? { ...binding, routePath: '/dashboard/neural-map' }
    : binding),
})).includes('non_route_binding_has_path'));

const statusPath = path.resolve('generated/feature-status.json');
const status = JSON.parse(fs.readFileSync(statusPath, 'utf8'));
assert.equal(status.features.length, FEATURE_MANIFEST.length);
for (const feature of status.features) {
  assert.deepEqual(feature.tests, { unit: false, e2e: false, performance: false });
  for (const kind of ['unit', 'e2e', 'performance']) {
    assert.equal(feature.testEvidence[kind].status, 'unverified');
  }
}
assert.equal(status.features.find((feature: { id: string }) => feature.id === 'command-center').tests.unit, false);

console.log('Feature manifest semantic/status truth tests passed.');
