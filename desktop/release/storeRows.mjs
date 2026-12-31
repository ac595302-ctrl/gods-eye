import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { zstdCompressSync, zstdDecompressSync } from 'node:zlib';
import { knownPlaces, PackReader } from '../../src/platform/memory/server/backup/repository.ts';
import { compareWithSnapshot, createSnapshot, packUse, restoreSnapshot } from '../../src/platform/memory/server/backup/storeSnapshot.ts';
import { writeWhole } from './vaultPack.mjs';

/**
 * The Memory store in the vault, kept as groups of rows: the same form as the backup in Google Drive.
 *
 * A copy by pages stores the whole file again after the store was rewritten, because every page moved; a group of rows is the
 * same wherever its rows lie. Packs are named by the snapshot that wrote them and never change. A restored store is
 * cut into groups again and compared, name by name. Nothing is encrypted here: the vault lies beside the profile it protects.
 */
const SPARSE = 0.5, RETIRED_AT_ONCE = 8;

export class StoreRows {
  constructor(folder) {
    this.folder = folder;
    for (const name of ['lists', 'packs']) fs.mkdirSync(path.join(folder, name), { recursive: true, mode: 0o700 });
  }

  /** Stores a closed store. `previous` names the list whose groups need not be stored again. */
  async add(id, file, previous) {
    const before = previous ? this.#list(previous) : null, written = [];
    const retire = before && new Set(packUse(before).filter(pack => pack.used < pack.bytes * SPARSE).sort((a, b) => a.used - b.used).slice(0, RETIRED_AT_ONCE).map(pack => pack.pack));
    const state = () => [file, file + '-wal'].map(name => { try { const { size, mtimeMs } = fs.statSync(name); return `${size}:${mtimeMs}`; } catch { return ''; } }).join();
    const logs = ['-wal', '-shm'].map(suffix => file + suffix), had = logs.map(name => fs.existsSync(name)), unchanged = state();
    try {
      const { snapshot, rows, addedBytes } = await createSnapshot({
        file, keys: null, previous: before, retire: retire || undefined,
        writePack: async bytes => { const name = `${id}-${written.length}`; writeWhole(this.#pack(name), bytes); written.push(name); return name; },
      });
      // Reading a store in log mode makes an empty log and its index; they go again.
      logs.forEach((name, at) => { if (!had[at] && fs.existsSync(name)) fs.rmSync(name); });
      if (state().replace(/,0:[\d.]+$/, ',') !== unchanged.replace(/,0:[\d.]+$/, ',')) throw Error(`${path.basename(file)} changed while it was read. Close the app first.`);
      const bytes = zstdCompressSync(Buffer.from(JSON.stringify(snapshot)));
      writeWhole(this.#listFile(id), bytes);
      return { rows: { list: id, sha256: createHash('sha256').update(bytes).digest('hex'), count: rows }, addedBytes: addedBytes + bytes.length };
    } catch (error) {
      for (const name of written) fs.rmSync(this.#pack(name), { force: true });
      throw error;
    }
  }

  /** Reads every group back. Each must be what its name says. */
  async verify({ list, sha256 }) {
    const snapshot = this.#list(list, sha256), reader = this.#reader(snapshot), seen = new Set();
    const places = knownPlaces(snapshot.packs);
    for (const id of snapshot.tables.flatMap(table => table.chunks).sort((a, b) => byPlace(places.get(a), places.get(b)))) if (!seen.has(id)) { seen.add(id); await reader.get(id); }
  }

  /** Writes the store as a new file and compares it with the list. */
  async restore({ list, sha256 }, target, root) {
    const snapshot = this.#list(list, sha256);
    const result = await restoreSnapshot({ snapshot, keys: null, target, root, readPack: async pack => fs.readFileSync(this.#pack(pack)) });
    compareWithSnapshot(target, snapshot, null);
    return result;
  }

  /** Keeps these lists and the packs they need. */
  keep(lists) {
    const needed = new Set(lists.flatMap(id => Object.keys(this.#list(id).packs)));
    for (const name of fs.readdirSync(path.join(this.folder, 'lists'))) if (!lists.includes(name.replace(/\.list$/, ''))) fs.rmSync(path.join(this.folder, 'lists', name), { force: true });
    for (const name of fs.readdirSync(path.join(this.folder, 'packs'))) if (!needed.has(name.replace(/\.rows$/, ''))) fs.rmSync(path.join(this.folder, 'packs', name), { force: true });
  }

  #listFile(id) { return path.join(this.folder, 'lists', id + '.list'); }
  #pack(name) { return path.join(this.folder, 'packs', name + '.rows'); }
  #reader(snapshot) { return new PackReader(null, snapshot.packs, async pack => fs.readFileSync(this.#pack(pack))); }

  #list(id, sha256) {
    const bytes = fs.readFileSync(this.#listFile(id));
    if (sha256 && createHash('sha256').update(bytes).digest('hex') !== sha256) throw Error(`The list of ${id} is damaged.`);
    return JSON.parse(zstdDecompressSync(bytes).toString('utf8'));
  }
}

const byPlace = (a, b) => (a && b ? (a.pack === b.pack ? a.offset - b.offset : a.pack < b.pack ? -1 : 1) : 0);
