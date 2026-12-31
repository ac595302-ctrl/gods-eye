import type { NeuralGraphModeLink, NeuralGraphModeNode } from './neuralGraphTypes';

export const APP_ORIGIN_NAME_PATTERN = /^(?:flash[\s_-]*wire|global[\s_-]*feed|command[\s_-]*center|sports[\s_-]*command|world[\s_-]*map|neural[\s_-]*map|intel[\s_-]*search|dashboard|workspace|external[\s_-]*apps?|app[\s_-]*data)$/i;
export const APP_ORIGIN_PREFIX_PATTERN = /^(?:(?:flash[\s_-]*wire|global[\s_-]*feed|command[\s_-]*center|sports[\s_-]*command|world[\s_-]*map|neural[\s_-]*map|intel[\s_-]*search|external[\s_-]*apps?)[\s:/|_-]+)+/i;
export const RAW_IDENTIFIER_PATTERN = /^(?:(?:wmobj|object|source|chunk|relation|node|entity|event|claim|evidence|packet|artifact|analysis|run|task|workspace|tgt)[_:-][a-z0-9_-]{6,}|(?:[a-z]+:)?(?:[a-z]{2,12}[_-])?[a-f0-9]{18,})$/i;
export const URL_PATTERN = /^(?:https?:\/\/|www\.)/i;
const INFRASTRUCTURE_RELATIONS = new Set([
  'from_app',
  'in_scope',
  'in_project',
  'in_dataset',
  'tagged_with',
  'part_of_run',
  'produced_by',
  'assigned_to',
  'has_pin',
]);
const LOW_SEMANTIC_WEIGHT_RELATIONS = new Set(['mentions', 'reports_on', 'cites', 'derived_from']);
const HIGH_SEMANTIC_WEIGHT_RELATIONS = new Set([
  'same_event_as',
  'supports',
  'supported_by',
  'contradicts',
  'causes',
  'caused_by',
  'contributes_to',
  'results_in',
  'enables',
  'prevents',
  'mitigates',
]);
export const CLUSTER_STOP_WORDS = new Set([
  'about', 'after', 'again', 'against', 'also', 'among', 'and', 'article', 'before', 'between',
  'breaking', 'briefing', 'center', 'claim', 'command', 'could', 'data', 'document', 'event', 'feed',
  'from', 'global', 'into', 'latest', 'map', 'memory', 'more', 'news', 'node', 'report', 'reported',
  'source', 'story', 'that', 'their', 'there', 'these', 'this', 'through', 'today', 'update', 'with',
  'world', 'would', 'over', 'under', 'says', 'said', 'say', 'alleges', 'warns', 'amid', 'the', 'than', 'have', 'has', 'been', 'will', 'its', 'for', 'but', 'are', 'was', 'were', 'not', 'new', 'can', 'how', 'why', 'what', 'who', 'when', 'where', 'out', 'one', 'two', 'all',
]);

export function endpointId(endpoint: NeuralGraphModeLink['source']) {
  return typeof endpoint === 'string' ? endpoint : String(endpoint?.id || '');
}

export function normalizedValue(value: unknown) {
  return String(value || '').normalize('NFKC').trim();
}

export function normalizedKey(value: unknown) {
  return normalizedValue(value)
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function stripAppOriginPrefix(value: unknown) {
  return normalizedValue(value).replace(APP_ORIGIN_PREFIX_PATTERN, '').trim();
}

export function isAppOriginValue(value: unknown) {
  const raw = normalizedValue(value);
  return APP_ORIGIN_NAME_PATTERN.test(raw) || (APP_ORIGIN_PREFIX_PATTERN.test(raw) && !stripAppOriginPrefix(raw));
}

export function nodeMetadata(node: NeuralGraphModeNode) {
  return node.entity?.metadata || {};
}

export function nodeKind(node: NeuralGraphModeNode) {
  const metadata = nodeMetadata(node);
  return normalizedKey(metadata.worldMemoryKind || node.entity?.type || metadata.kind || metadata.sourceKind);
}

/** Model answers and calculations are retained for reuse, but they do not report events. */
export function nodeIsAnalysis(node: NeuralGraphModeNode) {
  return nodeMetadata(node).worldMemoryRecordType === 'analysis';
}

export function nodeIsEvidence(node: NeuralGraphModeNode) {
  const kind = nodeKind(node);
  return kind === 'document' || /^(?:evidence|document|document observation|claim|hypothesis|source)$/.test(kind);
}

export function linkRelationType(link: NeuralGraphModeLink) {
  const metadata = link.connection?.metadata || {};
  return normalizedKey(
    link.connection?.relationType
      || (typeof metadata.relationType === 'string' ? metadata.relationType : '')
      || (typeof metadata.originalRelationType === 'string' ? metadata.originalRelationType : '')
      || link.connection?.label
      || link.label,
  ).replace(/\s+/g, '_');
}

export function linkConfidence(link: NeuralGraphModeLink) {
  const value = Number(link.connection?.confidence ?? link.strength ?? 0);
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
}

export function linkEpistemicStatus(link: NeuralGraphModeLink) {
  const value = link.connection?.metadata?.epistemicStatus;
  return typeof value === 'string' ? normalizedKey(value) : '';
}

export function linkIsInfrastructure(link: NeuralGraphModeLink) {
  const relationType = linkRelationType(link);
  if (relationType === 'tagged_with') {
    const metadata = link.connection?.metadata || {};
    const evidenceIds = metadata.canonicalTopicEvidenceIds;
    // Generic tags are organizational metadata, but Canonical News V5 topic
    // edges carry an explicit `about` assertion and bounded source evidence.
    // Treating both forms as infrastructure made the evidence-backed topic
    // graph disappear from Connected Core and High Signal.
    const isEvidenceBackedCanonicalTopic = metadata.canonicalTopicRelation === 'about'
      && typeof metadata.canonicalTopicUri === 'string'
      && metadata.canonicalTopicUri.trim().length > 0
      && Array.isArray(evidenceIds)
      && evidenceIds.length > 0;
    if (isEvidenceBackedCanonicalTopic) return false;
  }
  return INFRASTRUCTURE_RELATIONS.has(relationType);
}

export function linkIsSignalBearing(link: NeuralGraphModeLink) {
  if (link.isVisualAffinity || linkRelationType(link) === 'visual_affinity') return false;
  if (linkIsInfrastructure(link)) return false;
  return linkConfidence(link) >= 0.2;
}

export function clusterLinkWeight(link: NeuralGraphModeLink) {
  if (!linkIsSignalBearing(link) || link.isInferred) return 0;
  const metadata=link.connection?.metadata||{};
  if ([link.connection?.status,metadata.status,metadata.reviewStatus].some(value=>normalizedKey(value)==='rejected')) return 0;
  if (/^invalid(?: |$)/.test(normalizedKey(metadata.validationStatus))) return 0;
  if (typeof metadata.quarantineStatus==='string' && metadata.quarantineStatus.trim() && normalizedKey(metadata.quarantineStatus)!=='clear') return 0;
  const epistemicStatus = linkEpistemicStatus(link);
  if (/^(?:inferred|predicted|provisional|rejected)$/.test(epistemicStatus)) return 0;
  const relationType = linkRelationType(link);
  const confidence = linkConfidence(link);
  const relationMultiplier = HIGH_SEMANTIC_WEIGHT_RELATIONS.has(relationType)
    ? 1.25
    : LOW_SEMANTIC_WEIGHT_RELATIONS.has(relationType)
      ? 0.68
      : relationType === 'linked_to'
        ? 0.82
        : 1;
  return confidence * relationMultiplier;
}
