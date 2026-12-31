import { hasGraphWorksheet, requireIndependentWorkbook } from '../shared/sheetGraphReference';
import { noJson } from '../../../shared/noJson';
import { appDataSourceId, flushAppMemory, planAppMemoryWrite, writeAppMemory, type AdapterItem, type AdapterPlan } from '../../memory/adapter/appDataAdapter';
import type { ReceivedAppRecord, RetainedAppRecordRef } from '../../memory/adapter/appDataReceiver';
import type { RetainedOriginal } from '../../workspace/shared/originals';
import { checkSheetDocument, type FidelityNote, type SheetDocument } from '../shared/sheetDocument';
import { matchSheetByStructure, type StructureCandidate } from '../shared/sheetDiff';

/**
 * Where a Sheet is kept (F-407 C1c).
 *
 * Canonical owner: Unified Memory. Each workbook is one "files" record, `report-studio-sheet-<document id>`, record type
 * `workbook`. The record holds a small readable reference (title, sheets with their sizes and headers, the file it came
 * from); the complete document is a content-addressed original (gzip of its JSON) that the record names by id and
 * SHA-256. A save with the same content sends nothing: Memory keeps a full copy of every revision it receives, so
 * revisions are sent only at checkpoints (Save, closing the tab, leaving the window, and at most every ten minutes
 * while editing), and only when the content changed.
 *
 * Device drafts (IndexedDB "gods-eye-sheets", version 1): every edit is kept on this device between checkpoints, so a
 * closed window or a crash loses nothing. Identity: the document id. Revision: the draft's time and the SHA-256 of its
 * body. Bounds: at most 40 drafts; a draft that Memory already has (same SHA-256) may be removed, oldest first, to stay
 * within that; a draft with changes Memory does not have is never removed to make room: it is reported instead.
 * Invalidation: a draft equal to the Memory revision is only a quick copy for reopening. Migration: none yet (v1).
 * Recovery: when a draft is newer than what Memory has, opening the sheet uses the draft and says so.
 *
 * Leaving stash (localStorage "ge.sheet-leave.v1.<document id>"): a draft is written a moment after a change, and a
 * browser stops an IndexedDB write when the page unloads, so the changes not yet written as the page goes away (a
 * reload, the window closing) are written here at once. Owner: the device drafts above; it is only a bridge to them.
 * Identity: the document id; revision: the time it was written. Bounds: one per sheet, at most 1.5 million characters
 * (a larger sheet relies on its draft, written at most three seconds after a change), at most four sheets (the oldest
 * goes). Invalidation: removed once a draft that follows it is written. Recovery: opening the sheet uses a stash newer
 * than the draft, as changes Memory may not have.
 */

export const SHEET_SCHEMA = 'gods-eye.sheet.v1';
export const SHEET_TOPIC = 'Sheets';
export const sheetMemoryItemId = (docId: string) => `report-studio-sheet-${docId}`;
export const sheetMemorySourceId = (docId: string) => appDataSourceId('files', sheetMemoryItemId(docId));
export const SHEET_DRAFT_LIMIT = 40;
const LEAVE_PREFIX = 'ge.sheet-leave.v1.';
export const SHEET_LEAVE_LIMIT = 1_500_000;
const LEAVE_SHEETS = 4;
export type LeaveStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;
export const defaultLeaveStorage = (): LeaveStorage | null => {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
};
/** Writes a sheet's last changes as the page goes away. False when it is too large or the store is full. */
export function stashOnLeave(doc: SheetDocument, storage: LeaveStorage | null = defaultLeaveStorage(), now = Date.now()): boolean {
  if (!storage) return false;
  const text = JSON.stringify({ savedAt: now, doc });
  if (text.length > SHEET_LEAVE_LIMIT) return false;
  try {
    const others: Array<{ key: string; at: number }> = [];
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index);
      if (!key?.startsWith(LEAVE_PREFIX) || key === LEAVE_PREFIX + doc.id) continue;
      others.push({ key, at: Number(/"savedAt":(\d+)/.exec(storage.getItem(key) ?? '')?.[1] ?? 0) });
    }
    for (const old of others.sort((a, b) => a.at - b.at).slice(0, Math.max(0, others.length - (LEAVE_SHEETS - 1)))) storage.removeItem(old.key);
    storage.setItem(LEAVE_PREFIX + doc.id, text);
    return true;
  } catch { return false; }
}
/** A sheet's stash, when there is a readable one. */
export function leaveStash(docId: string, storage: LeaveStorage | null = defaultLeaveStorage()): { savedAt: number; doc: SheetDocument } | null {
  try {
    const text = storage?.getItem(LEAVE_PREFIX + docId);
    if (!text) return null;
    const parsed = JSON.parse(text) as { savedAt?: unknown; doc?: unknown };
    if (typeof parsed.savedAt !== 'number') return null;
    return { savedAt: parsed.savedAt, doc: checkSheetDocument(parsed.doc) };
  } catch { return null; }
}
export function dropLeaveStash(docId: string, storage: LeaveStorage | null = defaultLeaveStorage()) {
  try { storage?.removeItem(LEAVE_PREFIX + docId); } catch { /* Nothing to remove. */ }
}
/** At most this often while editing (the other checkpoints are the operator's own actions). */
export const SHEET_CHECKPOINT_MS = 10 * 60_000;

