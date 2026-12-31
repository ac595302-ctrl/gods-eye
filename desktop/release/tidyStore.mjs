import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { digestInBackground } from './storeDigest.mjs';

/**
 * Rewrites one closed SQLite store so that every table and index lies in order and no page is free.
 *
 * A store that grew for months, or was cloned for backups, is scattered over the disk: 842,480 pieces on 30 November 2026.
 * A cold screen then waits for single pages, and the first writes after an install wait for the disk to copy blocks.
 *
 * The new store is built beside the old one. Every row of every table, with its row number, is compared with the old one
 * (storeDigest.mjs), and SQLite checks the new file, before anything is replaced. The old one is kept, under another name,
 * until `finish`. This is the one step that replaces the operator's store: it needs the owner's own yes.
 */
/** The new store takes at most what the old one uses, without its free pages; the rest is for the Mac. */
const SPARE = 8e8;
const withLog = file => [file, file + '-wal', file + '-shm', file + '-journal'];
const remove = file => { for (const name of withLog(file)) fs.rmSync(name, { force: true }); };

export async function tidyStore(file, { root, onProgress = () => undefined }) {
  const Database = createRequire(path.join(root, 'package.json'))('better-sqlite3'), tidy = file + '.tidy', kept = file + '.before-tidy';
  for (const left of [tidy, kept]) if (fs.existsSync(left)) throw Error(`${path.basename(left)} exists. Look at it first.`);
  const size = fs.statSync(file).size, need = usedBytes(Database, file) + SPARE, disk = fs.statfsSync(path.dirname(file)), free = Number(disk.bavail) * Number(disk.bsize);
  if (free < need) throw Error(`Tidying needs ${(need / 1e9).toFixed(1)} GB free; ${(free / 1e9).toFixed(1)} GB is.`);
  try {
    onProgress('writing the new store');
    writeInOrder(Database, file, tidy);
    onProgress('comparing every row');
    const [before, after] = await Promise.all([digestInBackground(file, { root }), digestInBackground(tidy, { root })]);
    compare(before, after);
    onProgress(`${Object.keys(before.rows).length} tables and ${Object.values(before.rows).reduce((sum, table) => sum + table.count, 0).toLocaleString('en-US')} rows are the same; checking the new file`);
    check(Database, tidy);
    fs.renameSync(file, kept);
    remove(file);
    fs.renameSync(tidy, file);
    remove(tidy); // the empty log of the comparison
    return { before: size, after: fs.statSync(file).size, tables: Object.keys(before.rows).length };
  } catch (error) { remove(tidy); throw error; }
}

function usedBytes(Database, file) {
  const old = new Database(file);
  try { return (old.pragma('page_count', { simple: true }) - old.pragma('freelist_count', { simple: true })) * old.pragma('page_size', { simple: true }); } finally { old.close(); }
}

/** Brings the store to its small forms first (scripts/memory/foldStore.mts), so that the rewrite lays those down. */
export function foldStore(file, { root, onProgress = () => undefined }) {
  const run = spawnSync('npx', ['tsx', path.join(root, 'scripts/memory/foldStore.mts'), file], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 24 });
  for (const line of run.stderr.split('\n').filter(Boolean)) onProgress(line);
  if (run.status !== 0) throw Error('The store could not be folded. It is as it was, or part of the way, and every part reads.');
  return JSON.parse(run.stdout.trim().split('\n').at(-1));
}

function writeInOrder(Database, file, tidy) {
  const old = new Database(file);
  try {
    const { busy } = old.pragma('wal_checkpoint(TRUNCATE)')[0];
    if (busy) throw Error('Something else has the store open.');
    old.prepare('VACUUM INTO ?').run(tidy);
  } finally { old.close(); }
  // The log mode is kept in the file itself and is not copied.
  const fresh = new Database(tidy);
  try { fresh.pragma('journal_mode = WAL'); } finally { fresh.close(); }
}

function compare(before, after) {
  if (after.schema !== before.schema) throw Error('The schema is not the same.');
  for (const [name, value] of Object.entries(before.settings)) if (after.settings[name] !== value) throw Error(`${name} is ${after.settings[name]}; it was ${value}.`);
  if (Object.keys(after.rows).length !== Object.keys(before.rows).length) throw Error('The tables are not the same.');
  for (const [name, table] of Object.entries(before.rows)) {
    const now = after.rows[name];
    if (now?.count !== table.count) throw Error(`${name}: ${table.count} rows before, ${now?.count} after.`);
    if (now.sha256 !== table.sha256) throw Error(`${name}: the rows are not the same.`);
  }
}

function check(Database, tidy) {
  const fresh = new Database(tidy, { readonly: true });
  try {
    const health = fresh.pragma('quick_check(1)', { simple: true });
    if (health !== 'ok') throw Error(`The new store is not sound: ${health}`);
  } finally { fresh.close(); }
}

/** Puts the old store back. */
export function undoTidy(file) {
  const kept = file + '.before-tidy';
  if (!fs.existsSync(kept)) throw Error('There is no earlier store to put back.');
  remove(file);
  fs.renameSync(kept, file);
}

/** Removes the old store, once the app has run on the new one. */
export function finishTidy(file) { fs.rmSync(file + '.before-tidy', { force: true }); }
