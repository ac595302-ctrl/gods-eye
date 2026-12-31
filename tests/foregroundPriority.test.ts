import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createForegroundPriority } from '../src/server/foregroundPriority';

// Views first (24 Nov 2026): background slices wait while a view's request is in flight, then a short quiet time,
// but never longer than the bounded wait. A fake clock: no real time passes.
let now = 0;
// Delivery uses the same clock as the wait. A real zero-delay timer can run
// after an entire 1.2 s synthetic window when setImmediate drains quickly.
let onTick: (() => void) | undefined;
const clock = { now: () => now, sleep: async (ms: number) => {
  now += ms;
  onTick?.();
  await new Promise((resolve) => setImmediate(resolve));
} };
const { tracker, yieldToForeground, state } = createForegroundPriority(clock);
const request = (url: string, accept = 'text/html') => { const res = new EventEmitter(); tracker({ originalUrl: url, url, headers: { accept } } as any, res as any, () => undefined); return res; };

// Nothing in flight: a background slice goes on at once.
let start = now; await yieldToForeground(); assert.equal(now - start, 0);

// A view request in flight holds background work until it ends, plus the quiet time.
const view = request('/api/news/feed?topic=WORLD');
assert.equal(state().inFlight, 1);
start = now;
let finishedAt = -1;
onTick = () => {
  if (now - start < 300) return;
  onTick = undefined;
  finishedAt = now;
  view.emit('finish');
};
await yieldToForeground({ quietMs: 150, maxWaitMs: 10_000 });
assert.ok(finishedAt >= start + 300, 'a live request still holds the slice after the initial quiet period');
assert.ok(now - start < 10_000, 'it ended because the view finished, not at the bound');
assert.equal(state().inFlight, 0, 'finish ends the request once');
view.emit('close'); assert.equal(state().inFlight, 0, 'a later close does not count it twice');
assert.ok(now - finishedAt >= 150 && now - finishedAt < 200, 'background waits one quiet period after the view finishes');

// A request that never ends cannot starve background work: the wait is bounded.
request('/assets/index.js');
start = now; await yieldToForeground({ maxWaitMs: 1_000 }); assert.ok(now - start >= 1_000 && now - start < 1_100, 'bounded wait');
// One that is still open after 1.2 s waits for something outside this thread (a news index, a reader process), so it
// holds nothing any more: four articles took 9.1 s to reach Memory beside a 25 s look for new reports (23 Dec 2026).
start = now; await yieldToForeground({ maxWaitMs: 3_000 }); assert.ok(now - start < 300, `an old request holds no slice (${now - start} ms)`);
start = now; await yieldToForeground(); assert.equal(now - start, 0, 'nor the next one');
assert.equal(state().inFlight, 1, 'it still counts as a person who is here');

// Streams and the client's own background posts are not views.
const before = state().inFlight;
request('/api/news/canonical/auto-project-batch'); request('/api/news/canonical/auto-project-current'); request('/api/research/stream'); request('/api/x', 'text/event-stream');
assert.equal(state().inFlight, before);
// While a held job runs (a checkpoint writing into the store), background slices wait for it, boundedly, even with no
// view in flight; a failed job releases them too.
{
  const priority = createForegroundPriority(clock);
  let finish!: () => void;
  const job = priority.holdBackgroundDuring(new Promise<void>((resolve) => { finish = resolve; }));
  assert.equal(priority.state().holds, 1);
  start = now;
  onTick = () => {
    if (now - start < 2_000) return;
    onTick = undefined;
    finish();
  };
  await priority.yieldToForeground();
  assert.equal(onTick, undefined, 'the held job completed before background work resumed');
  await job;
  assert.ok(now - start >= 2_000 && now - start < 60_000, 'it waited for the job, not for the bound');
  assert.equal(priority.state().holds, 0, 'a finished job is released');
  priority.holdBackgroundDuring(new Promise<void>(() => undefined));
  start = now; await priority.yieldToForeground({ holdMaxMs: 5_000 }); assert.ok(now - start >= 5_000 && now - start < 5_100, 'a job that never ends holds at most the bound');
  const failing = createForegroundPriority(clock);
  await failing.holdBackgroundDuring(Promise.reject(Error('disk'))).catch(() => undefined);
  await new Promise((resolve) => setImmediate(resolve));
  start = now; await failing.yieldToForeground(); assert.equal(now - start, 0, 'a failed job holds nothing');
}
console.log('Foreground priority: background slices wait for views, briefly and boundedly; streams and background posts do not count; held jobs hold background slices.');