export type SheetBody = { text: string; sha256: string };
export type SheetReference = {
  graphProtected?: true;
  deskPermits?: string[];
  deskAnchors?: {permit:string;witness:string}[];
  schema: typeof SHEET_SCHEMA; id: string; title: string;
  /** `notes`: how many cells hold a note (C1d-3b; left out when none, so earlier records read the same). */
  sheets: Array<{ name: string; rows: number; columns: number; headers: string[]; formulas: number; notes?: number }>;
  body: { originalId: string; sha256: string; bytes: number; encoding: 'gzip+json' };
  source?: { format: string; name?: string; sha256?: string; originalId?: string };
  /** The originals this record attaches, for Memory's own links (backup, withdrawal): the body first, then the file. */
  originalId: string; originalIds?: string[];
  updatedAt: number;
};
/** The small entry the library lists; the document stays in its draft. */
export type SheetIndexEntry = { id: string; title: string; updatedAt: number; draftSha256: string; committedSha256?: string; committedAt?: number; sheets: number };
export type SheetDraft = { id: string; doc: SheetDocument; savedAt: number; sha256: string };

// ---------- the body and its checksum ----------
const hex = (buffer: ArrayBuffer) => [...new Uint8Array(buffer)].map(byte => byte.toString(16).padStart(2, '0')).join('');
export async function sheetBody(doc: SheetDocument): Promise<SheetBody> {
  const text = JSON.stringify({ schema: SHEET_SCHEMA, doc });
  return { text, sha256: hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))) };
}
export async function gzipText(text: string): Promise<Blob> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Response(stream).blob();
}
export async function gunzipText(bytes: ArrayBuffer | Blob): Promise<string> {
  const stream = (bytes instanceof Blob ? bytes : new Blob([bytes])).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).text();
}

/** What a reader of the record learns without opening the body: each sheet's size, first row, formula count and how
 * many notes it holds (the notes' text stays in the body). */
export function sheetSummary(doc: SheetDocument): SheetReference['sheets'] {
  return doc.sheets.map(sheet => {
    let rows = 0, columns = 0, formulas = 0, notes = 0;
    const first = new Map<number, string>();
    let headerRow = Infinity;
    for (const [address, cell] of Object.entries(sheet.cells)) {
      const match = /^([A-Z]+)(\d+)$/.exec(address);
      if (!match) continue;
      const row = Number(match[2]);
      const column = [...match[1]].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0);
      rows = Math.max(rows, row); columns = Math.max(columns, column);
      if (cell.f !== undefined) formulas++;
      if (cell.note) notes++;
      if (cell.v === undefined || cell.v === null || cell.v === '') continue;
      if (row < headerRow) { headerRow = row; first.clear(); }
      if (row === headerRow && first.size < 40) first.set(column, typeof cell.v === 'object' ? cell.v.e : String(cell.v));
    }
    const headers = [...first.entries()].sort((a, b) => a[0] - b[0]).map(([, text]) => text.replace(/\s+/g, ' ').trim()).filter(Boolean);
    return { name: sheet.name, rows, columns, headers, formulas, ...(notes ? { notes } : {}) };
  });
}

