import assert from 'node:assert/strict';
import { createSafeExternalFetch, type ResolveHostname } from '../src/features/global-feed/server/ingestion/network/feedExternalFetch';

// Global Feed's own transport (kept apart from the platform transport by the October rollback) must not wait forever on
// an address check. Before 26 Nov 2026 the check ran before the request deadline existed and ignored cancellation, so a
// lookup that never answered (as after a Mac wakes) held the source read indefinitely.
const neverAnswers: ResolveHostname = () => new Promise(() => undefined);
const within = async <T>(promise: Promise<T>, ms: number) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([promise, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`still waiting after ${ms} ms`)), ms); })]);
  } finally { clearTimeout(timer); }
};

const stalled = createSafeExternalFetch(neverAnswers);
const started = Date.now();
await assert.rejects(within(stalled.safeExternalFetch('https://feed.example.com/rss', {}, { timeoutMs: 40 }), 1_000), /External request timed out/);
assert.ok(Date.now() - started < 900, 'the stalled address check ends at the request deadline');

const owner = new AbortController();
const cancelled = stalled.safeExternalFetch('https://feed.example.com/rss', {}, { timeoutMs: 60_000, signal: owner.signal });
const reason = new Error('the feed request was cancelled');
setTimeout(() => owner.abort(reason), 20);
await assert.rejects(within(cancelled, 1_000), (error: unknown) => error === reason);

// Security checks still run first: a private address is refused, not fetched.
const privateHost = createSafeExternalFetch(async () => [{ address: '10.0.0.8', family: 4 }]);
await assert.rejects(privateHost.safeExternalFetch('https://feed.example.com/rss', {}, { timeoutMs: 1_000 }), /private, local, or reserved/);
await assert.rejects(privateHost.safeExternalFetch('http://localhost/rss'), /private or local/);
console.log('Global Feed transport: a stalled address check ends at the deadline or on cancel; address checks still apply.');
