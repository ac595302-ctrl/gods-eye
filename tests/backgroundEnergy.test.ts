import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Background work follows the computer's power and heat; what the operator starts does not.
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-energy-'));
process.env.GODS_EYE_DATA_DIR = folder;
const { backgroundEnergy, onBackgroundEnergy, setSaveOnBattery, backgroundEnergyStatus, windowVisible, reportDesktopPower } = await import('../src/server/power/backgroundEnergy');
const { collectorPace } = await import('../src/features/global-feed/server/ingestion/newsCollector');
const { createEmbeddingAutoIndexer } = await import('../src/platform/memory/server/embedding/embeddingAutoIndexer');
const { scheduleQuietMaintenance } = await import('../src/platform/memory/server/quietMaintenance');
const { setWorkerBackground } = await import('../src/platform/memory/server/embedding/embeddingModelWorker');

assert.equal(backgroundEnergy(), 'normal', 'no report (a server, a computer without a battery): as before');
assert.equal(windowVisible(), true, 'unknown counts as visible');
let changes = 0; const stop = onBackgroundEnergy(() => { changes++; });
(process as NodeJS.EventEmitter).emit('gods-eye-power', { type: 'power', battery: true, thermal: 'nominal', visible: false });
assert.equal(backgroundEnergy(), 'reduced'); assert.equal(windowVisible(), false); assert.equal(changes, 1);
(process as NodeJS.EventEmitter).emit('gods-eye-power', { battery: 'yes' });
assert.equal(backgroundEnergy(), 'reduced', 'a malformed report changes nothing');
setSaveOnBattery(false); assert.equal(backgroundEnergy(), 'normal', 'the owner can turn saving off'); assert.equal(backgroundEnergyStatus().battery, true);
assert.equal(JSON.parse(fs.readFileSync(path.join(folder, 'background-energy.json'), 'utf8')).saveOnBattery, false);
setSaveOnBattery(true);
reportDesktopPower({ battery: false, thermal: 'serious' }); assert.equal(backgroundEnergy(), 'paused', 'heat pauses even when plugged in');
reportDesktopPower({ battery: false, thermal: 'nominal' }); assert.equal(backgroundEnergy(), 'normal'); stop();

assert.equal(collectorPace(50e9, 'full', 'reduced'), 'battery'); assert.equal(collectorPace(50e9, 'full', 'paused'), 'hot');
assert.equal(collectorPace(1e9, 'full', 'reduced'), 'paused', 'a full disk still stops collection'); assert.equal(collectorPace(50e9, 'battery', 'normal'), 'full');

// Indexing waits with a stated reason and starts again by itself.
{
  const timers: Array<{ fn: () => void; ms: number }> = []; let energy: 'normal' | 'reduced' | 'paused' = 'reduced', changed = 0, scans = 0;
  const fire = async () => { const next = timers.shift()!; next.fn(); await new Promise((resolve) => setTimeout(resolve, 0)); return next.ms; };
  const report = { sources: 0, checked: 0, indexed: 0, skipped: 0, failed: 0, partial: 0, removed: 0, errors: [], stoppedEarly: false };
  let mark = 'a';
  const indexer = { enabled: true, busy: false, async run() { return report; }, async runLeads() { scans++; return { leads: 0, checked: 500, exhausted: true }; }, async runChanged() { changed++; return { ...report, more: false, started: false }; }, markChangesFrom() {} };
  const auto = createEmbeddingAutoIndexer({ indexer: indexer as never, provider: { availability: async () => ({ available: true }) }, allowed: () => true, energy: () => energy, changeMarker: () => mark, idleDelayMs: 600_000,
    setTimer: (fn, ms) => { timers.push({ fn, ms }); return {}; }, clearTimer: () => { timers.length = 0; } });
  auto.start(); await fire();
  assert.deepEqual([auto.status().state, auto.status().reason, scans], ['waiting', 'Waits until this computer is plugged in.', 0]);
  assert.equal(timers[0].ms, 120_000, 'looks again within two minutes');
  energy = 'normal'; await fire(); assert.equal(scans, 1, 'the first pass covers every record'); assert.equal(auto.status().reason, undefined);
  // The regression: each new article started another scan of every source.
  for (let i = 0; i < 5; i++) { mark = 'b' + i; assert.equal(await fire(), 600_000, 'new records are gathered'); }
  assert.deepEqual([scans, changed], [1, 5], 'a change is read from the change list, not by scanning everything again');
  auto.stop();
}
// Storage upkeep waits, past its deadline too.
{
  let allowed = false, runs = 0;
  const job = scheduleQuietMaintenance({ run: async () => { runs++; }, lastActivityAt: () => 0, allowed: () => allowed, firstDelayMs: 0, quietMs: 0, latestMs: 0, intervalMs: 60_000, pollMs: 5 });
  await new Promise((resolve) => setTimeout(resolve, 60)); assert.equal(runs, 0);
  allowed = true; await new Promise((resolve) => setTimeout(resolve, 60)); assert.equal(runs, 1); job.stop();
}
// A run that may go on later stops as soon as the person is back (World Map place names, 20 Dec 2026).
{
  let back = false, stoppedRuns = 0, last = 0;
  const job = scheduleQuietMaintenance({ run: (signal) => new Promise<void>((resolve) => { signal.addEventListener('abort', () => { stoppedRuns++; resolve(); }); }),
    lastActivityAt: () => last, stopWhen: (startedAt) => back && last > startedAt, firstDelayMs: 0, quietMs: 20, latestMs: Number.POSITIVE_INFINITY, intervalMs: 60_000, pollMs: 5 });
  await new Promise((resolve) => setTimeout(resolve, 60)); assert.equal(job.running, true); assert.equal(stoppedRuns, 0);
  back = true; last = Date.now() + 1; await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(stoppedRuns, 1, 'the run was told to stop'); assert.equal(job.running, false); job.stop();
}
// Indexing runs on the efficiency cores and a search takes the worker back.
{
  const calls: string[][] = []; const run = (file: string, args: string[]) => { calls.push([file, ...args]); };
  setWorkerBackground(42, true, 'darwin', run); setWorkerBackground(42, false, 'darwin', run); setWorkerBackground(undefined, true, 'darwin', run);
  assert.deepEqual(calls, [['/usr/sbin/taskpolicy', '-b', '-p', '42'], ['/usr/sbin/taskpolicy', '-B', '-p', '42']]);
}
fs.rmSync(folder, { recursive: true, force: true });
console.log('Background energy tests passed.');
