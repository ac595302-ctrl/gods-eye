import { createHash } from 'node:crypto';
import type { IntelRuntimeStore } from '../../memory/server/intelRuntimeStore';
import type { WorldMemoryPromotionObjectInput, WorldMemoryPromotionRelationInput } from '../../../types/worldMemory';
import { canonicalObjectId } from '../../memory/server/identity/canonicalObjectId';
import { registryCanonicalKey } from '../../memory/server/hierarchy/admissionLinker';
import { createWorldMemoryIngressEnvelope } from '../../../features/unified-memory/runtime/worldMemoryIngressIdentity';
import { countryCanonicalKey, countryCode } from '../../../shared/countryIdentity';
import { ENTITY_KIND_LABELS, PLACE_MATCH_LABELS, type EntityKind, type PlaceMatch } from '../shared/datasetVocabulary';
import type { DatasetColumn, DatasetGraph, DatasetGraphRecord, DatasetGraphState, LiveDataset } from '../shared/datasetContract';
import { DATASET_LIMITS } from '../shared/datasetVocabulary';
import { GraphPlanner, graphColumns, graphMappingProblem, graphRowKey, graphUsesPlaces, type DatasetGraphPreview, type GraphPlan } from '../shared/datasetGraph';
import { isPlacesRef, placeCode, placesConsumerId, placesGraphColumns, placesRefColumn, PLACES_REF } from '../shared/datasetPlaces';
import type { DatasetCell } from '../shared/datasetVocabulary';
import type { LiveDatasetStore } from './datasetStore';
import { datasetMemorySensitivity, modelsMayReadDataset } from './datasetMemory';
import { readPlacesIndex } from './datasetPlacesIndex';

/**
 * A live dataset's Neural Map graph in Unified Memory (F-407 A4, plan sections 3 and 12). The operator chooses node
 * columns, links between them and numbers; each accepted version then updates the same records:
 *
 * - A node is keyed by what its column means. A code that names one thing everywhere (IMO number, LEI, CIK, FIGI, a
 *   UN/LOCODE, IATA or ICAO code) joins the record any dataset or feature keyed by that code, or creates it. A country
 *   joins the registry's country record by its ISO alpha-3 code and is never created here. A name, a ticker or an MMSI
 *   (they are not one thing everywhere) stays a node of this dataset: never matched by name; a node that has the name of
 *   another record is counted "same name" for the operator to review.
 * - A record that was already in Memory is referenced, never rewritten.
 * - Links are `linked_to` relations with the operator's words; numbers travel on one `describes` relation from the
 *   dataset's record to each node (value, unit, time, row key, version), as the World Map datasets do.
 * - A new version updates what changed and removes links and figures it no longer has; nodes stay (they were in an
 *   earlier version). Removing a node column withdraws its source, so its own nodes leave Memory. Withdrawing the
 *   dataset, or taking it off Neural Map, withdraws every source. Nothing is written while the operator's Memory switch
 *   for Analytics is off, and nothing is written when a mapping would make more than the graph limits.
 * Writes run in slices on the server's Memory writer with a yield between them.
 */
export const LIVE_DATASET_GRAPH_SOURCE = 'live-datasets';
const SLICE = 2_000, OBJECTS_PER_BATCH = 150, RELATIONS_PER_BATCH = 350;

type Memory = Pick<IntelRuntimeStore, 'ingestWorldMemoryEnvelopeV2' | 'commitWorldMemoryPromotionBatch' | 'getWorldMemoryObject' | 'deleteWorldMemorySource' | 'retireWorldMemoryRelationContribution' | 'readWorldMemoryLabelMatches'>;
const sha = (value: unknown) => createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex');
/** A graph that reads its places list (B2b) is rewritten when the list or its version changes; one that does not keeps
 * the hash it always had, so existing graphs are not rewritten. */
export const graphMappingHash = (graph: DatasetGraph, places?: { from: string; column: string; key: string; revision: number } | null) => sha(places ? { graph, places } : graph).slice(0, 16);

/** The hash a dataset's graph should be written under now (its places list's accepted version included). */
function currentMappingHash(store: LiveDatasetStore, dataset: LiveDataset): string {
  const graph = dataset.graph!;
  if (!graphUsesPlaces(graph) || !dataset.places) return graphMappingHash(graph);
  let revision = -1;
  try { const list = store.get(dataset.places.from); revision = list.status === 'withdrawn' ? -1 : list.acceptedRevision; } catch { /* the list is gone */ }
  return graphMappingHash(graph, { ...dataset.places, revision });
}
/** A link's relation key: its two records and the operator's words (case and spacing ignored). */
export const linkRelationKey = (fromObjectId: string, toObjectId: string, words: string) =>
  `live-dataset-link:${fromObjectId}>${toObjectId}:${sha(words.replace(/\s+/g, ' ').trim().toLowerCase()).slice(0, 20)}`;

