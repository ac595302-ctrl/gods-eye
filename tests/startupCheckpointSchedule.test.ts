import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { scheduleStartupCheckpoint, type StartupCheckpointOutcome } from '../src/platform/memory/server/startupCheckpoint';

// The start-up checkpoint waits for a quiet moment, bounded by a deadline and by WAL growth, and the app connection's
// automatic checkpoint stays off from scheduling until the worker settles (26 Nov 2026).
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-startup-checkpoint-'));
const keepAlive = setInterval(() => {}, 1000); // the scheduler's own timer is unref'd, as the server keeps the loop alive
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
function fixture(name: string) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, ''); fs.writeFileSync(file + '-wal', Buffer.alloc(1024));
  const states: boolean[] = [];
  return { file, states, connection: { path: file, setAutomaticCheckpoint: (enabled: boolean) => { states.push(enabled); } } };
}
const timing = { earliestMs: 60, quietMs: 40, latestMs: 400, walGrowthCapBytes: 64 * 1024, pollMs: 10 };

{ // Constant requests: it waits for the deadline, never earlier; automatic checkpoint is off until the run settles.
  const { connection, states } = fixture('busy.sqlite');
  let ranAt = 0; const scheduledAt = Date.now();
  const handle = scheduleStartupCheckpoint({ ...timing, connection, lastActivityAt: () => Date.now(), run: async () => { ranAt = Date.now(); assert.deepEqual(states, [false]); await sleep(20); return { busy: 0 }; } });
  const outcome = await handle.settled as StartupCheckpointOutcome;
  assert.equal(outcome.reason, 'deadline');
  assert.ok(ranAt - scheduledAt >= timing.latestMs, `waited ${ranAt - scheduledAt} ms`);
  assert.deepEqual(states, [false, true]);
}
{ // Requests stop: it runs after the earliest time plus the quiet period.
  const { connection } = fixture('idle.sqlite');
  const activeUntil = Date.now() + 100;
  const outcome = await scheduleStartupCheckpoint({ ...timing, connection, lastActivityAt: () => Math.min(Date.now(), activeUntil), run: async () => ({ busy: 0 }) }).settled as StartupCheckpointOutcome;
  assert.equal(outcome.reason, 'idle');
  assert.ok(outcome.waitedMs >= 100 + timing.quietMs && outcome.waitedMs < timing.latestMs, `waited ${outcome.waitedMs} ms`);
}
{ // WAL growth past the cap starts it at once, before the earliest time; an initial large WAL does not count.
  const { connection, file } = fixture('growth.sqlite');
  fs.writeFileSync(file + '-wal', Buffer.alloc(512 * 1024));
  const handle = scheduleStartupCheckpoint({ ...timing, earliestMs: 10_000, latestMs: 20_000, connection, lastActivityAt: () => Date.now(), run: async () => ({ busy: 0 }) });
  await sleep(40);
  fs.appendFileSync(file + '-wal', Buffer.alloc(timing.walGrowthCapBytes));
  const outcome = await handle.settled as StartupCheckpointOutcome;
  assert.equal(outcome.reason, 'wal-cap');
  assert.ok(outcome.waitedMs < 1000, `waited ${outcome.waitedMs} ms`);
}
{ // A failed run restores the automatic checkpoint and reports the error.
  const { connection, states } = fixture('failed.sqlite');
  const outcome = await scheduleStartupCheckpoint({ ...timing, latestMs: 20, connection, lastActivityAt: () => Date.now(), run: async () => { throw Error('worker failed'); } }).settled as StartupCheckpointOutcome;
  assert.equal((outcome.error as Error).message, 'worker failed');
  assert.deepEqual(states, [false, true]);
}
{ // Shutdown before it starts: it never runs, and the automatic checkpoint is restored. A running one is aborted.
  const { connection, states } = fixture('stopped.sqlite');
  let ran = false;
  const handle = scheduleStartupCheckpoint({ ...timing, connection, lastActivityAt: () => Date.now(), run: async () => { ran = true; return {}; } });
  handle.stop();
  assert.equal(await handle.settled, undefined);
  await sleep(timing.latestMs + 50);
  assert.equal(ran, false); assert.deepEqual(states, [false, true]);
  const running = fixture('aborted.sqlite');
  let aborted = false;
  const second = scheduleStartupCheckpoint({ ...timing, latestMs: 10, connection: running.connection, lastActivityAt: () => Date.now(), run: (signal) => new Promise((_, reject) => signal.addEventListener('abort', () => { aborted = true; reject(Error('cancelled')); })) });
  await sleep(60); second.stop(); await second.settled;
  assert.equal(aborted, true); assert.deepEqual(running.states, [false, true]);
}
{ // An in-memory store has no WAL: nothing is scheduled and its setting is not touched.
  const states: boolean[] = [];
  const handle = scheduleStartupCheckpoint({ connection: { path: ':memory:', setAutomaticCheckpoint: (enabled) => { states.push(enabled); } }, lastActivityAt: () => 0, run: async () => ({}) });
  assert.equal(await handle.settled, undefined); assert.deepEqual(states, []);
}
clearInterval(keepAlive); fs.rmSync(dir, { recursive: true, force: true });
console.log('Start-up checkpoint: waits for quiet (bounded by deadline and WAL growth), keeps app commits from checkpointing until it settles, and restores the setting on failure or shutdown.');
