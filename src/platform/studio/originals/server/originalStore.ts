import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { OriginalProvider } from '../shared/originalContract';
import type { OriginalKind } from '../shared/originalKinds';
import type { FileMark } from './originalPlace';

/** Which file each workspace document came from (21 Dec 2026).
 * Owner: Report Studio, in the data folder `report-studio-originals`: `links.json`, and for each link a folder with the
 * content that was last the same on both sides (`base`, to write changes into and to compare with) and the versions a
 * save replaced (for Undo). Nothing here goes to Unified Memory, and a path never leaves this computer.
 * Bound: 500 links, 5 earlier versions each, 512 MB in all; the oldest earlier versions go first, then the content of
 * the links used longest ago. A file opened from an account waits in the folder `opened` until its document is linked to
 * it: four at most, a quarter of an hour, and none after a restart. Clean-up: a link's folder goes with the link. Recovery: the files themselves are the
 * originals; without this folder a document is only no longer linked, and opening the file again links it anew. */

export type KeptVersion = { file: string; sha256: string; size: number; at: number;
  /** The file's version while it held this content, and which file that was: Undo only puts it back into that one. */
  version: string; of: string };
export type OriginalLink = {
  docId: string; kind: OriginalKind;
  provider: OriginalProvider;
  /** The place's own reference (a path, or a file's id in an account). */
  ref: { path?: string; fileId?: string; [key: string]: unknown };
  /** The name shown, and the name that says the format (an online document is read as an Office file). */
  name: string; fileName: string; webUrl?: string;
  version: string; mark?: FileMark;
  base: { sha256: string; size: number } | null;
  linkedAt: number; usedAt: number; savedAt?: number;
  /** The losses the person agreed to (`lossKey`), so each is asked about once. */
  accepted: string[];
  previous: KeptVersion[];
  /** Set just before a save writes, taken away after: after a crash it tells our own write from another person's, and
   * which kept version it replaced. */
  writing?: { sha256: string; was: KeptVersion };
};
/** The agreed losses kept for one link; the oldest go first and are asked about again. */
export const MAX_ACCEPTED = 300;
/** A file as it was opened from an account, before a document is linked to it. */
export type OpenedFile = Pick<OriginalLink, 'provider' | 'ref' | 'name' | 'fileName' | 'version' | 'webUrl'> & { sha256: string; at: number };
const OPENED = { files: 4, ms: 15 * 60_000 } as const;
export const ORIGINAL_LIMITS = { links: 500, previous: 5, bytes: 512 * 1024 * 1024 } as const;

export class OriginalStore {
  private links: Map<string, OriginalLink> | null = null;
  constructor(readonly folder: string, private readonly limits: { links: number; previous: number; bytes: number } = ORIGINAL_LIMITS) {}

  private get index() { return path.join(this.folder, 'links.json'); }
  private place(docId: string) { return path.join(this.folder, createHash('sha256').update(docId).digest('hex').slice(0, 24)); }
  private async load() {
    if (this.links) return this.links;
    let list: OriginalLink[] = [];
    try { const kept = JSON.parse(await fs.promises.readFile(this.index, 'utf8')) as { links?: OriginalLink[] }; if (Array.isArray(kept.links)) list = kept.links.filter(link => typeof link?.docId === 'string' && link.ref && Array.isArray(link.previous)); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('[originals] the list of linked files could not be read; documents must be opened from their files again.', (error as Error).message); }
    return (this.links ??= new Map(list.map(link => [link.docId, link])));
  }
  async get(docId: string): Promise<OriginalLink | undefined> { return (await this.load()).get(docId); }
  async put(link: OriginalLink) {
    const links = await this.load();
    links.delete(link.docId); links.set(link.docId, link);
    await this.bound(links);
    await this.keep();
  }
  private async keep() {
    const text = JSON.stringify({ version: 1, links: [...(this.links ?? new Map()).values()] }), beside = `${this.index}.${randomUUID().slice(0, 8)}`;
    await fs.promises.mkdir(this.folder, { recursive: true });
    await fs.promises.writeFile(beside, text, { mode: 0o600 });
    await fs.promises.rename(beside, this.index);
  }
  async remove(docId: string) {
    const links = await this.load();
    if (!links.delete(docId)) return;
    await this.keep();
    await this.clear(docId);
  }
  private clear(docId: string) { return fs.promises.rm(this.place(docId), { recursive: true, force: true }); }

