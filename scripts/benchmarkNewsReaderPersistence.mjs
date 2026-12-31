import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const baseline = 'ba664c35';
const sourcePaths = new Set(['src/store/useNewsStore.ts', 'src/store/useReaderIntelStore.ts', 'src/store/safeStorage.ts', 'src/store/projectedJSONStorage.ts']);
const entry = `
  import { performance } from 'node:perf_hooks';
  const win = new EventTarget();
  const doc = new EventTarget();
  const values = new Map();
  const writes = new Map();
  const storage = {
    get length() { return values.size; }, key: i => [...values.keys()][i] ?? null,
    getItem: key => values.get(key) ?? null, removeItem: key => values.delete(key), clear: () => values.clear(),
    setItem: (key, value) => { values.set(key, value); writes.set(key, (writes.get(key) || 0) + 1); },
  };
  Object.defineProperty(win, 'localStorage', { value: storage });
  globalThis.window = win;
  globalThis.document = doc;
  Date.now = () => 1767225600000;
  const { useNewsStore } = await import('./src/store/useNewsStore.ts');
  const { useReaderIntelStore } = await import('./src/store/useReaderIntelStore.ts');
  const original = JSON.stringify;
  let encodes = 0;
  JSON.stringify = (...args) => {
    const value = args[0];
    if (value?.state && ('globalNews' in value.state || 'tabs' in value.state)) encodes++;
    return Reflect.apply(original, JSON, args);
  };
  const articles = Array.from({ length: 60 }, (_, index) => ({
    id: 'fixture-' + index, title: 'Fixture ' + index, link: 'https://example.com/' + index,
    source: 'Synthetic', pubDate: '2026-01-01T00:00:00Z', contentSnippet: 'x'.repeat(600), image: '',
  }));
  const started = performance.now();
  for (let update = 0; update < 100; update++) useNewsStore.getState().setGlobalNews(articles.map(article => ({ ...article, title: article.title + ' update ' + update })), 'WORLD');
  for (let index = 0; index < 10; index++) useReaderIntelStore.getState().upsertTab({
    id: 'tab-' + index, readerKey: 'fixture-reader', readerKind: 'article', readerData: { title: 'Fixture' },
    title: 'Fixture ' + index, query: 'Synthetic query', sourceTitle: 'Synthetic', status: 'running',
    statusDetail: 'Working', answer: 'x'.repeat(30000), logs: [], sourceSnapshot: { title: 'Fixture', content: 'x'.repeat(10000) },
    createdAt: index, updatedAt: index,
  });
  for (let update = 0; update < 100; update++) useReaderIntelStore.getState().updateTab('tab-0', { statusDetail: 'Progress ' + update });
  const foregroundMs = performance.now() - started;
  const foregroundEncodes = encodes;
  const flushStart = performance.now();
  win.dispatchEvent(new Event('pagehide'));
  const flushMs = performance.now() - flushStart;
  console.log(original({ foregroundMs, flushMs, foregroundEncodes, totalEncodes: encodes, writes: [...writes], snapshots: [...values] }));
`;

async function bundle(historical) {
  const result = await build({
    stdin: { contents: entry, resolveDir: root, sourcefile: 'persistence-benchmark.mjs', loader: 'js' },
    bundle: true, write: false, platform: 'node', format: 'esm', packages: 'external',
    plugins: historical ? [{ name: 'actual-baseline-stores', setup(builder) {
      builder.onLoad({ filter: /\.ts$/ }, args => {
        const relative = path.relative(root, args.path).split(path.sep).join('/');
        if (!sourcePaths.has(relative)) return;
        return { contents: execFileSync('git', ['show', baseline + ':' + relative], { cwd: root, encoding: 'utf8' }), loader: 'ts', resolveDir: path.dirname(args.path) };
      });
    } }] : [],
  });
  return result.outputFiles[0].text;
}
const beforeCode = await bundle(true);
const afterCode = await bundle(false);
const run = code => {
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', code], { cwd: root, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024, timeout: 20_000 });
  assert.equal(child.status, 0, `${child.error || ''}\n${child.stderr}`);
  return JSON.parse(child.stdout.trim());
};
const before = [];
const after = [];
for (let trial = 0; trial < 5; trial++) {
  const oldResult = run(beforeCode);
  const newResult = run(afterCode);
  assert.deepEqual(newResult.snapshots, oldResult.snapshots, 'actual old/new stores must produce identical durable bytes');
  assert.deepEqual(newResult.writes, oldResult.writes);
  assert.ok(newResult.writes.every(([, count]) => count === 1));
  before.push(oldResult);
  after.push(newResult);
}
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const summary = runs => ({
  foregroundMs: +median(runs.map(run => run.foregroundMs)).toFixed(2),
  flushMs: +median(runs.map(run => run.flushMs)).toFixed(2),
  totalMs: +median(runs.map(run => run.foregroundMs + run.flushMs)).toFixed(2),
  foregroundEncodes: runs[0].foregroundEncodes, totalEncodes: runs[0].totalEncodes,
});
console.log(JSON.stringify({ baseline, node: process.version, trials: 5, workload: '100 news updates; 10 Reader Intel tab seeds and 100 status updates', before: summary(before), after: summary(after), snapshotsIdentical: true, writesPerStore: 1, excludes: 'Browser rendering, network, real storage I/O and whole-app latency' }, null, 2));
