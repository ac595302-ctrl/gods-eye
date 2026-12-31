import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { WorldDatasetSpec } from './catalog';

/** The retained original files of each approved World Map dataset (catalog.ts), one folder per publisher revision:
 * `<root>/<datasetId>/<revision>/` with the files exactly as received and `manifest.json` (URL, bytes, SHA-256,
 * Last-Modified, ETag for each file). This is the original store the dataset-revision records in Unified Memory point
 * to; derived files (outlines, point layers) are rebuilt from it.
 *
 * Bounds and recovery:
 * - Downloads stream to a temporary folder and are renamed into place only when every file is complete and within its
 *   size cap, so a stopped download never looks like a revision. Leftover temporary folders are removed on start.
 * - A dataset is fetched only while intake is on (settings.json, default on for the approved list) and only while at
 *   least `minFreeBytes` (5 GB) would stay free on the disk.
 * - The publisher is asked again at most every `recheckDays` (HEAD); an unchanged answer downloads nothing.
 * - Two revisions are kept per dataset (the current one and the one before); older ones are deleted.
 * Owner of record: World Map (`src/features/world-map/server/datasets`). Not Memory: Memory keeps one record per
 * revision with the manifest's hashes; this folder can be deleted and fetched again. */

export const DATASET_FILES_CONTRACT = 'world-dataset-files/v1';
export interface DatasetFileReceipt { name: string; url: string; bytes: number; sha256: string; lastModified: string | null; etag: string | null }
export interface DatasetManifest { contract: typeof DATASET_FILES_CONTRACT; datasetId: string; revision: string; fetchedAt: string; publishedAt: string | null; files: DatasetFileReceipt[] }
export interface DatasetCheck { datasetId: string; checkedAt: string; files: Array<{ name: string; lastModified: string | null; etag: string | null; length: number | null }> }

export type FetchUrl = (url: string, init: RequestInit, options: { timeoutMs: number; signal?: AbortSignal }) => Promise<Response>;

export interface DatasetStoreOptions {
  directory: string;
  fetchUrl: FetchUrl;
  /** Free bytes on the disk that holds `directory`. */
  freeBytes?: () => number;
  minFreeBytes?: number;
  now?: () => Date;
}

export type EnsureResult =
  | { state: 'present' | 'fetched' | 'unchanged'; manifest: DatasetManifest }
  | { state: 'off' | 'deferred_disk' | 'failed'; reason: string; manifest: DatasetManifest | null };

const REVISION = /^[0-9]{4}-[0-9]{2}-[0-9]{2}-[0-9a-f]{12}$/;

function defaultFreeBytes(directory: string) {
  try { const stat = fs.statfsSync(directory); return Number(stat.bavail) * Number(stat.bsize); } catch { return Number.POSITIVE_INFINITY; }
}

export class WorldDatasetStore {
  private readonly root: string;
  private readonly minFree: number;
  constructor(private readonly options: DatasetStoreOptions) {
    this.root = path.resolve(options.directory);
    this.minFree = options.minFreeBytes ?? 5 * 1024 ** 3;
    fs.mkdirSync(this.root, { recursive: true });
    for (const entry of fs.readdirSync(this.root, { withFileTypes: true })) if (entry.isDirectory()) this.removeIncoming(path.join(this.root, entry.name));
  }

  private removeIncoming(datasetDir: string) {
    for (const entry of fs.readdirSync(datasetDir, { withFileTypes: true })) if (entry.isDirectory() && entry.name.startsWith('.incoming-')) fs.rmSync(path.join(datasetDir, entry.name), { recursive: true, force: true });
  }

  settings(): { intake: 'on' | 'off' } {
    try { const value = JSON.parse(fs.readFileSync(path.join(this.root, 'settings.json'), 'utf8')); return { intake: value?.intake === 'off' ? 'off' : 'on' }; } catch { return { intake: 'on' }; }
  }
  setIntake(intake: 'on' | 'off') {
    fs.writeFileSync(path.join(this.root, 'settings.json'), JSON.stringify({ intake, changedAt: (this.options.now?.() || new Date()).toISOString() }, null, 1));
  }