  // ---------- content ----------
  /** Keeps content for a link under `name` ("base", "pending" or an earlier version), with its parts' ids. */
  async write(docId: string, name: string, bytes: Uint8Array, ids: readonly string[]) {
    const folder = this.place(docId), beside = path.join(folder, `${name}.${randomUUID().slice(0, 8)}`);
    await fs.promises.mkdir(folder, { recursive: true });
    await fs.promises.writeFile(path.join(folder, `${name}.json`), JSON.stringify(ids), { mode: 0o600 });
    await fs.promises.writeFile(beside, bytes, { mode: 0o600 });
    await fs.promises.rename(beside, path.join(folder, name));
  }
  async read(docId: string, name: string): Promise<{ bytes: Buffer; ids: string[] } | null> {
    try {
      const folder = this.place(docId), [bytes, ids] = await Promise.all([fs.promises.readFile(path.join(folder, name)), fs.promises.readFile(path.join(folder, `${name}.json`), 'utf8')]);
      return { bytes, ids: JSON.parse(ids) as string[] };
    } catch { return null; }
  }
  async ids(docId: string, name = 'base'): Promise<string[] | undefined> {
    try { return JSON.parse(await fs.promises.readFile(path.join(this.place(docId), `${name}.json`), 'utf8')) as string[]; } catch { return undefined; }
  }
  /** Gives kept content another name; false when it is not there. */
  async rename(docId: string, from: string, to: string): Promise<boolean> {
    const folder = this.place(docId);
    try { await fs.promises.rename(path.join(folder, `${from}.json`), path.join(folder, `${to}.json`)); await fs.promises.rename(path.join(folder, from), path.join(folder, to)); return true; } catch { return false; }
  }
  async drop(docId: string, name: string) {
    for (const file of [name, `${name}.json`]) await fs.promises.unlink(path.join(this.place(docId), file)).catch(() => undefined);
  }

  // ---------- opened, not linked yet ----------
  private opened: OpenedFile[] | null = null;
  private waiting(sha256: string) { return path.join(this.folder, 'opened', sha256); }
  /** Keeps a file's content from the account until its document is made from it. */
  async keepOpened(file: OpenedFile, bytes: Uint8Array) {
    if (!this.opened) { this.opened = []; await fs.promises.rm(path.join(this.folder, 'opened'), { recursive: true, force: true }); }
    this.opened = this.opened.filter(item => item.sha256 !== file.sha256);
    while (this.opened.length && (this.opened.length >= OPENED.files || this.opened[0].at + OPENED.ms < file.at)) await fs.promises.unlink(this.waiting(this.opened.shift()!.sha256)).catch(() => undefined);
    await fs.promises.mkdir(path.join(this.folder, 'opened'), { recursive: true });
    await fs.promises.writeFile(this.waiting(file.sha256), bytes, { mode: 0o600 });
    this.opened.push(file);
  }
  /** Gives it away, once. */
  async takeOpened(provider: OriginalProvider, sha256: string): Promise<{ file: OpenedFile; bytes: Buffer } | null> {
    const file = this.opened?.find(item => item.sha256 === sha256 && item.provider === provider);
    if (!file) return null;
    this.opened = this.opened!.filter(item => item !== file);
    const bytes = await fs.promises.readFile(this.waiting(sha256)).catch(() => null);
    await fs.promises.unlink(this.waiting(sha256)).catch(() => undefined);
    return bytes && { file, bytes };
  }

  private async bound(links: Map<string, OriginalLink>) {
    const byUse = [...links.values()].sort((a, b) => a.usedAt - b.usedAt);
    while (links.size > this.limits.links) { const old = byUse.shift()!; links.delete(old.docId); await this.clear(old.docId); }
    let bytes = 0;
    for (const link of links.values()) {
      while (link.previous.length > this.limits.previous) await this.drop(link.docId, link.previous.shift()!.file);
      bytes += (link.base?.size ?? 0) + link.previous.reduce((sum, item) => sum + item.size, 0);
    }
    const kept = byUse.flatMap(link => link.previous.map(item => ({ link, item }))).sort((a, b) => a.item.at - b.item.at);
    // The newest earlier version of the link in use stays to the last: it is what Undo needs.
    for (const { link, item } of kept) {
      if (bytes <= this.limits.bytes) return;
      if (link === byUse[byUse.length - 1] && item === link.previous[link.previous.length - 1]) continue;
      link.previous.splice(link.previous.indexOf(item), 1); await this.drop(link.docId, item.file); bytes -= item.size;
    }
    for (const link of byUse.slice(0, -1)) {
      if (bytes <= this.limits.bytes) return;
      if (link.base) { bytes -= link.base.size; link.base = null; await fs.promises.unlink(path.join(this.place(link.docId), 'base')).catch(() => undefined); }
    }
  }
}
