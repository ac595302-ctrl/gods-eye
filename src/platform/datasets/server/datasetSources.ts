import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readBoundedResponseBody } from '../../network/server/boundedResponseBody';
import type { safeExternalFetch as SafeExternalFetch } from '../../network/server/safeExternalFetch';
import { backgroundEnergy } from '../../../server/power/backgroundEnergy';
import { DATASET_LIMITS, type DatasetSource, type DatasetSourceState, type LiveDataset } from '../shared/datasetContract';
import type { LiveDatasetIngest } from './datasetIngest';
import { isStale, type LiveDatasetStore, type StoredOriginal } from './datasetStore';

/**
 * Live dataset sources (F-407 Phase A): a watched local file (any folder, including a OneDrive, Google Drive for
 * desktop or Dropbox folder) and a web address read on a schedule. A file change is noticed by a folder watch and by
 * a once-a-minute size/time check; the file is read only after it stops changing, and an Excel file only when its ZIP
 * directory is complete, so a half-saved workbook never becomes a revision. A cloud placeholder that does not finish
 * reading in 30 s is reported, not waited on. A web address uses ETag/Last-Modified so an unchanged file costs one
 * small request, never faster than every 15 minutes, with back-off after errors. On battery the checks slow down;
 * when the computer is hot they pause. Nothing here runs a model.
 */

const TICK_MS = 60_000, DEBOUNCE_MS = 3_000, STABLE_MS = 2_000, READ_TIMEOUT_MS = 30_000;
const EXTENSIONS = new Set(['.csv', '.tsv', '.tab', '.txt', '.json', '.xlsx', '.xlsm']);
const failure = (message: string, statusCode = 400) => Object.assign(new Error(message), { statusCode });
/** The file name an address ends with. A bare percent sign ("report100%.csv") is not an escape, so such a name stays as it is written. */
const fileNameOf = (address: string) => {
  const last = new URL(address).pathname.split('/').filter(Boolean).pop() || 'download';
  try { return decodeURIComponent(last); } catch { return last; }
};

const inside = (child: string, parent: string) => { const relative = path.relative(parent, child); return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative)); };
const realOrSame = async (value: string) => { try { return await fs.promises.realpath(value); } catch { return path.resolve(value); } };

/**
 * Where a watched file may not be, after links are followed: a hidden folder (sign-in files and tool settings live
 * there), the app's own data folder, and the system's application data (macOS ~/Library, Windows AppData), except the
 * cloud-drive folders the operator syncs (macOS ~/Library/CloudStorage and iCloud Drive). A page can only name a file;
 * this keeps it from naming one the operator would never mean as a dataset.
 */
export async function refusedPlace(real: string, use = 'watched'): Promise<string | null> {
  const segments = real.split(/[\\/]+/).filter(Boolean);
  if (segments.some(segment => segment.startsWith('.') && segment !== '.' && segment !== '..')) return `Files in hidden folders cannot be ${use}.`;
  const dataDir = process.env.GODS_EYE_DATA_DIR;
  if (dataDir && inside(real, await realOrSame(dataDir))) return `Files in the app’s own data folder cannot be ${use}.`;
  const home = await realOrSame(os.homedir());
  const library = path.join(home, 'Library');
  if (inside(real, library) && !inside(real, path.join(library, 'CloudStorage')) && !inside(real, path.join(library, 'Mobile Documents'))) return `Files in the system Library folder cannot be ${use}. Choose one in your documents or a cloud-drive folder.`;
  if (segments.some(segment => segment.toLowerCase() === 'appdata')) return `Files in the system AppData folder cannot be ${use}. Choose one in your documents or a cloud-drive folder.`;
  return null;
}

/** A file the operator chose to watch: absolute, a regular file, a supported type, within the size limit, and not in a
 * refused place (refusedPlace). The path kept is the real one, links followed. */
