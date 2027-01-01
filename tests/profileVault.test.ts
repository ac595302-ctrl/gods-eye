import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import Database from 'better-sqlite3';
// @ts-ignore plain JavaScript, run by the release commands
import { ProfileVault } from '../desktop/release/profileVault.mjs';

// A closed profile is stored without sharing blocks with it, a later snapshot costs only what changed, and every read is checked.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-vault-'));
const profile = path.join(root, 'profile'), store = path.join(profile, 'data', 'workspace.sqlite');
const vault = new ProfileVault(path.join(root, 'vault'), { stores: [] });

fs.mkdirSync(path.join(profile, 'data', 'small'), { recursive: true });
const db = new Database(store);
db.pragma('journal_mode=DELETE');
db.exec('CREATE TABLE items(id INTEGER PRIMARY KEY, body TEXT)');
const insert = db.prepare('INSERT INTO items(body) VALUES(?)');
db.transaction(() => { for (let index = 0; index < 4000; index++) insert.run(randomBytes(400).toString('base64')); })();
db.close();
fs.writeFileSync(path.join(profile, 'empty.json'), '');
fs.writeFileSync(path.join(profile, 'odd.bin'), randomBytes(5000));
fs.chmodSync(path.join(profile, 'odd.bin'), 0o600);
fs.symlinkSync('odd.bin', path.join(profile, 'link'));
fs.writeFileSync(path.join(profile, 'SingletonLock'), 'x');
// Browser caches are built again, so they are left out; a folder of that name in the app's own data is not one.
for (const folder of ['Partitions/app/Cache', 'Partitions/app/Code Cache', 'data/Cache']) { fs.mkdirSync(path.join(profile, folder), { recursive: true }); fs.writeFileSync(path.join(profile, folder, 'kept'), folder); }
// Many files that end inside a block, so short blocks stand between whole ones of the same group.
for (let index = 0; index < 600; index++) fs.writeFileSync(path.join(profile, 'data', 'small', `${index}.json`), randomBytes(1 + (index * 37) % 9000));

const first = await vault.snapshot('one', profile);
assert.equal(first.files, 605);
assert.ok(first.addedBlocks > 400);
assert.equal((await vault.verify('one')).bytes, first.bytes);
await assert.rejects(vault.snapshot('one', profile), /exists/);
await assert.rejects(vault.snapshot('../x', profile), /letters/);

const again = new Database(store);
again.prepare('UPDATE items SET body=? WHERE id=?').run('changed', 2000);
again.close();
const second = await vault.snapshot('two', profile);
assert.ok(second.addedBlocks > 0 && second.addedBlocks < 12, `a small change costs a few blocks (${second.addedBlocks})`);
assert.ok(second.packBytes < first.packBytes / 50);

const restored = path.join(root, 'restored');
await vault.restore('two', restored);
for (const file of ['data/workspace.sqlite', 'odd.bin', ...Array.from({ length: 600 }, (_, index) => `data/small/${index}.json`)]) {
  assert.ok(fs.readFileSync(path.join(restored, file)).equals(fs.readFileSync(path.join(profile, file))), `${file} byte for byte`);
}
assert.equal(fs.statSync(path.join(restored, 'odd.bin')).mode & 0o777, 0o600);
assert.equal(fs.readlinkSync(path.join(restored, 'link')), 'odd.bin');
assert.equal(fs.existsSync(path.join(restored, 'data/Cache/kept')), true);
assert.equal(fs.existsSync(path.join(restored, 'Partitions')), false, 'caches are not state');
assert.equal(fs.existsSync(path.join(restored, 'SingletonLock')), false, 'locks of a running app are not state');
assert.equal(fs.statSync(path.join(restored, 'empty.json')).size, 0);

const old = path.join(root, 'old');
await vault.restore('one', old);
const before = new Database(path.join(old, 'data', 'workspace.sqlite'), { readonly: true });
assert.notEqual((before.prepare('SELECT body FROM items WHERE id=2000').get() as { body: string }).body, 'changed');
assert.equal(before.pragma('quick_check', { simple: true }), 'ok');
before.close();
await assert.rejects(vault.restore('one', old), /does not exist/);

// A file that changes while it is read stops the snapshot and leaves nothing behind.
const firstFile = path.join(profile, 'data', 'Cache', 'kept'), moving = vault.snapshot('moving', profile);
fs.appendFileSync(firstFile, 'x'); // the snapshot has looked at this file and not read it yet
await assert.rejects(moving, /changed while it was read/);
assert.deepEqual(fs.readdirSync(path.join(root, 'vault', 'packs')).filter(name => name.startsWith('moving')), []);

// Removing the first keeps what the second needs; the last one stays.
const { ids, sizes } = { ids: () => vault.list().map((item: { id: string }) => item.id), sizes: () => fs.readdirSync(path.join(root, 'vault', 'packs')).reduce((sum, name) => sum + fs.statSync(path.join(root, 'vault', 'packs', name)).size, 0) };
await vault.remove(['one']);
assert.deepEqual(ids(), ['two']);
assert.equal((await vault.verify('two')).files, 605);
await assert.rejects(vault.remove(['two']), /at least one/);

