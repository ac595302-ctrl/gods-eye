#!/usr/bin/env node
import {
  FEATURE_MANIFEST,
  MODEL_LAUNCHABLE_FEATURE_ENTRIES,
  validateFeatureManifestEntries,
} from '../src/platform/featureManifest.ts';
import { MODEL_LAUNCH_TARGETS } from '../src/platform/featurePresentationRegistry.tsx';
import { buildFeatureRegistrationAudit } from './auditFeatureRegistration.mjs';

const issues = validateFeatureManifestEntries(FEATURE_MANIFEST);
const audit = buildFeatureRegistrationAudit();
const launchTargetIds = new Set(MODEL_LAUNCH_TARGETS.map((target) => target.featureId));

for (const feature of MODEL_LAUNCHABLE_FEATURE_ENTRIES) {
  if (!launchTargetIds.has(feature.id)) {
    issues.push({ code: 'missing_model_launch_target', featureId: feature.id, detail: 'No presentation/runtime launch target exists.' });
  }
}

for (const target of MODEL_LAUNCH_TARGETS) {
  const feature = MODEL_LAUNCHABLE_FEATURE_ENTRIES.find((entry) => entry.id === target.featureId);
  if (!feature) {
    issues.push({ code: 'unsupported_model_launch_target', featureId: target.featureId, detail: target.id });
    continue;
  }
  if (!feature.hostBindings.some((binding) => binding.hostId === target.id)) {
    issues.push({ code: 'model_launch_host_mismatch', featureId: target.featureId, detail: target.id });
  }
}

for (const [key, values] of Object.entries({
  manifestMissing: audit.manifestMissing,
  rendererMissing: audit.rendererMissing,
  preloaderMissing: audit.preloaderMissing,
  sidebarMissing: audit.sidebarMissing,
  orphanModules: audit.orphanModules,
  duplicateRoutes: audit.duplicateRoutes,
})) {
  for (const value of values) {
    issues.push({ code: key, detail: value });
  }
}

if (issues.length) {
  console.error(JSON.stringify({ ok: false, issues, audit }, null, 2));
  process.exit(1);
}

console.log(JSON.stringify({ ok: true, featureCount: FEATURE_MANIFEST.length, audit }, null, 2));
