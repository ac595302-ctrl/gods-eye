import type {WorldMemoryNode,WorldMemoryEdge} from '../../../types/worldMemory';
import type {Entity} from '../../../store/useEntityStore';
import {MEMORY_RECORD_TYPES,memoryRecordType} from '../../../shared/memoryRecordPresentation';
import {isRenderableWorldMemoryNode,sanitizeWorldMemoryLabel} from '../../unified-memory/runtime/worldMemoryEngine';
import {recordedScore} from './connectionSupport';
import {decodeHtmlText} from '../../../shared/htmlText';

/** The stored label stays as received (identity); the map shows it decoded, without encoded CDATA wrappers. */
const readableNodeLabel = (value: unknown) => typeof value === 'string' ? decodeHtmlText(value) : value;
import type {NeuralGraphLink} from '../ui/neuralGraphTypes';

/** Canonical records -> renderer projection only. No admission, alias writes,
 * topic inference, story clustering or duplicate connection formation here. */
function mapWorldMemoryKindToEntityType(kind: WorldMemoryNode['kind']): Entity['type'] {
  switch (kind) {
    case 'source':
    case 'chunk':
    case 'dataset':
      return 'document';
    case 'event':
      return 'event';
    case 'location':
      return 'location';
    case 'evidence':
      return 'document';
    case 'claim':
    case 'hypothesis':
    case 'contradiction':
    case 'agent':
    case 'task':
    case 'investigation_run':
      return 'concept';
    case 'app':
    case 'project':
      return 'organization';
    case 'scope':
    case 'tag':
    case 'domain':
    case 'strategy':
    case 'claim_type':
    case 'framework':
    case 'identifier':
      return 'concept';
    case 'entity':
    default:
      return 'concept';
  }
}

function worldMemoryRelationLabel(relation: WorldMemoryEdge['relation']) {
  return relation.replace(/_/g, ' ');
}

function fallbackWorldMemoryNodeLabel(node: WorldMemoryNode) {
  const suffix = String(node.nodeKey || node.id || '').split(':').pop()?.slice(0, 10) || 'record';
  return `${node.kind.replace(/_/g, ' ')} · ${suffix}`;
}

function formatWorldMemoryNodeLabels(node: WorldMemoryNode) {
  const max = node.kind === 'source' ? 92 : node.kind === 'chunk' ? 54 : 68;
  const decoded = readableNodeLabel(node.label);
  // A title longer than the caption bound stays whole (captions wrap); only a chunk excerpt keeps the strict bound.
  const caption = sanitizeWorldMemoryLabel(decoded, max, { wholeHeadline: node.kind !== 'chunk' });
  // A caption accepted verbatim within both bounds has already passed
  // the same checks. Changed text or a whole-headline exception still
  // needs the independent, stricter full-label pass.
  const fullLabel = caption && caption === decoded && caption.length <= max
    ? caption : sanitizeWorldMemoryLabel(decoded, 240);
  return { displayLabel: caption || fallbackWorldMemoryNodeLabel(node), fullLabel };
}

/** Marks a node the request matched (a seed). Context kinds such as documents are hidden when analytical nodes exist,
 * but a matched record is the answer to the request and is always drawn. */
export function markGraphSeed(node: WorldMemoryNode): WorldMemoryNode {
  return { ...node, metadata: { ...node.metadata, graphSeed: true } };
}

