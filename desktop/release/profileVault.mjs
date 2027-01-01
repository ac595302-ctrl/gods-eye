import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { LargeWriter } from './layDown.mjs';
import { StoreRows } from './storeRows.mjs';
import { BLOCK, BlockIndex, blockHash, GROUP, indexOf, PackReader, PackWriter, writeWhole } from './vaultPack.mjs';

/**
 * Backups of a closed profile that share nothing with it.
 *
 * An APFS clone is instant, but the clone and the live file then share every disk block: each later write has to move, so
 * every install scattered the Memory file further and stalled the first writes after it (842,480 extents on 30 November
 * 2026). A vault snapshot reads the profile once and stores what it has not stored before:
 *
 *   vault/
 *     snapshots/<id>.json     what the profile held: every file's size, mode and SHA-256, and where its blocks are
 *     packs/<id>.pack         the blocks this snapshot added, compressed in groups; never changed afterwards
 *     packs/<id>.index        for each block in the pack: its hash, its group and its place in the group
 *     stores/                 the Memory store, as groups of rows (storeRows.mjs), so that a rewrite of it costs nothing
 *
 * A block is 4 KB. The same block is stored once across all snapshots. A restore writes each file from start to end.
 *
 * Browser caches are left out: they are built again. Every read is checked: a block by its hash, a file by its SHA-256.
 * The profile must be closed while it is read.
 */
export class ProfileVault {
  constructor(folder, { window = WINDOW, stores = ['data/workspace.sqlite'], root = process.cwd() } = {}) {
    this.folder = folder;
    this.window = window;
    this.stores = new Set(stores);
    this.root = root;
    this.rows = new StoreRows(path.join(folder, 'stores'));
    for (const name of ['snapshots', 'packs']) fs.mkdirSync(path.join(folder, name), { recursive: true, mode: 0o700 });
  }

