import assert from 'node:assert/strict';
import { clearReaderPrefetchStateForTests, getReaderBundle, getReaderPrefetchStatsForTests, READER_BUNDLE_TIMEOUT_MS } from '../src/utils/readerPrefetch';
const originalFetch = globalThis.fetch, originalTimeout = globalThis.setTimeout;
let deadline!: () => void;
try {
  globalThis.setTimeout = ((callback: () => void, delay: number) => {
    if (delay === READER_BUNDLE_TIMEOUT_MS) { deadline = callback; return 0 as any; }
    return originalTimeout(callback, delay);
  }) as typeof setTimeout;
  for (const mode of ['hung-fetch', 'hung-body']) {
    clearReaderPrefetchStateForTests();
    let canceled = false;
    globalThis.fetch = (() => mode === 'hung-fetch' ? new Promise(() => {}) : Promise.resolve({
      ok: true, headers: new Headers(), body: { getReader: () => ({ read: () => new Promise(() => {}),
        cancel: () => { canceled = true; return new Promise(() => {}); }, releaseLock: () => {} }) },
    })) as typeof fetch;
    const article = { url: `https://example.com/${mode}`, title: 'Fixture' };
    const owner = getReaderBundle(article), follower = getReaderBundle(article);
    for (let turn = 0; turn < 8; turn++) await Promise.resolve();
    deadline();
    assert.deepEqual(await Promise.all([owner, follower]), [null, null]);
    assert.equal(getReaderPrefetchStatsForTests().inFlightBundles, 0, 'Dead flights cannot pin future retries.');
    if (mode === 'hung-body') assert.equal(canceled, true);
    globalThis.fetch = (() => Promise.resolve(new Response(JSON.stringify({ parsed: { title: 'Recovered exact article' } })))) as typeof fetch;
    assert.equal(((await getReaderBundle(article))?.parsed as any).title, 'Recovered exact article');
  }
} finally { globalThis.fetch = originalFetch; globalThis.setTimeout = originalTimeout; clearReaderPrefetchStateForTests(); }
console.log('Reader deadlines release coalesced callers, abandoned bodies and flight state even for broken transports.');
