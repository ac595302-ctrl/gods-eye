import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { uiTimingRecord } from '../src/server/bootstrap/slowRequestLog';
import { emptyWindowCaches, QUIET_MS, roughBytes, WindowCache, windowCaches, windowMemory } from '../src/platform/windowCache';
import { forgetKept, forgetKeptRecords, keep, readKept, refusedRead, requestError } from '../src/platform/keptState';

// Owner, 22 Dec 2026: the app must use less memory. What the window keeps for the next first frame has a limit in entries
// and bytes, leaves when the server refuses it, and goes when nobody has used the window for ten minutes.
const cache = new WindowCache<string>('test', 3, 4_000);
cache.set('a', 'one').set('b', 'two').set('c', 'three').set('a', 'one again').set('d', 'four');
assert.deepEqual([...cache.keys()], ['c', 'a', 'd'], 'the oldest goes first; one that was kept again is new');
assert.ok(cache.bytes > 0 && cache.bytes <= 4_000);
cache.get('c'); cache.set('e', 'five');
assert.deepEqual([...cache.keys()], ['d', 'c', 'e'], 'the least recently used one leaves');
cache.set('large', 'x'.repeat(5_000));
assert.equal(cache.has('large'), false, 'a value larger than the whole room is not kept'); assert.equal(cache.size, 3, 'and the others stay');
cache.set('c', 'y'.repeat(5_000));
assert.equal(cache.has('c'), false, 'the older value of that key does not stay in its place');
for (let index = 0; index < 40; index++) { cache.set(`k${index}`, 'z'.repeat(400)); assert.ok(cache.bytes <= 4_000 && cache.size <= 3); }
cache.clear();
assert.equal(cache.bytes, 0);
assert.equal(QUIET_MS, 600_000);

// The size follows the text of an answer, a long list is measured on forty of its items, and a loop in a value ends.
const loop: { self?: unknown; text: string } = { text: 'abc' }; loop.self = loop;
assert.ok(roughBytes(loop) < 2_000);
const rows = Array.from({ length: 5_000 }, (_, at) => ({ id: `row-${at}`, name: 'x'.repeat(90), lng: at / 7, detail: { a: 'one' } })), text = JSON.stringify(rows).length;
assert.ok(roughBytes(rows) > text * .8 && roughBytes(rows) < text * 2);
assert.equal(roughBytes(new Float32Array(1_000)), 4_064);

// A kept record leaves with everything read about it, and only that.
for (const key of ['record:a', 'record:ab', 'dossier:a', 'follow:a', 'library:x', 'attention:50', 'alerts:quality']) keep(key, { key });
forgetKept('record:a', 'dossier:a', 'follow:a');
assert.equal(readKept('record:a'), undefined);
assert.equal(readKept('dossier:a'), undefined);
assert.deepEqual(readKept('record:ab'), { key: 'record:ab' });
forgetKeptRecords();
for (const key of ['record:ab', 'library:x', 'attention:50']) assert.equal(readKept(key), undefined, key);
assert.deepEqual(readKept('alerts:quality'), { key: 'alerts:quality' }, 'figures that show no record stay');
keep('alerts:quality', null);
assert.equal(readKept('alerts:quality'), undefined);

for (const status of [401, 403, 404, 410]) assert.equal(refusedRead(requestError('no', status)), true);
for (const error of [requestError('busy', 503), new Error('offline'), null, undefined]) assert.equal(refusedRead(error), false);

const found = new WindowCache<string>('test records', 4, 1_000, true), prices = new WindowCache<number>('test prices', 4, 1_000);
found.set('q', 'a record'); prices.set('q', 1); keep('library:z', [1]); forgetKeptRecords();
assert.deepEqual([found.size, prices.size, readKept('library:z')], [0, 1, undefined], 'every store that shows records starts again');
keep('library:y', [1]); emptyWindowCaches();
assert.equal(readKept('library:y'), undefined);
assert.ok(windowCaches().every((store) => store.mostBytes <= 12 * 2 ** 20 && store.most <= 800), 'every store names its limits');

// After ten quiet minutes one line goes to the local log: sizes and the stores' own names, nothing that was kept.
keep('record:secret', { title: 'A private title' }); const memory = windowMemory();
assert.deepEqual(memory.stores, { screens: 1 }); assert.equal(memory.keptKB, 1);
assert.deepEqual(uiTimingRecord({ ...memory, heapMB: 212, note: 'secret' }), { kind: 'window-memory', heapMB: 212, keptKB: 1, stores: { screens: 1 } });
for (const bad of [{ heapMB: -1 }, { heapMB: 1, stores: { 'A private title': 1 } }, { heapMB: 1, stores: { screens: 'x' } }]) assert.equal(uiTimingRecord({ ...memory, ...bad }), null);
const { createDiagnostics } = createRequire(import.meta.url)('../desktop/diagnostics.cjs') as { createDiagnostics(profile: string): { consume(text: string): void } };
const profile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-window-memory-')));
try {
  createDiagnostics(profile).consume('[GodsEyeDiagnostic]' + JSON.stringify({ kind: 'window-memory', heapMB: 212, keptKB: 1, stores: { screens: 1, 'A private title': 2 }, title: 'secret' }) + '\n');
  const { at: _at, ...line } = JSON.parse(fs.readFileSync(path.join(profile, 'diagnostics', 'backend.jsonl'), 'utf8').trim());
  assert.deepEqual(line, { kind: 'window-memory', heapMB: 212, keptKB: 1, stores: { screens: 1 } });
} finally { fs.rmSync(profile, { recursive: true, force: true }); }
console.log('windowCache: ok');
