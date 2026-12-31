#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { FEATURE_MANIFEST, FEATURE_MANIFEST_VERSION } from '../src/platform/featureManifest.ts';

const root = process.cwd();
const generatedDir = path.join(root, 'generated');
const docsDir = path.join(root, 'docs');
const unverifiedTestEvidence = {
  status: 'unverified',
  reason: 'No explicit verification evidence is recorded by the catalog generator.',
};

const status = {
  schemaVersion: 1,
  manifestVersion: FEATURE_MANIFEST_VERSION,
  generatedFrom: 'src/platform/featureManifest.ts',
  features: FEATURE_MANIFEST.map((feature) => ({
    id: feature.id,
    label: feature.publicLabel,
    host: feature.host,
    status: feature.status,
    publicReleaseAllowed: feature.publicReleaseAllowed,
    enabledByDefault: feature.enabledByDefault,
    modelLaunchable: feature.modelLaunchable,
    memoryPolicy: feature.memoryPolicyId,
    hostBindings: feature.hostBindings,
    // Keep the legacy boolean shape for consumers; only explicit evidence may set a claim true.
    tests: { unit: false, e2e: false, performance: false },
    testEvidence: {
      unit: { ...unverifiedTestEvidence },
      e2e: { ...unverifiedTestEvidence },
      performance: { ...unverifiedTestEvidence },
    },
    knownLimitations: feature.knownLimitations,
  })),
};

const lines = [
  '# Feature Status',
  '',
  '> Generated from `src/platform/featureManifest.ts`. Do not edit by hand.',
  '',
  '| Feature | Host | Status | Public release | Default |',
  '| --- | --- | --- | --- | --- |',
  ...status.features.map((feature) => (
    `| ${feature.label} (\`${feature.id}\`) | ${feature.host} | ${feature.status} | ${feature.publicReleaseAllowed ? 'yes' : 'no'} | ${feature.enabledByDefault ? 'enabled' : 'disabled'} |`
  )),
  '',
  'Test booleans remain false until explicit evidence is recorded; this artifact reports unverified test evidence and does not infer success from file presence.',
  '',
  'Planned, disabled, and non-public features are not operational public-release claims.',
  '',
];

fs.mkdirSync(generatedDir, { recursive: true });
fs.mkdirSync(docsDir, { recursive: true });
fs.writeFileSync(path.join(generatedDir, 'feature-status.json'), `${JSON.stringify(status, null, 2)}\n`);
fs.writeFileSync(path.join(docsDir, 'FEATURE_STATUS.md'), `${lines.join('\n')}\n`);

console.log(`Generated ${status.features.length} feature status records.`);