// ---------- device drafts ----------
export interface SheetDraftStore {
  put(draft: SheetDraft, entry: SheetIndexEntry, current?:()=>boolean): Promise<void>;
  get(id: string): Promise<SheetDraft | undefined>;
  entry(id: string): Promise<SheetIndexEntry | undefined>;
  setEntry(entry: SheetIndexEntry): Promise<void>;
  list(): Promise<SheetIndexEntry[]>;
  remove(id: string): Promise<void>;
  /** Opens the store ahead of the first write, so a write as the page goes away starts at once. */
  ready?(): Promise<void>;
}

const DB_NAME = 'gods-eye-sheets';
const request = <T>(req: IDBRequest<T>) => new Promise<T>((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error ?? new Error('The device store failed.')); });
const done = (tx: IDBTransaction) => new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error ?? new Error('The device store failed.')); tx.onabort = () => reject(tx.error ?? new Error('The device store stopped.')); });
let opening: Promise<IDBDatabase> | null = null;
function database(): Promise<IDBDatabase> {
  if (opening) return opening;
  opening = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('drafts')) db.createObjectStore('drafts', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('index')) db.createObjectStore('index', { keyPath: 'id' });
    };
    req.onsuccess = () => { req.result.onversionchange = () => { req.result.close(); opening = null; }; resolve(req.result); };
    req.onerror = () => { opening = null; reject(req.error ?? new Error('This device cannot keep sheet drafts.')); };
    req.onblocked = () => { opening = null; reject(new Error('Another window is updating the sheet store. Close it and try again.')); };
  });
  return opening;
}
export const indexedDbDrafts: SheetDraftStore = {
  async ready() { await database(); },
  async put(draft, entry, current) {
    const db = await database();
    // IndexedDB takes its structured snapshot at put(), after database()
    // resolves. The checksum must still describe the live document here.
    if(current&&!current())throw Error('Draft superseded.');
    const tx = db.transaction(['drafts', 'index'], 'readwrite');
    tx.objectStore('drafts').put(draft);
    tx.objectStore('index').put(entry);
    await done(tx);
  },
  async get(id) { const db = await database(); return request(db.transaction('drafts').objectStore('drafts').get(id)); },
  async entry(id) { const db = await database(); return request(db.transaction('index').objectStore('index').get(id)); },
  async setEntry(entry) { const db = await database(); const tx = db.transaction('index', 'readwrite'); tx.objectStore('index').put(entry); await done(tx); },
  async list() { const db = await database(); return request(db.transaction('index').objectStore('index').getAll()); },
  async remove(id) {
    const db = await database();
    const tx = db.transaction(['drafts', 'index'], 'readwrite');
    tx.objectStore('drafts').delete(id);
    tx.objectStore('index').delete(id);
    await done(tx);
  },
};

/** Keeps the draft; then keeps the store within its bound by removing drafts Memory already has, oldest first.
 * Returns how many drafts with changes not yet in Memory are over the bound (they are kept). */
export async function keepDraft(store: SheetDraftStore, doc: SheetDocument, body: SheetBody, now = Date.now(), current?:()=>boolean): Promise<{ entry: SheetIndexEntry; overBound: number }> {
  const previous = await store.entry(doc.id);
  const entry: SheetIndexEntry = { id: doc.id, title: doc.title, updatedAt: now, draftSha256: body.sha256, sheets: doc.sheets.length,
    ...(previous?.committedSha256 ? { committedSha256: previous.committedSha256, committedAt: previous.committedAt } : {}) };
  if(current&&!current())throw Error('Draft superseded.');
  await store.put({ id: doc.id, doc, savedAt: now, sha256: body.sha256 }, entry,current);
  const all = (await store.list()).sort((a, b) => a.updatedAt - b.updatedAt);
  let excess = all.length - SHEET_DRAFT_LIMIT;
  for (const item of all) {
    if (excess <= 0) break;
    if (item.id !== doc.id && item.committedSha256 === item.draftSha256) { await store.remove(item.id); excess--; }
  }
  return { entry, overBound: Math.max(0, excess) };
}

