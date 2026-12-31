import assert from 'node:assert/strict';
import {
  FEATURE_MANIFEST,
  MODAL_FEATURE_ENTRIES,
  MODEL_LAUNCHABLE_FEATURE_ENTRIES,
  WINDOW_FEATURE_ENTRIES,
  getFeatureByHostId,
  validateFeatureManifestEntries,
} from '../src/platform/featureManifest';
import { MODEL_LAUNCH_TARGETS } from '../src/platform/featurePresentationRegistry';
import {
  VALID_MODAL_APP_IDS,
  VALID_WINDOW_APP_IDS,
  isValidLaunchableAppId,
  isValidWindowAppId,
} from '../src/constants/windowAppIds';

assert.deepEqual(validateFeatureManifestEntries(FEATURE_MANIFEST), []);
assert.ok(FEATURE_MANIFEST.length >= 30, 'manifest should cover shipped, embedded, service, and planned surfaces');

for (const feature of FEATURE_MANIFEST.filter((entry) => entry.status === 'planned')) {
  assert.equal(feature.enabledByDefault, false);
  assert.equal(feature.publicReleaseAllowed, false);
  assert.equal(feature.modelLaunchable, false);
}

assert.deepEqual(
  [...VALID_WINDOW_APP_IDS].sort(),
  WINDOW_FEATURE_ENTRIES.flatMap((entry) => entry.hostBindings.filter(binding => binding.host === 'window').map(binding => binding.hostId)).sort(),
);
assert.deepEqual(
  [...VALID_MODAL_APP_IDS].sort(),
  MODAL_FEATURE_ENTRIES.map((entry) => entry.modalType).filter(Boolean).sort(),
);

assert.equal(isValidWindowAppId('reader'), false, 'modal-only reader must not be treated as a WindowRenderer app');
assert.equal(isValidLaunchableAppId('reader'), true);
assert.equal(isValidLaunchableAppId('gmail-reader'), true, 'mail reader host must pass launch validation');
assert.equal(getFeatureByHostId('gmail-reader', 'modal')?.id, 'mail-reader');

const presentedLaunchIds = new Set(MODEL_LAUNCH_TARGETS.map((target) => target.featureId));
for (const feature of MODEL_LAUNCHABLE_FEATURE_ENTRIES) {
  assert.ok(presentedLaunchIds.has(feature.id), `missing launch presentation for ${feature.id}`);
}
for (const target of MODEL_LAUNCH_TARGETS) {
  assert.ok(
    getFeatureByHostId(target.id)?.id === target.featureId,
    `launch target ${target.id} does not match manifest feature ${target.featureId}`,
  );
}

console.log('Feature manifest tests passed.');
