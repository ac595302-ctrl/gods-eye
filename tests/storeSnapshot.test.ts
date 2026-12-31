import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { decodeRows, encodeRows } from '../src/platform/memory/server/backup/rowCodec';
import { repositoryKeys } from '../src/platform/memory/server/backup/repository';
import { compareWithSnapshot, createSnapshot, packUse, restoreSnapshot, type StoreSnapshot } from '../src/platform/memory/server/backup/storeSnapshot';

// A store kept as groups of rows: exact, independent of how its pages lie, and cheap to keep again.
const values = [[null, 0n, 1.0, '', Buffer.alloc(0)], [1n, -1n, -0.5, 'é€😀', randomBytes(300)], [2n ** 62n, -(2n ** 63n), Number.MAX_VALUE, 'x'.repeat(5000), Buffer.from([0])]];
assert.deepEqual(decodeRows(encodeRows(5, values as never)), values, 'every kind of value, exactly');
assert.throws(() => decodeRows(encodeRows(5, values as never).subarray(0, -1)));

const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-snapshot-')), file = path.join(folder, 'store.sqlite');
process.on('exit', () => fs.rmSync(folder, { recursive: true, force: true })); // also when an assertion fails
const db = new Database(file);
db.pragma('journal_mode = WAL'); db.pragma('user_version = 72');
db.exec(`CREATE TABLE notes(id INTEGER PRIMARY KEY, body TEXT, score REAL); CREATE INDEX notes_body ON notes(body); CREATE TABLE keyed(id TEXT PRIMARY KEY, body TEXT) WITHOUT ROWID;
 CREATE TABLE vectors(item_id TEXT PRIMARY KEY, vector BLOB); CREATE TABLE loose(a, b); CREATE VIRTUAL TABLE words USING fts5(body); CREATE VIEW seen AS SELECT id FROM notes;
 CREATE TABLE counted(id INTEGER PRIMARY KEY AUTOINCREMENT, t TEXT, made TEXT GENERATED ALWAYS AS (t || '!') STORED); CREATE TABLE secrets(id TEXT PRIMARY KEY, value TEXT); CREATE TRIGGER noted AFTER INSERT ON counted BEGIN INSERT INTO loose VALUES(new.id, 'trigger'); END;`);
const fill = db.transaction(() => {
  for (let index = 0; index < 9000; index++) {
    db.prepare('INSERT INTO notes(body, score) VALUES(?,?)').run(`note ${index} ` + 'about the harbour '.repeat(6), index % 4 ? index / 3 : index);
    db.prepare('INSERT INTO keyed VALUES(?,?)').run(`k${(index * 7919) % 9001}`, 'body '.repeat(10));
    if (index < 3000) { db.prepare('INSERT INTO vectors VALUES(?,?)').run(`v${index}`, randomBytes(64)); db.prepare('INSERT INTO words VALUES(?)').run(`harbour ${index}`); }
    if (index < 400) { db.prepare('INSERT INTO loose VALUES(?,?)').run(index % 3 ? 1.0 : 1n, index % 5 ? 'text' : null); db.prepare('INSERT INTO counted(t) VALUES(?)').run(`c${index}`); }
  }
  db.prepare('INSERT INTO secrets VALUES(?,?)').run('token', 'never leaves');
});
fill();
db.exec('DELETE FROM vectors WHERE rowid % 4 = 1; ANALYZE');

const keys = repositoryKeys('ABCDE-FGHJK-LMNPQ', Buffer.alloc(16, 7)), packs = new Map<string, Buffer>();
const writePack = async (bytes: Buffer) => { const name = `pack-${packs.size}`; packs.set(name, bytes); return name; };
const readPack = async (name: string) => packs.get(name)!;
const make = (previous?: StoreSnapshot | null, retire?: ReadonlySet<string>) => createSnapshot({ file, keys, previous, retire, writePack, packBytes: 200_000, withoutCredentials: ['secrets'] });

// The app may go on writing: the snapshot is of one moment.
const first = await make();
assert.ok(first.addedChunks > 10 && first.rows > 25_000);
assert.ok(first.addedBytes < first.plainBytes / 2, 'compressed');
assert.deepEqual(first.snapshot.excluded, [{ name: 'secrets', reason: 'credentials stay on this computer' }]);
assert.ok(![...packs.values()].some(bytes => bytes.includes('harbour')), 'nothing readable leaves');

// Nothing changed: nothing is stored.
assert.equal((await make(first.snapshot)).addedChunks, 0);
// The file is written again in another order: still nothing is stored.
db.exec('VACUUM');
assert.equal((await make(first.snapshot)).addedChunks, 0, 'a rewrite of the file costs nothing');
// One changed row, one new row, one index more: a few groups.
db.prepare('UPDATE notes SET body = ? WHERE id = 4000').run('changed');
db.prepare('INSERT INTO notes(body, score) VALUES(?,?)').run('new', 1);
db.exec('CREATE INDEX notes_score ON notes(score)');
const second = await make(first.snapshot);
assert.ok(second.addedChunks > 0 && second.addedChunks <= 4, `a small change costs a few groups (${second.addedChunks})`);