/** Takes this dataset's support away from one relation; another source's support keeps it. */
function retire(memory: Pick<Memory, 'retireWorldMemoryRelationContribution'>, entry: { relationId: string; sourceId: string }, reason: string) {
  try { memory.retireWorldMemoryRelationContribution({ relationId: entry.relationId, sourceId: entry.sourceId, reason }); } catch { /* already gone */ }
}
export const datasetNodeKeyPrefix = (datasetId: string) => `live-dataset:${datasetId}:`;

// ---------- node identity ----------

type SharedCode = { namespace: string; pattern: RegExp };
const SHARED_ENTITY: Partial<Record<string, SharedCode>> = { imo: { namespace: 'imo', pattern: /^\d{7}$/ }, lei: { namespace: 'lei', pattern: /^[A-Z0-9]{18}\d{2}$/ }, cik: { namespace: 'cik', pattern: /^\d{10}$/ }, figi: { namespace: 'figi', pattern: /^BBG[0-9BCDFGHJKLMNPQRSTVWXYZ]{8}\d$/ } };
const SHARED_PLACE: Partial<Record<string, SharedCode>> = { 'un-locode': { namespace: 'unlocode', pattern: /^[A-Z]{2}[A-Z2-9]{3}$/ }, iata: { namespace: 'iata', pattern: /^[A-Z]{3}$/ }, icao: { namespace: 'icao', pattern: /^[A-Z]{4}$/ } };
const ENTITY_SUBTYPE: Record<EntityKind, string> = { organization: 'organization', person: 'person', vessel: 'vessel', instrument: 'instrument', facility: 'facility', other: 'thing' };
const PLACE_SUBTYPE: Record<PlaceMatch, string> = { 'un-locode': 'place', iata: 'airport', icao: 'airport', country: 'country', name: 'place' };

export type GraphNodeIdentity = {
  key: string; kind: 'entity' | 'location'; subtype: string; identifiers: Record<string, string>;
  /** 'shared': a code others key by; 'registry': only joins an existing record; 'dataset': kept to this dataset. */
  scope: 'shared' | 'registry' | 'dataset';
  /** Why a code-keyed column's value stayed with this dataset ("not a valid IMO number"). */
  note?: string;
};

export function graphNodeIdentity(datasetId: string, column: Pick<DatasetColumn, 'id' | 'role' | 'place' | 'entity'>, value: string): GraphNodeIdentity {
  const own = (note?: string, identifiers: Record<string, string> = {}): GraphNodeIdentity => ({
    key: `${datasetNodeKeyPrefix(datasetId)}${column.id}:${sha(value).slice(0, 32)}`, kind: column.role === 'place' ? 'location' : 'entity',
    subtype: column.role === 'place' ? PLACE_SUBTYPE[(column.place?.match ?? 'name') as PlaceMatch] : ENTITY_SUBTYPE[(column.entity?.kind ?? 'other') as EntityKind], identifiers, scope: 'dataset', ...(note ? { note } : {}),
  });
  if (column.role === 'place') {
    const match = (column.place?.match ?? 'name') as PlaceMatch;
    if (match === 'country') {
      if (!/^[A-Z]{3}$/.test(value)) return own('only ISO 3166-1 alpha-3 country codes are matched to Memory’s countries');
      return { key: countryCanonicalKey(countryCode({ alpha3: value, registry: 'iso3166_1_alpha3', code: value })), kind: 'location', subtype: 'country', identifiers: { iso3166_1_alpha3: value }, scope: 'registry' };
    }
    const shared = SHARED_PLACE[match];
    if (!shared) return own();
    if (!shared.pattern.test(value)) return own(`not a valid ${PLACE_MATCH_LABELS[match]}`);
    return { key: registryCanonicalKey(shared.namespace, value), kind: 'location', subtype: PLACE_SUBTYPE[match], identifiers: { [shared.namespace]: value }, scope: 'shared' };
  }
  const scheme = column.entity?.scheme ?? 'name';
  const shared = SHARED_ENTITY[scheme];
  // A ticker names a listing on some exchange and an MMSI can be reassigned: carried as identifiers, never identity.
  if (!shared) return own(undefined, scheme === 'ticker' || scheme === 'mmsi' ? { [scheme]: value } : {});
  if (!shared.pattern.test(value)) return own(`not a valid ${scheme.toUpperCase()}`);
  return { key: registryCanonicalKey(shared.namespace, value), kind: 'entity', subtype: ENTITY_SUBTYPE[(column.entity?.kind ?? 'other') as EntityKind], identifiers: { [shared.namespace]: value }, scope: 'shared' };
}

const liveRecord = (memory: Pick<Memory, 'getWorldMemoryObject'>, key: string) => {
  const found = memory.getWorldMemoryObject(canonicalObjectId(key), true) as { id: string; deletedAt?: string | null } | null;
  return found && !found.deletedAt ? found.id : null;
};