// ---------- Memory ----------
export interface SheetMemoryDeps {
  write: (plan: AdapterPlan) => Promise<unknown>;
  retainOriginal: (file: File, signal: AbortSignal, options?: { role?: 'record-body' }) => Promise<RetainedOriginal>;
  /** Sends what is queued now and then looks for the record (one check, never a poll). */
  confirm: (docId: string, sha256: string, signal?: AbortSignal) => Promise<boolean>;
}
const memoryDefaults: SheetMemoryDeps = {
  write: plan => writeAppMemory(plan),
  retainOriginal: async (file, signal, options) => (await import('../../workspace/client/originalClient')).retainOriginal(file, signal, options),
  confirm: async (docId, sha256, signal) => {
    await flushAppMemory();
    const receiver = await import('../../memory/adapter/appDataReceiver');
    const ref = await receiver.findRetainedAppRecord(sheetMemorySourceId(docId), signal);
    if (!ref) return false;
    const received = await receiver.receiveAppRecord(ref, decodeSheetReference, signal);
    return received.status === 'received' && received.value.body.sha256 === sha256;
  },
};

export function sheetMemoryItem(reference: SheetReference, revision: number): AdapterItem {
  return {
    id: sheetMemoryItemId(reference.id), type: 'file', scope: `report-studio-sheet:${reference.id}`, timestamp: revision,
    content: { name: reference.title, type: 'report-studio-sheet', kind: 'report-studio-sheet', data: reference, sourceApp: 'Report Studio' },
    memoryContract: {
      record:'workbook', labels:[SHEET_TOPIC],
      ...(reference.graphProtected?{deskPermits:reference.deskPermits}:{}),
      policy:{allowedApplications:['files','report-studio'],...(reference.graphProtected
        ? {modelProcessing:'prohibited' as const, exportPolicy:'prohibited' as const} : {})},
    },
  };
}

export type CommitResult = { status: 'unchanged' | 'queued' | 'confirmed'; sha256: string; at: number; originalId?: string; queuedOnDevice?:true };
/** Sends a checkpoint to Memory when the content changed since the last one: the body as an original, then the record. */
export async function commitSheet(doc: SheetDocument, last: { sha256?: string }, deps: SheetMemoryDeps = memoryDefaults, signal: AbortSignal = new AbortController().signal, now = Date.now()): Promise<CommitResult> {
  // Capture all data used by the grant, title and summary in the same turn
  // as the body. Never read mutable workbook state after yielding to the UI.
  signal.throwIfAborted();
  const id=doc.id,origin=doc.source?.originalId;
  const snapshot:Pick<SheetReference,'schema'|'id'|'title'|'sheets'|'source'|'graphProtected'|'deskPermits'|'updatedAt'>={
    schema: SHEET_SCHEMA, id, title:doc.title, sheets:sheetSummary(doc),
    ...(hasGraphWorksheet(doc)?{graphProtected:true as const,
      deskPermits:doc.sheets.flatMap(s=>s.graphReference?.version===2?[s.graphReference.permit]:[])}:{}),
    ...(doc.source ? { source: { format: doc.source.format, ...(doc.source.name ? { name: doc.source.name } : {}), ...(doc.source.sha256 ? { sha256: doc.source.sha256 } : {}), ...(doc.source.originalId ? { originalId: doc.source.originalId } : {}) } } : {}),
    updatedAt:now,
  };
  const held=doc.sheets.flatMap(s=>s.graphReference?.version===2?[{permit:s.graphReference.permit,
    text:JSON.stringify({kind:s.graphReference.kind,documentId:id,elementId:s.id,version:2,
      sealed:s.graphReference.sealed,permit:s.graphReference.permit,until:s.graphReference.until})}]:[]);
  const body = await sheetBody(doc);
  if (body.sha256 === last.sha256) return { status: 'unchanged', sha256: body.sha256, at: now };
  const packed = await gzipText(body.text);
  signal.throwIfAborted();
  const original = await deps.retainOriginal(new File([packed], id+'.sheet.json.gz', {type:'application/gzip'}), signal, {role:'record-body'});
  signal.throwIfAborted();
  const deskAnchors=await Promise.all(held.map(async item=>({permit:item.permit,
    witness:hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(item.text)))})));
  signal.throwIfAborted();
  const reference:SheetReference={
    ...snapshot,...(deskAnchors.length?{deskAnchors}:{}),
    body:{originalId:original.id,sha256:body.sha256,bytes:new TextEncoder().encode(body.text).byteLength,encoding:'gzip+json'},
    originalId:original.id,...(origin&&origin!==original.id?{originalIds:[original.id,origin]}:{}),
  };
  const plan = planAppMemoryWrite('files', sheetMemoryItem(reference, now));
  if (plan.mode !== 'retained') throw new Error(`Memory does not keep this sheet: ${plan.reason}`);
  const staged=asRecord(await deps.write(plan));
  if(staged.status==='superseded'||staged.status==='not-retained'||staged.status==='not-in-browser')
    throw Error('This workbook was not queued. Reopen the current version and save again.');
  let confirmed = false;
  try { confirmed = await deps.confirm(id, body.sha256, signal); } catch { confirmed = false; }
  return { status: confirmed ? 'confirmed' : 'queued', sha256: body.sha256, at: now, originalId: original.id,
    ...(!confirmed&&staged.status==='stored-pending'?{queuedOnDevice:true as const}:{}) };
}

