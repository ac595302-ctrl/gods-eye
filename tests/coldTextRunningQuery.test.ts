import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { coldJson, registerColdText, saveDictionary } from '../src/platform/memory/server/storage/coldJson';

// 22 Dec 2026, World Map: "The stories could not be read." SQL reads a packed article through cold_text(). The first such
// read of a connection had to fetch the dictionary, and a connection that runs a query answers no other ("This database
// connection is busy executing a query"). So each new reader refused every kept article until something else had loaded it.
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-cold-text-')), file = path.join(folder, 'memory.sqlite');
const details = (n: number) => JSON.stringify({ category: 'WORLD', publisherDisplayName: 'Harbor Desk', topics: ['ferries', 'harbor', 'inspection'], articlePlace: { status: 'resolved', label: `Pier ${n}` }, observedAt: `2026-12-22T0${n % 10}:00:00.000Z`, note: 'A synthetic article about the harbor, long enough to be packed.' });
const places = (db: Database.Database) => (db.prepare("SELECT json_extract(cold_text(details), '$.articlePlace.label') label FROM article ORDER BY id").all() as Array<{ label: string }>).map(row => row.label);
try {
  const writer = new Database(file);
  writer.pragma('journal_mode = WAL');
  writer.exec('CREATE TABLE memory_codec_dictionaries(id INTEGER PRIMARY KEY, purpose TEXT NOT NULL, bytes BLOB NOT NULL, sha256 TEXT NOT NULL, created_at TEXT NOT NULL); CREATE TABLE article(id INTEGER PRIMARY KEY, details);');
  registerColdText(writer);
  const early = new Database(file, { readonly: true }); registerColdText(early);
  assert.deepEqual(places(early), []);

  saveDictionary(writer, 'news-metadata', Array.from({ length: 60 }, (_, n) => details(n)));
  const add = writer.prepare('INSERT INTO article(id, details) VALUES(?, ?)');
  for (let n = 1; n <= 3; n += 1) { const packed = coldJson(writer).pack('news-metadata', details(n)); assert.ok(Buffer.isBuffer(packed), 'the article is kept packed'); add.run(n, packed); }
  add.run(4, details(4));
  const all = ['Pier 1', 'Pier 2', 'Pier 3', 'Pier 4'];

  const reader = new Database(file, { readonly: true }); registerColdText(reader);
  assert.deepEqual(places(reader), all, 'the first read of a new reader opens packed articles');
  assert.deepEqual(places(early), all, 'a reader that was open before the dictionary existed finds it');
  assert.deepEqual(places(writer), all);
  reader.close(); early.close(); writer.close();
} finally { fs.rmSync(folder, { recursive: true, force: true }); }
console.log('Packed article details: SQL opens them at the first read of every connection, also with a dictionary made later.');
