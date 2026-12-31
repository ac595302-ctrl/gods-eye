'use strict';
/**
 * The browser caches in the app's profile stay bounded (12 Dec 2026). Caches only: no Memory, settings or saved work.
 *
 * - The HTTP cache (map tiles, publisher pictures, app responses) gets a fixed limit. Chromium removes the least recently
 *   used entries first, so the map area in use stays cached.
 * - The compiled-code cache (V8 and WebAssembly) keeps the code of every earlier release, because each release has new
 *   asset names and Chromium sets no limit for it. It is cleared once, on the first start of each new release. Cost: the
 *   first opening of each view after an install compiles again, which a new release mostly does already.
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

/** The HTTP cache limit, in bytes (Chromium's --disk-cache-size; Electron applies it to every session). */
const HTTP_CACHE_BYTES = 128 * 1024 * 1024;

/** One value per packaged UI build: a hash of the build manifest, which names every hashed asset file. */
function releaseFingerprint(resources, fallback, read = fs.readFileSync) {
  for (const file of [path.join(resources, 'dist', '.vite', 'manifest.json'), path.join(resources, 'dist', 'index.html')]) {
    try { return crypto.createHash('sha256').update(read(file)).digest('hex').slice(0, 32); } catch {}
  }
  return String(fallback || '');
}

/** Clears the session's compiled-code cache when the release differs from the one the marker file names, then records
 * the release. The same release, or no release value, changes nothing. A failed clear leaves the marker unchanged, so the
 * next start tries again. */
async function clearOldCompiledCode({ session, markerFile, release, read = fs.readFileSync, write = fs.writeFileSync }) {
  if (!release) return { cleared: false, reason: 'no-release' };
  let previous = '';
  try { previous = String(JSON.parse(read(markerFile, 'utf8')).release || ''); } catch {}
  if (previous === release) return { cleared: false, reason: 'same-release' };
  await session.clearCodeCaches({});
  write(markerFile, JSON.stringify({ release, clearedAt: new Date().toISOString() }), { mode: 0o600 });
  return { cleared: true, reason: previous ? 'new-release' : 'first-start' };
}

module.exports = { HTTP_CACHE_BYTES, releaseFingerprint, clearOldCompiledCode };