function formatCanonicalRecord(node: WorldMemoryNode, sourceCount: number) {
  const kind = node.kind;
  const recordType = memoryRecordType(node);
  const { displayLabel, fullLabel } = formatWorldMemoryNodeLabels(node);
  const canonicalDescription = sanitizeWorldMemoryLabel(
    node.metadata?.summary || node.metadata?.description || node.metadata?.reason,
    900,
  );
  const entity: Entity = {
    id: node.nodeKey,
    name: displayLabel,
    type: ['topic','concept','subject','tag'].includes(String(node.metadata?.objectType))?'concept':['market_instrument','market_symbol'].includes(String(node.metadata?.objectType)) ? 'instrument' : node.metadata?.objectType === 'research_analysis' ? 'analysis' : kind === 'entity' && /^(person|organization|location|event|concept|document|other)$/.test(String(node.metadata?.objectType))
      ? node.metadata!.objectType as Entity['type'] : mapWorldMemoryKindToEntityType(kind),
    aliases: Array.isArray(node.metadata?.aliases) ? node.metadata.aliases.map(String) : [],
    description: [
      canonicalDescription ? canonicalDescription.replace(/([^.!?…])$/, '$1.') : `Unified Memory ${kind} node.`,
      sourceCount?`Seen in ${sourceCount} source${sourceCount === 1 ? '' : 's'}.`:'',
      fullLabel && fullLabel !== displayLabel ? `Canonical label: ${fullLabel}.` : '',
      node.metadata?.sourceKind ? `Source kind: ${String(node.metadata.sourceKind)}.` : '',
    ].filter(Boolean).join(' '),
    source: 'unified-world-memory',
    metadata: {
      ...node.metadata,
      worldMemoryRawLabel: node.label,
      worldMemoryDisplayLabel: displayLabel,
      worldMemoryNodeId: node.id,
      worldMemoryNodeKey: node.nodeKey,
      worldMemoryKind: kind,
      worldMemoryRecordType: recordType,
      worldMemorySourceId: node.sourceId,
      sourceCount,
    },
    createdAt: 0,
    updatedAt: 0,
  };
  return {
    id: node.nodeKey,
    name: displayLabel,
    val: Math.max(0.9, Math.min(5.5, 1 + node.weight * 2.2 + Math.log1p(sourceCount) * 0.8)),
    type: entity.type,
    color: MEMORY_RECORD_TYPES[recordType].color,
    entity,
    worldMemoryKind: kind,
    worldMemorySourceCount: sourceCount,
  };
}

/** Canonical pages replace records when they change. Cache only for the lifetime
 * of each immutable input record in the current workspace. Never reuse an entry
 * by ID after a refresh, revision or access change. Canvas coordinates and force
 * properties are kept off these templates. */
export function createProjectionCache() {
  return {
    analytical: new WeakMap<WorldMemoryNode, boolean>(),
    all: new WeakMap<WorldMemoryNode, boolean>(),
    templates: new WeakMap<WorldMemoryNode, ReturnType<typeof formatCanonicalRecord>>(),
  };
}

type ProjectionCache = ReturnType<typeof createProjectionCache>;

function keepNode(cache: ProjectionCache, node: WorldMemoryNode, includeInfrastructure: boolean) {
  const available = includeInfrastructure ? cache.all : cache.analytical;
  const prior = available.get(node);
  if (prior !== undefined) return prior;
  const result = isRenderableWorldMemoryNode(node, { includeInfrastructure });
  available.set(node, result);
  return result;
}

const hasSource = (item: WorldMemoryNode) => item.sourceId && item.sourceId !== 'canonical-unified-memory';

function templateFor(cache: ProjectionCache, node: WorldMemoryNode, observed = hasSource(node) ? 1 : 0) {
  const sourceCount = Math.max(observed, Number(node.metadata?.sourceCount) || 0);
  let template = cache.templates.get(node);
  if (!template || template.worldMemorySourceCount !== sourceCount) {
    template = formatCanonicalRecord(node, sourceCount);
    cache.templates.set(node, template);
  }
  return template;
}

/** Spread label checks and formatting over arriving Load all pages. Nothing
 * is published here. Only the full projection can decide fallback visibility,
 * the strongest observation and the merged count for shared record keys. */
export function prepareGraphPage(nodes: readonly WorldMemoryNode[], cache: ProjectionCache) {
  for (const node of nodes) {
    if (!cache.templates.has(node) && keepNode(cache, node, node.metadata?.graphSeed === true)) templateFor(cache, node);
  }
}