const asRecord = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {});
/** Exactly a sheet reference, or null: anything else is not read as one. */
export function decodeSheetReference(payload: unknown): SheetReference | null {
  const root = asRecord(payload);
  const data = [asRecord(root.content).data, asRecord(asRecord(root.data).content).data, root.data].map(asRecord).find(item => item.schema === SHEET_SCHEMA);
  if (!data) return null;
  const body = asRecord(data.body);
  if (typeof data.id !== 'string' || typeof data.title !== 'string' || typeof body.originalId !== 'string' || typeof body.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(body.sha256)) return null;
  return data as unknown as SheetReference;
}

export type SheetVersionEntry = {
  namespace: string;
  sha256: string;
  bytes: number;
  savedAt: number;
  current?: boolean;
};

export type SheetVersionPage = {
  recordId: string;
  sourceId: string;
  versions: SheetVersionEntry[];
  hasMore: boolean;
};

export interface SheetReadDeps {
  list: (input: { limit: number; topic: string; signal?: AbortSignal }) => Promise<RetainedAppRecordRef[]>;
  find: (sourceId: string, signal?: AbortSignal) => Promise<RetainedAppRecordRef | null>;
  receive: <T>(ref: RetainedAppRecordRef, decode: (payload: unknown) => T | null, signal?: AbortSignal) => Promise<ReceivedAppRecord<T>>;
  original: (id: string, signal?: AbortSignal) => Promise<ArrayBuffer>;
  /** Lists saved payload versions for one retained Memory record (paginated, newest first). */
  versions?: (input: { recordId: string; sourceId: string; offset: number; signal?: AbortSignal }) => Promise<{ payloads: Array<{ namespace: string; sha256: string; byteSize: number; createdAt: string }>; payloadHasMore: boolean }>;
}
const defaultVersions: NonNullable<SheetReadDeps['versions']> = async ({ recordId, sourceId, offset, signal }) => {
  const query = new URLSearchParams({ sourceId, payloadOffset: String(Math.max(0, offset)) });
  const response = await fetch(`/api/world-memory/records/${encodeURIComponent(recordId)}?${query}`, { signal, credentials: 'same-origin', cache: 'no-store', redirect: 'error' });
  if (!response.ok) throw new Error(response.status === 404 ? 'This sheet is not in Memory yet.' : `Memory answered ${response.status}.`);
  const data = await response.json() as { payloads?: Array<{ namespace: string; sha256: string; byteSize: number; createdAt: string }>; payloadHasMore?: boolean };
  return { payloads: Array.isArray(data.payloads) ? data.payloads : [], payloadHasMore: Boolean(data.payloadHasMore) };
};
const readDefaults: SheetReadDeps = {
  list: async input => (await import('../../memory/adapter/appDataReceiver')).listRetainedAppRecords('files', input),
  find: async (sourceId, signal) => (await import('../../memory/adapter/appDataReceiver')).findRetainedAppRecord(sourceId, signal),
  receive: async (ref, decode, signal) => (await import('../../memory/adapter/appDataReceiver')).receiveAppRecord(ref, decode, signal),
  original: async (id, signal) => {
    const response = await fetch(`/api/workspace/originals/${encodeURIComponent(id)}/content`, { signal, credentials: 'same-origin', cache: 'no-store' });
    if (!response.ok) throw new Error(response.status === 404 ? 'The saved sheet body is no longer in Memory.' : `Memory answered ${response.status}.`);
    return response.arrayBuffer();
  },
  versions: defaultVersions,
};