export async function validateWatchedPath(input: string): Promise<{ path: string; size: number; mtimeMs: number }> {
  if (!path.isAbsolute(input)) throw failure('Choose the file to watch.');
  const chosen = path.resolve(input);
  const extension = path.extname(chosen).toLowerCase();
  if (extension === '.xls') throw failure('This is an old Excel file (.xls). Save it as .xlsx in Excel, then choose the .xlsx file.');
  if (!EXTENSIONS.has(extension)) throw failure('Choose a CSV, TSV, JSON or Excel (.xlsx) file.');
  let real: string;
  try { real = await fs.promises.realpath(chosen); } catch { throw failure('That file was not found.', 404); }
  if (!EXTENSIONS.has(path.extname(real).toLowerCase())) throw failure('Choose a CSV, TSV, JSON or Excel (.xlsx) file.');
  const refused = await refusedPlace(real);
  if (refused) throw failure(refused, 403);
  let stat: fs.Stats;
  try { stat = await fs.promises.stat(real); } catch { throw failure('That file was not found.', 404); }
  if (!stat.isFile()) throw failure('Choose a file, not a folder.');
  if (stat.size > DATASET_LIMITS.fileBytes) throw failure(`The file is larger than ${DATASET_LIMITS.fileBytes / 1048576} MB.`, 413);
  return { path: real, size: stat.size, mtimeMs: stat.mtimeMs };
}

/** A filings read that failed without a reason of its own (a timeout, a dropped connection) is said as such. */
const secFailure = (then: string) => (error: Error & { statusCode?: number }): never => {
  throw error.statusCode ? error : failure(`SEC EDGAR could not be reached (${error.name === 'TimeoutError' ? 'no answer in 20 s' : 'connection failed'}).${then}`, 502);
};

/** Reads a whole file with a deadline; a cloud placeholder that never downloads fails instead of hanging. */
export function readFileWithDeadline(file: string, maxBytes = DATASET_LIMITS.fileBytes, timeoutMs = READ_TIMEOUT_MS): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0, done = false;
    const stream = fs.createReadStream(file, { highWaterMark: 1 << 20 });
    const finish = (error?: Error) => { if (done) return; done = true; clearTimeout(timer); stream.destroy(); if (error) reject(error); else resolve(Buffer.concat(chunks, size)); };
    const timer = setTimeout(() => finish(failure(`The file did not finish reading in ${timeoutMs / 1000} s. If it is in a cloud folder, make it available offline.`, 504)), timeoutMs);
    stream.on('data', chunk => { size += chunk.length; if (size > maxBytes) finish(failure(`The file is larger than ${maxBytes / 1048576} MB.`, 413)); else chunks.push(chunk as Buffer); });
    stream.on('error', error => finish(failure(`The file could not be read: ${(error as NodeJS.ErrnoException).code ?? error.message}.`, 422)));
    stream.on('end', () => finish());
  });
}

/** An Excel file is complete when its ZIP end-of-central-directory record is at the end. */
function zipComplete(bytes: Buffer): boolean {
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 65_557); at--) {
    if (bytes.readUInt32LE(at) === 0x06054b50 && at + 22 + bytes.readUInt16LE(at + 20) === bytes.length) return true;
  }
  return false;
}

/** SEC company facts as a table (F-407 B3), provided by the Stock Desk filings owner; the platform does not read SEC
 * itself, so one shared copy serves Stock Desk, Ask AI and datasets. */
export type DatasetFilings = {
  resolve(query: string): Promise<{ cik: string; name: string }>;
  read(cik: string, options?: { force?: boolean }): Promise<{ bytes: Buffer; name: string; rows: number; retrievedAt: string; newestAccession: string | null; newestFiled: string | null }>;
};

export type DatasetSourcesDeps = {
  store: () => LiveDatasetStore;
  ingest: () => LiveDatasetIngest;
  fetch: typeof SafeExternalFetch;
  filings?: DatasetFilings;
  now?: () => number;
  tickMs?: number;
  firstTickMs?: number;
};

