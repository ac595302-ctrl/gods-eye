import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createRequire} from 'node:module';
import {mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {AWAY_AFTER_MS, createOperatorPresence, followShellPresence} from '../src/server/power/operatorPresence.ts';
import {scheduleIdleMemory} from '../src/server/power/idleMemory.ts';

// Presence alone: the last request counts while the person is here; while away, five minutes before the shell noticed.
{
  let now = 10 * 60 * 60_000;
  const presence = createOperatorPresence({now: () => now});
  assert.equal(presence.quietSince(now - 1_000), now - 1_000);
  presence.away();
  const awayAt = now;
  now += 60_000;
  assert.equal(presence.quietSince(now - 1_000), awayAt - AWAY_AFTER_MS, 'a poll while away is not use');
  assert.equal(presence.quietSince(awayAt - 20 * 60_000), awayAt - 20 * 60_000, 'an older last request stays older');
  now += 60_000;
  presence.away();
  assert.equal(presence.quietSince(now), awayAt - AWAY_AFTER_MS, 'a second away keeps the first moment');
  presence.present();
  assert.equal(presence.quietSince(now - 5), now - 5);
}

// A collection just before a burst of work does not leave the room that burst took for ten quiet minutes (19 Dec 2026).
{
  const MB = 2 ** 20;
  let now = 50 * 60 * 60_000, total = 200 * MB, collections = 0;
  const lastRequest = now - 10 * 60_000;
  const idle = scheduleIdleMemory({lastActivityAt: () => lastRequest, now: () => now, pollMs: 3_600_000,
    collect: () => { collections += 1; total = 100 * MB; }, heap: () => ({used: 80 * MB, total})});
  try {
    idle.poll(); assert.equal(collections, 1);
    total = 190 * MB; now += 60_000; idle.poll(); assert.equal(collections, 1, 'not within three minutes of the last one');
    now += 2 * 60_000; idle.poll(); assert.equal(collections, 2, '90 MB more is given back after three minutes');
    total = 140 * MB; now += 5 * 60_000; idle.poll(); assert.equal(collections, 2, '40 MB more waits for the ten minutes');
    now += 5 * 60_000; idle.poll(); assert.equal(collections, 3);
  } finally { idle.stop(); }
}

// The caches that serve the next click wait for a longer absence than the heap (20 Dec 2026).
{
  let now = 10_000_000, lastRequest = now, total = 200 * 2 ** 20, released = 0, collections = 0, away = false;
  const idle = scheduleIdleMemory({lastActivityAt: () => lastRequest, now: () => now, pollMs: 3_600_000, release: [() => { released += 1; }],
    mayRelease: quiet => away || quiet >= 15 * 60_000, heap: () => ({used: total, total}), collect: () => { collections += 1; total = 100 * 2 ** 20; }});
  try {
    now += 4 * 60_000; idle.poll(); assert.deepEqual([collections, released], [1, 0], 'after some quiet minutes the heap goes back; the caches stay for the next click');
    now += 12 * 60_000; idle.poll(); assert.deepEqual([collections, released], [2, 1], 'after a quarter of an hour the caches go too, with nothing else to give back');
    now += 11 * 60_000; idle.poll(); assert.deepEqual([collections, released], [2, 1], 'once for each absence');
    lastRequest = now; away = true; now += 4 * 60_000; idle.poll(); assert.deepEqual([collections, released], [3, 2], 'when the person has left they go at once');
  } finally { idle.stop(); }
}

// The shell's messages, and the idle trim they let through while a view keeps polling (operator's Mac, 2 Dec 2026).
{
  let now = 50 * 60 * 60_000, lastRequestAt = now, heapTotal = 600 * 2 ** 20, collections = 0;
  const trims: Array<{freedMB: number; heldMB: number}> = [];
  const presence = createOperatorPresence({now: () => now});
  const idle = scheduleIdleMemory({
    lastActivityAt: () => presence.quietSince(lastRequestAt), now: () => now, pollMs: 3_600_000,
    collect: () => { collections += 1; heapTotal = 200 * 2 ** 20; },
    heap: () => ({used: Math.min(heapTotal, 150 * 2 ** 20), total: heapTotal}),
    onTrim: ({freedMB, heldMB}) => trims.push({freedMB, heldMB}),
  });
  const shell = new EventEmitter();
  let awayCalls = 0;
  const stop = followShellPresence(presence, shell, () => { awayCalls += 1; idle.poll(); });
  try {
    // A view polls every five seconds for twenty minutes: never quiet, so nothing is given back.
    for (let step = 0; step < 240; step++) { now += 5_000; lastRequestAt = now; idle.poll(); }
    assert.equal(collections, 0, 'polling alone holds off the trim, as before');
    shell.emit('gods-eye-away');
    assert.equal(awayCalls, 1);
    assert.equal(presence.isAway(), true);
    assert.equal(collections, 1, 'away lets the trim run although the view still polls');
    assert.deepEqual(trims, [{freedMB: 400, heldMB: 150}]);
    shell.emit('gods-eye-returned');
    assert.equal(presence.isAway(), false, 'coming back ends away');
    shell.emit('gods-eye-away');
    shell.emit('gods-eye-present');
    assert.equal(presence.isAway(), false);
  } finally { stop(); idle.stop(); }
  shell.emit('gods-eye-away');
  assert.equal(presence.isAway(), false, 'stopped: the shell is no longer followed');
}

// The person works in another app while a view polls on (22 Dec 2026): the memory goes back, heavier work still waits.
{
  const {createFrontWatch, OTHER_APP_MS} = createRequire(import.meta.url)('../desktop/pageRest.cjs');
  let now = 70 * 60 * 60_000, lastRequestAt = now, total = 600 * 2 ** 20, collections = 0;
  const presence = createOperatorPresence({now: () => now}), shell = new EventEmitter(), said: string[] = [];
  const idle = scheduleIdleMemory({lastActivityAt: () => presence.unusedSince(lastRequestAt), now: () => now, pollMs: 3_600_000,
    collect: () => { collections += 1; total = 200 * 2 ** 20; }, heap: () => ({used: 150 * 2 ** 20, total})});
  const stop = followShellPresence(presence, shell, () => idle.poll());
  const watch = createFrontWatch({now: () => now, tell: (type: string) => { said.push(type); shell.emit(`gods-eye-${type}`); }});
  try {
    for (let step = 0; step < 10; step++) { now += 30_000; lastRequestAt = now; watch.check(true); idle.poll(); }
    assert.deepEqual([said, collections], [[], 0], 'in front: nothing');
    for (let passed = 0; passed < OTHER_APP_MS; passed += 30_000) { now += 30_000; lastRequestAt = now; watch.check(false); idle.poll(); }
    assert.deepEqual([said, collections], [['behind'], 1], 'five minutes behind others: one clean-up although the view polls');
    assert.equal(presence.isAway(), false); assert.equal(presence.quietSince(lastRequestAt), lastRequestAt, 'work for an empty chair still waits');
    total = 400 * 2 ** 20; for (let step = 0; step < 24; step++) { now += 30_000; lastRequestAt = now; watch.check(false); idle.poll(); }
    assert.equal(collections >= 2, true, 'and again while it stays there');
    watch.front(); watch.front(); assert.deepEqual(said, ['behind', 'front']);
    lastRequestAt = now; assert.equal(presence.unusedSince(lastRequestAt), lastRequestAt, 'in front again: use counts');
  } finally { stop(); idle.stop(); }
}

// The desktop log keeps the trim's numbers and reason only.
{
  const require = createRequire(import.meta.url);
  const {PREFIX, createDiagnostics} = require('../desktop/diagnostics.cjs');
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'gods-eye-presence-test-')));
  try {
    const profile = path.join(root, 'profile');
    mkdirSync(profile);
    createDiagnostics(profile).consume(PREFIX + JSON.stringify({kind: 'idle-memory', ms: 240, freedMB: 412, heldMB: 151, rssMB: 236, footprintMB: 260, reason: 'away', note: 'not kept', extraMB: 3}) + '\n');
    const line = JSON.parse(readFileSync(path.join(profile, 'diagnostics', 'backend.jsonl'), 'utf8').trim());
    assert.deepEqual({...line, at: undefined}, {at: undefined, kind: 'idle-memory', ms: 240, freedMB: 412, heldMB: 151, rssMB: 236, footprintMB: 260, reason: 'away'});
  } finally { rmSync(root, {recursive: true, force: true}); }
}

console.log('Operator presence lets quiet-time work run while an open view polls, and the trim is logged with numbers only.');
