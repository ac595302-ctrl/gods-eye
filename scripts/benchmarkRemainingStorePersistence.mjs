import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const baseline = '5f5dfb40';
const harness = (body) => `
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
  const original = JSON.stringify;
  let encodes = 0;
  JSON.stringify = (...args) => { encodes++; return Reflect.apply(original, JSON, args); };
  ${body}
`;

const cases = [
  {
    name: 'For You preferences',
    storePath: 'src/store/useForYouStore.ts',
    entry: harness(`
      const { useForYouStore: store } = await import('./src/store/useForYouStore.ts');
      encodes = 0; writes = 0;
      const started = performance.now();
      for (let i = 0; i < 100; i++) store.getState().setGlobalKeywords(['keyword-' + i]);
      const foregroundMs = performance.now() - started;
      console.log(original({ foregroundMs, encodes, writes, bytes: Buffer.byteLength(values.get('gods-eye-for-you-v2') || '') }));
    `),
  },
  {
    name: 'Notification history',
    storePath: 'src/store/useNotificationStore.ts',
    entry: harness(`
      const { useNotificationStore: store } = await import('./src/store/useNotificationStore.ts');
      const history = Array.from({ length: 50 }, (_, i) => ({ id: 'notice-' + i, featureId: 'system', level: 'info', title: 'Notice ' + i, message: 'm'.repeat(1000), createdAt: i }));
      store.setState({ history });
      encodes = 0; writes = 0;
      const started = performance.now();
      for (let i = 0; i < 100; i++) store.getState().markNotificationRead('notice-' + (i % 50));
      const foregroundMs = performance.now() - started;
      console.log(original({ foregroundMs, encodes, writes, bytes: Buffer.byteLength(values.get('godseye-notifications') || '') }));
    `),
  },
  {
    name: 'Blackboard',
    storePath: 'src/store/useBlackboardStore.ts',
    entry: harness(`
      const { useBlackboardStore: store } = await import('./src/store/useBlackboardStore.ts');
      const entries = Array.from({ length: 90 }, (_, i) => ({ id: 'entry-' + i, source: 'fixture', type: 'news', data: { title: 'Entry ' + i, content: 'c'.repeat(1600) }, timestamp: i }));
      store.setState({ entries });
      encodes = 0; writes = 0;
      const started = performance.now();
      for (let i = 0; i < 90; i++) store.getState().removeEntry('entry-' + i);
      const foregroundMs = performance.now() - started;
      console.log(original({ foregroundMs, encodes, writes, bytes: Buffer.byteLength(values.get('gods-eye-blackboard') || '') }));
    `),
  },
  {
    name: 'Job sessions',
    storePath: 'src/store/useJobSessionStore.ts',
    entry: harness(`
      const { useJobSessionStore: store } = await import('./src/store/useJobSessionStore.ts');
      const sessions = Array.from({ length: 40 }, (_, session) => ({
        id: 'session-' + session, appId: 'app-' + (session % 4), title: 'Session ' + session, summary: 's'.repeat(1000), status: 'active',
        artifactIds: Array.from({ length: 8 }, (_, artifact) => 'artifact-' + session + '-' + artifact),
        artifacts: Array.from({ length: 8 }, (_, artifact) => ({ id: 'artifact-' + session + '-' + artifact, missionId: 'mission', runId: 'run', sourceApp: 'fixture', title: 'Artifact', summary: '', payload: 'p'.repeat(5000), createdAt: artifact, reviewState: 'approved' })),
        createdAt: session, updatedAt: session, source: 'mission',
      }));
      store.setState({ sessions });
      encodes = 0; writes = 0;
      const started = performance.now();
      for (let i = 0; i < 100; i++) store.getState().setActiveSession('app-' + (i % 4), 'session-' + (i % 40));
      const foregroundMs = performance.now() - started;
      console.log(original({ foregroundMs, encodes, writes, bytes: Buffer.byteLength(values.get('job-sessions-v1') || '') }));
    `),
  },
  {
    name: 'News map layers',
    storePath: 'src/store/useNewsMapLayerStore.ts',
    entry: harness(`
      const { useNewsMapLayerStore: store } = await import('./src/store/useNewsMapLayerStore.ts');
      const articles = Array.from({ length: 120 }, (_, i) => ({ id: 'article-' + i, title: 'Article ' + i, contentSnippet: 'c'.repeat(1600), url: 'https://example.test/' + i, publishedAt: 1767225600000 - i }));
      const layers = Array.from({ length: 12 }, (_, i) => ({ id: 'layer-' + i, name: 'Layer ' + i, query: 'query', locationName: 'Place', lat: i, lng: i, region: 'world', color: '#00ffff', enabled: true, articles, createdAt: i, updatedAt: i }));
      store.setState({ layers });
      encodes = 0; writes = 0;
      const started = performance.now();
      for (let i = 0; i < 100; i++) store.getState().toggleLayer('layer-' + (i % 12));
      const foregroundMs = performance.now() - started;
      console.log(original({ foregroundMs, encodes, writes, bytes: Buffer.byteLength(values.get('news-map-layers-storage') || '') }));
    `),
  },
  {
    name: 'Entity drafts',
    storePath: 'src/store/useEntityStore.ts',
    entry: harness(`
      const { useEntityStore: store } = await import('./src/store/useEntityStore.ts');
      const draftEntities = Array.from({ length: 500 }, (_, i) => ({ id: 'entity-' + i, name: 'Entity ' + i, type: 'other', description: 'd'.repeat(1000), createdAt: i, updatedAt: i, aliases: [] }));
      const draftConnections = Array.from({ length: 600 }, (_, i) => ({ id: 'relation-' + i, source: 'entity-' + (i % 500), target: 'entity-' + ((i + 1) % 500), label: 'linked', createdAt: i }));
      store.setState({ draftEntities, draftConnections });
      encodes = 0; writes = 0;
      const started = performance.now();
      for (let i = 0; i < 100; i++) store.getState().setFrozen(i % 2 === 0);
      const foregroundMs = performance.now() - started;
      console.log(original({ foregroundMs, encodes, writes, bytes: Buffer.byteLength(values.get('entity-storage') || '') }));
    `),
  },
];

