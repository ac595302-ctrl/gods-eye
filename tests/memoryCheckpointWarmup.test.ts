import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { runArchiveWorker } from '../src/platform/memory/server/memoryArchiveWorker';

// The start-up checkpoint (24 Nov 2026) runs in the archive worker on its own connection: frames written by the app's
// connection are copied into the database file there, and the app's connection keeps writing meanwhile.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-checkpoint-')), file = path.join(dir, 'memory.sqlite');
const db = new Database(file); db.pragma('journal_mode = WAL'); db.pragma('wal_autocheckpoint = 0');
db.exec('CREATE TABLE fixture(a TEXT)');
const insert = db.prepare('INSERT INTO fixture VALUES (?)');
db.transaction(() => { for (let index = 0; index < 400; index++) insert.run('row ' + index + ' '.repeat(200)); })();
const result = await runArchiveWorker('checkpoint', { databasePath: file }, new AbortController().signal, { timeoutMs: 60_000 });
assert.equal(result.busy, 0);
assert.ok(result.log > 0 && result.checkpointed === result.log, `every WAL frame was checkpointed: ${JSON.stringify(result)}`);
assert.ok(Number.isFinite(result.checkpointMs));
insert.run('after'); assert.equal((db.prepare('SELECT count(*) n FROM fixture').get() as { n: number }).n, 401, 'the app connection writes on');
// Storage maintenance asks for `truncate` (27 Nov 2026): the log file is returned to zero bytes, and writing goes on.
db.transaction(() => { for (let index = 0; index < 400; index++) insert.run('more ' + index + ' '.repeat(200)); })();
assert.ok(fs.statSync(file + '-wal').size > 100_000);
const truncated = await runArchiveWorker('checkpoint', { databasePath: file, truncate: true }, new AbortController().signal, { timeoutMs: 60_000 });
assert.equal(truncated.truncated, true, JSON.stringify(truncated));
assert.equal(fs.statSync(file + '-wal').size, 0, 'the log file is empty after a truncating checkpoint');
insert.run('after truncate'); assert.equal((db.prepare('SELECT count(*) n FROM fixture').get() as { n: number }).n, 802);
assert.equal(result.truncated, undefined, 'the start-up checkpoint stays passive only');
db.close();

// The race (26 Nov 2026): with SQLite's automatic checkpoint on, the app connection's first commit after start took the
// checkpoint lock and copied the whole WAL on the main thread, and the worker returned busy. With it off (as
// scheduleStartupCheckpoint sets it until the worker settles), the worker copies every frame while the app connection
// keeps reading and committing.
const raceFile = path.join(dir, 'race.sqlite');
const app = new Database(raceFile); app.pragma('journal_mode = WAL'); app.pragma('wal_autocheckpoint = 0'); app.pragma('busy_timeout = 5000');
app.exec('CREATE TABLE page(id INTEGER PRIMARY KEY, body BLOB)');
const addPage = app.prepare('INSERT INTO page VALUES (?, randomblob(4000))');
app.transaction(() => { for (let id = 0; id < 6000; id++) addPage.run(id); })();
app.pragma('wal_checkpoint(TRUNCATE)');
const rewrite = app.prepare('UPDATE page SET body = randomblob(4000) WHERE id = ?');
app.transaction(() => { for (let id = 0; id < 6000; id += 2) rewrite.run(id); })(); // about 12 MB of WAL, over 1000 pages
app.pragma('wal_autocheckpoint = 0'); // what the scheduler sets on the app connection
const readPage = app.prepare('SELECT length(body) n FROM page WHERE id = ?'), touch = app.prepare('UPDATE page SET body = zeroblob(8) WHERE id = ?');
const pending = runArchiveWorker('checkpoint', { databasePath: raceFile }, new AbortController().signal, { timeoutMs: 60_000 });
let settled = false; void pending.finally(() => { settled = true; });
const operations: Array<{ at: number; ms: number }> = [];
while (!settled) {
  const begin = performance.now();
  assert.equal((readPage.get(Math.floor(Math.random() * 6000)) as { n: number }).n > 0, true);
  touch.run(1 + 2 * Math.floor(Math.random() * 3000));
  operations.push({ at: Date.now(), ms: performance.now() - begin });
  await new Promise((resolve) => setImmediate(resolve));
}
const race = await pending;
assert.equal(race.busy, 0, `the worker, not an app commit, held the checkpoint: ${JSON.stringify(race)}`);
assert.ok(race.log > 1000 && race.checkpointed > 0, `the worker copied the WAL frames: ${JSON.stringify(race)}`);
const during = operations.filter((operation) => operation.at >= race.startedAt && operation.at <= race.endedAt);
const slowest = Math.max(...operations.map((operation) => operation.ms));
assert.ok(operations.length > 0, 'the app connection read and committed while the worker was pending');
assert.ok(slowest < 2000, `no app read or commit waited on the checkpoint: slowest ${slowest.toFixed(1)} ms`);
app.close(); fs.rmSync(dir, { recursive: true, force: true });
console.log(`Checkpoint warm-up: runs in the archive worker, copies every frame, and leaves the app connection writing; ${operations.length} app reads+commits while it was pending (${during.length} during its ${race.checkpointMs} ms checkpoint), slowest ${slowest.toFixed(1)} ms.`);
