import assert from 'node:assert/strict';
import fs from 'node:fs';
import { FEATURE_ROUTE_LOADERS } from '../src/platform/featureRuntimeRegistry';
import { VALID_RENDERED_WINDOW_APP_IDS, VALID_MODAL_APP_IDS } from '../src/constants/windowAppIds';
const renderer = fs.readFileSync('src/components/windows/WindowRenderer.tsx', 'utf8');
for (const id of VALID_RENDERED_WINDOW_APP_IDS) {
  assert.equal(typeof FEATURE_ROUTE_LOADERS[id as keyof typeof FEATURE_ROUTE_LOADERS], 'function', `${id} has a registered route owner`);
  assert.match(renderer, new RegExp(`case '${id}':`), `${id} keeps its launch-data adapter`);
}
assert.match(renderer, /getRouteModuleLoader\(routeId\)/, 'all adapters resolve through the canonical route registry');
for (const id of VALID_MODAL_APP_IDS) assert.equal(id in FEATURE_ROUTE_LOADERS, false, `${id} remains modal-owned`);
assert.doesNotMatch(renderer, /import\(['"]\.\.\/\.\.\/pages\//, 'no second list of feature module paths');
assert.match(renderer, /type === 'timeline' \? 'global-feed' : type/);
assert.match(renderer, /case 'timeline': return \{ initialView: 'timeline',selectedEvidence:data\?\.evidenceNavigation\?\.context \}/);
assert.match(renderer, /onRetry=\{\(\) => setAttempt\(value => value \+ 1\)\}/);
assert.match(renderer, /getSharedRouteComponent\(load, attempt > 0\)/, 'retry recreates only the requested loader owner');
console.log('All floating hosts retain their routed module and launch-data adapter.');