/** Lists earlier saved checkpoints of one sheet from Unified Memory, newest first (F-407 C1d-5). */
export async function listSheetVersions(
  docId: string,
  options: { offset?: number; signal?: AbortSignal } = {},
  deps: SheetReadDeps = readDefaults,
): Promise<SheetVersionPage> {
  const sourceId = sheetMemorySourceId(docId);
  const ref = await deps.find(sourceId, options.signal);
  if (!ref) throw new SheetNotInMemory();
  const readPage = deps.versions ?? defaultVersions;
  const page = await readPage({ recordId: ref.recordId, sourceId: ref.sourceId, offset: options.offset ?? 0, signal: options.signal });
  const versions: SheetVersionEntry[] = page.payloads
    .filter(item => item.namespace.startsWith('saved-file-'))
    .map(item => ({
      namespace: item.namespace,
      sha256: item.sha256,
      bytes: item.byteSize,
      savedAt: Date.parse(item.createdAt) || 0,
      ...(item.namespace === ref.namespace ? { current: true } : {}),
    }));
  return { recordId: ref.recordId, sourceId: ref.sourceId, versions, hasMore: page.payloadHasMore };
}

/** Reads one specific historical checkpoint of a sheet from Unified Memory, verified against its SHA-256. */
export async function readSheetVersion(
  target: { recordId: string; sourceId: string; namespace: string; title?: string },
  deps: SheetReadDeps = readDefaults,
  signal?: AbortSignal,
): Promise<{ doc: SheetDocument; reference: SheetReference; sha256: string }> {
  return readRetainedSheet(
    { ref: { recordId: target.recordId, sourceId: target.sourceId, namespace: target.namespace, title: target.title ?? '' } },
    deps,
    signal,
  );
}

/** The sheets saved in Memory (newest first), as their records name them; the documents are read only when opened. */
export async function listRetainedSheets(deps: SheetReadDeps = readDefaults, signal?: AbortSignal) {
  return deps.list({ limit: 200, topic: SHEET_TOPIC, signal });
}

/** Memory has no record of the sheet (as opposed to Memory not answering): a sheet never saved, or never changed. */
export class SheetNotInMemory extends Error {
  constructor() { super('This sheet is not in Memory yet.'); this.name = 'SheetNotInMemory'; }
}
/** Reads one workbook back from Memory: its record, then its body, checked against the recorded SHA-256. */
export async function readRetainedSheet(target: { docId: string } | { ref: RetainedAppRecordRef }, deps: SheetReadDeps = readDefaults, signal?: AbortSignal): Promise<{ doc: SheetDocument; reference: SheetReference; sha256: string }> {
  const ref = 'ref' in target ? target.ref : await deps.find(sheetMemorySourceId(target.docId), signal);
  if (!ref) throw new SheetNotInMemory();
  const received = await deps.receive(ref, decodeSheetReference, signal);
  if (received.status !== 'received') throw new Error(received.message);
  const reference = received.value;
  const text = await gunzipText(await deps.original(reference.body.originalId, signal));
  const sha256 = hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  if (sha256 !== reference.body.sha256) throw new Error('The saved sheet does not match its recorded checksum, so it was not opened.');
  const parsed = asRecord(JSON.parse(text));
  if (parsed.schema !== SHEET_SCHEMA) throw new Error('This build cannot open the saved sheet format.');
  const doc=checkSheetDocument(parsed.doc);
  if((reference.graphProtected!==undefined||hasGraphWorksheet(doc))&&
    (reference.graphProtected!==true||!hasGraphWorksheet(doc)||doc.id!==reference.id||
      ('docId' in target&&target.docId!==doc.id)||ref.sourceId!==sheetMemorySourceId(doc.id)))
    throw Error('The protected worksheet does not match this workbook. Open the original workbook.');
  return {doc,reference,sha256};
}