export function startDatasetSources(deps: DatasetSourcesDeps) {
  const now = deps.now ?? Date.now;
  const watchers = new Map<string, { path: string; watcher: fs.FSWatcher }>();
  const debounce = new Map<string, ReturnType<typeof setTimeout>>();
  const running = new Set<string>();
  const lastFileStat = new Map<string, number>();
  /** What a filings staging read, by the staged original: a dataset made from it starts with its newest filing and read
   * time instead of reading SEC again at once. Kept in memory only, for the few most recent stagings. */
  const stagedFilings = new Map<string, { cik: string; state: Partial<DatasetSourceState> }>();
  let stopped = false, timer: ReturnType<typeof setTimeout> | undefined;

  const saveState = (id: string, patch: Partial<DatasetSourceState>) => {
    const store = deps.store(), dataset = store.get(id);
    const next = { ...dataset.sourceState, ...patch };
    if (JSON.stringify(next) === JSON.stringify(dataset.sourceState)) return dataset;
    return store.save({ ...dataset, sourceState: next });
  };
  /** A new error is saved and announced once; a repeated one only counts toward a web address's back-off. */
  const reportError = (id: string, message: string) => {
    const dataset = deps.store().get(id), at = new Date(now()).toISOString();
    if (dataset.sourceState.lastError === message) {
      if (dataset.source.kind === 'url' || dataset.source.kind === 'filings') saveState(id, { errorCount: (dataset.sourceState.errorCount ?? 1) + 1, lastCheckedAt: at });
      return;
    }
    saveState(id, { lastError: message, lastErrorAt: at, errorCount: 1, ...(dataset.source.kind === 'url' || dataset.source.kind === 'filings' ? { lastCheckedAt: at } : {}) });
    deps.store().emit('source-error', id, { message });
  };

  const stageAndRevise = async (dataset: LiveDataset, bytes: Buffer, name: string, mediaType: string, observedAt: string, state: Partial<DatasetSourceState>) => {
    const original: StoredOriginal = await deps.ingest().stage(bytes, name, mediaType);
    return deps.ingest().revise(dataset.id, original.sha256, { actor: 'source', observedAt, background: true, sourceState: { ...state, lastError: undefined, lastErrorAt: undefined, errorCount: undefined } });
  };

  async function checkFile(dataset: LiveDataset, force: boolean) {
    if (dataset.source.kind !== 'file') return;
    let stat: fs.Stats;
    try { stat = await fs.promises.stat(dataset.source.path); } catch { reportError(dataset.id, 'The watched file was not found. It may have been moved or renamed.'); return; }
    if (!force && stat.mtimeMs === dataset.sourceState.mtimeMs && stat.size === dataset.sourceState.size) return;
    await new Promise(resolve => setTimeout(resolve, STABLE_MS));
    const again = await fs.promises.stat(dataset.source.path).catch(() => null);
    if (!again || again.mtimeMs !== stat.mtimeMs || again.size !== stat.size) { schedule(dataset.id); return; }
    // The same rule as when it was chosen: a file replaced by a link into a refused place is not read.
    try { await validateWatchedPath(dataset.source.path); } catch (error) { reportError(dataset.id, (error as Error).message); return; }
    const bytes = await readFileWithDeadline(dataset.source.path);
    if (/\.xls[xm]$/i.test(dataset.source.path) && !zipComplete(bytes)) { schedule(dataset.id); return; }
    await stageAndRevise(dataset, bytes, path.basename(dataset.source.path), 'application/octet-stream', new Date(stat.mtimeMs).toISOString(), { mtimeMs: stat.mtimeMs, size: stat.size });
  }

  async function checkUrl(dataset: LiveDataset, force: boolean) {
    if (dataset.source.kind !== 'url') return;
    const state = dataset.sourceState;
    const headers: Record<string, string> = { Accept: 'text/csv, application/json, application/vnd.openxmlformats-officedocument.spreadsheetml.sheet, */*;q=0.5' };
    if (!force && state.etag) headers['If-None-Match'] = state.etag;
    if (!force && state.lastModified) headers['If-Modified-Since'] = state.lastModified;
    const { response } = await deps.fetch(dataset.source.url, { headers }, { timeoutMs: 60_000, maxRedirects: 3, retries: 1 });
    if (response.status === 304) { void response.body?.cancel().catch(() => undefined); saveState(dataset.id, { lastCheckedAt: new Date(now()).toISOString(), lastError: undefined, lastErrorAt: undefined, errorCount: undefined }); return; }
    if (!response.ok) { void response.body?.cancel().catch(() => undefined); throw failure(`The address answered ${response.status}${response.statusText ? ` ${response.statusText}` : ''}.`, 502); }
    const bytes = Buffer.from(await readBoundedResponseBody(response, DATASET_LIMITS.fileBytes, { timeoutMs: 120_000 }));
    const lastModified = response.headers.get('last-modified') ?? undefined;
    const observed = lastModified && Number.isFinite(Date.parse(lastModified)) ? new Date(lastModified).toISOString() : new Date(now()).toISOString();
    const name = fileNameOf(dataset.source.url);
    await stageAndRevise(dataset, bytes, name, response.headers.get('content-type') ?? 'application/octet-stream', observed, { etag: response.headers.get('etag') ?? undefined, lastModified });
  }

  /** A filings source: the filer's facts as one table. Rows are sorted the same way each time, so unchanged facts are
   * the same file and make no new version (only the check time is saved). */
  async function checkFilings(dataset: LiveDataset, force: boolean) {
    if (dataset.source.kind !== 'filings') return;
    if (!deps.filings) throw failure('Filings are not available in this build.', 409);
    // A timeout or a dropped connection is said as such; the owner's own reasons (404, an SEC status) pass through.
    const table = await deps.filings.read(dataset.source.cik, { force }).catch(secFailure(' The next check tries again.'));
    const at = new Date(now()).toISOString();
    const state = { lastCheckedAt: at, ...(table.newestAccession ? { newestAccession: table.newestAccession } : {}), ...(table.newestFiled ? { newestFiled: table.newestFiled } : {}) };
    const outcome = await stageAndRevise(dataset, table.bytes, table.name, 'text/csv', table.retrievedAt, state);
    if (outcome.unchanged) saveState(dataset.id, { ...state, lastError: undefined, lastErrorAt: undefined, errorCount: undefined });
  }

  async function check(id: string, force = false) {
    if (stopped || running.has(id)) return;
    running.add(id);
    try {
      const dataset = deps.store().get(id);
      if (dataset.status !== 'active') return;
      if (dataset.source.kind === 'file') await checkFile(dataset, force);
      else if (dataset.source.kind === 'url') await checkUrl(dataset, force);
      else if (dataset.source.kind === 'filings') await checkFilings(dataset, force);
    } catch (error) {
      const status = (error as { statusCode?: number }).statusCode;
      // Reasons we wrote for the operator are shown as they are; anything else is a generic line plus a log entry.
      const expected = status !== undefined && (status < 500 || status === 502 || status === 504);
      try { reportError(id, expected ? (error as Error).message : 'The source could not be read.'); } catch { /* a withdrawn dataset */ }
      if (!expected) console.error('[datasets] source check failed', (error as Error)?.message);
    } finally { running.delete(id); }
  }

  function schedule(id: string) {
    clearTimeout(debounce.get(id));
    const handle = setTimeout(() => { debounce.delete(id); void check(id); }, DEBOUNCE_MS);
    handle.unref?.();
    debounce.set(id, handle);
  }

  function watch(dataset: LiveDataset) {
    if (dataset.source.kind !== 'file' || dataset.status !== 'active') { unwatch(dataset.id); return; }
    const file = dataset.source.path;
    if (watchers.get(dataset.id)?.path === file) return;
    unwatch(dataset.id);
    try {
      // The folder, not the file: Excel and sync clients save by writing a new file and renaming it over the old one.
      const watcher = fs.watch(path.dirname(file), { persistent: false }, (_event, changed) => { if (!changed || String(changed) === path.basename(file)) schedule(dataset.id); });
      watcher.on('error', () => unwatch(dataset.id));
      watchers.set(dataset.id, { path: file, watcher });
    } catch { /* the minute check still notices changes */ }
  }
  function unwatch(id: string) { watchers.get(id)?.watcher.close(); watchers.delete(id); }

  function due(dataset: LiveDataset, energy: ReturnType<typeof backgroundEnergy>): boolean {
    const slow = energy === 'reduced' ? 4 : 1;
    if (dataset.source.kind === 'file') {
      const last = lastFileStat.get(dataset.id) ?? 0;
      return now() - last >= TICK_MS * (energy === 'reduced' ? 5 : 1);
    }
    if (dataset.source.kind !== 'url' && dataset.source.kind !== 'filings') return false;
    const last = Date.parse(dataset.sourceState.lastCheckedAt ?? '') || 0;
    const backOff = 2 ** Math.min(4, dataset.sourceState.errorCount ?? 0);
    return now() - last >= dataset.source.everyMinutes * 60_000 * slow * backOff;
  }

  function tick() {
    if (stopped) return;
    const energy = backgroundEnergy();
    try {
      const store = deps.store();
      for (const summary of store.list()) {
        const dataset = store.get(summary.id);
        watch(dataset);
        if (dataset.status !== 'active') continue;
        if (energy !== 'paused' && due(dataset, energy)) {
          if (dataset.source.kind === 'file') lastFileStat.set(dataset.id, now());
          void check(dataset.id);
        }
        if (isStale(dataset, now()) && !dataset.sourceState.staleSince) {
          saveState(dataset.id, { staleSince: new Date(now()).toISOString() });
          store.emit('dataset-stale', dataset.id, { message: `No new data for more than ${dataset.cadence!.staleAfterHours} hours.` });
        }
      }
    } catch (error) { console.error('[datasets] source tick failed', (error as Error)?.message); }
    timer = setTimeout(tick, deps.tickMs ?? TICK_MS);
    timer.unref?.();
  }
  timer = setTimeout(tick, deps.firstTickMs ?? 5_000);
  timer.unref?.();

  return {
    /** A failure that a view shows with the dataset, and the list names. */
    reportError,
    /** "Check now": reads the source at once, even when nothing seems to have changed. */
    checkNow: (id: string) => check(id, true),
    /** Reads a chosen file or address once, to stage it for a new dataset's preview. */
    async stageFromPath(input: string): Promise<StoredOriginal> {
      const file = await validateWatchedPath(input);
      const bytes = await readFileWithDeadline(file.path);
      return deps.ingest().stage(bytes, path.basename(file.path), 'application/octet-stream');
    },
    async stageFromUrl(url: string): Promise<StoredOriginal> {
      const { response } = await deps.fetch(url, { headers: { Accept: '*/*' } }, { timeoutMs: 60_000, maxRedirects: 3 });
      if (!response.ok) { void response.body?.cancel().catch(() => undefined); throw failure(`The address answered ${response.status}.`, 502); }
      const bytes = Buffer.from(await readBoundedResponseBody(response, DATASET_LIMITS.fileBytes, { timeoutMs: 120_000 }));
      const name = fileNameOf(url);
      return deps.ingest().stage(bytes, name, response.headers.get('content-type') ?? 'application/octet-stream');
    },
    /** Finds a filer by ticker or CIK and stages its facts once, for a new dataset's preview (F-407 B3). */
    async stageFromFilings(query: string): Promise<{ original: StoredOriginal; filer: { cik: string; name: string }; rows: number; newestFiled: string | null }> {
      if (!deps.filings) throw failure('Filings are not available in this build.', 409);
      const filer = await deps.filings.resolve(query).catch(secFailure(''));
      const table = await deps.filings.read(filer.cik).catch(secFailure(''));
      if (!table.rows) throw failure(`SEC company facts for ${filer.name} have none of the statement lines this reads (revenue, net income, assets…). A filer that reports in another taxonomy has none.`, 422);
      const original = await deps.ingest().stage(table.bytes, table.name, 'text/csv');
      stagedFilings.delete(original.sha256);
      stagedFilings.set(original.sha256, { cik: filer.cik, state: { lastCheckedAt: table.retrievedAt, ...(table.newestAccession ? { newestAccession: table.newestAccession } : {}), ...(table.newestFiled ? { newestFiled: table.newestFiled } : {}) } });
      while (stagedFilings.size > 20) stagedFilings.delete(stagedFilings.keys().next().value!);
      return { original, filer, rows: table.rows, newestFiled: table.newestFiled };
    },
    /** The source bookkeeping a new dataset starts with: a filings dataset made from a filings staging of the same filer
     * keeps that read's newest filing. Anything else starts empty. */
    stagedState(sha256: string, source: DatasetSource): Partial<DatasetSourceState> | undefined {
      const staged = source.kind === 'filings' ? stagedFilings.get(sha256) : undefined;
      return staged && source.kind === 'filings' && staged.cik === source.cik ? staged.state : undefined;
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
      for (const handle of debounce.values()) clearTimeout(handle);
      for (const id of [...watchers.keys()]) unwatch(id);
    },
  };
}
export type DatasetSources = ReturnType<typeof startDatasetSources>;
