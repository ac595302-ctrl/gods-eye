import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { godsEyeDataDirectory } from '../../../../server/dataDirectory';
import { decryptLocalBytes, encryptLocalBytes } from '../../../workspace/server/workspaceStore';
import { ColdValueUnavailable, currentColdStorageTransport, type ColdStorageTransport } from './coldTier';

/** Files of the data folder that may live in Google Drive while nobody uses them (27 Dec 2026).
 *
 * coldTier.ts moves values out of the Memory database; this moves whole files: saved chats, their Codex threads, generated
 * pictures, large originals. A feature registers a kind that names its files, and calls `ensure` before it reads one.
 *
 * Moving one file: compress and seal it with this computer's key → upload → check Drive's size and checksum → download it
 * again and open it → only then write its place into the list and remove the file here, if nothing used or changed it
 * meanwhile. A stop at any step leaves the file here. Opening it brings it back, checks it against its hash and keeps the
 * Drive copy, so that a file that did not change is not sent again.
 *
 * Owner: this class. Place: `cold-files.json` in the data folder (paths, sizes and Drive's file ids; no content). A copy
 * that a newer version replaced goes to Drive's trash after 60 days, because a kept backup may still name it; the copy of a
 * file that the person deleted goes with the next run. Off until the owner turns `coldFiles` on in Unified Files. */
type Place = { id: string; bytes: number; sha256: string; size: number; at: string };
type List = { schema: typeof SCHEMA; files: Record<string, Place>; used: Record<string, string>; spare: Array<{ id: string; until: string }> };
export interface ColdFileKind { readonly name: string; /** Files that nothing uses now. The caller skips those used or changed lately. */ files(before: number): Iterable<string> | Promise<Iterable<string>> }
export type ColdFileRun = { state: 'off' | 'not-connected' | 'nothing-to-move' | 'moved' | 'failed'; files: number; freedBytes: number; message?: string };

const SCHEMA = 'gods-eye.cold-files/v1' as const, MAGIC = Buffer.from('GECOLDF1');
const DAY = 86_400_000, SPARE_DAYS = 60;
/** Smaller files gain nothing here. A run stops after this much, so that it never holds the connection for long. */
export const COLD_FILE_BOUNDS = { leastBytes: 16 * 1024, mostBytes: 256 * 1024 * 1024, runBytes: 512 * 1024 * 1024, runFiles: 400, runMs: 10 * 60_000 };
const digest = (bytes: Buffer, kind: 'sha256' | 'md5' = 'sha256') => createHash(kind).update(bytes).digest('hex');

export class ColdFiles {
  private list: List | null = null;
  private readonly flights = new Map<string, Promise<void>>();
  private readonly kinds: ColdFileKind[] = [];
  private later: NodeJS.Timeout | undefined;
  private readonly root: string;
  constructor(private readonly options: { root?: string; transport?: () => ColdStorageTransport | null; now?: () => number; bounds?: Partial<typeof COLD_FILE_BOUNDS> } = {}) { this.root = options.root ?? godsEyeDataDirectory(); }
  get listPath() { return path.join(this.root, 'cold-files.json'); }
  private now() { return this.options.now?.() ?? Date.now(); }
  private transport() { return this.options.transport ? this.options.transport() : currentColdStorageTransport(); }
  private get bounds() { return { ...COLD_FILE_BOUNDS, ...this.options.bounds }; }
  register(kind: ColdFileKind) { const at = this.kinds.findIndex(known => known.name === kind.name); if (at >= 0) this.kinds[at] = kind; else this.kinds.push(kind); }

