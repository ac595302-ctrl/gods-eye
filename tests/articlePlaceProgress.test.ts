import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {placeProgressFile,scheduleArticlePlaceMaintenance,type PlaceProgress} from '../src/platform/memory/server/articlePlaceMaintenance';

// 3 Dec 2026: each app start read every article version again (bodies included) to find their places already current,
// about 20 minutes of disk reads on the operator's Mac. The point reached is kept per resolver version.
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'article-places-')), file = path.join(folder, 'article-places.json');
let now = Date.parse('2026-12-03T19:00:00Z');
const clock = () => now;
try {
  const first = placeProgressFile(file, 'v1', clock);
  assert.equal(first.load(), undefined, 'no saved point: start at the first row');
  first.save(400);
  now += 3_600_000;
  assert.equal(placeProgressFile(file, 'v1', clock).load(), 400, 'a restart goes on from the saved row');
  assert.equal(placeProgressFile(file, 'v2', clock).load(), undefined, 'a new resolver version checks every row again');
  now += 8 * 86_400_000;
  const weekLater = placeProgressFile(file, 'v1', clock);
  assert.equal(weekLater.load(), undefined, 'a week after the sweep began, a new sweep starts at the first row');
  weekLater.save(50);
  now += 60_000;
  assert.equal(placeProgressFile(file, 'v1', clock).load(), 50, 'and that new sweep is resumable');

  // The scheduler: 1,000 rows in pages of 200; the first run reads them all, a restart reads none of the checked ones.
  const total = 1000, calls: number[] = [];
  const run = (async (_store: unknown, input: { afterRowid?: number; limit?: number }) => {
    const from = input.afterRowid ?? 0, to = Math.min(total, from + (input.limit ?? 200));
    calls.push(from);
    return { dryRun: false, scanned: to - from, updated: 0, unchanged: to - from, skipped: 0, resolved: 0, needsReview: 0, unresolved: 0, hasMore: to < total, nextCursor: null, complete: to >= total, nextRowid: to };
  }) as never;
  let saved: number | undefined;
  const memory: PlaceProgress = { load: () => saved, save: (rowid) => { saved = rowid; } };
  const settle = async () => { for (let wait = 0; wait < 200; wait++) await new Promise(resolve => setTimeout(resolve, 2)); };
  const one = scheduleArticlePlaceMaintenance({} as never, { progress: memory, run, startDelayMs: 0, pauseMs: 0, idleMs: 1e9, batch: 200, log: () => {} });
  await settle(); one.stop();
  assert.deepEqual(calls, [0, 200, 400, 600, 800], 'the first pass reads every page once');
  assert.equal(saved, total, 'its end is saved');
  calls.length = 0;
  const two = scheduleArticlePlaceMaintenance({} as never, { progress: memory, run, startDelayMs: 0, pauseMs: 0, idleMs: 1e9, batch: 200, log: () => {} });
  await settle(); two.stop();
  assert.deepEqual(calls, [total], 'after a restart only rows added since are asked for');
} finally { fs.rmSync(folder, { recursive: true, force: true }); }
console.log('Article place upkeep keeps its point across restarts; a new resolver or a week starts a full sweep.');
