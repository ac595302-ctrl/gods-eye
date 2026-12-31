import fs from 'node:fs';
import path from 'node:path';
import { gzipSync, brotliCompressSync, constants } from 'node:zlib';
import { Worker } from 'node:worker_threads';
import assert from 'node:assert/strict';

// Read-only artifact qualification. Does not import/start the server or open user data.
const root = process.cwd();
const baseline = process.argv.find(value => value.startsWith('--baseline='))?.slice('--baseline='.length);
const routes = [
  { id: 'feed', marker: 'Search the feed' },
  { id: 'world-map', source: 'src/features/world-map/ui/index.tsx' },
  { id: 'neural-page', marker: 'Neural Map intelligence model settings' },
  { id: 'research', filename: /^ResearchPanel-/ },
  { id: 'neural-selector', source: 'src/features/neural-map/ui/NeuralGraphCanvas.tsx' },
  { id: 'neural-overview', source: 'src/features/neural-map/ui/NeuralOverviewCanvas.tsx' },
  { id: 'neural-force', source: 'src/features/neural-map/ui/NeuralForceCanvas.tsx' },
];
function measure(directory) {
  const dist = path.join(directory, 'dist');
  const manifest = JSON.parse(fs.readFileSync(path.join(dist, '.vite/manifest.json'), 'utf8'));
  const result = {};
  const measuredFiles = new Map();
  for (const route of routes) {
    const starts = Object.entries(manifest).filter(([key, entry]) => route.source === (entry.src || key)
      || route.filename?.test(path.basename(entry.file))
      || route.marker && entry.isDynamicEntry && fs.readFileSync(path.join(dist, entry.file), 'utf8').includes(route.marker));
    if (!starts.length) { result[route.id] = null; continue; }
    assert.equal(starts.length, 1, `Ambiguous ${route.id} entry`);
    const keys = new Set(), files = new Set(), css = new Set();
    function visit(key) {
      if (keys.has(key)) return;
      keys.add(key); const entry = manifest[key];
      assert.ok(entry, `Missing static dependency: ${key}`);
      files.add(entry.file); for (const file of entry.css || []) css.add(file);
      for (const dependency of entry.imports || []) visit(dependency);
    }
    visit(starts[0][0]);
    let rawBytes = 0, gzipBytes = 0, brotliBytes = 0;
    for (const file of files) {
      let measured = measuredFiles.get(file);
      if (!measured) {
        const bytes = fs.readFileSync(path.join(dist, file));
        measured = { raw: bytes.length, gzip: gzipSync(bytes, { level: 9 }).length,
          brotli: brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } }).length };
        measuredFiles.set(file, measured);
      }
      rawBytes += measured.raw; gzipBytes += measured.gzip; brotliBytes += measured.brotli;
    }
    result[route.id] = { chunks: files.size, rawBytes, gzipBytes, brotliBytes,
      cssBytes: [...css].reduce((bytes, file) => bytes + fs.statSync(path.join(dist, file)).size, 0) };
  }
  return result;
}
const dist = path.join(root, 'dist');
const publicFontDocumentation=new Set(['fonts/noto-pdf/PROVENANCE.md','fonts/source-serif/PROVENANCE.md','fonts/source-serif/LICENSE.md'].map(file=>path.join(dist,file)));
function check(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const filename = path.join(directory, entry.name);
    assert.ok(!/^(?:docs|tests|scratch|\.git|\.data|world-memory)$/.test(entry.name), `Non-runtime owner emitted: ${filename}`);
    // These exact public font provenance/license documents accompany bundled fonts.
    // Other Markdown and every private/config/database extension remain forbidden.
    const publicFontProvenance=publicFontDocumentation.has(filename);
    assert.ok((! /\.md$/i.test(entry.name)||publicFontProvenance)&&!/(?:\.env(?:\.|$)|\.sqlite(?:-|$)|\.db$)/i.test(entry.name), `Non-runtime/private artifact emitted: ${filename}`);
    if (entry.isDirectory()) check(filename);
  }
}
check(dist);
for (const filename of ['server.cjs', 'worldMemoryRead.worker.cjs', 'readerParse.worker.cjs']) assert.ok(fs.existsSync(path.join(dist, filename)), `Missing runtime entry ${filename}`);
const current = measure(root);
// Exercise the actual compiled Reader worker and its external JSDOM dependency.
const worker = new Worker(path.join(dist, 'readerParse.worker.cjs'));
try {
  const result = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Compiled Reader worker timed out.')), 10_000);
    worker.once('message', message => { clearTimeout(timeout); resolve(message); });
    worker.once('error', error => { clearTimeout(timeout); reject(error); });
    worker.postMessage({ url: 'https://publisher.fixture.test/report', html: `<html><head><title>Fixture report</title></head><body><article><h1>Fixture report</h1><p>${'A synthetic complete publisher paragraph with supporting facts and original media. '.repeat(40)}</p><img src="/photo.jpg" /></article></body></html>` });
  });
  assert.ok(!result.error, result.error);
  assert.ok(result.result?.content.includes('photo.jpg'));
  assert.ok(result.result?.textContent.includes('supporting facts'));
} finally { await worker.terminate(); }
console.log(JSON.stringify({ units: 'bytes; static JS closures exclude deferred imports; compressed sizes are payload experiments, not render timings',
  current, baseline: baseline ? measure(path.resolve(baseline)) : undefined,
  compiledReaderWorker: 'passed', nonRuntimeArtifactExclusion: 'passed',
  logoBytes: Object.fromEntries(['logo.png', 'logo-64.png', 'logo-128.png', 'logo-256.png', 'logo-512.png'].map(file => [file, fs.statSync(path.join(dist, file)).size])) }, null, 2));