// ---------- files ----------
export type OpenedSheetFile = { doc: SheetDocument; original?: RetainedOriginal; originalProblem?: string };
/** Opens a workbook file through the server's worker, and keeps the file itself as an original beside it. The document
 * opens even when the original cannot be kept; the problem is returned, never hidden. */
export async function openSheetFileBytes(file: File, id: string, signal: AbortSignal, deps: Pick<SheetMemoryDeps, 'retainOriginal'> = memoryDefaults): Promise<OpenedSheetFile> {
  const opening = fetch(`/api/sheets/open?${new URLSearchParams({ name: file.name, id })}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file, signal, credentials: 'same-origin' });
  const keeping = deps.retainOriginal(file, signal).then(original => ({ original }), (problem: unknown) => ({ problem: problem instanceof Error ? problem.message : String(problem) }));
  const response = await opening;
  if (!response.ok) throw new Error(((await response.json().catch(noJson)) as { error?: string }).error || `The file could not be opened (${response.status}).`);
  const { doc } = await response.json() as { doc: SheetDocument };
  const kept = await keeping;
  if ('original' in kept) { doc.source = { ...doc.source!, originalId: kept.original.id }; return { doc: checkSheetDocument(doc), original: kept.original }; }
  return { doc: checkSheetDocument(doc), originalProblem: kept.problem };
}

/** Saves the document as a file through the server's worker: the file and what the format kept. */
export async function saveSheetFileBytes(doc: SheetDocument, format: 'xlsx' | 'ods' | 'csv', options: { sheet?: number; signal?: AbortSignal } = {}): Promise<{ blob: Blob; name: string; fidelity: FidelityNote[] }> {
  requireIndependentWorkbook(doc);
  const query = new URLSearchParams({ format, ...(options.sheet !== undefined ? { sheet: String(options.sheet) } : {}) });
  const response = await fetch(`/api/sheets/save?${query}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: JSON.stringify(doc), signal: options.signal, credentials: 'same-origin' });
  if (!response.ok) throw new Error(((await response.json().catch(noJson)) as { error?: string }).error || `The file could not be saved (${response.status}).`);
  const disposition = response.headers.get('content-disposition') || '';
  const encoded = /filename\*=UTF-8''([^;]+)/.exec(disposition)?.[1];
  let fidelity: FidelityNote[] = [];
  try { fidelity = JSON.parse(decodeURIComponent(response.headers.get('x-sheet-fidelity') || '%5B%5D')); } catch { fidelity = []; }
  return { blob: await response.blob(), name: encoded ? decodeURIComponent(encoded) : `${doc.title || 'Sheet'}.${format}`, fidelity };
}

// ---------- opening a sheet from this device or from Memory ----------
export type StoredSheet = {
  doc: SheetDocument; from: 'draft' | 'memory';
  committedSha256?: string; committedAt?: number;
  /** The draft has changes Memory does not have: they are sent at the next checkpoint. */
  unsavedAtStart: boolean;
};
/** Opens a sheet: the draft on this device when Memory has the same content or the draft is newer (it was never lost);
 * otherwise Memory's latest checkpoint, checked against its checksum. */
export async function openStoredSheet(docId: string, drafts: SheetDraftStore | null, read: SheetReadDeps = readDefaults, signal?: AbortSignal, leave: LeaveStorage | null = defaultLeaveStorage()): Promise<StoredSheet> {
  const [draft, entry] = drafts ? await Promise.all([drafts.get(docId).catch(() => undefined), drafts.entry(docId).catch(() => undefined)]) : [undefined, undefined];
  // The last changes written as the page went away, when they are newer than the draft.
  const stash = leaveStash(docId, leave);
  if (stash && (!draft || stash.savedAt > draft.savedAt)) {
    return { doc: stash.doc, from: 'draft', committedSha256: entry?.committedSha256, committedAt: entry?.committedAt, unsavedAtStart: true };
  }
  if (draft) {
    const same = entry?.committedSha256 === draft.sha256;
    return { doc: checkSheetDocument(draft.doc), from: 'draft', committedSha256: entry?.committedSha256, committedAt: entry?.committedAt, unsavedAtStart: !same };
  }
  const retained = await readRetainedSheet({ docId }, read, signal);
  return { doc: retained.doc, from: 'memory', committedSha256: retained.sha256, committedAt: retained.reference.updatedAt, unsavedAtStart: false };
}

