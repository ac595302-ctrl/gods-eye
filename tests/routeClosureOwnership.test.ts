import assert from 'node:assert/strict';
import fs from 'node:fs';

const budget = fs.readFileSync('scripts/routeClosureBudget.mjs', 'utf8');
const files = fs.readFileSync('src/features/unified-files/ui/index.tsx', 'utf8');
const toolsStore = fs.readFileSync('src/store/useHarnessStore.ts', 'utf8');
const renderer = fs.readFileSync('src/components/windows/WindowRenderer.tsx', 'utf8');
const commandCenter = fs.readFileSync('src/features/command-center/ui/CommandCenter.tsx', 'utf8');

for (const routeId of ['files', 'command-center', 'tactical-tools', 'sports']) {
  assert.match(budget, new RegExp(`id: '${routeId}'`), `closure budget must include ${routeId}`);
}
assert.match(budget, /maxKiB:/, 'each measured closure is bounded, not merely printed');
assert.match(budget, /forbidden static owners/);
assert.match(budget, /src\/features\/unified-files\/ui\/index\.tsx/);
// One screen for workflows and automations took the place of the two former creators (22 Dec 2026).
assert.match(budget, /src\/features\/automation\/ui\/Flows\.tsx/);

assert.match(files, /CanonicalRecordDetails/);
assert.doesNotMatch(files, /^import EntityCatalog/m);
assert.doesNotMatch(toolsStore, /from '@xyflow\/react'/, 'the landing-store boundary must not pull the graph runtime');
assert.doesNotMatch(toolsStore, /onNodesChange|onEdgesChange/, 'unused legacy graph mutators must not keep a second owner alive');
assert.match(renderer, /getRouteModuleLoader\(routeId\)/);
assert.match(renderer, /getSharedRouteComponent\(load, attempt > 0\)/);
assert.doesNotMatch(renderer, /createWindowHosts/, 'One window must not pre-create every feature lazy owner.');
assert.match(fs.readFileSync('src/platform/featureRuntimeRegistry.ts', 'utf8'), /sports: \(\) => import\('\.\.\/features\/global-feed\/ui\/sports\/compat'\)/);
assert.doesNotMatch(renderer, /import\('\.\.\/\.\.\/pages\/apps\/sports'\)/);
assert.match(commandCenter, /= lazy\(\(\) => import\('\.\.\/widgets\/WidgetBoard'\)/);
assert.doesNotMatch(commandCenter, /TacticalWorldMap|TacticalNeuralMap|LiquidGraph|from ['"]recharts['"]/, 'Command Center must not eagerly mount chart/map applications as fake widgets');

console.log('Route closure ownership contracts passed.');