  /** Newest complete revision of a dataset, by folder name (revision names start with the publication date). */
  current(datasetId: string): { directory: string; manifest: DatasetManifest } | null {
    const dir = path.join(this.root, datasetId);
    if (!fs.existsSync(dir)) return null;
    const revisions = fs.readdirSync(dir).filter(name => REVISION.test(name)).sort();
    for (const revision of revisions.reverse()) {
      try {
        const manifest = JSON.parse(fs.readFileSync(path.join(dir, revision, 'manifest.json'), 'utf8')) as DatasetManifest;
        if (manifest.contract === DATASET_FILES_CONTRACT && manifest.revision === revision && manifest.files.every(file => fs.statSync(path.join(dir, revision, file.name)).size === file.bytes)) return { directory: path.join(dir, revision), manifest };
      } catch { /* an unreadable revision is skipped; the one before it is used */ }
    }
    return null;
  }

  filePath(datasetId: string, name: string) {
    const current = this.current(datasetId);
    if (!current || !current.manifest.files.some(file => file.name === name)) return null;
    return path.join(current.directory, name);
  }

  lastCheck(datasetId: string): DatasetCheck | null {
    try { return JSON.parse(fs.readFileSync(path.join(this.root, datasetId, 'last-check.json'), 'utf8')); } catch { return null; }
  }

  /** Make sure the dataset's current files are here: fetch when absent, ask the publisher again when the recheck
   * interval has passed, and fetch again only when the publisher's answer changed. */
  async ensure(spec: WorldDatasetSpec, signal?: AbortSignal): Promise<EnsureResult> {
    const current = this.current(spec.id);
    if (this.settings().intake === 'off') return { state: 'off', reason: 'World Map dataset intake is off.', manifest: current?.manifest || null };
    const now = this.options.now?.() || new Date();
    if (current) {
      const checked = this.lastCheck(spec.id);
      if (checked && now.getTime() - Date.parse(checked.checkedAt) < spec.recheckDays * 86_400_000) return { state: 'present', manifest: current.manifest };
      try {
        const heads = await Promise.all(spec.files.map(file => this.head(file.url, signal)));
        const unchanged = heads.every((head, index) => {
          const kept = current.manifest.files.find(file => file.name === spec.files[index].name);
          return kept && (head.etag ? head.etag === kept.etag : head.lastModified === kept.lastModified && (head.length === null || head.length === kept.bytes));
        });
        // The check is recorded only when it settles the question: unchanged here, or a completed download below. A
        // change that could not be fetched yet (disk, failure, intake off) is asked about again on the next run.
        if (unchanged) {
          fs.writeFileSync(path.join(this.root, spec.id, 'last-check.json'), JSON.stringify({ datasetId: spec.id, checkedAt: now.toISOString(), files: heads.map((head, index) => ({ name: spec.files[index].name, ...head })) } satisfies DatasetCheck, null, 1));
          return { state: 'unchanged', manifest: current.manifest };
        }
      } catch (error) {
        return { state: 'failed', reason: `The publisher could not be asked: ${error instanceof Error ? error.message : error}`, manifest: current.manifest };
      }
    }
    const needed = spec.files.reduce((sum, file) => sum + file.maxBytes, 0);
    const free = (this.options.freeBytes || (() => defaultFreeBytes(this.root)))();
    if (free - needed < this.minFree) return { state: 'deferred_disk', reason: `Fetching needs up to ${Math.round(needed / 1048576)} MB and would leave less than ${Math.round(this.minFree / 1024 ** 3)} GB free.`, manifest: current?.manifest || null };
    try { return { state: 'fetched', manifest: await this.fetch(spec, signal) }; }
    catch (error) { return { state: 'failed', reason: error instanceof Error ? error.message : String(error), manifest: current?.manifest || null }; }
  }

  private async head(url: string, signal?: AbortSignal) {
    const response = await this.options.fetchUrl(url, { method: 'HEAD', headers: { 'User-Agent': 'GodsEye/1.0 dataset intake' } }, { timeoutMs: 20_000, signal });
    void response.body?.cancel().catch(() => undefined);
    if (!response.ok) throw Error(`HTTP ${response.status} for ${url}`);
    const encoding = (response.headers.get('content-encoding') || 'identity').trim().toLowerCase();
    const length = encoding === 'identity' ? Number(response.headers.get('content-length')) : NaN;
    return { lastModified: response.headers.get('last-modified'), etag: response.headers.get('etag'), length: Number.isFinite(length) && length > 0 ? length : null };
  }

