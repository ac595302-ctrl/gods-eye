import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import Database from 'better-sqlite3';
import { takeWriteLockFirst } from '../src/platform/workspace/server/writeTransactions';

// A worker holds the write lock for a moment, as a checkpoint that starts the log over does.
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-write-lock-')), file = path.join(folder, 'store.sqlite');
const setup = new Database(file);
setup.pragma('journal_mode = WAL');
setup.exec('CREATE TABLE items(id INTEGER PRIMARY KEY, n INTEGER); INSERT INTO items VALUES(1, 0)');
setup.close();
const hold = (ms: number) => new Promise<{ ended: Promise<unknown> }>((resolve, reject) => {
  const worker = new Worker(`const { workerData, parentPort } = require('node:worker_threads'); const Database = require(workerData.module);
    const db = new Database(workerData.file); db.exec('BEGIN IMMEDIATE'); parentPort.postMessage('held');
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, workerData.ms); db.exec('COMMIT'); db.close();`,
  { eval: true, workerData: { file, ms, module: path.resolve('node_modules/better-sqlite3') } });
  const ended = new Promise(end => worker.once('exit', end));
  worker.once('message', () => resolve({ ended })); worker.once('error', reject);
});
const step = (db: Database.Database) => db.transaction((by: number) => {
  const { n } = db.prepare('SELECT n FROM items WHERE id = 1').get() as { n: number };
  db.prepare('UPDATE items SET n = ? WHERE id = 1').run(n + by);
  return n + by;
});

const plain = new Database(file, { timeout: 5_000 });
let held = await hold(200);
assert.throws(() => step(plain)(1), /database is locked/, 'a read that becomes a write is refused, with time to wait left');
await held.ended;

const db = takeWriteLockFirst(new Database(file, { timeout: 5_000 }));
held = await hold(200);
const started = performance.now();
assert.equal(step(db)(1), 1, 'the same step waits its turn');
assert.ok(performance.now() - started > 100);
await held.ended;
// Nested steps are savepoints: the inner one alone is undone. Arguments, results and errors pass through.
const outer = db.transaction(() => { step(db)(10); assert.throws(() => db.transaction(() => { step(db)(100); throw Error('undo'); })(), /undo/); return step(db)(5); });
assert.equal(outer(), 16);
assert.throws(() => db.transaction(() => { step(db)(1_000); throw Error('all'); })(), /all/);
assert.equal((db.prepare('SELECT n FROM items').get() as { n: number }).n, 16);
assert.equal(db.inTransaction, false);
db.close(); plain.close();
fs.rmSync(folder, { recursive: true, force: true });
console.log('Write transaction tests passed.');