/** The sheet a Memory record belongs to, from its source id. */
/** The sheet a returning file was downloaded from (its document ID is in the file's properties), when this device or
 * Memory still has it: the device index first, then one Memory record lookup. Null when neither has it. */
export async function findSheetOrigin(documentId: string, drafts: SheetDraftStore | null, read: Pick<SheetReadDeps, 'find'> = readDefaults, signal?: AbortSignal): Promise<{ id: string; title: string } | null> {
  const entry = drafts ? await drafts.entry(documentId).catch(() => undefined) : undefined;
  if (entry) return { id: entry.id, title: entry.title };
  const ref = await read.find(sheetMemorySourceId(documentId), signal).catch(() => null);
  return ref ? { id: documentId, title: ref.title || 'Untitled sheet' } : null;
}

/** Matches a returning file either by its embedded GodsEyeDocumentId or (when another office app stripped custom
 * properties) by title, sheet names and header row structure against sheets on this device. */
export async function findSheetOriginOrMatch(
  incoming: SheetDocument,
  drafts: SheetDraftStore | null,
  read: Pick<SheetReadDeps, 'find'> = readDefaults,
  signal?: AbortSignal,
): Promise<{ id: string; title: string; by: 'id' | 'structure' } | null> {
  const returning = incoming.source?.documentId;
  if (returning && returning !== incoming.id) {
    const exact = await findSheetOrigin(returning, drafts, read, signal);
    if (exact) return { ...exact, by: 'id' };
  }
  if (!drafts) return null;
  const entries = await drafts.list().catch(() => []);
  const candidates: StructureCandidate[] = [];
  for (const entry of entries.slice(0, 40)) {
    if (entry.id === incoming.id) continue;
    const draft = await drafts.get(entry.id).catch(() => undefined);
    if (!draft) continue;
    const summary = sheetSummary(draft.doc);
    candidates.push({
      id: entry.id,
      title: entry.title,
      sheetNames: summary.map(item => item.name),
      headers: summary.flatMap(item => item.headers),
    });
  }
  const structural = matchSheetByStructure(incoming, candidates);
  return structural ? { id: structural.id, title: structural.title, by: 'structure' } : null;
}
export function sheetIdFromSourceId(sourceId: string): string | null {
  const prefix = sheetMemorySourceId('');
  return sourceId.startsWith(prefix) && sourceId.length > prefix.length ? sourceId.slice(prefix.length) : null;
}
export type SheetListing = { id: string; title: string; updatedAt?: number; onDevice: boolean; inMemory: boolean; unsaved: boolean };
/** The library's list of sheets: those on this device and those in Memory, one entry each, newest first. A Memory list
 * that cannot be read leaves the device's list (and says so). */
export async function listSheets(drafts: SheetDraftStore | null, read: SheetReadDeps = readDefaults, signal?: AbortSignal): Promise<{ sheets: SheetListing[]; memoryProblem?: string }> {
  const byId = new Map<string, SheetListing>();
  for (const entry of drafts ? await drafts.list().catch(() => []) : []) {
    byId.set(entry.id, { id: entry.id, title: entry.title, updatedAt: entry.updatedAt, onDevice: true, inMemory: Boolean(entry.committedSha256), unsaved: entry.committedSha256 !== entry.draftSha256 });
  }
  let memoryProblem: string | undefined;
  try {
    for (const ref of await listRetainedSheets(read, signal)) {
      const id = sheetIdFromSourceId(ref.sourceId);
      if (!id) continue;
      const known = byId.get(id);
      if (known) known.inMemory = true;
      else byId.set(id, { id, title: ref.title || 'Untitled sheet', onDevice: false, inMemory: true, unsaved: false });
    }
  } catch (problem) {
    if ((problem as Error)?.name === 'AbortError') throw problem;
    memoryProblem = `Memory's list of sheets could not be read (${(problem as Error).message}). Sheets on this device are listed.`;
  }
  return { sheets: [...byId.values()].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)), memoryProblem };
}
