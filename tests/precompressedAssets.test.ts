import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { brotliCompressSync, gzipSync, gunzipSync } from 'node:zlib';
import { precompressedAssets } from '../src/server/precompressedAssets';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ge-assets-test-'));
fs.mkdirSync(path.join(root, 'assets'));
const raw = 'console.log("public fixture");'.repeat(100);
fs.writeFileSync(path.join(root, 'assets', 'app-test.js'), raw);
fs.writeFileSync(path.join(root, 'assets', 'app-test.js.gz'), gzipSync(raw));
const brotli = path.join(root, 'assets', 'app-test.js.br');
fs.writeFileSync(brotli, brotliCompressSync(raw));
fs.writeFileSync(path.join(root, 'assets', 'orphan.js.gz'), gzipSync(raw));
const app = express(); app.use(precompressedAssets(root)); app.use(express.static(root));
app.get('/api/research', (_req, res) => res.type('application/x-ndjson').send('{"type":"done"}\n'));
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(resolve => server.once('listening', resolve));
const address = server.address() as { port: number };
try {
  // Undici transparently decodes gzip, so inspect representation headers + exact plaintext.
  const result = await fetch(`http://127.0.0.1:${address.port}/assets/app-test.js`, { headers: { 'Accept-Encoding': 'gzip' } });
  assert.equal(result.headers.get('content-encoding'), 'gzip');
  assert.match(result.headers.get('vary') || '', /Accept-Encoding/);
  assert.match(result.headers.get('content-type') || '', /javascript/);
  assert.equal(await result.text(), raw);
  const url = `http://127.0.0.1:${address.port}/assets/app-test.js`;
  const preferred = await fetch(url, { headers: { 'Accept-Encoding': 'gzip;q=0.4, br' } });
  assert.equal(preferred.headers.get('content-encoding'), 'br');
  assert.match(preferred.headers.get('cache-control') || '', /immutable/);
  assert.equal(await preferred.text(), raw);
  const head = await fetch(url, { method: 'HEAD', headers: { 'Accept-Encoding': 'br' } });
  assert.equal(head.headers.get('content-encoding'), 'br');
  assert.equal(await head.text(), '');
  const identity = await fetch(url, { headers: { 'Accept-Encoding': 'identity' } });
  assert.equal(identity.headers.get('content-encoding'), null);
  assert.equal(await identity.text(), raw);
  const orphan = await fetch(url.replace('app-test.js', 'orphan.js'), { headers: { 'Accept-Encoding': 'gzip' } });
  assert.equal(orphan.status, 404, 'a compressed sibling alone never makes a public asset');
  await orphan.text();
  fs.unlinkSync(brotli);
  for (let i = 0; i < 2; i++) {
    const fallback = await fetch(url, { headers: { 'Accept-Encoding': 'br' } });
    assert.equal(fallback.status, 200);
    assert.equal(fallback.headers.get('content-encoding'), null, 'a missing file falls back to the plain asset');
    assert.equal(await fallback.text(), raw);
  }
  const ranged = await fetch(`http://127.0.0.1:${address.port}/assets/app-test.js`, { headers: { Range: 'bytes=0-4', 'Accept-Encoding': 'gzip' } });
  assert.equal(ranged.status, 206); assert.equal(ranged.headers.get('content-encoding'), null);
  assert.equal(await ranged.text(), raw.slice(0, 5));
  const stream = await fetch(`http://127.0.0.1:${address.port}/api/research`, { headers: { 'Accept-Encoding': 'gzip' } });
  assert.equal(stream.headers.get('content-encoding'), null);
  assert.equal(gunzipSync(fs.readFileSync(path.join(root, 'assets', 'app-test.js.gz'))).toString(), raw);
} finally { await new Promise<void>(resolve => server.close(() => resolve())); fs.rmSync(root, { recursive: true }); }
console.log('Static compression preserves exact assets, MIME, Vary, range and research stream contracts.');
