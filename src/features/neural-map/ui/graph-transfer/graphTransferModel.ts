/** A UI-only contract. The host owns canonical selection, policy, prepare and delivery. */
export type GraphTransferMode = 'share' | 'export';
export type GraphTransferScope = 'visible' | 'selection' | 'branch';
export type GraphTransferPolicy = 'factual-default' | 'investigative';
export type GraphTransferFormat = 'json' | 'csv' | 'graphml' | 'xlsx' | 'png' | 'svg' | 'html' | 'pdf';
export type MapDestination = 'neural-map' | 'world-map' | 'intel-search' | 'report' | 'sheet';

export const GRAPH_TRANSFER_FORMATS: readonly { id: GraphTransferFormat; label: string; detail: string }[] = [
  { id: 'json', label: 'JSON', detail: 'Structured records and relationships' },
  { id: 'csv', label: 'CSV bundle (.zip)', detail: 'Separate record, relationship and reference tables' },
  { id: 'graphml', label: 'GraphML', detail: 'Exchange graph with explicit edge direction' },
  { id: 'xlsx', label: 'Excel (.xlsx)', detail: 'Workbook with records, relationships and references' },
  { id: 'png', label: 'PNG', detail: 'Rendered diagram with its record and link key' },
  { id: 'svg', label: 'SVG', detail: 'Scalable diagram with its record and link key' },
  { id: 'html', label: 'HTML', detail: 'Self-contained report with complete tables' },
  { id: 'pdf', label: 'PDF', detail: 'Paginated report with complete tables' },
];

export type GraphTransferTarget =
  | { kind: 'display'; destination: MapDestination }
  | { kind: 'export'; format: GraphTransferFormat };

export type CandidateBlock =
  | 'empty' | 'not-loaded' | 'no-canonical-selection' | 'branch-incomplete'
  | 'record-limit' | 'relation-limit' | 'missing-revision' | 'unavailable';

export const CANDIDATE_BLOCK_TEXT: Record<CandidateBlock, string> = {
  empty: 'There are no canonical records in this scope.',
  'not-loaded': 'Wait until this view has finished loading.',
  'no-canonical-selection': 'Choose a record below or inspect a link on the map.',
  'branch-incomplete': 'Choose a parent with children in this view.',
  'record-limit': 'Choose a scope of at most 60 records.',
  'relation-limit': 'Choose a scope of at most 200 recorded relationships.',
  'missing-revision': 'Reload the map to resolve current record and relationship revisions.',
  unavailable: 'This scope is unavailable in the current view.',
};

/** Counts come from the exact requested subset, before policy verification.
 * key changes for any identity/revision/scope change, even when counts match. */
export interface GraphTransferCandidate {
  scope: GraphTransferScope;
  key: string;
  records: number;
  relationships: number;
  visualizationHints: number;
  /** Orthogonal to scope. A Story, selection or branch may come from an incomplete read. */
  incomplete?: boolean;
  coverage: 'loaded-view' | 'partial-view' | 'focused-story' | 'explicit-selection' | 'resolved-branch';
  block?: CandidateBlock;
  operatorOnly?: boolean;
}

export function candidateBlock(candidate: GraphTransferCandidate): CandidateBlock | undefined {
  if (candidate.block) return candidate.block;
  if (!candidate.key || ![candidate.records, candidate.relationships, candidate.visualizationHints]
    .every(value => Number.isSafeInteger(value) && value >= 0)) return 'unavailable';
  if (!candidate.records) return 'empty';
  if (candidate.records > 60) return 'record-limit';
  if (candidate.relationships > 200) return 'relation-limit';
  return undefined;
}

export interface GraphTransferInput {
  viewKey: string;
  candidate: GraphTransferCandidate;
  policy: GraphTransferPolicy;
  target: GraphTransferTarget;
}

export interface PreviewRecord {
  operator?: boolean;
  revision?: number;
  id: string;
  title: string;
  kind: string;
  subtype?: string | null;
  reviewStatus: string;
  epistemicClass: string;
}

export interface PreviewRelationship {
  revision?: number;
  id: string;
  sourceId: string;
  targetId: string;
  label: string;
  relationType: string;
  direction: 'directed' | 'symmetric';
  status: string;
  epistemicStatus: string;
  validationStatus: string;
  scheme?: string | null;
  basis?: string;
  validFrom?: string | null;
  validTo?: string | null;
  validFromPrecision?: import('../../../../shared/memoryHierarchy').ValidityPrecision;
  validToPrecision?: import('../../../../shared/memoryHierarchy').ValidityPrecision;
}

