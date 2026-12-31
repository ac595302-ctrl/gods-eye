import assert from 'node:assert/strict';
import fs from 'node:fs';

const assetView = fs.readFileSync('src/features/stock-desk/ui/components/AssetView.tsx', 'utf8');
const neuralMap = fs.readFileSync('src/features/neural-map/ui/index.tsx', 'utf8');

const orderFlowMemo = assetView.indexOf('const orderFlow = useMemo(');
// The first loading early return (since 7 Dec it also waits for the new symbol's quote).
const loadingExit = assetView.search(/if \(loading\b/);
assert.ok(orderFlowMemo >= 0 && loadingExit >= 0 && orderFlowMemo < loadingExit,
  'AssetView hooks must remain above data-dependent early returns');
assert.match(assetView, /if \(!orderFlow\) return null/);

assert.doesNotMatch(
  neuralMap,
  /activeWorkspace\?\.isIsolated && isolatedSourceIds\.length === 0 && !String\(options\.query/,
  'An empty isolated workspace must be allowed to perform its first explicit graph load',
);
assert.match(neuralMap, /setHasLoadedWorldMemory\(false\)/);
assert.match(neuralMap, /getWorldMemoryGraphV2\(\{/);
assert.match(neuralMap, /setWorldMemoryError\(''\)/);

console.log('Runtime regression contract tests passed.');
