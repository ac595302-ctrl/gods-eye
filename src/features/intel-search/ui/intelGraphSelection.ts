import { graphSelectionLimits, graphHandoffVerification, type GraphRecord, type GraphRelation,
  type GraphWitness, type ResolvedGraphHandoff } from '../../../shared/graphHandoff';

export const intelGraphPageSize = 12;
type Endpoint = { number: number; record: GraphRecord };
type Row = { kind: 'record'; item: Endpoint } | { kind: 'connection'; edge: GraphRelation; from: Endpoint; to: Endpoint };

// Only the destination check can establish authority. Never read a graph from
// launchData, expand a neighborhood, or fall back to a v1 research handoff.
export function intelGraphContext(graph: ResolvedGraphHandoff, now = Date.now(), temporaryOperator = false) {
  if (graph?.origin !== 'neural-map' || graph.destination !== 'intel-search' || graph.consumer !== 'intel-search'
    || graph.stage !== 'verify' || graph.purpose !== 'display' || !graph.policyFingerprint
    || !Number.isSafeInteger(graph.graphRevision) || graph.graphRevision < 0 || !Number.isFinite(Date.parse(graph.resolvedAt))
    || (graph.expiresAt !== null && !(Date.parse(graph.expiresAt) > now))
    || !Array.isArray(graph.items) || graph.items.length > graphSelectionLimits.records
    || !Array.isArray(graph.relations) || graph.relations.length > graphSelectionLimits.relations) return null;
  try { graphHandoffVerification(graph); } catch { return null; }

  if (temporaryOperator && (graph.items.length > 12 || graph.relations.length > 20)) return null;
  const records = new Map<string, Endpoint>();
  const rows: Row[] = [];
  const text = (s: unknown) => typeof s === 'string' && !!s.trim() && s.length <= 2048;
  for (const record of graph.items) {
    if ((temporaryOperator ? !!record.sourceIds.length || !!record.originals.length || !!record.location ||
      record.epistemicClass !== 'asserted_claim' : !record.sourceIds.length) || ![record.title, record.kind, record.reviewStatus, record.epistemicClass].every(text)
      || (record.subtype !== null && !text(record.subtype))) return null;
    const item = { number: records.size + 1, record };
    records.set(record.objectId, item);
    rows.push({ kind: 'record', item });
  }
  for (const edge of graph.relations) {
    const from = records.get(edge.sourceObjectId), to = records.get(edge.targetObjectId);
    if (!from || !to || (temporaryOperator ? edge.basis !== 'operator' || !!edge.sourceIds.length ||
      !!edge.originals.length || edge.epistemicStatus !== 'asserted' : edge.basis !== 'source' || !edge.sourceIds.length) || ![edge.label, edge.epistemicStatus, edge.validationStatus].every(text)
      || (edge.scheme !== null && !text(edge.scheme))
      || (edge.validFrom !== null && !(Date.parse(edge.validFrom) <= now))
      || (edge.validTo !== null && !(Date.parse(edge.validTo) > now))) return null;
    rows.push({ kind: 'connection', edge, from, to });
  }
  return { graph, rows };
}
export type IntelGraph = NonNullable<ReturnType<typeof intelGraphContext>>;

export function intelGraphRows(view: IntelGraph, kind: Row['kind'], search: string, page: number) {
  const query = search.trim().toLowerCase();
  const match = (value: string) => value.toLowerCase().includes(query);
  const source = (w: GraphWitness) => w.sourceIds.some(pin => match(pin.sourceId)) || w.originals.some(pin => match(pin.originalId));
  const name = ({ number, record }: Endpoint) => match(record.title) || match(record.objectId) || match('#' + number);
  const filtered = view.rows.filter(row => {
    if (row.kind !== kind) return false;
    if (!query) return true;
    if (row.kind === 'record') {
      const { record } = row.item;
      return name(row.item) || [record.kind, record.reviewStatus, record.epistemicClass].some(match) || source(record);
    }
    const { edge } = row;
    return name(row.from) || name(row.to) || [edge.label, edge.relationId, edge.relationType,
      edge.status, edge.epistemicStatus, edge.validationStatus, edge.direction].some(match) || source(edge);
  });
  const count = filtered.length, pages = Math.max(1, Math.ceil(count / intelGraphPageSize));
  const index = Math.min(Math.max(page, 0), pages - 1), start = index * intelGraphPageSize;
  return { count, index, pages, start, rows: filtered.slice(start, start + intelGraphPageSize) };
}