export function projectWorldMemoryNodes(graphNodes: WorldMemoryNode[], cache = createProjectionCache()) {
  const analytical = graphNodes.filter(node => keepNode(cache, node, node.metadata?.graphSeed === true));
  // An older runtime can return only infrastructure records.
  const visible = analytical.length ? analytical : graphNodes.filter(node => keepNode(cache, node, true));
  const strongest = new Map<string, WorldMemoryNode>();
  const additionalSources = new Map<string, Set<string>>();
  for (const node of visible) {
    const key = node.nodeKey;
    const current = strongest.get(key);
    if (current) {
      // Only allocate a set when multiple observations actually share a key.
      let set = additionalSources.get(key);
      if (!set) {
        set = new Set<string>();
        if (hasSource(current)) set.add(current.sourceId);
        additionalSources.set(key, set);
      }
      if (hasSource(node)) set.add(node.sourceId);
    }
    if (!current || node.weight > current.weight) strongest.set(key, node);
  }
  return Array.from(strongest.values(), node => ({
    ...templateFor(cache, node, additionalSources.get(node.nodeKey)?.size),
  }));
}

export function projectWorldMemoryGraph(graph: { nodes: WorldMemoryNode[]; edges: WorldMemoryEdge[] }, nodes = projectWorldMemoryNodes(graph.nodes)) {
  const nodeIds = new Set(nodes.map((node) => node.id));
  const relationIds = new Set<string>();
  const links: NeuralGraphLink[] = [];
  graph.edges
    .filter((edge) => nodeIds.has(edge.sourceNodeKey) && nodeIds.has(edge.targetNodeKey))
    .sort((a, b) => b.weight - a.weight)
    .forEach((edge) => {
      // Parallel canonical assertions may have distinct evidence and status.
      // Deduplicate identity only, never source/type/target appearance.
      if (relationIds.has(edge.id)) return;
      relationIds.add(edge.id);
      const label = sanitizeWorldMemoryLabel(edge.metadata?.label, 120) || worldMemoryRelationLabel(edge.relation);
      const reason = String(edge.metadata?.reason || edge.metadata?.description || edge.metadata?.label || `Unified Memory relation: ${label}.`);
      const canonicalEvidence = Array.isArray(edge.metadata?.evidence) ? edge.metadata.evidence.map((item) => {
        if (typeof item === 'string') return item;
        if (item && typeof item === 'object') return String(item.text || item.quote || item.snippet || JSON.stringify(item));
        return String(item ?? '');
      }).filter(Boolean) : typeof edge.metadata?.evidence === 'string' ? [edge.metadata.evidence] : [];
      const confidence = edge.metadata?.confidenceOrigin === 'supplied' ? recordedScore(edge.metadata?.confidence) : undefined;
      const drawingWeight = recordedScore(edge.weight) ?? 0.5;
      links.push({
        source: edge.sourceNodeKey,
        target: edge.targetNodeKey,
        label,
        strength: drawingWeight,
        connection: {
          id: edge.id,
          source: edge.sourceNodeKey,
          target: edge.targetNodeKey,
          label,
          createdAt: 0,
          evidence: [
            reason,
            ...canonicalEvidence,
            edge.metadata?.sourceTitle ? `Source: ${String(edge.metadata.sourceTitle)}.` : '',
            edge.metadata?.status ? `Status: ${String(edge.metadata.status)}.` : '',
            edge.metadata?.epistemicStatus ? `Epistemic status: ${String(edge.metadata.epistemicStatus)}.` : '',
          ].filter(Boolean).join(' '),
          confidence,
          direction: edge.metadata?.direction==='symmetric'?'symmetric':'directed',
          evidenceCount: canonicalEvidence.length,
          status: edge.metadata?.status === 'verified'
            ? 'verified'
            : edge.metadata?.status === 'rejected'
              ? 'rejected'
              : 'draft',
          relationType: edge.relation,
          metadata: {
            ...edge.metadata,
            relationType: edge.relation,
          },
        },
        isInferred: false,
        isVisualAffinity: edge.relation === 'co_occurs_with'
          || String(edge.relation) === 'visual_affinity'
          || edge.metadata?.epistemicStatus === 'inferred'
          || edge.metadata?.factual === false,
      });
    });

  return { nodes, links };
}