  /** Snapshots, oldest first. */
  list() {
    return fs.readdirSync(path.join(this.folder, 'snapshots')).filter(name => name.endsWith('.json'))
      .map(name => this.#manifest(name.slice(0, -5)))
      .sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
  }

  /** Stores a closed profile. Fails, leaving nothing behind, when a file changes while it is read. */
  async snapshot(id, profile, { onProgress } = {}) {
    const target = this.#snapshotFile(id);
    if (fs.existsSync(target)) throw Error(`A snapshot named ${id} exists.`);
    const { packs, known, places } = this.#knownBlocks();
    const writer = new PackWriter(this.#pack(id)), own = packs.length, files = [];
    const total = { bytes: 0, blocks: 0, added: 0, rowBytes: 0 };
    const placeOf = block => {
      const hash = blockHash(block);
      let number = known.get(hash);
      if (number === undefined) {
        number = places.add(own, writer.add(hash, block));
        known.set(hash, number);
        total.added++;
      }
      total.blocks++;
      return number;
    };
    try {
      const logs = new Set([...this.stores].flatMap(name => ['-wal', '-shm', '-journal'].map(suffix => name + suffix)));
      for (const name of profileFiles(profile)) {
        if (logs.has(name)) continue;
        files.push(await (this.stores.has(name) ? this.#storeRows(id, profile, name, total) : this.#storeFile(profile, name, { placeOf, places, writer, total })));
        onProgress?.({ file: name, bytes: total.bytes, added: total.added });
      }
      const packBytes = await writer.close() + total.rowBytes;
      const summary = { files: files.length, bytes: total.bytes, blocks: total.blocks, addedBlocks: total.added, packBytes };
      writeWhole(target, JSON.stringify({ version: 1, id, createdAt: new Date().toISOString(), packs: [...packs, id], ...summary, files }));
      return { id, ...summary };
    } catch (error) {
      writer.abandon();
      for (const file of [this.#pack(id), indexOf(this.#pack(id))]) fs.rmSync(file, { force: true });
      throw error;
    }
  }

  /** Reads every stored file back and compares it with what the snapshot recorded. */
  verify(id) { return this.#read(id, () => undefined, file => this.rows.verify(file.rows)); }

  /** Writes a snapshot into a new folder, each file from start to end, and checks every one. */
  async restore(id, folder) {
    if (fs.existsSync(folder)) throw Error('Restore into a folder that does not exist yet.');
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    const place = file => {
      const full = path.join(folder, file.path);
      if (!path.resolve(full).startsWith(path.resolve(folder) + path.sep)) throw Error('A stored path leaves the profile.');
      fs.mkdirSync(path.dirname(full), { recursive: true, mode: 0o700 });
      return full;
    };
    return this.#read(id, file => {
      const full = place(file);
      if (file.link !== undefined) { fs.symlinkSync(file.link, full); return undefined; }
      return new LargeWriter(fs.openSync(full, 'wx', file.mode));
    }, async file => { await this.rows.restore(file.rows, place(file), this.root); fs.chmodSync(place(file), file.mode); });
  }

  /** Removes snapshots and what only they needed. A pack that nothing refers to goes. A pack that is mostly unused is
   * written again with the blocks still in use: a rewritten store left 4.2 GB of packs for 0.6 GB of blocks. Every
   * snapshot that stays names its packs at every moment, so a stop in between loses nothing. Keeps at least one snapshot. */
  async remove(ids) {
    const left = this.list().filter(item => !ids.includes(item.id));
    if (!left.length) throw Error('A vault keeps at least one snapshot.');
    for (const id of ids) fs.rmSync(this.#snapshotFile(id), { force: true });
    const repacked = await this.#repack(left);
    this.rows.keep(left.flatMap(item => item.files.flatMap(file => (file.rows ? [file.rows.list] : []))));
    const needed = new Set(left.flatMap(item => item.packs.filter((_name, at) => usedPacks(item).has(at))));
    for (const name of fs.readdirSync(path.join(this.folder, 'packs'))) {
      if (!needed.has(name.replace(/\.(pack|index)$/, ''))) fs.rmSync(path.join(this.folder, 'packs', name), { force: true });
    }
    return { left: left.map(item => item.id), repacked };
  }

  /** Keeps the newest snapshots, once the newest of them reads back whole. */
  async retain(count, budgetBytes = Infinity) {
    if (!Number.isSafeInteger(count) || count < 1 || !(budgetBytes > 0)) throw Error('Invalid recovery limits.');
    const all = this.list();
    await this.verify(all.at(-1).id);
    // Shared packs cannot be charged per snapshot. Measure after each rotation.
    // Even a single snapshot over budget is kept, never sacrifice the last one.
    const bytes = () => fs.readdirSync(this.folder,{recursive:true,withFileTypes:true})
      .reduce((n,f)=>n+(f.isFile()?fs.statSync(path.join(f.parentPath,f.name)).size:0),0);
    let left = all.map(item=>item.id), repacked = 0;
    const removed = [];
    while (left.length > 1 && (left.length > count || bytes() > budgetBytes)) {
      const drop = left.slice(0,Math.max(1,left.length-count));
      const result = await this.remove(drop);
      removed.push(...drop);
      left = result.left;
      repacked += result.repacked;
    }
    return {left,removed,repacked};
  }

  async #repack(snapshots) {
    const used = new Map();
    for (const item of snapshots) for (const file of item.files) for (const [pack, first, count] of file.refs || []) {
      const name = item.packs[pack];
      if (!used.has(name)) used.set(name, new Uint8Array(new PackReader(this.#pack(name)).count));
      used.get(name).fill(1, first, first + count);
    }
    const sparse = [...used].filter(([, marks]) => marks.reduce((sum, mark) => sum + mark, 0) < marks.length * REPACK_BELOW);
    if (!sparse.length) return 0;
    const fresh = `repacked-${Date.now().toString(36)}`, writer = new PackWriter(this.#pack(fresh)), moved = new Map();
    try {
      for (const [name, marks] of sparse) {
        const reader = new PackReader(this.#pack(name)), places = new Uint32Array(marks.length);
        for (let place = 0; place < marks.length; place++) {
          if (!marks[place]) continue;
          places[place] = writer.add(reader.hash(place), reader.block(place));
          await writer.settle();
        }
        reader.close();
        moved.set(name, places);
      }
      await writer.close();
    } catch (error) { writer.abandon(); for (const file of [this.#pack(fresh), indexOf(this.#pack(fresh))]) fs.rmSync(file, { force: true }); throw error; }
    for (const item of snapshots) {
      if (!item.packs.some(name => moved.has(name))) continue;
      const own = item.packs.push(fresh) - 1;
      for (const file of item.files) if (file.refs) file.refs = movedRuns(file.refs, pack => moved.get(item.packs[pack]), own);
      writeWhole(this.#snapshotFile(item.id), JSON.stringify(item));
    }
    return sparse.length;
  }

  #snapshotFile(id) {
    if (!/^[a-z0-9][a-z0-9.-]{0,80}$/.test(id)) throw Error('Use letters, digits, dots and dashes for a snapshot name.');
    return path.join(this.folder, 'snapshots', id + '.json');
  }

  #pack(id) { return path.join(this.folder, 'packs', id + '.pack'); }

  #manifest(id) {
    const file = this.#snapshotFile(id);
    if (!fs.existsSync(file)) throw Error(`There is no snapshot named ${id}.`);
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  }

  /** Every block the vault holds, so that a new snapshot stores only what is new. */
  #knownBlocks() {
    const previous = this.list(), packs = [...new Set(previous.flatMap(item => item.packs))].filter(name => fs.existsSync(indexOf(this.#pack(name))));
    const known = new BlockIndex(previous.at(-1)?.blocks), places = new Places();
    for (const [pack, name] of packs.entries()) {
      const reader = new PackReader(this.#pack(name));
      for (let place = 0; place < reader.count; place++) known.set(reader.hash(place), places.add(pack, place));
    }
    return { packs, known, places };
  }

  /** The Memory store goes by rows; its log, if it left one, is read with it. */
  async #storeRows(id, profile, name, total) {
    const full = path.join(profile, name), { size, mode } = fs.lstatSync(full);
    const previous = this.list().map(item => item.files.find(file => file.path === name)?.rows?.list).filter(Boolean).at(-1);
    const { rows, addedBytes } = await this.rows.add(id, full, previous);
    total.bytes += size;
    total.rowBytes += addedBytes;
    return { path: name, size, mode: mode & 0o777, rows };
  }

  /** Reads one file from start to end: the next part is read while this one is hashed. */
  async #storeFile(profile, name, { placeOf, places, writer, total }) {
    const full = path.join(profile, name), info = fs.lstatSync(full);
    if (info.isSymbolicLink()) return { path: name, link: fs.readlinkSync(full) };
    const whole = createHash('sha256'), runs = new Runs(places), handle = await fs.promises.open(full, 'r');
    const part = at => handle.read(Buffer.allocUnsafe(BLOCK * GROUP), 0, BLOCK * GROUP, at);
    try {
      let at = 0, next = part(0);
      for (;;) {
        const { buffer, bytesRead } = await next;
        if (!bytesRead) break;
        at += bytesRead;
        next = part(at);
        next.catch(() => undefined);
        const bytes = buffer.subarray(0, bytesRead);
        whole.update(bytes);
        total.bytes += bytesRead;
        for (let from = 0; from < bytesRead; from += BLOCK) runs.add(placeOf(bytes.subarray(from, Math.min(bytesRead, from + BLOCK))));
        await writer.settle();
      }
    } finally { await handle.close(); }
    const after = fs.lstatSync(full);
    if (after.size !== info.size || after.mtimeMs !== info.mtimeMs) throw Error(`${name} changed while it was read. Close the app first.`);
    return { path: name, size: info.size, mode: info.mode & 0o777, sha256: whole.digest('hex'), refs: runs.list };
  }

  /** Reads a snapshot file by file. `sink` gets each file and may return where its bytes go. A file is read in windows: the
   * blocks of a window are taken from the packs group by group, several groups at once, and put in their places. Taken one
   * after another they cost a group each in a store that was rewritten since: 20 min instead of one. */
  async #read(id, sink, store) {
    const manifest = this.#manifest(id), readers = [], largest = Math.max(BLOCK, ...manifest.files.map(file => (file.rows ? 0 : file.size || 0)));
    const space = Buffer.allocUnsafe(Math.min(this.window, largest) + BLOCK);
    let bytes = 0;
    try {
      for (const file of manifest.files) {
        if (file.rows) { await store(file); bytes += file.size; continue; }
        const out = sink(file);
        if (file.link !== undefined) continue;
        const whole = createHash('sha256');
        let size = 0;
        try {
          for (const blocks of this.#windows(manifest, file, readers)) {
            const part = space.subarray(0, await fill(space, blocks));
            whole.update(part);
            size += part.length;
            out?.write(part);
          }
        } finally { out?.end(); }
        if (size !== file.size || whole.digest('hex') !== file.sha256) throw Error(`${file.path} does not match its snapshot.`);
        bytes += size;
      }
    } finally { for (const reader of readers) reader?.close(); }
    return { id, files: manifest.files.length, bytes };
  }

  /** A file's blocks in order, as many at a time as a window takes. */
  *#windows(manifest, file, readers) {
    let blocks = [];
    for (const [pack, first, count] of file.refs) {
      const reader = readers[pack] ??= new PackReader(this.#pack(manifest.packs[pack]));
      for (let place = first; place < first + count; place++) {
        blocks.push({ reader, place });
        if (blocks.length * BLOCK >= this.window) { yield blocks; blocks = []; }
      }
    }
    if (blocks.length) yield blocks;
  }
}

/** Puts blocks one after another into `space`, checking each, and returns their length. */
async function fill(space, blocks) {
  const groups = new Map();
  let end = 0;
  for (const block of blocks) {
    const { group, slot, length } = block.reader.where(block.place), key = `${block.reader.file}:${group}`;
    if (!groups.has(key)) groups.set(key, { reader: block.reader, group, wanted: [] });
    groups.get(key).wanted.push({ place: block.place, slot, length, at: end });
    end += length;
  }
  const queue = [...groups.values()].sort((a, b) => (a.reader.file === b.reader.file ? a.group - b.group : a.reader.file < b.reader.file ? -1 : 1));
  const take = async () => {
    for (let next; (next = queue.shift());) {
      const bytes = await next.reader.group(next.group);
      for (const { place, slot, length, at } of next.wanted) next.reader.checked(place, bytes.subarray(slot * BLOCK, slot * BLOCK + length)).copy(space, at);
    }
  };
  await Promise.all(Array.from({ length: Math.min(READING, queue.length) }, take));
  return end;
}

/** What the browser engine keeps for speed and builds again by itself: 60,000 of a profile's 66,000 files. */
const REBUILT = new Set(['Cache', 'Code Cache', 'GPUCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'GraphiteDawnCache', 'GrShaderCache', 'ShaderCache']);

/** Files of a profile that are state: not those caches, and not a running app's locks and sockets. Everything under
 * `data`, the app's own folder, is state whatever its name. */
function* profileFiles(root, inside = '') {
  const own = inside === 'data' || inside.startsWith('data' + path.sep);
  const entries = fs.readdirSync(path.join(root, inside), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1));
  for (const entry of entries) {
    if (entry.name.startsWith('Singleton') || (!own && entry.isDirectory() && REBUILT.has(entry.name))) continue;
    const relative = path.join(inside, entry.name);
    if (entry.isDirectory()) yield* profileFiles(root, relative);
    else if (entry.isFile() || entry.isSymbolicLink()) yield relative;
  }
}

/** Where each block is: a pack and a place in it, as one number, so that millions of them stay small. */
class Places {
  constructor() { this.packed = new Float64Array(1 << 16); this.count = 0; }
  add(pack, place) {
    if (this.count === this.packed.length) { const larger = new Float64Array(this.packed.length * 2); larger.set(this.packed); this.packed = larger; }
    this.packed[this.count] = pack * 2 ** 32 + place;
    return this.count++;
  }
  pack(number) { return Math.floor(this.packed[number] / 2 ** 32); }
  place(number) { return this.packed[number] % 2 ** 32; }
}

/** Bytes of one file put together at once, and groups read at once. */
const WINDOW = 512 * 1024 * 1024, READING = 10;
/** A pack less than this part in use is written again without the rest. */
const REPACK_BELOW = 0.7;

const usedPacks = item => new Set(item.files.flatMap(file => (file.refs || []).map(run => run[0])));

/** The same runs, with the blocks that moved named by where they are now. */
function movedRuns(runs, placesOf, own) {
  const list = [];
  const add = (pack, place, count) => {
    const last = list.at(-1);
    if (last && last[0] === pack && last[1] + last[2] === place) last[2] += count;
    else list.push([pack, place, count]);
  };
  for (const [pack, first, count] of runs) {
    const places = placesOf(pack);
    if (!places) { add(pack, first, count); continue; }
    for (let place = first; place < first + count; place++) add(own, places[place], 1);
  }
  return list;
}

/** A file's blocks as [pack, first place, how many], since most of them follow one another. */
class Runs {
  constructor(places) { this.places = places; this.list = []; }
  add(number) {
    const pack = this.places.pack(number), place = this.places.place(number), last = this.list.at(-1);
    if (last && last[0] === pack && last[1] + last[2] === place) last[2]++;
    else this.list.push([pack, place, 1]);
  }
}