async function bundle(entry, storePath) {
  const result = await build({
    stdin: { contents: entry, resolveDir: root, sourcefile: 'remaining-store-persistence-benchmark.mjs', loader: 'js' },
    bundle: true, write: false, platform: 'node', format: 'esm', packages: 'external',
    plugins: [{
      name: 'frozen-store-inventory',
      setup(builder) {
        const filename = path.basename(storePath).replace('.', '\\.');
        builder.onLoad({ filter: new RegExp(`${filename}$`) }, args => ({
          contents: execFileSync('git', ['show', `${baseline}:${storePath}`], { cwd: root, encoding: 'utf8' }),
          loader: 'ts',
          resolveDir: path.dirname(args.path),
        }));
      },
    }],
  });
  return result.outputFiles[0].text;
}

const results = [];
for (const item of cases) {
  const code = await bundle(item.entry, item.storePath);
  const trials = [];
  for (let trial = 0; trial < 3; trial++) {
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
      cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 30_000,
    });
    assert.equal(child.status, 0, `${item.name}: ${child.error || ''}\n${child.stderr}`);
    trials.push(JSON.parse(child.stdout.trim()));
  }
  const median = key => [...trials].sort((left, right) => left[key] - right[key])[1][key];
  results.push({
    store: item.name,
    workloadUpdates: item.name === 'Blackboard' ? 90 : 100,
    foregroundMs: +median('foregroundMs').toFixed(2),
    encodes: trials[0].encodes,
    writes: trials[0].writes,
    durableBytesAfterWorkload: trials[0].bytes,
  });
}

console.log(JSON.stringify({
  baseline,
  node: process.version,
  trials: 3,
  results,
  caveat: 'Synthetic bounded-store workloads; excludes React, network, real storage I/O, and whole-app latency.',
}, null, 2));