  private name(file: string) {
    const name = path.relative(this.root, path.resolve(file)).split(path.sep).join('/');
    return name && !name.startsWith('../') && !path.isAbsolute(name) ? name : null;
  }
  private read(): List {
    if (this.list) return this.list;
    let text: string;
    try { text = fs.readFileSync(this.listPath, 'utf8'); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; return (this.list = { schema: SCHEMA, files: {}, used: {}, spare: [] }); }
    // The list is the only record of where a file went: a damaged one is an error, never an empty list that is written over it.
    const value = JSON.parse(text) as List;
    if (value?.schema !== SCHEMA || !value.files || typeof value.files !== 'object') throw new Error('The list of files in Google Drive could not be read. Restore cold-files.json from a backup.');
    return (this.list = { schema: SCHEMA, files: value.files, used: value.used || {}, spare: Array.isArray(value.spare) ? value.spare : [] });
  }
  private write() {
    clearTimeout(this.later); this.later = undefined;
    const temp = `${this.listPath}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
    fs.mkdirSync(this.root, { recursive: true });
    try {
      const fd = fs.openSync(temp, 'wx', 0o600);
      try { fs.writeFileSync(fd, JSON.stringify(this.read())); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      fs.renameSync(temp, this.listPath);
    } catch (error) { fs.rmSync(temp, { force: true }); throw error; }
  }
  private writeLater() { this.later ??= setTimeout(() => { try { this.write(); } catch { /* when a file was opened last is best effort */ } }, 2_000); this.later.unref?.(); }

  /** The file is only in Google Drive now. */
  has(file: string) { const name = this.name(file); return Boolean(name && this.read().files[name] && !fs.existsSync(file)); }
  /** The files under this folder that are only in Google Drive. */
  under(folder: string) {
    const name = this.name(folder); if (!name) return [];
    return Object.keys(this.read().files).filter(item => item.startsWith(`${name}/`)).map(item => path.join(this.root, ...item.split('/'))).filter(file => !fs.existsSync(file));
  }
  /** Data paths of all files that are only in Google Drive. */
  away() { return Object.keys(this.read().files).filter(name => !fs.existsSync(path.join(this.root, ...name.split('/')))); }
  /** Somebody opened it: it stays on this computer for another while. Noted once a day. */
  touch(file: string) {
    const name = this.name(file); if (!name) return;
    const list = this.read(), was = Date.parse(list.used[name] || '');
    if (was && this.now() - was < DAY) return;
    list.used[name] = new Date(this.now()).toISOString(); this.writeLater();
  }
  /** Brings a file back when it is only in Drive. Nothing happens for a file that is here, or that Drive never had. */
  async ensure(file: string, signal?: AbortSignal): Promise<void> {
    const name = this.name(file); if (!name) return;
    if (fs.existsSync(file)) { this.touch(file); return; }
    const place = this.read().files[name]; if (!place) return;
    let flight = this.flights.get(name);
    if (!flight) { flight = this.fetch(name, file, place).finally(() => this.flights.delete(name)); this.flights.set(name, flight); flight.catch(() => undefined); }
    // Each caller may leave; the file comes for the others.
    if (!signal) return flight;
    signal.throwIfAborted();
    await new Promise<void>((resolve, reject) => { const stop = () => reject(signal.reason); signal.addEventListener('abort', stop, { once: true }); flight!.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop)); });
  }
  async ensureUnder(folder: string, signal?: AbortSignal) {
    const files = this.under(folder);
    await Promise.all(Array.from({ length: Math.min(4, files.length) }, async () => { for (let file = files.shift(); file; file = files.shift()) await this.ensure(file, signal); }));
  }
  private async fetch(name: string, file: string, place: Place) {
    const transport = this.transport();
    if (!transport) throw new ColdValueUnavailable('This is stored in Google Drive. Connect Google Drive in External Apps to open it.');
    try {
      const plain = this.open(name, await transport.get(place.id, place.bytes, AbortSignal.timeout(5 * 60_000)), place);
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      const temp = `${file}.${randomUUID().slice(0, 8)}.back`;
      try { await fs.promises.writeFile(temp, plain, { mode: 0o600, flag: 'wx' }); if (!fs.existsSync(file)) fs.renameSync(temp, file); } finally { fs.rmSync(temp, { force: true }); }
      const list = this.read(); list.used[name] = new Date(this.now()).toISOString(); this.writeLater();
    } catch (error) { throw new ColdValueUnavailable(`This is stored in Google Drive and could not be read: ${error instanceof Error ? error.message : String(error)}`, error); }
  }
  private seal(name: string, plain: Buffer) { const sealed = encryptLocalBytes(zlib.zstdCompressSync(plain), `cold-file:${name}`); return Buffer.concat([MAGIC, sealed.iv, sealed.tag, sealed.ciphertext]); }
  private open(name: string, bytes: Buffer, place: Pick<Place, 'sha256' | 'size'>) {
    const at = MAGIC.length;
    if (!bytes.subarray(0, at).equals(MAGIC)) throw new Error('Google Drive returned another file than was stored.');
    const plain = zlib.zstdDecompressSync(decryptLocalBytes({ iv: bytes.subarray(at, at + 12), tag: bytes.subarray(at + 12, at + 28), ciphertext: bytes.subarray(at + 28) }, `cold-file:${name}`));
    if (plain.length !== place.size || digest(plain) !== place.sha256) throw new Error('Google Drive returned another file than was stored.');
    return plain;
  }

  /** The person deleted this file or folder: its copies in Drive go too. */
  forget(target: string) {
    const name = this.name(target); if (!name) return;
    const list = this.read(); let changed = false;
    for (const item of Object.keys(list.files)) if (item === name || item.startsWith(`${name}/`)) { list.spare.push({ id: list.files[item].id, until: new Date(this.now()).toISOString() }); delete list.files[item]; changed = true; }
    for (const item of Object.keys(list.used)) if (item === name || item.startsWith(`${name}/`)) { delete list.used[item]; changed = true; }
    if (changed) this.write();
  }

  private idle(name: string, file: string, before: number) {
    const stat = fs.lstatSync(file, { throwIfNoEntry: false }); if (!stat?.isFile()) return null;
    return Math.max(stat.mtimeMs, Date.parse(this.read().used[name] || '') || 0) < before ? stat : null;
  }
  /** Moves one file. The bytes freed here, or 0 when it is in use, too small or too large. */
  async move(file: string, before: number, signal?: AbortSignal): Promise<number> {
    const name = this.name(file), transport = this.transport(), { leastBytes, mostBytes } = this.bounds; if (!name || !transport) return 0;
    const stat = this.idle(name, file, before); if (!stat || stat.size < leastBytes || stat.size > mostBytes) return 0;
    const plain = await fs.promises.readFile(file), sha256 = digest(plain), known = this.read().files[name];
    let place: Place | undefined = known?.sha256 === sha256 ? known : undefined;
    if (!place) {
      const sealed = this.seal(name, plain), stored = await transport.put(`file-${digest(Buffer.from(name)).slice(0, 24)}.gecold`, sealed, { godsEyeColdFile: '1', schema: SCHEMA }, signal);
      try {
        if (stored.bytes !== sealed.length || stored.md5 !== digest(sealed, 'md5')) throw new Error(`Google Drive stored a different file than was sent (${stored.bytes} of ${sealed.length} bytes).`);
        place = { id: stored.id, bytes: sealed.length, sha256, size: plain.length, at: new Date(this.now()).toISOString() };
        this.open(name, await transport.get(place.id, place.bytes, signal), place);
      } catch (error) { await transport.trash(stored.id).catch(() => undefined); throw error; }
    // An earlier check read it back; look that Drive still has it, whole.
    } else this.open(name, await transport.get(place.id, place.bytes, signal), place);
    const list = this.read(), last = list.files[name];
    if (last && last.id !== place.id) list.spare.push({ id: last.id, until: new Date(this.now() + SPARE_DAYS * DAY).toISOString() });
    list.files[name] = place; this.write();
    // No pause between this look and the removal: nothing in this process can open the file in between.
    const now = this.idle(name, file, before);
    if (!now || now.size !== stat.size || now.mtimeMs !== stat.mtimeMs) return 0;
    fs.unlinkSync(file); delete list.used[name]; this.writeLater();
    return stat.size;
  }

  /** One bounded run over all kinds, at a quiet moment. */
  async run(options: { on: boolean; afterDays: number; signal?: AbortSignal }): Promise<ColdFileRun> {
    const done: ColdFileRun = { state: 'nothing-to-move', files: 0, freedBytes: 0 }, transport = this.transport(), started = Date.now(), { runBytes, runFiles, runMs } = this.bounds;
    // Copies that nothing needs go also after the switch was turned off.
    if (transport) for (const item of this.read().spare.filter(copy => Date.parse(copy.until) <= this.now()).slice(0, 50)) {
      try { await transport.trash(item.id, options.signal); } catch (error) { if ((error as { status?: number }).status !== 404) break; }
      const list = this.read(); list.spare = list.spare.filter(copy => copy.id !== item.id); this.writeLater();
    }
    if (!options.on) return { ...done, state: 'off' };
    if (!transport) return { ...done, state: 'not-connected' };
    const before = this.now() - options.afterDays * DAY;
    try {
      for (const kind of this.kinds) for (const file of await kind.files(before)) {
        if (options.signal?.aborted || done.files >= runFiles || done.freedBytes >= runBytes || Date.now() - started > runMs) return done;
        const freed = await this.move(file, before, options.signal);
        if (freed) { done.state = 'moved'; done.files++; done.freedBytes += freed; }
      }
      return done;
    } catch (error) { return { ...done, state: 'failed', message: error instanceof Error ? error.message : String(error) }; }
  }
  /** What is only in Drive now, for the sizes in Unified Files. */
  usage() {
    let files = 0, bytes = 0, plainBytes = 0; const list = this.read().files;
    for (const name of this.away()) { files++; bytes += list[name].bytes; plainBytes += list[name].size; }
    return { files, bytes, plainBytes };
  }
}
let shared: ColdFiles | undefined;
export const coldFiles = () => (shared ??= new ColdFiles());