// A store written again in another order shares almost no page with the snapshot before it. Once that one goes, its pack is
// mostly unused and is written again with what the new snapshot still needs; everything reads back.
const rewritten = new Database(path.join(profile, 'data', 'workspace.sqlite'));
rewritten.exec('CREATE TABLE other AS SELECT * FROM items ORDER BY random(); DROP TABLE items; VACUUM');
rewritten.close();
await vault.snapshot('three', profile);
const both = sizes();
const kept = await vault.retain(1);
assert.deepEqual([kept.left, kept.removed, kept.repacked > 0], [['three'], ['two'], true]);
assert.ok(sizes() < both * 0.75, `${both} -> ${sizes()}`);
assert.equal((await vault.verify('three')).files, 605);
assert.deepEqual((await vault.retain(1)).removed, [], 'nothing more to do');
const thirdFolder = path.join(root, 'third');
await vault.restore('three', thirdFolder);
const third3 = new Database(path.join(thirdFolder, 'data', 'workspace.sqlite'), { readonly: true });
assert.equal(third3.pragma('quick_check', { simple: true }), 'ok');
third3.close();
// A file larger than a window is put together in several.
assert.deepEqual(await new ProfileVault(path.join(root, 'vault'), { window: 64 * 1024, stores: [] }).verify('three'), await vault.verify('three'));
// The next snapshot finds the blocks where they are now.
const unchanged = await vault.snapshot('four', profile);
assert.equal(unchanged.addedBlocks, 0);
assert.equal((await vault.verify('four')).files, 605);

// Damage is found, not restored.
const pack = path.join(root, 'vault', 'packs', fs.readdirSync(path.join(root, 'vault', 'packs')).filter(name => name.endsWith('.pack')).sort((a, b) => fs.statSync(path.join(root, 'vault', 'packs', b)).size - fs.statSync(path.join(root, 'vault', 'packs', a)).size)[0]), bytes = fs.readFileSync(pack);
bytes[Math.floor(bytes.length / 2)] ^= 0xff;
fs.writeFileSync(pack, bytes);
await assert.rejects(vault.verify('four'));
// The Memory store by rows: a rewrite of the file costs nothing, a small change little, and a restore is the same store.
const home = path.join(root, 'home'), memory = path.join(home, 'data', 'workspace.sqlite');
fs.mkdirSync(path.join(home, 'data'), { recursive: true });
fs.writeFileSync(path.join(home, 'settings.json'), '{"a":1}');
const live = new Database(memory);
live.pragma('journal_mode=WAL');
live.exec('CREATE TABLE items(id INTEGER PRIMARY KEY, body TEXT); CREATE INDEX items_body ON items(body)');
const put = live.prepare('INSERT INTO items(body) VALUES(?)');
live.transaction(() => { for (let index = 0; index < 4000; index++) put.run(randomBytes(400).toString('base64')); })();
const other = new ProfileVault(path.join(root, 'rows'), { root: process.cwd() }), packed = () => fs.readdirSync(path.join(root, 'rows', 'stores', 'packs')).reduce((sum, name) => sum + fs.statSync(path.join(root, 'rows', 'stores', 'packs', name)).size, 0);
live.close();
const whole = await other.snapshot('a', home);
assert.deepEqual(fs.readdirSync(path.join(home, 'data')), ['workspace.sqlite'], 'reading it leaves nothing beside it');
assert.ok(whole.packBytes > 1_000_000);
const held = packed(), vacuum = new Database(memory);
vacuum.exec('CREATE TABLE spare(x); DROP TABLE spare; DROP INDEX items_body; CREATE INDEX items_body ON items(body); VACUUM');
vacuum.close();
const moved = await other.snapshot('b', home);
assert.equal(packed(), held, 'every page moved, no group is stored again');
assert.ok(moved.packBytes < 60_000, String(moved.packBytes));
const edit = new Database(memory);
edit.prepare('UPDATE items SET body=? WHERE id=?').run('changed', 2000);
edit.close();
// A log that a closed app left behind is part of the store.
const logged = new Database(memory);
logged.pragma('wal_autocheckpoint = 0');
logged.prepare('INSERT INTO items(body) VALUES(?)').run('in the log');
const copy = path.join(root, 'logged');
fs.cpSync(home, copy, { recursive: true });
logged.close();
assert.ok(fs.statSync(path.join(copy, 'data', 'workspace.sqlite-wal')).size > 0);
const small = await other.snapshot('c', copy);
assert.ok(small.packBytes < whole.packBytes / 4, `${small.packBytes} of ${whole.packBytes}`);
assert.equal((await other.verify('c')).files, 2);
const back = path.join(root, 'back');
await other.restore('c', back);
const again2 = new Database(path.join(back, 'data', 'workspace.sqlite'));
assert.deepEqual(again2.prepare('SELECT body FROM items WHERE id IN (2000, 4001) ORDER BY id').all(), [{ body: 'changed' }, { body: 'in the log' }]);
assert.equal((again2.prepare('SELECT count(*) n FROM items').get() as { n: number }).n, 4001);
assert.equal(again2.pragma('integrity_check', { simple: true }), 'ok');
again2.close();
assert.equal(fs.readFileSync(path.join(back, 'settings.json'), 'utf8'), '{"a":1}');
// The oldest goes; what the others need stays, and damage is found.
assert.deepEqual((await other.retain(2)).left, ['b', 'c']);
assert.equal((await other.verify('b')).files, 2);
await assert.rejects(other.retain(0), /Invalid recovery/);
assert.deepEqual((await other.retain(3,1)).left,['c']);
assert.equal((await other.verify('c')).files,2);
const rowPack = path.join(root, 'rows', 'stores', 'packs', fs.readdirSync(path.join(root, 'rows', 'stores', 'packs'))[0]), rowBytes = fs.readFileSync(rowPack);
rowBytes[100] ^= 1;
fs.writeFileSync(rowPack, rowBytes);
await assert.rejects(other.verify('c'), /damaged/);
fs.rmSync(root, { recursive: true, force: true });
console.log('Profile vault tests passed.');
