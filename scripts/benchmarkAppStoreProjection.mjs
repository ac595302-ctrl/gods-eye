// Run: node --import tsx scripts/benchmarkAppStoreProjection.mjs
// Synthetic foreground work only; no browser/user database/storage writes.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';
import { transformSync } from 'esbuild';
import { createAppStorePersistedProjection, useAppStore } from '../src/store/useAppStore.ts';
import { createProjectedJSONStorage } from '../src/store/projectedJSONStorage.ts';

const baselineRevision = '5b8285f1e08d3155070d75815db7c04cfa517c97';
const sourcePath = 'src/store/useAppStore.ts';
const root = new URL('../', import.meta.url);
const baselineSource = execFileSync('git', ['show', `${baselineRevision}:${sourcePath}`], { cwd: root, encoding: 'utf8' });
const transformed = transformSync(baselineSource, { loader: 'ts', format: 'cjs', target: 'node18' }).code;
const module = { exports: {} };
// Evaluate the actual historical projector with the same installed dependencies,
// rather than estimating its implementation with a lookalike benchmark.
new Function('require', 'module', 'exports', transformed)(createRequire(new URL(`../${sourcePath}`, import.meta.url)), module, module.exports);
const baselineProject = module.exports.useAppStore.persist.getOptions().partialize;
const current = useAppStore.getState();
const iterations = 1000;
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const results = [];
for (const textChars of [2000, 10000]) {
  const state = {
    ...current,
    storage: Object.fromEntries(Array.from({ length: 10 }, (_, feature) => [
      `fixture-${feature}`,
      Array.from({ length: 20 }, (_, id) => ({ id: String(id), type: 'text', timestamp: 1, content: { text: 'x'.repeat(textChars), tags: ['synthetic', 'benchmark'] } })),
    ])),
  };
  const baselineRuns = [];
  const currentRuns = [];
  const expected = JSON.stringify({ state: baselineProject(state), version: 13 });
  for (let trial = 0; trial < 5; trial++) {
    let start = performance.now();
    for (let index = 0; index < iterations; index++) JSON.stringify({ state: baselineProject({ ...state }), version: 13 });
    baselineRuns.push(performance.now() - start);
    const project = createAppStorePersistedProjection();
    let calls = 0;
    let lastValue;
    const adapter = createProjectedJSONStorage(() => ({
      getItem: () => null,
      removeItem: () => {},
      setItem: (_name, value) => { calls++; lastValue = value; },
    }));
    start = performance.now();
    for (let index = 0; index < iterations; index++) adapter.setItem('fixture', { state: project({ ...state }), version: 13 });
    currentRuns.push(performance.now() - start);
    if (calls !== iterations || lastValue !== expected) throw new Error('Persistence call count or snapshot bytes changed.');
  }
  results.push({ snapshotCharacters: expected.length, baselineMedianMs: +median(baselineRuns).toFixed(2), currentMedianMs: +median(currentRuns).toFixed(2) });
}
console.log(JSON.stringify({ baselineRevision, syntheticOnly: true, iterations, trials: 5, node: process.version, results }, null, 2));
