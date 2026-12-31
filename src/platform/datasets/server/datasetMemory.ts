import type { IntelRuntimeStore } from '../../memory/server/intelRuntimeStore';
import { appDataSourceId, planAppMemoryWrite } from '../../memory/adapter/appDataAdapter';
import { createWorldMemoryIngressEnvelope } from '../../../features/unified-memory/runtime/worldMemoryIngressIdentity';
import { appRecordText } from '../../memory/server/sources/appRecordText';
import { columnMeaningLabel, type DatasetRevision, type LiveDataset } from '../shared/datasetContract';
import type { LiveDatasetStore } from './datasetStore';
import type { WorldMemorySensitivity } from '../../../types/worldMemory';

/** The Memory sensitivity of everything a dataset writes (its record, its graph): "Me only; models do not read it" is
 * sensitive, which keeps it from cloud models; "Me only, on this computer" is restricted, which keeps it from every model
 * and from export. Without it the record of a private dataset was read by cloud research (found 7 Dec 2026). */
/** Whether research models may read a dataset (its Memory records and its rows): the person's grants on it, and the
 * operator's switch "Let research models read what Analytics saves" (F-066). */
export const modelsMayReadDataset = (dataset: Pick<LiveDataset, 'grants'>, analyticsAllowed: boolean) =>
  dataset.grants.sensitivity === 'normal' && dataset.grants.agentsMayRead && analyticsAllowed;

export const datasetMemorySensitivity = (dataset: Pick<LiveDataset, 'grants'>): WorldMemorySensitivity =>
  dataset.grants.sensitivity === 'normal' ? 'internal' : dataset.grants.sensitivity === 'private' ? 'sensitive' : 'restricted';

/**
 * Live datasets in Unified Memory (F-407 Phase A). Each dataset is one canonical "Live dataset" record: its name,
 * columns and their meanings, key, latest accepted revision, row count, ranges and what changed. Each accepted revision
 * writes a new revision of the same record, so Intel Search, the Library, reports and maps find one dataset, never
 * copies. Rows stay in the dataset store. A withdrawn dataset withdraws its record. Writes are gathered (at most every
 * 2 seconds) and run on the server's Memory writer, the only writer. The operator's Settings › Memory switch for
 * Analytics (part "Live datasets") is honoured.
 */
export const LIVE_DATASETS_SOURCE = 'live-datasets';
const FLUSH_MS = 2_000, PER_FLUSH = 20;

export function datasetRecordContent(dataset: LiveDataset, revision: DatasetRevision) {
  const columns = dataset.columns.filter(column => column.missingSince === undefined).map(column => ({
    id: column.id, name: column.name, type: column.type, meaning: columnMeaningLabel(column), ...(column.unit ? { unit: column.unit } : {}),
    ...(column.place ? { place: column.place.match } : {}), ...(column.entity ? { entity: column.entity } : {}),
    ...(revision.profile?.[column.id] ? { profile: revision.profile[column.id] } : {}),
  }));
  const keyNames = dataset.key.map(id => dataset.columns.find(column => column.id === id)?.name ?? id);
  const time = dataset.columns.find(column => column.role === 'time' && revision.profile?.[column.id]?.min !== undefined);
  const source = dataset.source.kind === 'url' ? { kind: 'url', host: new URL(dataset.source.url).host } : dataset.source.kind === 'file' ? { kind: 'file', fileName: dataset.source.path.split(/[\\/]/).pop() }
    : dataset.source.kind === 'filings' ? { kind: 'filings', provider: 'SEC EDGAR company facts', cik: dataset.source.cik, filer: dataset.source.name, newestAccession: dataset.sourceState.newestAccession ?? null }
      : dataset.source.kind === 'sheet' ? { kind: 'sheet', document: dataset.source.document, table: dataset.source.name, sheet: dataset.source.title } : { kind: 'upload' };
  const data = {
    schema: 'gods-eye.live-dataset-record.v1', datasetId: dataset.id, name: dataset.name, description: dataset.description ?? null, template: dataset.template ?? null,
    revision: revision.revision, observedAt: revision.observedAt, acceptedAt: revision.decidedAt ?? revision.receivedAt, rows: revision.rows,
    transaction: dataset.transaction, schemaVersion: dataset.schemaVersion, key: keyNames, columns, source,
    ...(time ? { timeRange: { column: time.name, from: revision.profile![time.id].min, to: revision.profile![time.id].max } } : {}),
    cadence: dataset.cadence ?? null,
    lastChange: { added: revision.diff.added, removed: revision.diff.removed, changed: revision.diff.changed, schemaChanges: revision.diff.schemaChanges.length },
    checks: revision.checks.map(check => ({ label: check.label, result: check.result })),
  };
  // The record's readable text (one wording, from the shared reader) is its summary: Memory makes it the record's
  // description, which search and research read. The operator's own description stays in data.description.
  const summary = appRecordText('live_dataset', { data });
  return { title: dataset.name.slice(0, 500), description: summary, data: { ...data, summary } };
}

