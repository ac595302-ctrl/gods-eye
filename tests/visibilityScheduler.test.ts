import assert from 'node:assert/strict';
import { startVisibilityOwnedInterval } from '../src/utils/visibilityScheduler';

let hidden = false;
let nextId = 1;
const timers = new Map<number, () => void>();
let visibilityListener: (() => void) | null = null;
let executions = 0;
const scheduler = startVisibilityOwnedInterval(
  async () => { executions += 1; },
  1_000,
  {
    environment: {
      isHidden: () => hidden,
      setTimer: (callback) => { const id = nextId++; timers.set(id, callback); return id; },
      clearTimer: (handle) => { timers.delete(handle as number); },
      subscribe: (callback) => { visibilityListener = callback; return () => { visibilityListener = null; }; },
    },
  },
);

assert.equal(timers.size, 1);
hidden = true;
visibilityListener?.();
assert.equal(timers.size, 0, 'hidden documents retain no recurring wake-up timer');
assert.equal(executions, 0);

hidden = false;
visibilityListener?.();
await Promise.resolve();
await Promise.resolve();
assert.equal(executions, 1, 'visibility resume refreshes immediately');
assert.equal(timers.size, 1, 'normal cadence resumes only after the task settles');

const [timerId, callback] = [...timers.entries()][0];
timers.delete(timerId);
callback();
await Promise.resolve();
await Promise.resolve();
assert.equal(executions, 2);
assert.equal(timers.size, 1);

scheduler.stop();
assert.equal(timers.size, 0);
assert.equal(visibilityListener, null);
assert.equal(scheduler.getStats().stopped, true);

console.log('Visibility-owned scheduler contracts passed.');

// Unattended window (another app has focus, no input for two minutes): a 3 s ticker waits 30 s; coming back cuts the wait.
{
  const { unattendedDelay } = await import('../src/utils/visibilityScheduler');
  let away = true, attention: (() => void) | null = null;
  const delays: number[] = [], pending = new Map<number, () => void>(); let id = 0;
  const ticker = startVisibilityOwnedInterval(() => {}, 3_000, { environment: {
    isHidden: () => false,
    setTimer: (callback, delayMs) => { delays.push(delayMs); pending.set(++id, callback); return id; },
    clearTimer: handle => { pending.delete(handle as number); },
    subscribe: () => () => {},
    isUnattended: () => away,
    subscribeAttention: callback => { attention = callback; return () => { attention = null; }; },
  } });
  assert.deepEqual(delays, [30_000], 'unattended: ten times slower');
  away = false; attention?.();
  assert.deepEqual(delays, [30_000, 3_000], 'back at the window: the normal cadence at once');
  assert.equal(pending.size, 1, 'the slow wait was replaced, not added to');
  ticker.stop(); assert.equal(attention, null);
  assert.equal(unattendedDelay(500), 5_000); assert.equal(unattendedDelay(30_000), 60_000); assert.equal(unattendedDelay(300_000), 300_000);
  console.log('Visibility scheduler: unattended windows tick slower and recover on focus or input.');
}

// The lease of a workflow that runs in a hidden window: it goes on at its own pace, and stopping it leaves nothing behind.
{
  const pending = new Map<number, () => void>(), delays: number[] = []; let id = 0, listeners = 0, beats = 0;
  const lease = startVisibilityOwnedInterval(() => { beats += 1; }, 60_000, { whileHidden: true, environment: {
    isHidden: () => true,
    setTimer: (callback, delayMs) => { delays.push(delayMs); pending.set(++id, callback); return id; },
    clearTimer: handle => { pending.delete(handle as number); },
    subscribe: () => { listeners += 1; return () => { listeners -= 1; }; },
    isUnattended: () => true,
  } });
  for (let turn = 0; turn < 3; turn += 1) { const [key, callback] = [...pending.entries()][0]; pending.delete(key); callback(); await Promise.resolve(); await Promise.resolve(); }
  assert.deepEqual([beats, delays, listeners], [3, [60_000, 60_000, 60_000, 60_000], 0], 'hidden: each minute, no faster and no slower');
  lease.stop(); assert.equal(pending.size, 0);
  console.log('Visibility scheduler: a job that must go on while hidden keeps its pace and ends with its owner.');
}
