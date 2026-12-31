import type {
  ColumnEdit, DatasetBinding, DatasetBindingInput, DatasetCheck, DatasetCreateInput, DatasetEvent, DatasetPreview, DatasetRead, DatasetRevision,
  DatasetGraph, DatasetGraphState, DatasetRowsPage, DatasetSource, DatasetSummary, DatasetUpdateInput, LiveDataset, RevisionDecision, SheetDatasetLink,
} from '../shared/datasetContract';
import type { DatasetGraphPreview } from '../shared/datasetGraph';
import type { DatasetViewAnswer, DatasetViewSpec } from '../shared/datasetView';
import type { DatasetLayerAnswer } from '../shared/datasetLayer';
import { placesDependent, stopWhereText, stopsWhereListed, type DatasetUse } from '../shared/datasetUses';

/**
 * Live dataset client (F-407 Phase A). The operator's views (Analytics, Report Studio, World Map) read and change live
 * datasets only through these calls. Nothing here runs a model. A large file answers `pending` and finishes on the event
 * stream (`subscribeDatasetEvents`).
 */
export type StagedOriginal = { sha256: string; name: string; bytes: number; mediaType: string };
/** The dataset's Unified Memory record, as the "Use in" handoff names it; null before its first write or after a withdrawal. */
export type DatasetMemoryRecord = { id: string; revision?: number; kind?: string; subtype?: string | null; displayLabel: string };
export type DatasetDetail = { dataset: LiveDataset; revisions: DatasetRevision[]; held: DatasetRevision[]; bindings: DatasetBinding[]; memory: DatasetMemoryRecord | null; graph: DatasetGraphState | null };
export type RevisionOutcome = { dataset: LiveDataset; revision?: DatasetRevision; unchanged?: boolean; pending?: undefined };
export type PendingOutcome = { pending: true; dataset?: LiveDataset };
export type TickerDatasetEntry = {
  datasetId: string;
  name: string;
  description?: string;
  sourceKind: DatasetSource['kind'];
  sheetTitle?: string;
  tableName?: string;
  revision: number;
  actor: 'operator' | 'source' | 'agent';
  acceptedAt: string | null;
  diff: { added: number; removed: number; changed: number };
  columns: Array<{ id: string; name: string; unit?: string; role: string }>;
  rows: Array<{ key: string; values: Record<string, string | number | boolean | null> }>;
  totalMatching: number;
  complete: boolean;
  problems?: string[];
};

/** Only entries the Stock Desk panel can draw. A reply of another shape (an older server, an error page through a proxy)
 * gives no entries, never an exception that takes the whole Stock Desk down. */
function tickerEntries(value: unknown): TickerDatasetEntry[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is TickerDatasetEntry => Boolean(entry) && typeof entry === 'object'
    && typeof (entry as TickerDatasetEntry).datasetId === 'string' && typeof (entry as TickerDatasetEntry).name === 'string'
    && Array.isArray((entry as TickerDatasetEntry).columns) && Array.isArray((entry as TickerDatasetEntry).rows)
    && Boolean((entry as TickerDatasetEntry).diff) && typeof (entry as TickerDatasetEntry).diff === 'object');
}

async function request<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, ...rest } = init;
  const response = await fetch('/api/datasets' + path, {
    credentials: 'same-origin', cache: 'no-store', ...rest,
    ...(json === undefined ? {} : { body: JSON.stringify(json), headers: { 'Content-Type': 'application/json' } }),
  });
  const text = await response.text();
  let value: unknown = {};
  try { value = text ? JSON.parse(text) : {}; } catch { /* a non-JSON answer reads as a failure below */ }
  if (!response.ok) throw Object.assign(new Error((value as { error?: string })?.error || `The dataset request failed (${response.status}).`), { status: response.status });
  return value as T;
}
const id = (value: string) => '/' + encodeURIComponent(value);
const sendFile = <T>(path: string, file: Blob, name: string, signal?: AbortSignal) => request<T>(
  `${path}?name=${encodeURIComponent(name)}&mediaType=${encodeURIComponent(file.type || 'application/octet-stream')}`,
  { method: 'POST', body: file, headers: { 'Content-Type': 'application/octet-stream' }, signal },
);

