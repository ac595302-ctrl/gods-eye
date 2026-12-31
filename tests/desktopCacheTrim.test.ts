import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);
const { HTTP_CACHE_BYTES, releaseFingerprint, clearOldCompiledCode } = require('../desktop/cacheTrim.cjs');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-cache-trim-'));
try {
  const markerFile = path.join(dir, 'code-cache-release.json');
  let clears = 0;
  const session = { clearCodeCaches: async (options: unknown) => { assert.deepEqual(options, {}); clears += 1; } };

  // A first start clears once and records the release; a second start of the same release changes nothing.
  assert.deepEqual(await clearOldCompiledCode({ session, markerFile, release: 'release-a' }), { cleared: true, reason: 'first-start' });
  assert.equal(JSON.parse(fs.readFileSync(markerFile, 'utf8')).release, 'release-a');
  assert.deepEqual(await clearOldCompiledCode({ session, markerFile, release: 'release-a' }), { cleared: false, reason: 'same-release' });
  assert.equal(clears, 1);

  // A new release clears again.
  assert.deepEqual(await clearOldCompiledCode({ session, markerFile, release: 'release-b' }), { cleared: true, reason: 'new-release' });
  assert.equal(clears, 2);

  // No release value: nothing is cleared.
  assert.deepEqual(await clearOldCompiledCode({ session, markerFile, release: '' }), { cleared: false, reason: 'no-release' });
  assert.equal(clears, 2);

  // A failed clear keeps the old marker, so the next start tries again.
  const failing = { clearCodeCaches: async () => { throw Error('busy'); } };
  await assert.rejects(clearOldCompiledCode({ session: failing, markerFile, release: 'release-c' }), /busy/);
  assert.equal(JSON.parse(fs.readFileSync(markerFile, 'utf8')).release, 'release-b');

  // A damaged marker counts as a first start.
  fs.writeFileSync(markerFile, '{not json');
  assert.deepEqual(await clearOldCompiledCode({ session, markerFile, release: 'release-c' }), { cleared: true, reason: 'first-start' });

  // The fingerprint follows the build manifest, then index.html, then the fallback.
  const resources = path.join(dir, 'backend');
  assert.equal(releaseFingerprint(resources, 'v1:/app'), 'v1:/app');
  fs.mkdirSync(path.join(resources, 'dist', '.vite'), { recursive: true });
  fs.writeFileSync(path.join(resources, 'dist', 'index.html'), '<script src="/assets/index-AAAA.js"></script>');
  const fromIndex = releaseFingerprint(resources, 'v1:/app');
  assert.match(fromIndex, /^[0-9a-f]{32}$/);
  fs.writeFileSync(path.join(resources, 'dist', '.vite', 'manifest.json'), '{"index.html":{"file":"assets/index-AAAA.js"}}');
  const first = releaseFingerprint(resources, 'v1:/app');
  assert.notEqual(first, fromIndex);
  fs.writeFileSync(path.join(resources, 'dist', '.vite', 'manifest.json'), '{"index.html":{"file":"assets/index-BBBB.js"}}');
  assert.notEqual(releaseFingerprint(resources, 'v1:/app'), first);

  // The HTTP cache limit is 128 MiB.
  assert.equal(HTTP_CACHE_BYTES, 134_217_728);

  // The launcher sets the limit before the app is ready and clears the partition the app windows use.
  const main = fs.readFileSync(new URL('../desktop/main.cjs', import.meta.url), 'utf8');
  assert.ok(main.indexOf('appendSwitch("disk-cache-size"') > -1 && main.indexOf('appendSwitch("disk-cache-size"') < main.indexOf('.whenReady()'));
  assert.match(main, /clearOldCompiledCode\(\{\s*session: session\.fromPartition\("persist:gods-eye-desktop"\)/);
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log('desktop cache trim passed');
