#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FEATURE_MANIFEST,
  MODAL_FEATURE_ENTRIES,
  ROUTED_FEATURE_ENTRIES,
  WINDOW_FEATURE_ENTRIES,
} from '../src/platform/featureManifest.ts';
import { FEATURE_ROUTE_HOST_IDS } from '../src/platform/featureRuntimeRegistry.ts';
import { SIDEBAR_PRESENTATION_SECTIONS } from '../src/platform/featurePresentationRegistry.tsx';
import { VALID_WINDOW_APP_IDS } from '../src/constants/windowAppIds.ts';
import { FEATURE_SOURCE_OWNERS } from '../src/platform/featureSourceOwners.ts';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(scriptDir, '..');

const read = (relativePath) => fs.readFileSync(path.join(root, relativePath), 'utf8');
const uniqueSorted = (values) => [...new Set(values)].sort();

function stringMatches(source, expression) {
  return uniqueSorted([...source.matchAll(expression)].map((match) => match[1]).filter(Boolean));
}

function duplicateValues(values) {
  const seen = new Set();
  const duplicates = new Set();
  for (const value of values) {
    if (seen.has(value)) duplicates.add(value);
    seen.add(value);
  }
  return [...duplicates].sort();
}

export function buildFeatureRegistrationAudit() {
  const rendererSource = read('src/components/windows/WindowRenderer.tsx');
  const modalSource = read('src/components/modals/GlobalModals.tsx');
  const rendererIds = stringMatches(rendererSource, /case\s+['"]([^'"]+)['"]\s*:/g);
  const modalIds = stringMatches(modalSource, /type\s*===\s*['"]([^'"]+)['"]/g);
  const validWindowIds = uniqueSorted([...VALID_WINDOW_APP_IDS]);
  const routeIds = uniqueSorted(FEATURE_ROUTE_HOST_IDS);
  const manifestWindowIds = uniqueSorted(WINDOW_FEATURE_ENTRIES.flatMap((entry) => entry.hostBindings.filter(binding => binding.host === 'window').map(binding => binding.hostId)));
  const manifestModalIds = uniqueSorted(MODAL_FEATURE_ENTRIES.map((entry) => entry.modalType).filter(Boolean));
  const manifestRouteIds = uniqueSorted(ROUTED_FEATURE_ENTRIES.flatMap((entry) => entry.hostBindings.filter(binding => binding.host === 'route').map(binding => binding.hostId)));
  const manifestHostIds = new Set([...manifestWindowIds, ...manifestModalIds, ...manifestRouteIds]);
  const actualHostIds = uniqueSorted([...rendererIds, ...modalIds, ...routeIds, ...validWindowIds]);

  const appsDir = path.join(root, 'src/features');
  const appDirectories = fs.readdirSync(appsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

  const manifestRoutes = ROUTED_FEATURE_ENTRIES.map((entry) => entry.routePath).filter(Boolean);
  const sidebarItems = SIDEBAR_PRESENTATION_SECTIONS.flatMap((section) => section.items);
  const sidebarMissing = sidebarItems
    .filter((item) => {
      const entry = FEATURE_MANIFEST.find((feature) => feature.id === item.featureId);
      return !entry?.routePath || entry.routePath !== item.path || !manifestRoutes.includes(item.path);
    })
    .map((item) => item.featureId);

  return {
    manifestMissing: actualHostIds.filter((id) => !manifestHostIds.has(id)),
    rendererMissing: validWindowIds.filter((id) => !rendererIds.includes(id)),
    preloaderMissing: manifestRouteIds.filter((id) => !routeIds.includes(id)),
    sidebarMissing: uniqueSorted(sidebarMissing),
    orphanModules: appDirectories.filter(id => !FEATURE_SOURCE_OWNERS[id] || FEATURE_SOURCE_OWNERS[id].featureIds.some(owner => !FEATURE_MANIFEST.some(feature => feature.id === owner))),
    duplicateRoutes: duplicateValues(manifestRoutes),
    modalOnlyFeatures: MODAL_FEATURE_ENTRIES.map((entry) => entry.id).sort(),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(buildFeatureRegistrationAudit(), null, 2));
}