export const datasetClient = {
  list: (signal?: AbortSignal) => request<{ datasets: DatasetSummary[]; usage: { count: number; bytes: number; storedBytes: number } }>('', { signal }),
  detail: (datasetId: string, signal?: AbortSignal) => request<DatasetDetail>(id(datasetId), { signal }),
  stageFile: (file: File, signal?: AbortSignal) => sendFile<{ original: StagedOriginal }>('/originals', file, file.name, signal).then(value => value.original),
  stagePath: (path: string, signal?: AbortSignal) => request<{ original: StagedOriginal }>('/originals/from-path', { method: 'POST', json: { path }, signal }).then(value => value.original),
  stageUrl: (url: string, signal?: AbortSignal) => request<{ original: StagedOriginal }>('/originals/from-url', { method: 'POST', json: { url }, signal }).then(value => value.original),
  /** A filer's SEC company facts as one table, by ticker or CIK (F-407 B3). */
  stageFilings: (company: string, signal?: AbortSignal) => request<{ original: StagedOriginal; filer: { cik: string; name: string }; rows: number; newestFiled: string | null }>('/originals/from-filings', { method: 'POST', json: { company }, signal }),
  preview: (original: string, read?: Partial<DatasetRead>, key?: string[], signal?: AbortSignal) =>
    request<{ preview: DatasetPreview }>('/preview', { method: 'POST', json: { original, ...(read ? { read } : {}), ...(key ? { key } : {}) }, signal }).then(value => value.preview),
  create: (input: DatasetCreateInput) => request<RevisionOutcome | PendingOutcome>('', { method: 'POST', json: input }),
  update: (datasetId: string, patch: DatasetUpdateInput) => request<RevisionOutcome | PendingOutcome>(id(datasetId), { method: 'PATCH', json: patch }),
  editColumns: (datasetId: string, columns: ColumnEdit[]) => datasetClient.update(datasetId, { columns }),
  setChecks: (datasetId: string, checks: DatasetCheck[]) => datasetClient.update(datasetId, { checks }),
  setSource: (datasetId: string, source: DatasetSource) => datasetClient.update(datasetId, { source }),
  setGraph: (datasetId: string, graph: DatasetGraph | null) => datasetClient.update(datasetId, { graph }),
  graphPreview: (datasetId: string, graph: DatasetGraph, signal?: AbortSignal) => request<{ preview: DatasetGraphPreview }>(id(datasetId) + '/graph/preview', { method: 'POST', json: { graph }, signal }).then(value => value.preview),
  withdraw: (datasetId: string) => request<{ dataset: LiveDataset }>(id(datasetId), { method: 'DELETE' }),
  uploadRevision: (datasetId: string, file: File, signal?: AbortSignal) => sendFile<RevisionOutcome | PendingOutcome>(id(datasetId) + '/revisions', file, file.name, signal),
  checkNow: (datasetId: string) => request<{ dataset: LiveDataset }>(id(datasetId) + '/check', { method: 'POST' }),
  /** The live datasets of a Sheet's tables (F-407 C1d-2b). */
  sheetLinks: (document: string, signal?: AbortSignal) => request<{ links: SheetDatasetLink[] }>(`/from-sheet/${encodeURIComponent(document)}`, { signal }).then(value => value.links),
  /** Active live datasets holding rows for one Stock Desk ticker (F-407 Phase C: Sheet writeback -> Stock Desk). */
  forTicker: (symbol: string, signal?: AbortSignal) => request<{ symbol: string; datasets?: unknown }>(`/for-ticker/${encodeURIComponent(symbol)}`, { signal }).then(value => tickerEntries(value?.datasets)),
  /** A Sheet table's rows as a new version of its dataset, with the table's and the sheet's names as they are now. */
  sendSheetVersion: (datasetId: string, rows: Blob, from: { document: string; table: string; tableName: string; title: string }, signal?: AbortSignal) => request<RevisionOutcome | PendingOutcome>(
    `${id(datasetId)}/revisions?${new URLSearchParams({ name: `${from.tableName}.json`, mediaType: 'application/json', document: from.document, table: from.table, tableName: from.tableName, title: from.title })}`,
    { method: 'POST', body: rows, headers: { 'Content-Type': 'application/octet-stream' }, signal },
  ),
  revisions: (datasetId: string, before?: number, signal?: AbortSignal) => request<{ revisions: DatasetRevision[] }>(`${id(datasetId)}/revisions?limit=50${before ? `&before=${before}` : ''}`, { signal }),
  revision: (datasetId: string, revision: number, signal?: AbortSignal) => request<{ revision: DatasetRevision }>(`${id(datasetId)}/revisions/${revision}`, { signal }).then(value => value.revision),
  originalUrl: (datasetId: string, revision: number) => `/api/datasets${id(datasetId)}/revisions/${revision}/original`,
  xlsxUrl: (datasetId: string, revision: number) => `/api/datasets${id(datasetId)}/revisions/${revision}/xlsx`,
  decide: (datasetId: string, revision: number, decision: RevisionDecision) => request<RevisionOutcome | PendingOutcome>(`${id(datasetId)}/revisions/${revision}/decision`, { method: 'POST', json: decision }),
  rows: (datasetId: string, options: { revision?: number; offset?: number; limit?: number } = {}, signal?: AbortSignal) => {
    const query = new URLSearchParams();
    if (options.revision) query.set('revision', String(options.revision));
    if (options.offset) query.set('offset', String(options.offset));
    if (options.limit) query.set('limit', String(options.limit));
    return request<{ page: DatasetRowsPage }>(`${id(datasetId)}/rows?${query}`, { signal }).then(value => value.page);
  },
  bindings: (filter: { feature?: string; consumer?: string } = {}, signal?: AbortSignal) =>
    request<{ bindings: DatasetBinding[] }>(`/bindings?${new URLSearchParams(Object.entries(filter).filter(([, value]) => Boolean(value)) as Array<[string, string]>)}`, { signal }).then(value => value.bindings),
  view: (datasetId: string, spec: DatasetViewSpec & { revision?: number }, signal?: AbortSignal) =>
    request<{ view: DatasetViewAnswer }>(`${id(datasetId)}/view?${new URLSearchParams({ spec: JSON.stringify(spec) })}`, { signal }).then(value => value.view),
  layer: (datasetId: string, revision?: number, signal?: AbortSignal) =>
    request<{ layer: DatasetLayerAnswer }>(`${id(datasetId)}/layer${revision ? `?revision=${revision}` : ''}`, { signal }).then(value => value.layer),
  byRecord: (objectId: string, signal?: AbortSignal) => request<{ datasetId: string }>(`/by-record/${encodeURIComponent(objectId)}`, { signal }).then(value => value.datasetId),
  bind: (datasetId: string, input: DatasetBindingInput) => request<{ binding: DatasetBinding }>(id(datasetId) + '/bindings', { method: 'POST', json: input }).then(value => value.binding),
  unbind: (datasetId: string, bindingId: string) => request<{ removed: true }>(`${id(datasetId)}/bindings/${encodeURIComponent(bindingId)}`, { method: 'DELETE' }),
  /** Stops a use that is stopped where the dataset is listed (`stopsWhereListed`): a rule's watch, or a dependent's
   * places (the dependent stops taking them). Other uses are stopped where they are. */
  stopUse: (datasetId: string, use: DatasetUse & { id: string }) => {
    if (!stopsWhereListed(use)) return Promise.reject(new Error(stopWhereText(use)));
    const dependent = placesDependent(use);
    return dependent ? datasetClient.update(dependent, { places: null }) : datasetClient.unbind(datasetId, use.id);
  },
};