  private async fetch(spec: WorldDatasetSpec, signal?: AbortSignal): Promise<DatasetManifest> {
    const datasetDir = path.join(this.root, spec.id);
    fs.mkdirSync(datasetDir, { recursive: true });
    const incoming = path.join(datasetDir, `.incoming-${randomBytes(6).toString('hex')}`);
    fs.mkdirSync(incoming);
    try {
      const files: DatasetFileReceipt[] = [];
      for (const file of spec.files) files.push(await this.download(file, path.join(incoming, file.name), signal));
      const dates = files.map(file => file.lastModified ? Date.parse(file.lastModified) : NaN).filter(Number.isFinite);
      const published = dates.length ? new Date(Math.max(...dates)) : null;
      const hash = createHash('sha256').update(files.map(file => `${file.name}:${file.sha256}`).join('\n')).digest('hex').slice(0, 12);
      const revision = `${(published || this.options.now?.() || new Date()).toISOString().slice(0, 10)}-${hash}`;
      const manifest: DatasetManifest = { contract: DATASET_FILES_CONTRACT, datasetId: spec.id, revision, fetchedAt: (this.options.now?.() || new Date()).toISOString(), publishedAt: published?.toISOString() || null, files };
      fs.writeFileSync(path.join(incoming, 'manifest.json'), JSON.stringify(manifest, null, 1));
      const target = path.join(datasetDir, revision);
      if (fs.existsSync(target)) fs.rmSync(incoming, { recursive: true, force: true });
      else fs.renameSync(incoming, target);
      fs.writeFileSync(path.join(datasetDir, 'last-check.json'), JSON.stringify({ datasetId: spec.id, checkedAt: manifest.fetchedAt,
        files: files.map(file => ({ name: file.name, lastModified: file.lastModified, etag: file.etag, length: file.bytes })) } satisfies DatasetCheck, null, 1));
      this.prune(spec.id, 2);
      return manifest;
    } catch (error) {
      fs.rmSync(incoming, { recursive: true, force: true });
      throw error;
    }
  }

  private async download(file: WorldDatasetSpec['files'][number], target: string, signal?: AbortSignal): Promise<DatasetFileReceipt> {
    const response = await this.options.fetchUrl(file.url, { headers: { 'User-Agent': 'GodsEye/1.0 dataset intake', Accept: '*/*' } }, { timeoutMs: 30 * 60_000, signal });
    if (!response.ok || !response.body) { void response.body?.cancel().catch(() => undefined); throw Error(`HTTP ${response.status} for ${file.url}`); }
    // A compressed transfer (GitHub Pages sends gzip) declares the compressed length, while the body arrives
    // decompressed: the declared length is then neither a cap nor a completeness check (27 Nov 2026, OurAirports).
    const encoding = (response.headers.get('content-encoding') || 'identity').trim().toLowerCase();
    const declared = encoding === 'identity' ? Number(response.headers.get('content-length')) : NaN;
    if (Number.isFinite(declared) && declared > file.maxBytes) { void response.body.cancel().catch(() => undefined); throw Error(`${file.name} is ${declared} bytes, over its cap of ${file.maxBytes}.`); }
    const hash = createHash('sha256'), handle = await fs.promises.open(target, 'w');
    let bytes = 0;
    try {
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
        bytes += chunk.length;
        if (bytes > file.maxBytes) throw Error(`${file.name} is over its cap of ${file.maxBytes} bytes.`);
        hash.update(chunk);
        await handle.write(chunk);
      }
      await handle.sync();
    } finally { await handle.close(); }
    if (Number.isFinite(declared) && declared > 0 && declared !== bytes) throw Error(`${file.name} ended at ${bytes} of ${declared} bytes.`);
    return { name: file.name, url: file.url, bytes, sha256: hash.digest('hex'), lastModified: response.headers.get('last-modified'), etag: response.headers.get('etag') };
  }

  /** Keep the newest `keep` revisions of a dataset. */
  prune(datasetId: string, keep: number) {
    const dir = path.join(this.root, datasetId);
    const revisions = fs.readdirSync(dir).filter(name => REVISION.test(name)).sort();
    for (const revision of revisions.slice(0, Math.max(0, revisions.length - keep))) fs.rmSync(path.join(dir, revision), { recursive: true, force: true });
  }

  /** Bytes held per dataset (all kept revisions). */
  usage() {
    const out: Record<string, number> = {};
    for (const entry of fs.readdirSync(this.root, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      let total = 0;
      const walk = (dir: string) => { for (const item of fs.readdirSync(dir, { withFileTypes: true })) { const full = path.join(dir, item.name); if (item.isDirectory()) walk(full); else total += fs.statSync(full).size; } };
      walk(path.join(this.root, entry.name));
      out[entry.name] = total;
    }
    return out;
  }
}
