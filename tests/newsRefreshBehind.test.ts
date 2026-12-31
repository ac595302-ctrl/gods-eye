import assert from 'node:assert/strict';
import { BoundedJsonTtlCache } from '../src/platform/cache/server/boundedJsonTtlCache';
import { SharedNewsRequests } from '../src/features/global-feed/server/ingestion/cache/sharedNewsRequests';
import { readRefreshBehind } from '../src/features/global-feed/server/ingestion/cache/refreshBehind';

// The first news page after an idle spell answered only when every publisher had been read again (3 min TTL, up to
// 4.5 s per source; World Map's regional pages took 3.3-5.7 s cold). A retained read now answers at once and one shared
// refresh replaces it; an explicit refresh still waits for the publisher (26 Nov 2026).
let clock = 1_000_000;
const now = () => clock;
const timing = { freshMs: 180_000, staleMs: 30 * 60_000, now };
const cache = new BoundedJsonTtlCache<unknown>({ maxEntries: 10, maxBytes: 1_000_000 }, now);
const inFlight = new SharedNewsRequests();
const PUBLISHER_MS = 300;
let reads = 0;
const publisher = (label: string, fail = false) => async () => {
  reads += 1;
  await new Promise((resolve) => setTimeout(resolve, PUBLISHER_MS));
  if (fail) throw Error('publisher unavailable');
  return [label];
};
const timed = async (work: Promise<string[]>) => { const start = performance.now(); const value = await work; return { value, ms: performance.now() - start }; };

const cold = await timed(readRefreshBehind(cache, inFlight, 'source', timing, publisher('first'), undefined));
assert.deepEqual(cold.value, ['first']); assert.ok(cold.ms >= PUBLISHER_MS - 5, 'nothing retained: the first read waits');
clock += 60_000;
const fresh = await timed(readRefreshBehind(cache, inFlight, 'source', timing, publisher('unused'), undefined));
assert.deepEqual(fresh.value, ['first']); assert.equal(reads, 1, 'a fresh read is reused');

clock += 200_000; // past the 3 min freshness: the old code deleted the entry here and waited for the publisher
const afterIdle = await timed(readRefreshBehind(cache, inFlight, 'source', timing, publisher('second'), undefined));
assert.deepEqual(afterIdle.value, ['first'], 'the retained read answers at once');
assert.ok(afterIdle.ms < 50, `after idle it did not wait for the publisher: ${afterIdle.ms.toFixed(1)} ms`);
const joined = readRefreshBehind(cache, inFlight, 'source', timing, publisher('duplicate'), undefined);
assert.deepEqual(await joined, ['first']);
await new Promise((resolve) => setTimeout(resolve, PUBLISHER_MS + 50));
assert.equal(reads, 2, 'one shared refresh, not one per page');
assert.deepEqual(await readRefreshBehind(cache, inFlight, 'source', timing, publisher('unused'), undefined), ['second'], 'the refresh replaced it');

const storedAt = clock; clock += 30_000;
const forced = await timed(readRefreshBehind(cache, inFlight, 'source', timing, publisher('third'), undefined, storedAt + 1));
assert.deepEqual(forced.value, ['third']); assert.ok(forced.ms >= PUBLISHER_MS - 5, 'an explicit refresh waits for the publisher');

clock += 200_000;
assert.deepEqual(await readRefreshBehind(cache, inFlight, 'source', timing, publisher('x', true), undefined), ['third']);
await new Promise((resolve) => setTimeout(resolve, PUBLISHER_MS + 50));
assert.deepEqual(await readRefreshBehind(cache, inFlight, 'source', timing, publisher('fourth'), undefined), ['third'], 'a failed refresh keeps the previous read');
await new Promise((resolve) => setTimeout(resolve, PUBLISHER_MS + 50));

clock += 34 * 60_000; // older than fresh + refresh-behind (33 min): it is gone, and the page waits as on a cold start
const expired = await timed(readRefreshBehind(cache, inFlight, 'source', timing, publisher('fifth'), undefined));
assert.deepEqual(expired.value, ['fifth']); assert.ok(expired.ms >= PUBLISHER_MS - 5);
// An explicit refresh does not wait for a refresh that stalled behind the page, and the stalled one cannot overwrite it.
clock += 200_000;
let released: (value: string[]) => void = () => {};
assert.deepEqual(await readRefreshBehind(cache, inFlight, 'source', timing, () => new Promise<string[]>(resolve => { released = resolve; })), ['fifth']);
await new Promise(resolve => setTimeout(resolve, 5));
const past = await timed(readRefreshBehind(cache, inFlight, 'source', timing, publisher('sixth'), undefined, clock));
assert.deepEqual(past.value, ['sixth']); assert.ok(past.ms < PUBLISHER_MS * 2);
released(['stalled']); await new Promise(resolve => setTimeout(resolve, 5));
assert.deepEqual(await readRefreshBehind(cache, inFlight, 'source', timing, publisher('unused')), ['sixth']);
console.log(`News refresh-behind: after idle a page answered in ${afterIdle.ms.toFixed(1)} ms instead of waiting ${PUBLISHER_MS} ms for the publisher; one shared refresh; explicit refresh and aged-out reads still wait.`);
