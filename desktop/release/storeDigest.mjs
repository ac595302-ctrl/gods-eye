import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fork } from 'node:child_process';

/**
 * A digest of every row of a closed SQLite store, table by table: each row's number and all its values, in order.
 *
 * Two stores with the same digests hold the same data, whatever their pages look like. Row numbers are part of it: the
 * meaning index and the full-text tables link rows by number, and a rewrite may renumber a table that has no
 * INTEGER PRIMARY KEY (SQLite's own documentation of VACUUM). Virtual tables live in ordinary tables, which are read.
 */
const quoted = name => `"${name.replaceAll('"', '""')}"`;

export function digestStore(file, { root, onTable = () => undefined }) {
  const Database = createRequire(path.join(root, 'package.json'))('better-sqlite3');
  const db = new Database(file, { readonly: true, fileMustExist: true });
  try {
    db.pragma('cache_size = -65536');
    const objects = db.prepare('SELECT type, name, tbl_name, sql FROM sqlite_schema ORDER BY type, name').all();
    const tables = objects.filter(object => object.type === 'table' && !/^CREATE VIRTUAL/i.test(object.sql || '')).map(object => object.name);
    const rows = {};
    for (const name of tables) { rows[name] = digestTable(db, name); onTable(name, rows[name].count); }
    return {
      schema: createHash('sha256').update(JSON.stringify(objects)).digest('hex'),
      settings: Object.fromEntries(['user_version', 'application_id', 'encoding', 'page_size', 'auto_vacuum', 'journal_mode'].map(setting => [setting, db.pragma(setting, { simple: true })])),
      rows,
    };
  } finally { db.close(); }
}

function digestTable(db, name) {
  let statement;
  // A table without row numbers is ordered by its primary key, which is how it is stored.
  try { statement = db.prepare(`SELECT rowid, * FROM ${quoted(name)} ORDER BY rowid`); } catch { statement = db.prepare(`SELECT * FROM ${quoted(name)}`); }
  const hash = createHash('sha256');
  let count = 0;
  for (const row of statement.raw().iterate()) {
    for (let at = 0; at < row.length; at++) if (Buffer.isBuffer(row[at])) { hash.update(`[blob ${row[at].length}]`); hash.update(row[at]); row[at] = 0; }
    hash.update(JSON.stringify(row));
    count++;
  }
  return { count, sha256: hash.digest('hex') };
}

/** Both stores at once, each in a process of its own. */
export function digestInBackground(file, { root, onTable }) {
  return new Promise((resolve, reject) => {
    const child = fork(fileURLToPath(import.meta.url), [file, root], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
    let result;
    child.on('message', message => { if (message.table) onTable?.(message.table, message.count); else result = message; });
    child.on('exit', code => (code === 0 && result ? resolve(result) : reject(Error(result?.error || `The store could not be read (${path.basename(file)}).`))));
  });
}

if (process.send && process.argv[1] === fileURLToPath(import.meta.url)) {
  const [file, root] = process.argv.slice(2);
  try { process.send(digestStore(file, { root, onTable: (table, count) => process.send({ table, count }) }), () => process.exit(0)); }
  catch (error) { process.send({ error: error.message }, () => process.exit(1)); }
}