/** Reasons the graph itself gives when it withdraws its sources: a node withdrawn that way may come back. */
const GRAPH_WITHDRAWAL = /live dataset|Neural Map graph|source_withdrawn|source_deleted/i;

type NodeRecord = { id: string; kind: string; subtype?: string | null; displayLabel: string; deletedAt?: string | null; deletedReason?: string | null };

/** A node's identity and the record that holds it now. A registry key (a country) that is not in Memory stays with the
 * dataset: countries come from the registries. */
function resolveNode(memory: Pick<Memory, 'getWorldMemoryObject'>, datasetId: string, column: DatasetColumn, value: string) {
  const identity = graphNodeIdentity(datasetId, column, value);
  const row = memory.getWorldMemoryObject(canonicalObjectId(identity.key), true) as NodeRecord | null;
  if (identity.scope === 'registry' && (!row || row.deletedAt)) {
    const own = graphNodeIdentity(datasetId, { ...column, place: { match: 'name' } }, value);
    const kept = memory.getWorldMemoryObject(canonicalObjectId(own.key), true) as typeof row;
    return { identity: { ...own, subtype: identity.subtype, identifiers: identity.identifiers, note: 'not in Memory’s country list yet' } as GraphNodeIdentity, existing: kept };
  }
  return { identity, existing: row };
}

// ---------- reading the rows ----------

type Row = { key: string; values: Record<string, DatasetCell> };
const SENSITIVITY_RANK: Record<LiveDataset['grants']['sensitivity'], number> = { normal: 0, private: 1, local_only: 2 };
/** The columns a graph reads (its own, plus its places list's as `p.` columns) and how a row gets the list's cells. */
type GraphInputs = { columns: DatasetColumn[]; augment: ((row: Row) => Row) | null } | { problem: string; waiting?: boolean };

/** A graph that reads its places list looks each row's code up in the list's accepted version (exact code, B2): a code
 * the list does not have, or gives different cells for, leaves those node columns blank on that row. */
async function graphInputs(store: LiveDatasetStore, dataset: LiveDataset, graph: DatasetGraph, signal?: AbortSignal, pause?: () => Promise<void>): Promise<GraphInputs> {
  if (!graphUsesPlaces(graph)) return { columns: dataset.columns, augment: null };
  const places = dataset.places;
  if (!places) return { problem: 'This graph reads columns of a places list, and the dataset takes its places from none. Choose a places list in Columns, or change the graph.' };
  let list: LiveDataset;
  try { list = store.get(places.from); } catch { return { problem: 'Its places list is not on this device any more. Choose another in Columns, or change the graph.' }; }
  if (list.status === 'withdrawn') return { problem: `Its places list “${list.name}” was withdrawn, so the nodes it gives are not updated. Choose another in Columns, or change the graph.` };
  // Its cells go into Memory under this dataset's grants, so a list readable by fewer people is never read here.
  if (SENSITIVITY_RANK[list.grants.sensitivity] > SENSITIVITY_RANK[dataset.grants.sensitivity]) return { problem: `“${list.name}” may be read by fewer people than this dataset, so its columns are not added to Neural Map. Take them off the graph.` };
  if (!list.acceptedRevision) return { problem: `Waiting for the first accepted version of its places list “${list.name}”.`, waiting: true };
  const refs = graphColumns(graph).filter(isPlacesRef).map(placesRefColumn);
  const index = await readPlacesIndex(store, list, places.key, refs, { reader: 'cells', signal, ...(pause ? { pause } : {}) });
  const augment = (row: Row): Row => {
    const code = placeCode(row.values[places.column]);
    const cells = code ? index.entries.get(code) : null;
    return cells ? { key: row.key, values: { ...row.values, ...Object.fromEntries(Object.entries(cells).map(([id, value]) => [PLACES_REF + id, value])) } } : row;
  };
  return { columns: [...dataset.columns, ...placesGraphColumns(list)], augment };
}

async function planRevision(store: LiveDatasetStore, dataset: LiveDataset, graph: DatasetGraph, inputs: Exclude<GraphInputs, { problem: string }>, signal?: AbortSignal, pause: () => Promise<void> = () => new Promise(resolve => setImmediate(resolve))): Promise<GraphPlan> {
  const planner = new GraphPlanner(inputs.columns, graph);
  let after = 0;
  for (;;) {
    if (signal?.aborted) throw Object.assign(new Error('Request closed.'), { statusCode: 499 });
    const slice = store.rowSlice(dataset.id, dataset.acceptedRevision, after, SLICE);
    for (const row of slice.rows) planner.add(inputs.augment ? inputs.augment(row) : row);
    if (slice.last === null || slice.rows.length < SLICE) break;
    after = slice.last;
    await pause();
  }
  return planner.finish();
}

const sensitivityOf = datasetMemorySensitivity;
/** A column the graph reads by its ID: the dataset's own, or its places list's (`p.` IDs). */
const columnIn = (columns: readonly DatasetColumn[]) => (id: string) => columns.find(column => column.id === id)!;
const fmt = (value: number) => value.toLocaleString('en-US', { maximumFractionDigits: 6 });

