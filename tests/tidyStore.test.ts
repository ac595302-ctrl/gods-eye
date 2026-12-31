import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
// @ts-ignore plain JavaScript, run by the release commands
import { finishTidy, tidyStore, undoTidy } from '../desktop/release/tidyStore.mjs';
// @ts-ignore plain JavaScript, run by the release commands
import { digestStore } from '../desktop/release/storeDigest.mjs';

// A store is rewritten in order, every row and row number compared before it is replaced, and it can be put back.
const root = process.cwd(), folder = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-tidy-')), file = path.join(folder, 'workspace.sqlite');
const db = new Database(file);
db.pragma('journal_mode = WAL');
db.pragma('user_version = 72');
// `vectors` has no INTEGER PRIMARY KEY and other rows point at its row numbers, as the meaning index does.
db.exec(`CREATE TABLE items(id TEXT PRIMARY KEY, body TEXT) WITHOUT ROWID; CREATE TABLE notes(id INTEGER PRIMARY KEY, body TEXT);
  CREATE INDEX notes_body ON notes(body) WHERE id % 2 = 0; CREATE VIRTUAL TABLE words USING fts5(body);
  CREATE TABLE vectors(item_id TEXT PRIMARY KEY, vector BLOB, score REAL); CREATE TABLE plain(a, b); CREATE TABLE links(vector_row INTEGER, object TEXT);
  CREATE TABLE counted(id INTEGER PRIMARY KEY AUTOINCREMENT, body TEXT); CREATE TRIGGER noted AFTER INSERT ON counted BEGIN INSERT INTO plain VALUES(new.id, 'trigger'); END; CREATE VIEW seen AS SELECT * FROM notes;`);
const item = db.prepare('INSERT INTO items VALUES(?,?)'), note = db.prepare('INSERT INTO notes(body) VALUES(?)'), word = db.prepare('INSERT INTO words VALUES(?)');
const vector = db.prepare('INSERT INTO vectors VALUES(?,?,?)'), link = db.prepare('INSERT INTO links VALUES(?,?)'), plain = db.prepare('INSERT INTO plain VALUES(?,?)');
db.transaction(() => {
  for (let index = 0; index < 3000; index++) {
    item.run(`k${(index * 7919) % 3001}`, 'x'.repeat(200)); note.run(`note ${index}`); word.run(`harbour ${index}`);
    const { lastInsertRowid } = vector.run(`v${(index * 4801) % 3001}`, Buffer.from(Float32Array.from({ length: 64 }, (_, at) => Math.sin(index + at)).buffer), index / 7);
    link.run(lastInsertRowid, `object ${index}`); plain.run(index % 5 ? index : null, index % 3 ? `text ${index}` : 2 ** 40 + index);
  }
})();
db.exec("DELETE FROM notes WHERE id % 3 = 0; DELETE FROM vectors WHERE rowid % 4 = 1; DELETE FROM plain WHERE rowid % 7 = 2; INSERT INTO counted(body) VALUES('one'),('two')");
const linked = () => { const open = new Database(file, { readonly: true }); try { return (open.prepare('SELECT count(*) n, group_concat(item_id) ids FROM (SELECT v.item_id FROM links l JOIN vectors v ON v.rowid = l.vector_row ORDER BY l.rowid LIMIT 500)').get() as { n: number; ids: string }); } finally { open.close(); } };
const before = linked(), pages = Number(db.pragma('page_count', { simple: true }));

const reader = new Database(file, { readonly: true }), held = reader.prepare('SELECT * FROM notes').iterate();
held.next();
db.prepare('INSERT INTO notes(body) VALUES(?)').run('later');
await assert.rejects(tidyStore(file, { root }), /open/, 'a store in use is left alone');
held.return?.();
reader.close();
db.close();
assert.deepEqual(fs.readdirSync(folder).filter(name => name.includes('tidy')), [], 'and nothing is left behind');

const digest = digestStore(file, { root }), result = await tidyStore(file, { root });
assert.ok(result.after <= result.before);
assert.deepEqual(fs.readdirSync(folder).filter(name => /tidy-/.test(name)), [], 'no log of the comparison stays');
assert.deepEqual(digestStore(file, { root }).rows, digest.rows);
assert.deepEqual(linked(), before, 'rows that point at row numbers still find them');
const tidied = new Database(file);
assert.ok(Number(tidied.pragma('page_count', { simple: true })) <= pages);
assert.equal(Number(tidied.pragma('freelist_count', { simple: true })), 0);
assert.equal((tidied.prepare('SELECT count(*) n FROM notes').get() as { n: number }).n, 2001);
assert.equal((tidied.prepare("SELECT count(*) n FROM words WHERE words MATCH 'harbour'").get() as { n: number }).n, 3000);
assert.equal(tidied.pragma('user_version', { simple: true }), 72);
assert.equal(tidied.pragma('journal_mode', { simple: true }), 'wal');
assert.equal(tidied.prepare("INSERT INTO counted(body) VALUES('three')").run().lastInsertRowid, 3, 'numbering goes on');
tidied.close();
await assert.rejects(tidyStore(file, { root }), /exists/, 'one at a time');

undoTidy(file);
assert.deepEqual(digestStore(file, { root }).rows, digest.rows, 'the old store is back');

// One changed value, one renumbered row, one missing row: each is seen.
const copy = path.join(folder, 'copy.sqlite');
for (const change of ["UPDATE vectors SET score = score + 1e-9 WHERE rowid = 10", "UPDATE plain SET rowid = 99999 WHERE rowid = 10", "DELETE FROM items WHERE id = 'k1'"]) {
  fs.copyFileSync(file, copy);
  const changed = new Database(copy);
  changed.exec(change);
  changed.close();
  assert.notDeepEqual(digestStore(copy, { root }).rows, digest.rows, change);
}
await tidyStore(file, { root });
finishTidy(file);
assert.equal(fs.existsSync(file + '.before-tidy'), false);
fs.rmSync(folder, { recursive: true, force: true });
console.log('Tidy store tests passed.');