/** A deliberately small projection of the authoritative, all-or-none result.
 * receipt is an in-memory lookup key and conveys no publication authority. */
export interface GraphTransferPreview {
  receipt: string;
  expiresAt: number;
  records: readonly PreviewRecord[];
  relationships: readonly PreviewRelationship[];
  sourceMemberships: number;
  /** In-memory display previews only. Native receipts can omit this check. */
  includesSource?: (sourceId:string)=>boolean;
  originalDigests: number;
  /** Display placement capability is confirmed by the receiver adapter. */
  geographic?: { placed: number; unlocated: number; hasRecordList?: true };
  /** Render decision from the same exact authorized export packet. */
  figure?: 'included' | 'omitted-bounded';
}

export type TransferBlock =
  | 'policy' | 'stale' | 'unavailable' | 'limit' | 'figure-limit'
  | 'placement' | 'integrity' | 'failed';

export const TRANSFER_BLOCK_TEXT: Record<TransferBlock, string> = {
  policy: 'This complete selection is not authorized for the chosen destination or file format. Review the scope and eligibility.',
  stale: 'The complete selection could not be verified. Records or links may have changed, lack retained source evidence or be unavailable under current access. Prepare a fresh preview after reviewing the scope or reloading changed records.',
  unavailable: 'The requested destination or file service is unavailable.',
  limit: 'The requested records, relationships or source references exceed the supported transfer bounds.',
  'figure-limit': 'The complete diagram exceeds the figure bounds. Choose a smaller scope or a tabular format.',
  placement: 'World Map cannot represent this complete selection. Review the location coverage before transferring.',
  integrity: 'The complete selection could not be verified. Refresh the source map and prepare again.',
  failed: 'The operation could not be confirmed. Prepare again when the service is available.',
};

export type PrepareGraphTransfer = (input: GraphTransferInput, signal: AbortSignal) => Promise<
  { state: 'ready'; preview: GraphTransferPreview } | { state: 'blocked'; reason: TransferBlock }
>;

export type DeliverGraphTransfer = (
  input: GraphTransferInput, receipt: string, signal: AbortSignal,
) => Promise<
  { state: 'completed'; result: 'display-opened' | 'file-saved' | 'download-started' }
  | { state: 'cancelled' }
  | { state: 'blocked'; reason: TransferBlock }
  | { state: 'unknown' }
>;

export function graphTransferTargetKey(target: GraphTransferTarget) {
  return target.kind === 'export' ? 'export:' + target.format : 'display:' + target.destination;
}

export function validPreview(input: GraphTransferInput, preview: GraphTransferPreview) {
  const ids = new Set(preview.records.map(record => record.id));
  const links = new Set(preview.relationships.map(relation => relation.id));
  const bounded = preview.records.length > 0 && preview.records.length <= 60
    && preview.relationships.length <= 200
    && Number.isInteger(preview.sourceMemberships) && preview.sourceMemberships >= 0 && preview.sourceMemberships <= 2000
    && Number.isInteger(preview.originalDigests) && preview.originalDigests >= 0 && preview.originalDigests <= 200;
  const exactCounts = preview.records.length === input.candidate.records
    && preview.relationships.length === input.candidate.relationships;
  const endpoints = preview.relationships.every(link => link.sourceId !== link.targetId && ids.has(link.sourceId) && ids.has(link.targetId)
    && (link.direction === 'directed' || link.direction === 'symmetric'));
  const placement = input.target.kind !== 'display' || input.target.destination !== 'world-map'
    || !!preview.geographic && Number.isInteger(preview.geographic.placed) && Number.isInteger(preview.geographic.unlocated)
    && preview.geographic.placed > 0 && preview.geographic.unlocated >= 0
    && (!preview.geographic.unlocated || preview.geographic.hasRecordList === true)
    && preview.geographic.placed + preview.geographic.unlocated === preview.records.length;
  const requiresFigure = input.target.kind === 'export' && ['png', 'svg'].includes(input.target.format);
  const report = input.target.kind === 'export' && ['html', 'pdf'].includes(input.target.format);
  const figure = requiresFigure ? preview.figure === 'included'
    : !report || preview.figure === 'included' || preview.figure === 'omitted-bounded';
  return !candidateBlock(input.candidate) && !!preview.receipt && Number.isFinite(preview.expiresAt) && preview.expiresAt > Date.now()
    && bounded && exactCounts && ids.size === preview.records.length && links.size === preview.relationships.length
    && [...ids, ...links].every(id => id.length > 0 && id.trim() === id) && endpoints && placement && figure;
}
