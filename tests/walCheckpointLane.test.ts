import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { execFileSync } from 'node:child_process';
import { Worker } from 'node:worker_threads';
import { checkpointDatabase } from '../src/platform/memory/server/walCheckpoint';
import { scheduleWalCheckpoints, walFrames } from '../src/platform/memory/server/walCheckpointLane';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-wal-lane-')), file = path.join(dir, 'a.sqlite');
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
try {
  // The log's own index says how much waits, through growth, a checkpoint and a restart of the log.
  const db = new Database(file);
  db.pragma('journal_mode = WAL'); db.pragma('wal_autocheckpoint = 0');
  db.exec('CREATE TABLE t(a INTEGER PRIMARY KEY, b)');
  const add = db.prepare('INSERT INTO t(b) VALUES(?)');
  for (let i = 0; i < 60; i++) add.run('x'.repeat(3500));
  const [{ log }] = db.pragma('wal_checkpoint(PASSIVE)') as Array<{ log: number }>;
  assert.ok(log > 50);
  assert.equal(walFrames(db).pending, 0, 'nothing waits once everything is copied');
  for (let i = 0; i < 20; i++) add.run('y'.repeat(3500));
  const waiting = walFrames(db).pending;
  assert.ok(waiting >= 20 && waiting < 120, `a restarted log counts from its own beginning (${waiting})`);
  // A reader on an older snapshot stops the copy where it reads; the rest keeps waiting.
  const reader = new Database(file, { readonly: true });
  const open = reader.transaction(() => { reader.prepare('SELECT count(*) FROM t').get(); for (let i = 0; i < 20; i++) add.run('z'.repeat(3500)); db.pragma('wal_checkpoint(PASSIVE)'); return walFrames(db).pending; });
  assert.ok(open() >= 20, 'frames newer than the reader wait');
  reader.close();
  db.pragma('wal_checkpoint(PASSIVE)');
  assert.equal(walFrames(db).pending, 0);
  db.close();
  assert.deepEqual(walFrames(db), { pending: 0, total: 0 }, 'a closed store has no log');

  // Asking for the length leaves this process's locks alone: another program that opens the store finds it in use and does
  // not cut its log index short. (Opening and closing the index file for it dropped them, and the app crashed.)
  {
    const own = path.join(dir, 'own.sqlite'), held = new Database(own);
    held.pragma('journal_mode = WAL'); held.pragma('wal_autocheckpoint = 0'); held.exec('CREATE TABLE t(a INTEGER PRIMARY KEY, b)');
    const more = held.prepare('INSERT INTO t(b) VALUES(?)'), fill = held.transaction(() => { for (let i = 0; i < 4500; i++) more.run('x'.repeat(3500)); });
    fill();
    assert.ok(walFrames(held).total > 4200, 'the log is long enough for a second part of its index');
    held.pragma('wal_checkpoint(RESTART)'); more.run('the log starts over');
    const indexBytes = fs.statSync(own + '-shm').size;
    assert.ok(walFrames(held).total < 20 && indexBytes > 32_768, 'the log is short again, its index file still long');
    const outside = execFileSync(process.execPath, ['-e', `const D=require('better-sqlite3'),d=new D(${JSON.stringify(own)},{readonly:true});console.log(d.prepare('SELECT count(*) n FROM t').get().n)`], { cwd: process.cwd(), encoding: 'utf8' });
    assert.equal(Number(outside), 4501);
    assert.equal(fs.statSync(own + '-shm').size, indexBytes, 'the index keeps its length');
    fill(); assert.equal((held.prepare('SELECT count(*) n FROM t').get() as { n: number }).n, 9001);
    held.close();
  }

  // The lane: nothing while little waits, one run at a time, more when much waits, and it hands commits back when it fails.
  const calls: boolean[] = [], connection = { path: file, checkpointElsewhere(on: boolean) { calls.push(on); }, walFrames: () => ({ pending: 0, total: 0 }) };
  const counting = (walFrames: () => { pending: number; total: number }) => ({ ...connection, walFrames });
  let frames = 10, release: () => void = () => undefined, started = 0;
  const lane = scheduleWalCheckpoints({ connection: counting(() => ({ pending: frames, total: frames })), pollMs: 5, startAt: 100, quietAt: 50, quietMs: 0, lastActivityAt: () => 0, run: () => { started++; return new Promise<void>((resolve) => { release = resolve; }); } });
  assert.deepEqual(calls, [true], 'commits stop checkpointing as the lane begins');
  await pause(30); assert.equal(started, 0, 'ten frames wait for company');
  frames = 150; await pause(30); assert.equal(started, 1, 'one run at a time');
  frames = 10; release(); await pause(30); assert.equal(started, 1);
  frames = 60; await pause(30); assert.equal(started, 2, 'a quiet moment takes less');
  lane.stop(); assert.deepEqual(calls, [true, false]);

  calls.length = 0; let failed = 0;
  scheduleWalCheckpoints({ connection: counting(() => ({ pending: 500, total: 500 })), pollMs: 3, startAt: 100, run: async () => { failed++; throw Error('disk'); } });
  await pause(80);
  assert.equal(failed, 3, 'three failures end it'); assert.deepEqual(calls, [true, false], 'and commits checkpoint again');

  // It waits for the start-up checkpoint, and an in-memory store never has one.
  calls.length = 0; let begin: (value: unknown) => void = () => undefined;
  const later = scheduleWalCheckpoints({ connection, after: new Promise((resolve) => { begin = resolve; }), pollMs: 3, run: async () => undefined });
  await pause(10); assert.deepEqual(calls, []);
  begin(undefined); await pause(10); assert.deepEqual(calls, [true]); later.stop();
  calls.length = 0; scheduleWalCheckpoints({ connection: { ...connection, path: ':memory:' }, run: async () => undefined }); assert.deepEqual(calls, []);

  // A long log asks for a restart even when little waits; a copied one that nobody adds to is left alone.
  const asked: boolean[] = [], settled: unknown[] = []; let long = { pending: 0, total: 5000 };
  const bounded = scheduleWalCheckpoints({ connection: counting(() => long), pollMs: 3, startAt: 1000, quietAt: 1000, restartAt: 4000,
    run: async (_signal, { restart }) => { asked.push(restart); long = { pending: 0, total: 0 }; return { restarted: restart }; },
    onSettled: ({ frames, restart, result }) => { settled.push({ frames, restart, result }); } });
  await pause(20); assert.deepEqual(asked, []);
  long = { pending: 5, total: 5000 }; await pause(20); assert.deepEqual(asked, [true]);
  long = { pending: 1500, total: 1500 }; await pause(20); assert.deepEqual(asked, [true, false]); bounded.stop();
  assert.deepEqual(settled, [{ frames: 5, restart: true, result: { restarted: true } }, { frames: 1500, restart: false, result: { restarted: false } }], 'each run reports whether it asked for a restart, and what it did');
  // The checkpoint itself says how long its longest restart step held the write lock.
  { const timed = await checkpointDatabase({ databasePath: file, restart: true }); assert.equal(timed.restarted, true); assert.ok(Number.isInteger(timed.restartMs) && timed.restartMs! >= 0); }

  // A run waits for a moment without view requests, unless much waits (17 Dec 2026).
  {
    let viewAt = Date.now(), waiting = 150, ran = 0;
    const lane = scheduleWalCheckpoints({ connection: counting(() => ({ pending: waiting, total: waiting })), pollMs: 3, startAt: 100, quietAt: 100, urgentAt: 400, viewQuietMs: 40,
      viewActivityAt: () => viewAt, run: async () => { ran++; waiting = 0; } });
    const busy = setInterval(() => { viewAt = Date.now(); }, 2);
    await pause(30); assert.equal(ran, 0, 'not while views keep asking');
    waiting = 500; await pause(20); assert.equal(ran, 1, 'a long log goes in anyway');
    waiting = 150; await pause(30); assert.equal(ran, 1);
    clearInterval(busy); await pause(80); assert.equal(ran, 2, 'and the rest at the next quiet moment');
    lane.stop();
  }
  // Under steady writes the log stays short: a writer in another thread never stops, and the log starts over all the same.
  const steady = path.join(dir, 'steady.sqlite'), setup = new Database(steady);
  setup.pragma('journal_mode = WAL'); setup.exec('CREATE TABLE t(a INTEGER PRIMARY KEY, b)'); setup.close();
  const writer = new Worker(`const Database = require('better-sqlite3'), { workerData } = require('node:worker_threads'), db = new Database(workerData);
    db.pragma('wal_autocheckpoint = 0'); db.pragma('synchronous = NORMAL'); const add = db.prepare('INSERT INTO t(b) VALUES(?)'); const wait = new Int32Array(new SharedArrayBuffer(4)); for (;;) { for (let i = 0; i < 20; i++) add.run('x'.repeat(3500)); Atomics.wait(wait, 0, 0, 1); }`, { eval: true, workerData: steady });
  const watch = new Database(steady);
  let longest = 0, restarts = 0;
  for (let round = 0; round < 12; round++) {
    await pause(60);
    longest = Math.max(longest, walFrames(watch).total);
    if ((await checkpointDatabase({ databasePath: steady, restart: true })).restarted) restarts++;
  }
  const written = () => { const db = new Database(steady, { readonly: true }); try { return (db.prepare('SELECT count(*) n FROM t').get() as { n: number }).n; } finally { db.close(); } };
  const rows = written();
  await writer.terminate(); watch.close();
  assert.ok(restarts >= 6, `the log started over while writes kept coming (${restarts} of 12)`);
  assert.ok(longest < rows, `and stayed shorter than what was written (${longest} frames, ${rows} rows)`);
  console.log('wal checkpoint lane tests passed');
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