// Restored, it is the same store: rows, row numbers, kinds of value, schema, and it works.
const target = path.join(folder, 'restored.sqlite'), restored = await restoreSnapshot({ snapshot: second.snapshot, keys, target, readPack });
assert.equal(restored.rows, second.rows);
assert.equal(compareWithSnapshot(target, second.snapshot, keys).rows, second.rows);
const open = new Database(target);
assert.equal((open.prepare("SELECT count(*) n FROM words WHERE words MATCH 'harbour'").get() as { n: number }).n, 3000);
assert.deepEqual(open.prepare('SELECT typeof(a) k, count(*) n FROM loose GROUP BY 1 ORDER BY 1').all(), db.prepare('SELECT typeof(a) k, count(*) n FROM loose GROUP BY 1 ORDER BY 1').all());
assert.deepEqual(open.prepare('SELECT rowid r, item_id FROM vectors ORDER BY rowid LIMIT 50').all(), db.prepare('SELECT rowid r, item_id FROM vectors ORDER BY rowid LIMIT 50').all());
assert.equal(open.prepare("INSERT INTO counted(t) VALUES('next')").run().lastInsertRowid, 401);
assert.equal(open.pragma('quick_check', { simple: true }), 'ok'); assert.equal(open.pragma('user_version', { simple: true }), 72); assert.equal(open.pragma('journal_mode', { simple: true }), 'wal');
open.close();
const other = new Database(target); other.exec("UPDATE notes SET score = score + 1e-9 WHERE id = 9"); other.close();
assert.throws(() => compareWithSnapshot(target, second.snapshot, keys), /not the same/);

// Packs that hold little of the present are written again and can go; the earlier snapshot still reads.
db.prepare("UPDATE notes SET body = body || ' later' WHERE id < 8000").run();
const third = await make(second.snapshot), sparse = packUse(third.snapshot).filter(pack => pack.used < pack.bytes / 2).map(pack => pack.pack);
assert.ok(sparse.length > 0);
const fourth = await make(third.snapshot, new Set(sparse));
assert.ok(sparse.every(pack => !fourth.snapshot.packs[pack]), 'the sparse packs are not needed any more');
for (const [name, snapshot] of [['first', first.snapshot], ['fourth', fourth.snapshot]] as const) { const to = path.join(folder, name + '.sqlite'); await restoreSnapshot({ snapshot, keys, target: to, readPack }); compareWithSnapshot(to, snapshot, keys); }

// Damage, another key and a missing pack are found.
await assert.rejects(restoreSnapshot({ snapshot: fourth.snapshot, keys: repositoryKeys('ANOTHER', Buffer.alloc(16, 7)), target: path.join(folder, 'x1'), readPack }));
await assert.rejects(restoreSnapshot({ snapshot: fourth.snapshot, keys, target: path.join(folder, 'x2'), readPack: async name => { const bytes = Buffer.from(packs.get(name)!); bytes[100] ^= 1; return bytes; } }), /damaged/);
assert.equal(fs.existsSync(path.join(folder, 'x2')), false);
db.close();
fs.rmSync(folder, { recursive: true, force: true });
// The app's own store: its migrations, news, full-text index and vectors. Restored, the app opens it and finds the same.
process.env.GODS_EYE_DATA_DIR = folder; process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(folder, 'world-memory');
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { EmbeddingIndexStore } = await import('../src/platform/memory/server/embedding/embeddingIndexStore');
const { EMBEDDINGGEMMA_2_CONTRACT } = await import('../src/platform/memory/server/embedding/embeddingSpace');
const appFile = path.join(folder, 'app.sqlite'), app = new IntelRuntimeStore(appFile), appDb = (app as any).db as Database.Database, index = new EmbeddingIndexStore(appDb, EMBEDDINGGEMMA_2_CONTRACT);
const vectorOf = (n: number) => Float32Array.from({ length: 768 }, (_, at) => Math.sin(n * 13 + at * (1 + n % 7)));
for (let n = 0; n < 1300; n++) index.upsert({ sourceId: `s${n}`, sourceRevision: 'r', objectIds: [`o${n}`], targetKind: 'chunk', targetId: `s${n}#0`, modality: 'text', locator: { chunk: 0 }, contentSha256: `c${n}` }, vectorOf(n));
for (let n = 0; n < 40; n++) app.ingestCanonicalNewsObservation({ provider: 'global-feed', producerId: 'p', externalId: `i${n}`, url: `https://n.example.com/${n}`, title: `Report number ${n} of the harbour`, summary: 'S', content: 'B', publisher: 'North Wire', publishedAt: '2026-11-20T12:00:00.000Z', topic: 'world', storyKey: `s${n}`, metadata: { surface: 'x' } } as any);
const found = (store: InstanceType<typeof EmbeddingIndexStore>) => [3, 700, 1299].map(n => store.search(vectorOf(n), { limit: 8 }).map(hit => hit.sourceId));
const expected = found(index), appSnapshot = await createSnapshot({ file: appFile, keys: null, writePack });
assert.ok(appSnapshot.snapshot.excluded.some(table => table.name.endsWith('_vector_chunks00')));
const appTarget = path.join(folder, 'app-restored.sqlite');
const appRestored = await restoreSnapshot({ snapshot: appSnapshot.snapshot, keys: null, target: appTarget, readPack });
assert.equal(appRestored.derived.vectors, 1300);
assert.equal(compareWithSnapshot(appTarget, appSnapshot.snapshot, null).rows, appSnapshot.rows);
const reopened = new IntelRuntimeStore(appTarget), reindex = new EmbeddingIndexStore((reopened as any).db, EMBEDDINGGEMMA_2_CONTRACT);
assert.deepEqual(found(reindex), expected, 'the vector search finds what it found');
assert.equal(reopened.listCanonicalNewsArticles({ limit: 100 }).articles.length, 40);
reindex.upsert({ sourceId: 's9', sourceRevision: 'r2', objectIds: ['o9'], targetKind: 'chunk', targetId: 's9#0', modality: 'text', locator: {}, contentSha256: 'changed' }, vectorOf(5000));
assert.equal(reindex.search(vectorOf(5000), { limit: 1 })[0].sourceId, 's9');
assert.equal((reopened as any).db.pragma('integrity_check', { simple: true }), 'ok');
console.log('Store snapshot tests passed.');
