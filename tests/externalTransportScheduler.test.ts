import assert from 'node:assert/strict';
import test from 'node:test';
import { ExternalTransportQueueFullError, ExternalTransportScheduler } from '../src/platform/network/server/externalTransportScheduler';

const turn = () => new Promise<void>(resolve => setImmediate(resolve));
const limits = (concurrency = 1, perHost = 1, maxQueued = 100) => ({ concurrency, perHost, maxQueued, foregroundBurst: 3 });

await test('foreground first, background minimum allocation, FIFO and host round-robin', async () => {
  const scheduler = new ExternalTransportScheduler(limits());
  const releaseBlocker = await scheduler.acquire('blocker');
  const order: string[] = [];
  const queue = (host: string, id: string, priority: 'foreground' | 'background') => scheduler.acquire(host, priority).then(release => {
    order.push(id); release();
  });
  const jobs = [
    queue('a', 'background-1', 'background'),
    queue('a', 'a1', 'foreground'),
    queue('a', 'a2', 'foreground'),
    queue('b', 'b1', 'foreground'),
    queue('b', 'b2', 'foreground'),
    queue('a', 'background-2', 'background'),
    queue('a', 'a3', 'foreground'),
    queue('a', 'a4', 'foreground'),
  ];
  releaseBlocker();
  await Promise.all(jobs);
  assert.deepEqual(order, ['a1', 'b1', 'background-1', 'b2', 'a2', 'a3', 'background-2', 'a4']);
  assert.deepEqual(scheduler.snapshot(), { active: 0, queued: 0, hosts: 0, activeHosts: 0 });
});

await test('queued cancellation settles promptly and does not consume the next slot', async () => {
  const scheduler = new ExternalTransportScheduler(limits());
  const release = await scheduler.acquire('a');
  const caller = new AbortController();
  const reason = new Error('fixture cancelled');
  const waiting = scheduler.acquire('b', 'foreground', caller.signal);
  caller.abort(reason);
  await assert.rejects(waiting, error => error === reason);
  assert.equal(scheduler.snapshot().queued, 0);
  const next = scheduler.acquire('c');
  release(); release();
  (await next)();
  assert.equal(scheduler.snapshot().active, 0, 'release must be idempotent');
  await assert.rejects(async () => scheduler.acquire('d', 'foreground', caller.signal), error => error === reason);
});

await test('global/per-host concurrency ceilings and busy-host head-of-line bypass', async () => {
  const scheduler = new ExternalTransportScheduler(limits(4, 2));
  let active = 0;
  let peak = 0;
  const perHost = new Map<string, number>();
  const peaks = new Map<string, number>();
  const jobs = Array.from({ length: 100 }, (_, i) => {
    const host = `host-${i % 5}`;
    return scheduler.acquire(host, i % 3 ? 'foreground' : 'background').then(async release => {
      active++;
      peak = Math.max(peak, active);
      const count = (perHost.get(host) ?? 0) + 1;
      perHost.set(host, count);
      peaks.set(host, Math.max(peaks.get(host) ?? 0, count));
      assert.ok(scheduler.snapshot().active <= 4);
      await turn();
      active--;
      perHost.set(host, perHost.get(host)! - 1);
      release();
    });
  });
  await Promise.all(jobs);
  assert.equal(peak, 4);
  assert.ok([...peaks.values()].every(count => count <= 2));
  assert.equal(scheduler.snapshot().queued, 0);

  const first = await scheduler.acquire('busy');
  const second = await scheduler.acquire('busy');
  const blocked = scheduler.acquire('busy');
  const other = await scheduler.acquire('other');
  assert.equal(scheduler.snapshot().active, 3, 'another host must bypass a saturated host');
  first(); second(); other(); (await blocked)();
});

await test('bounded queue rejects overload and retires cancelled host keys', async () => {
  const scheduler = new ExternalTransportScheduler(limits(1, 1, 2));
  const release = await scheduler.acquire('active');
  const caller = new AbortController();
  const pending = [scheduler.acquire('a', 'background', caller.signal), scheduler.acquire('b', 'foreground', caller.signal)];
  await assert.rejects(scheduler.acquire('overflow'), ExternalTransportQueueFullError);
  caller.abort();
  await Promise.all(pending.map(job => assert.rejects(job, { name: 'AbortError' })));
  release();
  assert.deepEqual(scheduler.snapshot(), { active: 0, queued: 0, hosts: 0, activeHosts: 0 });
});

await test('default host share leaves capacity for other publishers; every queued source remains eligible', async () => {
  const scheduler = new ExternalTransportScheduler();
  const busyReleases = await Promise.all(Array.from({ length: 6 }, () => scheduler.acquire('busy-publisher')));
  const completed = new Set<number>();
  const waiting = Array.from({ length: 60 }, (_, id) => scheduler.acquire('busy-publisher', id % 2 ? 'foreground' : 'background').then(release => {
    completed.add(id); release();
  }));
  await turn();
  assert.equal(scheduler.snapshot().active, 6, 'one publisher is bounded to six of the global 24 slots');
  assert.equal(scheduler.snapshot().queued, 60);
  const others = await Promise.all(Array.from({ length: 18 }, (_, id) => scheduler.acquire(`publisher-${id}`, id % 2 ? 'foreground' : 'background')));
  assert.equal(scheduler.snapshot().active, 24, 'global capacity stays at 24 with progress for other hosts');
  others.forEach(release => release());
  busyReleases.forEach(release => release());
  await Promise.all(waiting);
  assert.equal(completed.size, 60, 'host throttling must not omit any foreground or background source');
  assert.deepEqual(scheduler.snapshot(), { active: 0, queued: 0, hosts: 0, activeHosts: 0 });
});
