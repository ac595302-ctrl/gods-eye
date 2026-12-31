import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { SharedNewsRequests } from '../src/features/global-feed/server/ingestion/cache/sharedNewsRequests';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(yes => { resolve = yes; });
  return { promise, resolve };
}
const tick = () => new Promise<void>(resolve => setImmediate(resolve));
const pool = new SharedNewsRequests();

// Cancel even before the deferred producer starts, including same-turn abort.
{
  let calls = 0;
  const owner = new AbortController();
  const work = pool.run('queued', async () => ++calls, owner.signal);
  owner.abort();
  await assert.rejects(work, { name: 'AbortError' });
  await tick();
  assert.equal(calls, 0);
  assert.equal(getEventListeners(owner.signal, 'abort').length, 0);
  await assert.rejects(pool.run('queued', async () => ++calls, owner.signal), { name: 'AbortError' });
  assert.equal(calls, 0);
}

// Signal-less background consumers retain ownership, and completion detaches.
{
  const result = deferred<string>();
  const owner = new AbortController();
  let upstream!: AbortSignal;
  let calls = 0;
  const first = pool.run('shared', signal => { calls++; upstream = signal; return result.promise; }, owner.signal);
  const background = pool.run('shared', async () => 'wrong');
  await tick();
  owner.abort(new Error('left'));
  await assert.rejects(first, /left/);
  assert.equal(upstream.aborted, false);
  assert.equal(calls, 1);
  assert.equal(getEventListeners(owner.signal, 'abort').length, 0);
  result.resolve('useful');
  assert.equal(await background, 'useful');
  assert.equal(upstream.aborted, false, 'successful completion must not abort upstream');
  assert.equal(await pool.run('shared', async () => 'next'), 'next', 'pool retains no completed values');
}

// Final departure detaches synchronously. A late uncooperative producer cannot
// replace/remove a newer operation, and both generations remain observed.
{
  const oldValue = deferred<string>();
  const newValue = deferred<string>();
  const owner = new AbortController();
  let oldSignal!: AbortSignal;
  let fresh!: Promise<string>;
  const old = pool.run('rejoin', signal => {
    oldSignal = signal;
    signal.addEventListener('abort', () => { fresh = pool.run('rejoin', () => newValue.promise); }, { once: true });
    return oldValue.promise;
  }, owner.signal);
  await tick();
  owner.abort();
  await assert.rejects(old, { name: 'AbortError' });
  assert.equal(oldSignal.aborted, true);
  oldValue.resolve('obsolete');
  await tick();
  const joiner = pool.run('rejoin', async () => 'wrong');
  newValue.resolve('current');
  assert.equal(await fresh, 'current');
  assert.equal(await joiner, 'current');
}

// Failures are observable to all consumers and leave the key reusable.
{
  const owner = new AbortController();
  const first = pool.run('failure', async () => { throw new Error('provider down'); }, owner.signal);
  const second = pool.run('failure', async () => 'wrong');
  await Promise.all([assert.rejects(first, /provider down/), assert.rejects(second, /provider down/)]);
  assert.equal(getEventListeners(owner.signal, 'abort').length, 0);
  assert.equal(await pool.run('failure', async () => 'recovered'), 'recovered');
}
console.log('Shared news consumer ownership, re-entry and cleanup passed.');
