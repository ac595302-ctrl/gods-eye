import assert from 'node:assert/strict';
import { TrafficCameraSourceCache } from '../src/features/world-map/server/cameras/sourceCache';

let clock = 0, loads = 0;
const cache = new TrafficCameraSourceCache(() => clock);
const inventory = { cameras: Array.from({ length: 1000 }, (_, id) => ({ id })) };
const load = async () => { loads++; await Promise.resolve(); return inventory; };
const regions = await Promise.all(Array.from({ length: 5 }, () => cache.read('nyc', load)));
assert.equal(loads, 1, 'five boroughs share one cold inventory load');
for (const result of regions) assert.equal(result, inventory, 'full exact inventory is preserved');
assert.equal(await cache.read('nyc', load), inventory);
assert.equal(loads, 1);
clock = 300_000;
await cache.read('nyc', load); assert.equal(loads, 2, 'expired inventory is refreshed');
assert.deepEqual(await cache.read('seattle', async () => ({ cameras: [] })), { cameras: [] }, 'upstreams stay isolated');

let attempts = 0;
const retry = async () => { if (++attempts === 1) throw new Error('offline'); return inventory; };
await assert.rejects(cache.read('retry', retry), /offline/);
assert.equal(await cache.read('retry', retry), inventory, 'failed flights do not poison later loads');
assert.equal(attempts, 2);

const large = 'x'.repeat(4 * 1024 * 1024 + 1);
assert.equal(await cache.read('large', async () => large), large, 'retention ceiling never truncates fresh results');
assert.ok(cache.stats().bytes <= 4 * 1024 * 1024);
let finish!: (value: string) => void;
const pending = cache.read('pending', () => new Promise<string>(resolve => { finish = resolve; }));
await Promise.resolve(); cache.clear(); finish('obsolete'); await pending;
assert.equal(cache.stats().entries, 0, 'clear cannot be undone by an older pending read');
assert.equal(await cache.read('pending', async () => 'fresh'), 'fresh');
console.log('Camera source cold-load coalescing, exact data, TTL, retry, retention and clear ownership passed.');