/**
 * One event stream per app window, shared by every view that shows live data, opened while at least one listener is
 * attached and closed when the last one leaves. The browser reconnects on its own and sends Last-Event-ID, so no
 * revision is missed; a stream the server closed is retried with a growing wait. It costs no timer while connected.
 */
type Listener = (event: DatasetEvent) => void;
const listeners = new Set<Listener>();
let stream: EventSource | null = null, retry: ReturnType<typeof setTimeout> | null = null, failures = 0, lastSeq = 0;
const KINDS = ['dataset-created', 'dataset-updated', 'revision-accepted', 'revision-held', 'revision-rejected', 'dataset-stale', 'dataset-withdrawn', 'source-error'] as const;

function open() {
  if (stream || !listeners.size || typeof EventSource === 'undefined') return;
  // After a reconnect from scratch, ask only for what came after the last event this window saw.
  stream = new EventSource(`/api/datasets/events${lastSeq ? `?after=${lastSeq}` : ''}`, { withCredentials: true });
  const deliver = (message: MessageEvent) => {
    failures = 0;
    let event: DatasetEvent;
    try { event = JSON.parse(message.data) as DatasetEvent; } catch { return; }
    if (event.seq <= lastSeq) return;
    lastSeq = event.seq;
    for (const listener of [...listeners]) { try { listener(event); } catch (error) { console.error('[datasets] event listener failed', error); } }
  };
  for (const kind of KINDS) stream.addEventListener(kind, deliver as EventListener);
  stream.onopen = () => { failures = 0; };
  stream.onerror = () => {
    if (stream?.readyState !== EventSource.CLOSED) return;
    stream = null;
    failures += 1;
    if (listeners.size && failures <= 8) retry = setTimeout(() => { retry = null; open(); }, Math.min(300_000, 3000 * 2 ** failures));
  };
}

/** Starts from the newest event so a new view is not flooded with history; returns the unsubscribe. */
export function subscribeDatasetEvents(listener: Listener): () => void {
  listeners.add(listener);
  if (!stream && !retry) {
    if (lastSeq) open();
    else void request<{ latest: number }>('/events?after=999999999999').then(value => { lastSeq = Math.max(lastSeq, Number(value.latest) || 0); }).catch(() => undefined).finally(open);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size) return;
    stream?.close(); stream = null;
    if (retry) { clearTimeout(retry); retry = null; }
  };
}

/** Plain words for a dataset's source, as the views show it. */
export function datasetSourceLabel(source: DatasetSource): string {
  if (source.kind === 'file') return `Watching ${source.path.split(/[\\/]/).pop()}`;
  if (source.kind === 'url') { try { return `Reading ${new URL(source.url).host}`; } catch { return 'Reading a web address'; } }
  if (source.kind === 'filings') return `SEC filings of ${source.name}`;
  if (source.kind === 'sheet') return `Table ${source.name} in ${source.title || 'a sheet'}`;
  return 'Updated by upload';
}

/** "5 minutes ago", "yesterday", or a date: the time a view shows next to a revision. */
export function relativeTime(iso: string | undefined, now = Date.now()): string {
  if (!iso) return '';
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return '';
  const seconds = Math.round((now - at) / 1000);
  if (seconds < 45) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.round(hours / 24);
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days} days ago`;
  return new Date(at).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}
