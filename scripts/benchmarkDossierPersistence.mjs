import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const baseline = '88176993405d7de7d0fb74285c10c06f845ff37d';
const storePath = 'src/store/useDossierStore.ts';
const entry = `
  import { performance } from 'node:perf_hooks';
  const win = new EventTarget();
  const doc = new EventTarget();
  const values = new Map();
  let writes = 0;
  const storage = {
    get length() { return values.size; }, key: i => [...values.keys()][i] ?? null,
    getItem: key => values.get(key) ?? null, removeItem: key => values.delete(key), clear: () => values.clear(),
    setItem: (key, value) => { values.set(key, value); writes++; },
  };
  Object.defineProperty(win, 'localStorage', { value: storage });
  Object.defineProperty(doc, 'visibilityState', { value: 'visible' });
  globalThis.window = win;
  globalThis.document = doc;
  let uuid = 0;
  Object.defineProperty(globalThis, 'crypto', { configurable: true, value: { randomUUID: () => 'fixture-' + (++uuid) } });
  Date.now = () => 1767225600000;
  const { useDossierStore } = await import('./src/store/useDossierStore.ts');
  const original = JSON.stringify;
  let encodes = 0;
  JSON.stringify = (...args) => {
    const value = args[0];
    if (Array.isArray(value?.state?.sessions)) encodes++;
    return Reflect.apply(original, JSON, args);
  };
  const dossierData = index => ({
    profile: { name: 'Target ' + index, aliases: [], roles: [], location: '', confidenceScore: 0.7,
      narrativeSummary: 'n'.repeat(8000), archetype: '', riskTolerance: '', dominantTraits: [],
      demographics: { age: '', gender: '', ethnicity: '', nationality: '' } },
    financialForensics: { estimatedIncome: '', assets: [] }, digitalFootprint: { platforms: [], vulnerabilities: [] },
    neuralInference: { coreMotivations: '', predictedFutureVectors: '', shadowConnections: '' },
    timeline: [], network: [], evidence: [],
  });
  for (let index = 0; index < 11; index++) {
    useDossierStore.getState().createSession({ title: 'Session ' + index, targetName: 'Target ' + index, dossierData: dossierData(index) }, true);
  }
  win.dispatchEvent(new Event('pagehide'));
  encodes = 0;
  writes = 0;
  const started = performance.now();
  for (let update = 0; update < 100; update++) useDossierStore.getState().setPrompt('p'.repeat(update + 1));
  const foregroundMs = performance.now() - started;
  const foregroundEncodes = encodes;
  const flushStart = performance.now();
  win.dispatchEvent(new Event('pagehide'));
  const flushMs = performance.now() - flushStart;
  console.log(original({
    foregroundMs, flushMs, foregroundEncodes, totalEncodes: encodes, writes,
    durableBytes: Buffer.byteLength(values.get('dossier-builder-store') || '', 'utf8'),
    snapshot: values.get('dossier-builder-store'),
  }));
`;

function historicalStorePlugin(historical) {
  return {
    name: 'historical-dossier-store',
    setup(builder) {
      if (!historical) return;
      builder.onLoad({ filter: /useDossierStore\.ts$/ }, args => ({
        contents: execFileSync('git', ['show', `${baseline}:${storePath}`], { cwd: root, encoding: 'utf8' }),
        loader: 'ts', resolveDir: path.dirname(args.path),
      }));
    },
  };
}

async function bundle(historical) {
  const result = await build({
    stdin: { contents: entry, resolveDir: root, sourcefile: 'dossier-persistence-benchmark.mjs', loader: 'js' },
    bundle: true, write: false, platform: 'node', format: 'esm', packages: 'external',
    plugins: [historicalStorePlugin(historical)],
  });
  return result.outputFiles[0].text;
}

const run = code => {
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    cwd: root, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, timeout: 30_000,
  });
  assert.equal(child.status, 0, `${child.error || ''}\n${child.stderr}`);
  return JSON.parse(child.stdout.trim());
};
const beforeCode = await bundle(true);
const afterCode = await bundle(false);
const before = [];
const after = [];
for (let trial = 0; trial < 5; trial++) {
  const oldResult = run(beforeCode);
  const newResult = run(afterCode);
  assert.equal(newResult.snapshot, oldResult.snapshot, 'historical and current stores must produce identical durable bytes');
  before.push(oldResult);
  after.push(newResult);
}
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const summarize = runs => ({
  foregroundMs: +median(runs.map(result => result.foregroundMs)).toFixed(2),
  flushMs: +median(runs.map(result => result.flushMs)).toFixed(2),
  totalMs: +median(runs.map(result => result.foregroundMs + result.flushMs)).toFixed(2),
  foregroundEncodes: runs[0].foregroundEncodes,
  totalEncodes: runs[0].totalEncodes,
  writes: runs[0].writes,
  durableBytes: runs[0].durableBytes,
});
console.log(JSON.stringify({
  baseline, node: process.version, trials: 5,
  workload: '12-session actual Dossier store followed by 100 prompt updates',
  before: summarize(before), after: summarize(after), snapshotsIdentical: true,
  excludes: 'Rendering, network, real storage I/O, and whole-app latency',
}, null, 2));
