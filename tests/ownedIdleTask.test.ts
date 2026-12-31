import assert from 'node:assert/strict';
import { scheduleOwnedIdleTask } from '../src/utils/ownedIdleTask';
const timers = new Map<number, () => void>(), idle = new Map<number, () => void>();
let id = 0, calls = 0;
const environment = {
  setTimer: (callback: () => void, delay: number) => { assert.equal(delay, 15000); timers.set(++id, callback); return id; },
  clearTimer: (handle: number) => { timers.delete(handle); },
  requestIdle: (callback: () => void, timeout: number) => { assert.equal(timeout, 5000); idle.set(++id, callback); return id; },
  cancelIdle: (handle: number) => { idle.delete(handle); },
};
const beforeTimer = scheduleOwnedIdleTask(() => calls++, 15000, 5000, environment);
const staleTimer = [...timers.values()][0];
beforeTimer(); beforeTimer(); staleTimer();
assert.equal(timers.size, 0); assert.equal(idle.size, 0); assert.equal(calls, 0);
const beforeIdle = scheduleOwnedIdleTask(() => calls++, 15000, 5000, environment);
[...timers.values()][0]();
const staleIdle = [...idle.values()][0];
beforeIdle(); staleIdle();
assert.equal(idle.size, 0); assert.equal(calls, 0, 'Even an already queued callback cannot start a retired owner.');
const fallback = scheduleOwnedIdleTask(() => calls++, 15000, 5000, { ...environment, requestIdle: undefined });
[...timers.values()][0]();
assert.equal(calls, 1); fallback();
console.log('Deferred startup retires its timer and idle callback without starting abandoned work.');