// ---------- preview ----------



export async function previewDatasetGraph(store: LiveDatasetStore, memory: Memory, datasetId: string, graph: DatasetGraph, signal?: AbortSignal): Promise<DatasetGraphPreview> {
  const dataset = store.get(datasetId);
  const base = { datasetId, revision: dataset.acceptedRevision, rows: 0, nodes: [], links: [], numbers: [], latestBy: null, unclearLatest: 0 };
  if (dataset.status === 'withdrawn') return { ...base, problem: 'This dataset was withdrawn.' };
  if (!dataset.acceptedRevision) return { ...base, problem: 'This dataset has no accepted version yet.' };
  const inputs = await graphInputs(store, dataset, graph, signal);
  if ('problem' in inputs) return { ...base, problem: inputs.problem };
  const columnOf = columnIn(inputs.columns);
  const problem = graphMappingProblem(inputs.columns, graph);
  if (problem) return { ...base, problem };
  const plan = await planRevision(store, dataset, graph, inputs, signal);
  if (plan.overflow) return { ...base, rows: plan.rows, problem: overflowText(plan.overflow) };
  const nodes = graph.nodes.map(mapped => {
    const column = columnOf(mapped.column), mine = plan.nodes.filter(node => node.column === column.id);
    let found = 0, created = 0, kept = 0, notCodes = 0;
    const ownLabels: string[] = [];
    for (const node of mine) {
      const identity = graphNodeIdentity(dataset.id, column, node.value);
      if (identity.scope !== 'dataset' && liveRecord(memory, identity.key)) found++;
      else if (identity.scope === 'shared') created++;
      else { kept++; ownLabels.push(node.label); if (identity.note || identity.scope === 'registry') notCodes++; }
    }
    // A registry key that is not in Memory stays with this dataset (countries are never created here).
    const sameName = ownLabels.length ? memory.readWorldMemoryLabelMatches(column.role === 'place' ? 'location' : 'entity', ownLabels, datasetNodeKeyPrefix(dataset.id)).size : 0;
    return { column: column.id, name: column.name, meaning: meaningOf(column), total: mine.length, found, created, kept, sameName, notCodes, blank: plan.blank[column.id] ?? 0, examples: mine.slice(0, 3).map(node => node.label) };
  });
  return {
    ...base, rows: plan.rows, nodes,
    links: graph.links.map((link, index) => ({ from: columnOf(link.from).name, to: columnOf(link.to).name, label: link.label, pairs: plan.links.filter(item => item.link === index).length })),
    numbers: graph.numbers.map(id => ({ column: id, name: columnOf(id).name, ...(columnOf(id).unit ? { unit: columnOf(id).unit } : {}), nodes: plan.nodes.filter(node => node.latest?.numbers[id] !== null && node.latest?.numbers[id] !== undefined).length })),
    latestBy: plan.timeColumn ? columnOf(plan.timeColumn).name : null,
    unclearLatest: graph.numbers.length ? plan.nodes.filter(node => node.latest === null).length : 0,
  };
}

const meaningOf = (column: DatasetColumn) => column.role === 'place' ? `Place · ${PLACE_MATCH_LABELS[(column.place?.match ?? 'name') as PlaceMatch]}` : `${ENTITY_KIND_LABELS[(column.entity?.kind ?? 'other') as EntityKind]}${column.entity && column.entity.scheme !== 'name' ? ` · by ${column.entity.scheme.toUpperCase()}` : ''}`;
const overflowText = (overflow: 'nodes' | 'pairs') => overflow === 'nodes'
  ? `This graph makes more than ${DATASET_LIMITS.graphNodes.toLocaleString('en-US')} nodes; one dataset puts at most that many on Neural Map. Choose fewer node columns. Nothing was written.`
  : `This graph makes more than ${DATASET_LIMITS.graphPairs.toLocaleString('en-US')} linked pairs; one dataset puts at most that many on Neural Map. Choose fewer links. Nothing was written.`;

// ---------- writing ----------

