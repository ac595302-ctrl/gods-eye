import assert from 'node:assert/strict';
import { MemoryLayerReader, type MemoryLayerReadState } from '../src/features/world-map/runtime/memoryLayerReader';

type Deferred<T> = { promise: Promise<T>; resolve(value: T): void };
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

// Manually driven frames and responses let the test observe concurrency, intermediate
// pictures, catalog order and late completions without clocks, the network or a profile.
let nextFrame = 0, active = 0, maxActive = 0;
const frames = new Map<number, () => void>();
const pictures: MemoryLayerReadState<string>[] = [];
const requests: Array<{ ref: string; signal: AbortSignal; result: Deferred<string | null> }> = [];
let catalog = ['a', 'b', 'c', 'd'];
let listCalls = 0;
const reader = new MemoryLayerReader<string, string>({
  list: async () => { listCalls++; return catalog; },
  receive: (ref, signal) => {
    active++; maxActive = Math.max(active, maxActive);
    const result = deferred<string | null>();
    requests.push({ ref, signal, result });
    return result.promise.finally(() => { active--; });
  },
  publish: state => pictures.push(state),
  requestFrame: callback => { const id = ++nextFrame; frames.set(id, callback); return id; },
  cancelFrame: id => { frames.delete(id); },
});
const tick = () => { const callbacks = [...frames.values()]; frames.clear(); callbacks.forEach(callback => callback()); };
const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

reader.refresh();
reader.refresh();
assert.equal(frames.size, 1, 'one frame starts a burst of invalidations');
tick(); await settle();
assert.equal(listCalls, 1);
assert.deepEqual(requests.map(request => request.ref), ['a', 'b']);
assert.equal(maxActive, 2, 'at most two record reads run at once');

requests[1].result.resolve('B'); await settle();
requests[0].result.resolve('A'); await settle();
assert.deepEqual(requests.map(request => request.ref), ['a', 'b', 'c', 'd']);
assert.equal(frames.size, 1, 'multiple completions publish together in one frame');
tick();
assert.deepEqual(pictures.at(-1), { rows: ['A', 'B'], loading: true, unavailable: 0, failed: false }, 'results keep catalog order and appear before the last read');

// A Memory invalidation removes the old picture immediately. Even if an aborted
// transport ignores its signal, its completion cannot reintroduce a withdrawn layer.
catalog = ['new', 'denied'];
reader.refresh();
assert.deepEqual(pictures.at(-1), { rows: [], loading: true, unavailable: 0, failed: false });
assert.equal(requests[2].signal.aborted, true);
requests[2].result.resolve('stale C');
requests[3].result.resolve('stale D');
await settle();
tick(); await settle();
assert.deepEqual(requests.slice(4).map(request => request.ref), ['new', 'denied']);
assert.equal(pictures.at(-1)?.rows.length, 0, 'retired work cannot publish after withdrawal');
requests[5].result.resolve(null);
requests[4].result.resolve('new revision');
await settle(); tick();
assert.deepEqual(pictures.at(-1), { rows: ['new revision'], loading: false, unavailable: 1, failed: false });

reader.refresh(); tick(); await settle();
const pending = requests.slice(6);
reader.stop();
const stoppedAt = pictures.length;
pending.forEach(request => { assert.equal(request.signal.aborted, true); request.result.resolve('too late'); });
await settle(); tick();
assert.equal(pictures.length, stoppedAt, 'unmounted reads cannot publish');
console.log('memoryLayerReader: bounded progressive reads, invalidation and cleanup');
