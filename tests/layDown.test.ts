import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
// @ts-ignore plain JavaScript, run by the release commands
import { LARGE, LargeWriter, layDownStore } from '../desktop/release/layDown.mjs';

const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-laydown-')), file = path.join(folder, 'workspace.sqlite'), root = process.cwd();
// Pieces of every size come out as the same bytes.
const parts = [randomBytes(1), randomBytes(LARGE - 1), randomBytes(LARGE * 2 + 5), Buffer.alloc(0), randomBytes(4096)], out = path.join(folder, 'parts');
const writer = new LargeWriter(fs.openSync(out, 'wx'));
for (const part of parts) writer.write(part);
writer.end();
assert.ok(fs.readFileSync(out).equals(Buffer.concat(parts)));

const db = new Database(file);
db.pragma('journal_mode = WAL');
db.exec('CREATE TABLE notes(id INTEGER PRIMARY KEY, body TEXT)');
const note = db.prepare('INSERT INTO notes(body) VALUES(?)');
db.transaction(() => { for (let index = 0; index < 20_000; index++) note.run(`note ${index} `.repeat(30)); })();
const reader = new Database(file, { readonly: true }), held = reader.prepare('SELECT * FROM notes').iterate();
held.next();
note.run('later');
assert.throws(() => layDownStore(file, { root }), /open/, 'a store in use is left alone');
held.return?.();
reader.close();
db.close();
const bytes = fs.readFileSync(file), result = layDownStore(file, { root });
assert.equal(result.bytes, bytes.length);
assert.ok(fs.readFileSync(file).equals(bytes), 'byte for byte');
assert.deepEqual(fs.readdirSync(folder).sort(), ['parts', 'workspace.sqlite']);
const again = new Database(file);
assert.equal((again.prepare('SELECT count(*) n FROM notes').get() as { n: number }).n, 20_001);
assert.equal(again.pragma('journal_mode', { simple: true }), 'wal');
again.close();
fs.writeFileSync(file + '.laid', 'x');
assert.throws(() => layDownStore(file, { root }), /exists/);
fs.rmSync(folder, { recursive: true, force: true });
console.log('Lay down tests passed.');