export function createDatasetMemory(deps: {
  store: () => LiveDatasetStore;
  memory: () => IntelRuntimeStore;
  refusal?: (sourceApp: string) => string | null;
  modelsMayRead?: (featureId: string) => boolean;
  now?: () => number;
}) {
  const now = deps.now ?? Date.now;
  const queued = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | null = null;

  const retain = (id: string) => {
    const store = deps.store(), dataset = store.get(id);
    if (dataset.status === 'withdrawn') { withdraw(id); return; }
    if (!dataset.acceptedRevision) return;
    if (deps.refusal?.(LIVE_DATASETS_SOURCE)) return;
    const revision = store.revision(id, dataset.acceptedRevision);
    if (!revision) return;
    const link = store.memoryLink(id);
    if (link?.revision === revision.revision && link.objectId) return;
    const personal = dataset.columns.some(column => column.entity?.kind === 'person');
    const modelsMay = modelsMayReadDataset(dataset, deps.modelsMayRead?.('analytics') ?? false);
    const plan = planAppMemoryWrite(LIVE_DATASETS_SOURCE, {
      id, type: 'live_dataset', scope: `${LIVE_DATASETS_SOURCE}:${id}`, timestamp: now(), content: datasetRecordContent(dataset, revision),
      memoryContract: {
        record: 'live_dataset', labels: ['Live dataset', 'Analytics', ...(dataset.template ? [dataset.template] : [])], sensitivity: datasetMemorySensitivity(dataset),
        policy: { retention: 'indefinite', exportPolicy: 'restricted', modelProcessing: modelsMay ? 'allowed' : 'local_only', piiClassification: personal ? 'possible' : 'none' },
      },
    } as never);
    if (plan.mode !== 'retained') return;
    // Source revisions must increase; a clock that went back still moves forward.
    const sourceRevision = Math.max((link?.sourceRevision ?? 0) + 1, now());
    const result = deps.memory().retainLibraryCapture(createWorldMemoryIngressEnvelope(plan.packet, { sourceRevisionNumber: sourceRevision })) as { objectId?: string; skipped?: true; result?: { source?: { id?: string } } };
    if ('skipped' in result && result.skipped) return;
    const sourceId = result.result?.source?.id || plan.packet.id || appDataSourceId(LIVE_DATASETS_SOURCE, id);
    store.setMemoryLink(id, { sourceId, ...(result.objectId ? { objectId: String(result.objectId) } : {}), revision: revision.revision, sourceRevision });
    // An open dataset view shows the record ("Use in") as soon as it exists. The event queues this dataset once more;
    // that pass finds the link current and writes nothing.
    store.emit('dataset-updated', id);
  };

  const withdraw = (id: string) => {
    const link = deps.store().memoryLink(id);
    if (!link) return;
    try { deps.memory().deleteWorldMemorySource(link.sourceId, { reason: 'The live dataset was withdrawn.' }); } catch { /* already withdrawn */ }
  };

  const flush = () => {
    timer = null;
    for (const id of [...queued].slice(0, PER_FLUSH)) {
      queued.delete(id);
      try { retain(id); } catch (error) { console.error('[datasets] Memory record not written', (error as Error)?.message); }
    }
    if (queued.size) schedule();
  };
  const schedule = () => { if (!timer) { timer = setTimeout(flush, FLUSH_MS); timer.unref?.(); } };
  const queue = (id: string) => { queued.add(id); schedule(); };
  const stop = deps.store().subscribe(event => {
    if (event.kind === 'revision-accepted' || event.kind === 'dataset-withdrawn' || event.kind === 'dataset-updated') queue(event.datasetId);
  });
  /** At start: a record behind its dataset (Memory settings not open yet, the switch off then on, a crash between the
   * revision and the write) is queued once. A withdrawn dataset's record is withdrawn again (a no-op when it already is). */
  const catchUp = () => {
    const store = deps.store();
    for (const summary of store.list()) {
      const dataset = store.get(summary.id), link = store.memoryLink(summary.id);
      if (dataset.status === 'withdrawn' ? Boolean(link) : Boolean(dataset.acceptedRevision) && link?.revision !== dataset.acceptedRevision) queue(summary.id);
    }
  };
  return { queue, catchUp, flushNow: flush, stop: () => { stop(); if (timer) clearTimeout(timer); } };
}