export function createDatasetGraphMemory(deps: {
  store: () => LiveDatasetStore;
  memory: () => Memory;
  refusal?: (sourceApp: string) => string | null;
  modelsMayRead?: (featureId: string) => boolean;
  now?: () => number;
  pause?: () => Promise<void>;
}) {
  const now = deps.now ?? Date.now;
  const pause = deps.pause ?? (() => new Promise<void>(resolve => setImmediate(resolve)));
  const queued = new Set<string>();
  let running: Promise<void> | null = null;
  // The graph's own state changes emit dataset-updated (Analytics redraws); they never queue the graph again.
  let emitting = false;
  const announce = (id: string) => { emitting = true; try { deps.store().emit('dataset-updated', id); } finally { emitting = false; } };

  const saveState = (id: string, record: DatasetGraphRecord | undefined, state: Partial<DatasetGraphState> & Pick<DatasetGraphState, 'status'>) => {
    const store = deps.store();
    const previous = record ?? { state: { status: 'waiting', revision: 0, mappingHash: '', nodes: 0, links: 0, described: 0, found: 0, created: 0, kept: 0 }, sources: {}, nodes: {}, links: {}, describes: {} } satisfies DatasetGraphRecord;
    const next = { ...previous, state: { ...previous.state, ...state, ...(state.message === undefined ? { message: undefined } : {}) } };
    store.setGraphRecord(id, next);
    announce(id);
    return next;
  };

  /** Withdraws every source the graph wrote (its own nodes, links and figures leave Memory) and forgets the record. */
  const remove = (id: string) => {
    const store = deps.store(), memory = deps.memory(), record = store.graphRecord(id);
    if (!record) return;
    for (const entry of [...Object.values(record.links), ...Object.values(record.describes)]) retire(memory, entry, 'The live dataset was taken off Neural Map.');
    for (const source of Object.values(record.sources)) { try { memory.deleteWorldMemorySource(source.sourceId, { reason: 'The live dataset was taken off Neural Map.' }); } catch { /* already withdrawn */ } }
    store.clearGraphRecord(id);
    announce(id);
  };

  const write = async (id: string) => {
    const store = deps.store();
    let dataset: LiveDataset;
    try { dataset = store.get(id); } catch { return; }
    const record = store.graphRecord(id);
    if (dataset.status === 'withdrawn' || !dataset.graph) { remove(id); return; }
    const graph = dataset.graph, mappingHash = currentMappingHash(store, dataset);
    if (record?.state.status === 'written' && record.state.revision === dataset.acceptedRevision && record.state.mappingHash === mappingHash) return;
    const refused = deps.refusal?.(LIVE_DATASET_GRAPH_SOURCE);
    if (refused) { saveState(id, record, { status: 'refused', message: `${refused} The graph is not updated in Memory until it is on.` }); return; }
    const link = store.memoryLink(id);
    // Figures hang from the dataset's own record; the graph follows it (its write queues this dataset again).
    if (!dataset.acceptedRevision || !link?.objectId || link.revision !== dataset.acceptedRevision) { saveState(id, record, { status: 'waiting', message: 'Waiting for the dataset’s Memory record of this version.' }); return; }
    const inputs = await graphInputs(store, dataset, graph, undefined, pause);
    if ('problem' in inputs) { saveState(id, record, { status: inputs.waiting ? 'waiting' : 'failed', message: inputs.problem }); return; }
    const columnOf = columnIn(inputs.columns);
    const problem = graphMappingProblem(inputs.columns, graph);
    if (problem) { saveState(id, record, { status: 'failed', message: problem }); return; }
    const plan = await planRevision(store, dataset, graph, inputs, undefined, pause);
    if (plan.overflow) { saveState(id, record, { status: 'too-large', message: overflowText(plan.overflow) }); return; }
    const memory = deps.memory();
    const revision = dataset.acceptedRevision, sensitivity = sensitivityOf(dataset);
    const modelsMay = modelsMayReadDataset(dataset, deps.modelsMayRead?.('analytics') ?? false);
    const personal = graph.nodes.some(node => columnOf(node.column).entity?.kind === 'person');
    const next: DatasetGraphRecord = { state: { ...(record?.state ?? { status: 'waiting', revision: 0, mappingHash, nodes: 0, links: 0, described: 0, found: 0, created: 0, kept: 0 }) }, sources: { ...(record?.sources ?? {}) }, nodes: { ...(record?.nodes ?? {}) }, links: { ...(record?.links ?? {}) }, describes: { ...(record?.describes ?? {}) } };

    // 1. A node column taken out of the graph: its source is withdrawn, with the nodes only it supported.
    const columns = new Set(graph.nodes.map(node => node.column));
    for (const [column, source] of Object.entries(next.sources)) {
      if (columns.has(column)) continue;
      try { memory.deleteWorldMemorySource(source.sourceId, { reason: 'The column was taken off the live dataset’s Neural Map graph.' }); } catch { /* already withdrawn */ }
      delete next.sources[column];
      for (const ref of Object.keys(next.nodes)) if (ref.startsWith(`${column}:`)) delete next.nodes[ref];
    }

    // 2. One source per node column, revised with each written version.
    for (const mapped of graph.nodes) {
      const column = columnOf(mapped.column), count = plan.nodes.filter(node => node.column === column.id).length;
      const sourceRevision = Math.max((next.sources[column.id]?.sourceRevision ?? 0) + 1, now());
      const packet = {
        id: `live-dataset-graph:${dataset.id}:${column.id}`, title: `${dataset.name} · ${column.name} on Neural Map`, sourceApp: 'analytics', sourceKind: 'dataset_import', scopeKey: `live-datasets:${dataset.id}`, sensitivity,
        text: `${dataset.name}, version ${revision}: ${count.toLocaleString('en-US')} ${column.name} values become Neural Map nodes (${meaningOf(column)}). The rows stay in the live dataset; this source records which values are nodes.`,
        tags: ['live-dataset', 'neural-map-graph'], labels: ['Live dataset', 'Analytics', 'Neural Map graph'],
        metadata: { schemaVersion: 1, datasetId: dataset.id, column: column.id, columnName: column.name, revision, sourceRevisionNumber: sourceRevision },
        policy: { retention: 'indefinite', exportPolicy: 'restricted', modelProcessing: modelsMay ? 'allowed' : 'local_only', piiClassification: personal ? 'possible' : 'none' },
      };
      const ingress = memory.ingestWorldMemoryEnvelopeV2(createWorldMemoryIngressEnvelope(packet as never, { producerId: 'live-dataset-graph-intake', originClass: 'raw_observation', requestedProjectionPolicy: 'observations_only', sourceRevisionNumber: sourceRevision }), { clientSubmission: false }) as { receipt: { sourceId?: string; sourceIds: string[] } };
      const sourceId = ingress.receipt.sourceId || ingress.receipt.sourceIds[0];
      if (!sourceId) throw Error(`${dataset.name}: the ${column.name} source did not receive a Memory receipt.`);
      next.sources[column.id] = { sourceId, sourceRevision };
    }
    await pause();

    // 3. Nodes. A record already in Memory keeps its name, kind, privacy and description: this dataset only adds itself
    // as one of its sources, so the record stays while any dataset or feature supports it. A record the operator withdrew
    // stays withdrawn. A new node, or one whose name changed, is written.
    let withdrawn = 0;
    const objectsBySource = new Map<string, WorldMemoryPromotionObjectInput[]>();
    const refOf = new Map<string, string>();
    const add = (sourceId: string, ref: string, object: WorldMemoryPromotionObjectInput['object'], localReference: string) => {
      const clientRef = `node:${sha(ref).slice(0, 24)}`;
      refOf.set(clientRef, ref);
      const list = objectsBySource.get(sourceId) ?? [];
      list.push({ clientRef, localReference: localReference.slice(0, 200), object });
      objectsBySource.set(sourceId, list);
    };
    for (const node of plan.nodes) {
      const column = columnOf(node.column), known = next.nodes[node.ref], sourceId = next.sources[column.id].sourceId;
      const { identity, existing } = resolveNode(memory, dataset.id, column, node.value);
      const merged = Boolean(existing?.deletedAt && /^merged_into:/i.test(existing.deletedReason ?? ''));
      const ours = Boolean(known && !known.found && existing && existing.id === known.objectId);
      if (existing?.deletedAt && !merged && !(ours && GRAPH_WITHDRAWAL.test(existing.deletedReason ?? ''))) { withdrawn++; delete next.nodes[node.ref]; continue; }
      const rowRef = graphRowKey(node.latest?.rowKey ?? node.value);
      if (existing && !ours) {
        if (known?.found && known.objectId === existing.id) { next.nodes[node.ref] = { ...known, label: node.label }; continue; }
        next.nodes[node.ref] = { objectId: existing.id, label: node.label, found: true };
        add(sourceId, node.ref, { canonicalKey: identity.key, kind: existing.kind, subtype: existing.subtype, displayLabel: existing.displayLabel } as WorldMemoryPromotionObjectInput['object'], rowRef);
        continue;
      }
      if (ours && known!.label === node.label && !existing?.deletedAt) continue;
      next.nodes[node.ref] = { objectId: canonicalObjectId(identity.key), label: node.label, found: false };
      add(sourceId, node.ref, {
        canonicalKey: identity.key, kind: identity.kind, subtype: identity.subtype, displayLabel: node.label.slice(0, 300), identifiers: identity.identifiers, sensitivity, epistemicClass: 'source_observation',
        ...(node.label !== node.value ? { aliases: [node.value] } : {}),
        description: `${column.name} “${node.label}” in the live dataset ${dataset.name}${identity.scope === 'dataset' ? ` (kept to this dataset: ${identity.note ?? 'names are never matched to other records'})` : ''}.`,
        metadata: { sourceApp: 'analytics', liveDataset: { datasetId: dataset.id, name: dataset.name, column: column.name, value: node.value } },
      } as WorldMemoryPromotionObjectInput['object'], rowRef);
    }
    for (const [sourceId, objects] of objectsBySource) {
      for (let at = 0; at < objects.length; at += OBJECTS_PER_BATCH) {
        const slice = objects.slice(at, at + OBJECTS_PER_BATCH);
        const result = memory.commitWorldMemoryPromotionBatch({ producerId: 'live-dataset-graph-project', originSourceId: sourceId, idempotencyKey: `live-dataset-graph:${dataset.id}:objects:${sha(slice).slice(0, 32)}`, objects: slice, relations: [] }, { clientSubmission: false }) as { objects: Array<{ clientRef: string; object: { id: string } }> };
        // The record that holds each node (a merged record resolves to the one it was merged into).
        for (const entry of result.objects) { const ref = refOf.get(entry.clientRef); if (ref && next.nodes[ref]) next.nodes[ref] = { ...next.nodes[ref], objectId: entry.object.id }; }
        await pause();
      }
    }

    // 4. Links between nodes, with the operator's words and the rows that support them.
    type Pending = WorldMemoryPromotionRelationInput & { ref: string; kind: 'links' | 'describes'; sig: string };
    const relations = new Map<string, Pending[]>();
    const push = (sourceId: string, item: Pending) => { const list = relations.get(sourceId) ?? []; list.push(item); relations.set(sourceId, list); };
    const liveLinks = new Set<string>(), liveDescribes = new Set<string>();
    for (const item of plan.links) {
      const link = graph.links[item.link], from = next.nodes[item.from], to = next.nodes[item.to];
      if (!from || !to || from.objectId === to.objectId) continue;
      liveLinks.add(item.ref);
      const fromColumn = columnOf(link.from), toColumn = columnOf(link.to);
      const evidence = `${dataset.name}, version ${revision}: ${fromColumn.name} “${from.label}” and ${toColumn.name} “${to.label}” share ${item.rows.toLocaleString('en-US')} ${item.rows === 1 ? 'row' : 'rows'} (first: ${graphRowKey(item.rowKeys[0])}).`;
      const sig = sha([link.label, from.objectId, to.objectId, item.rows, item.rowKeys]).slice(0, 24);
      if (next.links[item.ref]?.sig === sig) continue;
      push(next.sources[link.from].sourceId, { ref: item.ref, kind: 'links', sig, clientRef: `link:${item.ref}`.slice(0, 200), sourceRef: from.objectId, targetRef: to.objectId, relation: {
        // The operator's words are part of the link's identity: two datasets that say the same thing about the same two
        // records support one link; different words make different links (a shared code never flips another's words).
        relationKey: linkRelationKey(from.objectId, to.objectId, link.label),
        relationType: 'linked_to', label: link.label, description: evidence, evidence: [{ text: evidence }], epistemicStatus: 'observed',
        metadata: { sourceApp: 'analytics', originClass: 'raw_observation', extractionMethod: 'live-dataset-column-pair', confidenceOrigin: 'unassessed', liveDataset: { datasetId: dataset.id, revision, from: fromColumn.name, to: toColumn.name, rows: item.rows, rowKeys: item.rowKeys.map(graphRowKey) } },
      } as WorldMemoryPromotionRelationInput['relation'] });
    }

    // 5. Numbers: one describes relation from the dataset's record to each node, from the node's latest row.
    const numbers = graph.numbers.map(id => columnOf(id));
    const timeName = plan.timeColumn ? columnOf(plan.timeColumn).name : null;
    let described = 0;
    if (numbers.length) for (const node of plan.nodes) {
      const target = next.nodes[node.ref];
      if (!target || !node.latest) continue;
      const observations = numbers.flatMap(column => { const value = node.latest!.numbers[column.id]; return value === null || value === undefined ? [] : [{ measure: column.id, label: column.name, value, unit: column.unit ?? null, period: node.latest!.time, aggregation: 'non_additive', datasetId: dataset.id, revision, rowKey: graphRowKey(node.latest!.rowKey) }]; });
      if (!observations.length) continue;
      described++; liveDescribes.add(node.ref);
      const sig = sha([observations.map(item => [item.measure, item.value, item.unit, item.period, item.rowKey]), node.rows, target.objectId]).slice(0, 24);
      if (next.describes[node.ref]?.sig === sig) continue;
      const text = `${dataset.name}, version ${revision}${node.latest.time ? `, ${timeName} ${node.latest.time}` : ''}: ${observations.map(item => `${item.label} ${fmt(item.value)}${item.unit && !item.label.includes(item.unit) ? ` ${item.unit}` : ''}`).join(', ')} (row ${graphRowKey(node.latest.rowKey)}).`;
      push(next.sources[node.column].sourceId, { ref: node.ref, kind: 'describes', sig, clientRef: `describes:${node.ref}`.slice(0, 200), sourceRef: link.objectId, targetRef: target.objectId, relation: {
        relationType: 'describes', description: text, evidence: [{ text }],
        metadata: { sourceApp: 'analytics', basis: 'dataset_row', observations, rows: node.rows, liveDataset: { datasetId: dataset.id, revision, latestBy: timeName } },
      } as WorldMemoryPromotionRelationInput['relation'] });
    }
    for (const [sourceId, items] of relations) {
      for (let at = 0; at < items.length; at += RELATIONS_PER_BATCH) {
        const slice = items.slice(at, at + RELATIONS_PER_BATCH);
        const result = memory.commitWorldMemoryPromotionBatch({ producerId: 'live-dataset-graph-project', originSourceId: sourceId, idempotencyKey: `live-dataset-graph:${dataset.id}:relations:${sha(slice.map(item => [item.clientRef, item.sig])).slice(0, 32)}`, objects: [], relations: slice.map(({ ref: _ref, kind: _kind, sig: _sig, ...item }) => item) }, { clientSubmission: false }) as { relations: Array<{ clientRef: string; relation?: { id: string } | null }> };
        const ids = new Map(result.relations.map(entry => [entry.clientRef, entry.relation?.id]));
        for (const item of slice) {
          const relationId = ids.get(item.clientRef);
          if (!relationId) continue;
          // A merge can move the relation this ref had: the old one loses this dataset's support instead of lingering.
          const before = next[item.kind][item.ref];
          if (before && before.relationId !== relationId) retire(memory, before, `replaced in version ${revision} of the live dataset`);
          next[item.kind][item.ref] = { relationId, sig: item.sig, sourceId };
        }
        await pause();
      }
    }

    // 6. What this version no longer has: its links and figures are removed (the nodes stay; they were in an earlier version).
    for (const [ref, entry] of Object.entries(next.links)) if (!liveLinks.has(ref)) { retire(memory, entry, `not in version ${revision} of the live dataset`); delete next.links[ref]; }
    for (const [ref, entry] of Object.entries(next.describes)) if (!liveDescribes.has(ref)) { retire(memory, entry, `not in version ${revision} of the live dataset`); delete next.describes[ref]; }

    const totals = { found: 0, created: 0, kept: 0 };
    for (const node of plan.nodes) {
      const entry = next.nodes[node.ref];
      if (!entry) continue;
      if (entry.found) totals.found++;
      else if (resolveNode(memory, dataset.id, columnOf(node.column), node.value).identity.scope === 'shared') totals.created++;
      else totals.kept++;
    }
    next.state = { status: 'written', revision, mappingHash, nodes: Object.keys(next.nodes).length, links: liveLinks.size, described, ...totals, writtenAt: new Date(now()).toISOString(),
      ...(withdrawn ? { message: `${withdrawn.toLocaleString('en-US')} ${withdrawn === 1 ? 'node was' : 'nodes were'} withdrawn in Memory, so ${withdrawn === 1 ? 'it stays' : 'they stay'} off the graph.` } : {}) };
    store.setGraphRecord(id, next);
    announce(id);
  };

  const drain = async () => {
    while (queued.size) {
      const [id] = queued;
      queued.delete(id);
      try { await write(id); } catch (error) {
        console.error('[datasets] Neural Map graph not written', (error as Error)?.message);
        try { saveState(id, deps.store().graphRecord(id), { status: 'failed', message: `The graph could not be written: ${(error as Error)?.message ?? 'unknown error'}. The rows are unchanged.` }); } catch { /* the dataset is gone */ }
      }
    }
  };
  const queue = (id: string) => {
    queued.add(id);
    if (!running) running = Promise.resolve().then(drain).finally(() => { running = null; if (queued.size) void queue([...queued][0]); });
    return running;
  };
  /** Whether a dataset's graph needs writing now (a new version, mapping or places list version, or removal). */
  const due = (store: LiveDatasetStore, datasetId: string) => {
    let dataset: LiveDataset | undefined;
    try { dataset = store.get(datasetId); } catch { return false; }
    const record = store.graphRecord(datasetId);
    if (!dataset.graph && !record) return false;
    return !(dataset.graph && dataset.status !== 'withdrawn' && record?.state.status === 'written' && record.state.revision === dataset.acceptedRevision && record.state.mappingHash === currentMappingHash(store, dataset));
  };
  const stop = deps.store().subscribe(event => {
    if (emitting || (event.kind !== 'revision-accepted' && event.kind !== 'dataset-withdrawn' && event.kind !== 'dataset-updated')) return;
    const store = deps.store();
    if (due(store, event.datasetId)) void queue(event.datasetId);
    // A places list's new version or withdrawal reaches the graphs that read it (its uses name them).
    let uses: ReturnType<LiveDatasetStore['bindings']> = [];
    try { uses = store.bindings(event.datasetId); } catch { return; }
    for (const use of uses) {
      const prefix = placesConsumerId('');
      if (use.consumer.feature !== 'world-map' || !use.consumer.id.startsWith(prefix)) continue;
      const dependent = use.consumer.id.slice(prefix.length);
      if (due(store, dependent)) void queue(dependent);
    }
  });
  const catchUp = () => { const store = deps.store(); for (const summary of store.list()) { const dataset = store.get(summary.id); if (dataset.graph || store.graphRecord(summary.id)) void queue(summary.id); } };
  /** Resolves when every queued dataset has been written (tests and shutdown). */
  const settled = async () => { while (running) await running; };
  return { queue, catchUp, settled, remove, stop };
}
