#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const suites = [
  'tests/releaseValidationReferences.test.ts',
  'tests/unifiedIntelligenceMigrationDrill.test.ts',
  'tests/unifiedIntelligenceReleaseAudit.test.ts',
  'tests/canonicalNewsSpine.test.ts',
  'tests/canonicalNewsFeedFanIn.test.ts',
  'tests/canonicalNewsReviewedProjection.test.ts',
  'tests/provisionalNewsKnowledge.test.ts',
  'tests/newsMemoryCompatibilityRetirement.test.ts',
  'tests/worldMemoryBoundary.test.ts',
  'tests/worldMemoryServerAuthority.test.ts',
  'tests/worldMemoryReadPolicyEnforcement.test.ts',
  'tests/worldMemoryConfidence.test.ts',
  'tests/worldMemoryGraphV2.test.ts',
  'tests/worldMemoryMigrations.test.ts',
  'tests/neuralRendererLifecycle.test.ts',
  // The legacy Gemini report generator was retired. Exercise the current
  // Neural Map selection, evidence checks and Report Studio handoff instead.
  'tests/graphTransferAdapter.test.ts',
  'tests/graphTransferEvidenceAdmission.test.ts',
  'tests/reportStudioContracts.test.ts',
  'tests/neuralClusterQuality.test.ts',
  'tests/globalFeedSportsSurface.test.ts',
  'tests/externalAppsWireLayout.test.ts',
];

for (const suite of suites) {
  const fullPath = path.join(root, suite);
  if (!fs.existsSync(fullPath)) {
    console.error(`[release:acceptance] Required suite is missing: ${suite}`);
    process.exit(1);
  }
}

for (const suite of suites) {
  console.log(`\n[release:acceptance] ${suite}`);
  const result = spawnSync(process.execPath, ['--import', 'tsx', suite], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, GODS_EYE_RELEASE_ACCEPTANCE: '1' },
  });
  if (result.status !== 0) {
    console.error(`[release:acceptance] FAILED: ${suite}`);
    process.exit(result.status || 1);
  }
}

console.log(`\n[release:acceptance] All ${suites.length} release-critical suites passed.`);
