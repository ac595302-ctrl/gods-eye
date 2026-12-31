// Run: node --import tsx scripts/benchmarkDeferredPersistence.mjs
// No real browser storage, DB, or disk writes; identical compaction in both arms.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { transformSync } from 'esbuild';
import { createProjectedJSONStorage } from '../src/store/projectedJSONStorage.ts';
import { createDebouncedQuotaSafeStorage } from '../src/store/safeStorage.ts';

const baseline = 'ad31b67b';
const require = createRequire(import.meta.url);
function historicalModule(path) {
  const source = execFileSync('git', ['show', `${baseline}:${path}`], { encoding: 'utf8' });
  const { code } = transformSync(source, { loader: 'ts', format: 'cjs', target: 'node18' });
  const module = { exports: {} };
  new Function('module', 'exports', 'require', code)(module, module.exports, require);
  return module.exports;
}
const historicalAdapter = historicalModule('src/store/projectedJSONStorage.ts').createProjectedJSONStorage;
const historicalStorage = historicalModule('src/store/safeStorage.ts').createDebouncedQuotaSafeStorage;

function measure(adapterFactory, storageFactory, snapshot) {
  const data = new Map();
  let writes = 0;
  const browser = new EventTarget();
  browser.localStorage = { getItem: key => data.get(key) ?? null, setItem: (key, value) => { writes++; data.set(key, value); } };
  globalThis.window = browser;
  globalThis.document = new EventTarget();
  // Identity compaction still incurs the real adapter's JSON parse/stringify.
  const adapter = adapterFactory(() => storageFactory(value => value, 500));
  const start = performance.now();
  for (let index = 0; index < 1000; index++) adapter.setItem('fixture', { state: snapshot, version: 13 });
  const enqueueMs = performance.now() - start;
  const flushStart = performance.now();
  browser.dispatchEvent(new Event('pagehide'));
  const flushMs = performance.now() - flushStart;
  assert.equal(writes, 1);
  assert.equal(data.get('fixture'), JSON.stringify({ state: snapshot, version: 13 }));
  delete globalThis.window;
  delete globalThis.document;
  return { enqueueMs, flushMs };
}
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
for (const bytes of [400_000, 2_000_000]) {
  const snapshot = { content: 'x'.repeat(bytes) };
  const before = [];
  const after = [];
  for (let trial = -1; trial < 5; trial++) {
    const oldResult = measure(historicalAdapter, historicalStorage, snapshot);
    const newResult = measure(createProjectedJSONStorage, createDebouncedQuotaSafeStorage, snapshot);
    if (trial >= 0) { before.push(oldResult); after.push(newResult); }
  }
  const summarize = rows => ({ enqueueMs: +median(rows.map(row => row.enqueueMs)).toFixed(2), flushMs: +median(rows.map(row => row.flushMs)).toFixed(2), totalMs: +median(rows.map(row => row.enqueueMs + row.flushMs)).toFixed(2) });
  console.log(JSON.stringify({ baseline, node: process.version, payloadCharacters: bytes, operations: 1000, trials: 5, historical: summarize(before), current: summarize(after), identicalPersistedOutput: true, backingWrites: 1 }));
}
