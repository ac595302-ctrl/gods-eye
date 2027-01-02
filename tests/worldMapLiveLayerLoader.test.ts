import assert from 'node:assert/strict';
import { WorldMapLiveLayerLoader, boundedLayerResults } from '../src/features/world-map/ui/liveLayerLoader';

const loader = new WorldMapLiveLayerLoader();
let calls = 0;
let resolveFirst: ((value: string) => void) | undefined;

const first = loader.run({
  layer: 'regional-news',
  scope: 'africa',
  enabled: true,
  load: ({ signal, generation, isCurrent }) => new Promise<string>((resolve, reject) => {
    calls += 1;
    resolveFirst = resolve;
    signal.addEventListener('abort', () => reject(signal.reason));
    assert.equal(generation, 1);
    assert.equal(isCurrent(), true);
  }),
});
const duplicate = loader.run({
  layer: 'regional-news',
  scope: 'africa',
  enabled: true,
  load: async () => {
    calls += 1;
    return 'duplicate';
  },
});

assert.ok(first && duplicate);
assert.equal(first.promise, duplicate.promise, 'one owner shares one in-flight request per layer and scope');
assert.equal(calls, 0, 'the producer is deferred to the request turn');
await Promise.resolve();
assert.equal(calls, 1);

loader.cancel('regional-news', 'africa');
await assert.rejects(first.promise);
assert.equal(loader.isCurrent('regional-news', 'africa', first.generation), false, 'cancellation invalidates late writes');
resolveFirst?.('too late');

const disabled = loader.run({
  layer: 'sports-news',
  scope: 'nfl',
  enabled: false,
  load: async () => {
    calls += 1;
    return 'should not run';
  },
});
assert.equal(disabled, null, 'disabled layers make zero provider calls');
assert.equal(calls, 1);

const fresh = loader.run({
  layer: 'regional-news',
  scope: 'africa',
  enabled: true,
  load: async ({ generation, isCurrent }) => {
    assert.equal(generation, 3, 'a cancelled generation cannot be reused');
    assert.equal(isCurrent(), true);
    return 'fresh';
  },
});
assert.ok(fresh);
assert.equal(await fresh.promise, 'fresh');
let lateSignal: AbortSignal | undefined;
const late = loader.run({
  layer: 'primary-news', scope: 'world', enabled: true,
  load: async ({signal}) => { lateSignal = signal; return 'after leaving'; },
})!;
await Promise.resolve();
loader.suspend();
assert.ok(lateSignal?.aborted, 'a hidden screen releases its pending provider read');
await late.promise;
assert.ok(!loader.isCurrent('primary-news', 'world', late.generation), 'late completion cannot publish');
const resumed = loader.run({
  layer: 'primary-news', scope: 'world', enabled: true, load: async () => 'resumed',
});
assert.equal(await resumed?.promise, 'resumed', 'an interrupted scope can run again');
assert.equal(loader.isCurrent('regional-news', 'africa', fresh.generation), true, 'the settled generation remains valid until superseded');
assert.equal(loader.run({
  layer: 'regional-news', scope: 'africa', enabled: true,
  load: async () => 'unnecessary refresh',
}), null, 'unrelated layer updates must not refetch a recently completed layer');
loader.cancel('regional-news', 'africa');
assert.equal(loader.isCurrent('regional-news', 'africa', fresh.generation), false, 'disabling a settled layer invalidates deferred side effects');
assert.deepEqual(boundedLayerResults([1, 2, 3], 2), [1, 2]);

const beforeStart = loader.run({
  layer: 'sports-news', scope: 'nba', enabled: true,
  load: async () => { throw new Error('cancelled producer must never start'); },
});
assert.ok(beforeStart);
loader.cancelAll();
await assert.rejects(beforeStart.promise, { name: 'AbortError' });

console.log('World Map live-layer loader contracts passed.');

const leagues = new WorldMapLiveLayerLoader();
let leagueCalls = 0;
const league = {layer:'sports-news',scope:'league',enabled:true,load:async()=>++leagueCalls};
assert.equal(await leagues.run(league)?.promise,1);
for (let pass=0;pass<4;pass++) {
  leagues.suspend();
  assert.equal(leagues.run(league),null);
}
assert.equal(await leagues.run({...league,maxAgeMs:0})?.promise,2,'an explicit read bypasses the completed scope');
leagues.cancel('sports-news','league');
assert.equal(await leagues.run(league)?.promise,3,'turning the layer off retires its generation');
leagues.cancelAll();

const scopes = new WorldMapLiveLayerLoader();
const primary = scopes.run({...league, layer:'primary-news',scope:'world'})!;
const sports = scopes.run(league)!;
scopes.suspend('sports-news');
await assert.rejects(sports.promise,{name:'AbortError'});
assert.ok(await primary.promise,'hiding sports alone does not interrupt the news layer');
scopes.cancelAll();

const sweeps = new WorldMapLiveLayerLoader();
const now = Date.now;
try {
  let time = 1_000_000;
  Date.now = () => time;
  const unavailable = { layer: 'sports-news', scope: 'nba', enabled: true, retryRequestedAt: 0,
    load: async () => { throw Error('offline'); } };
  await assert.rejects(sweeps.run(unavailable)!.promise, /offline/);
  sweeps.suspend();
  time += 500;
  assert.equal(sweeps.run(unavailable), null, 'a quick return does not repeat a failed sweep');
  const explicit = { ...unavailable, retryRequestedAt: time, maxAgeMs: 0 };
  await assert.rejects(sweeps.run(explicit)!.promise, /offline/, 'manual refresh still reaches the source');
  assert.equal(sweeps.run(explicit), null, 'the same refresh is not replayed on resume');
  time += 15_000;
  await assert.rejects(sweeps.run(explicit)!.promise, /offline/, 'backoff expires on its own');
  sweeps.cancel('sports-news', 'nba');
  assert.equal(await sweeps.run({ ...unavailable, load: async () => 'ready' })?.promise, 'ready');
} finally {
  Date.now = now;
}
