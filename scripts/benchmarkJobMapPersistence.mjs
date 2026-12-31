import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const baseline = '928d5fae';
const common = `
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
`;

const cases = [
  {
    name: 'Job sessions',
    storePath: 'src/store/useJobSessionStore.ts',
    storageKey: 'job-sessions-v1',
    entry: `${common}
      const { useJobSessionStore: store } = await import('./src/store/useJobSessionStore.ts');
      const original = JSON.stringify;
      let encodes = 0;
      JSON.stringify = (...args) => { const value = args[0]; if (Array.isArray(value?.state?.sessions)) encodes++; return Reflect.apply(original, JSON, args); };
      const sessions = Array.from({ length: 40 }, (_, session) => ({
        id: 'session-' + session, appId: 'app-' + (session % 4), title: 'Session ' + session, summary: 's'.repeat(1000), status: 'active',
        artifactIds: Array.from({ length: 8 }, (_, artifact) => 'artifact-' + session + '-' + artifact),
        artifacts: Array.from({ length: 8 }, (_, artifact) => ({ id: 'artifact-' + session + '-' + artifact, missionId: 'mission', runId: 'run', type: 'diagnostic', sourceApp: 'fixture', title: 'Artifact', summary: '', payload: 'p'.repeat(5000), citations: [], confidence: 1, reviewState: 'accepted', createdAt: artifact })),
        createdAt: session, updatedAt: session, source: 'mission',
      }));
      store.setState({ sessions });
      win.dispatchEvent(new Event('pagehide'));
      encodes = 0; writes = 0;
      const started = performance.now();
      for (let i = 0; i < 100; i++) store.getState().setActiveSession('app-' + (i % 4), 'session-' + (i % 40));
      const foregroundMs = performance.now() - started;
      const foregroundEncodes = encodes;
      const flushStart = performance.now();
      win.dispatchEvent(new Event('pagehide'));
      const flushMs = performance.now() - flushStart;
      console.log(original({ foregroundMs, flushMs, foregroundEncodes, totalEncodes: encodes, writes, snapshot: values.get('job-sessions-v1') }));
    `,
  },
  {
    name: 'News map layers',
    storePath: 'src/store/useNewsMapLayerStore.ts',
    storageKey: 'news-map-layers-storage',
    entry: `${common}
      const { useNewsMapLayerStore: store } = await import('./src/store/useNewsMapLayerStore.ts');
      const original = JSON.stringify;
      let encodes = 0;
      JSON.stringify = (...args) => { const value = args[0]; if (Array.isArray(value?.state?.layers)) encodes++; return Reflect.apply(original, JSON, args); };
      const articles = Array.from({ length: 120 }, (_, i) => ({ id: 'article-' + i, title: 'Article ' + i, contentSnippet: 'c'.repeat(1600), url: 'https://example.test/' + i, link: 'https://example.test/' + i, source: 'Fixture News', image: '', pubDate: new Date(i).toISOString() }));
      const layers = Array.from({ length: 12 }, (_, i) => ({ id: 'layer-' + i, name: 'Layer ' + i, query: 'query', locationName: 'Place', lat: i, lng: i, region: 'global', color: '#00ffff', enabled: true, articles, createdAt: i, updatedAt: i }));
      store.setState({ layers });
      win.dispatchEvent(new Event('pagehide'));
      encodes = 0; writes = 0;
      const started = performance.now();
      for (let i = 0; i < 100; i++) store.getState().toggleLayer('layer-' + (i % 12));
      const foregroundMs = performance.now() - started;
      const foregroundEncodes = encodes;
      const flushStart = performance.now();
      win.dispatchEvent(new Event('pagehide'));
      const flushMs = performance.now() - flushStart;
      console.log(original({ foregroundMs, flushMs, foregroundEncodes, totalEncodes: encodes, writes, snapshot: values.get('news-map-layers-storage') }));
    `,
  },
];

async function bundle(item, historical) {
  const result = await build({
    stdin: { contents: item.entry, resolveDir: root, sourcefile: 'job-map-persistence-benchmark.mjs', loader: 'js' },
    bundle: true, write: false, platform: 'node', format: 'esm', packages: 'external',
    plugins: [{
      name: 'historical-store',
      setup(builder) {
        if (!historical) return;
        const filename = path.basename(item.storePath).replace('.', '\\.');
        builder.onLoad({ filter: new RegExp(`${filename}$`) }, args => ({
          contents: execFileSync('git', ['show', `${baseline}:${item.storePath}`], { cwd: root, encoding: 'utf8' }),
          loader: 'ts', resolveDir: path.dirname(args.path),
        }));
      },
    }],
  });
  return result.outputFiles[0].text;
}

const run = code => {
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 30_000,
  });
  assert.equal(child.status, 0, `${child.error || ''}\n${child.stderr}`);
  return JSON.parse(child.stdout.trim());
};
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const summarize = runs => ({
  foregroundMs: +median(runs.map(result => result.foregroundMs)).toFixed(2),
  flushMs: +median(runs.map(result => result.flushMs)).toFixed(2),
  totalMs: +median(runs.map(result => result.foregroundMs + result.flushMs)).toFixed(2),
  foregroundEncodes: runs[0].foregroundEncodes,
  totalEncodes: runs[0].totalEncodes,
  writes: runs[0].writes,
  durableBytes: Buffer.byteLength(runs[0].snapshot || '', 'utf8'),
});

const results = [];
for (const item of cases) {
  const beforeCode = await bundle(item, true);
  const afterCode = await bundle(item, false);
  const before = [];
  const after = [];
  for (let trial = 0; trial < 5; trial++) {
    const oldResult = run(beforeCode);
    const newResult = run(afterCode);
    assert.equal(newResult.snapshot, oldResult.snapshot, `${item.name} durable bytes must remain identical`);
    before.push(oldResult);
    after.push(newResult);
  }
  results.push({ store: item.name, before: summarize(before), after: summarize(after), snapshotsIdentical: true });
}

console.log(JSON.stringify({
  baseline,
  node: process.version,
  trials: 5,
  workload: 'Actual stores with bounded large fixtures and 100 durable selection/toggle updates',
  results,
  excludes: 'React rendering, network, real storage I/O, and whole-app latency',
}, null, 2));
