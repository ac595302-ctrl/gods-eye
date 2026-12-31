import type { WorldMemoryEdge, WorldMemoryGraphPageV2, WorldMemoryNode } from '../../../types/worldMemory';
import { MEMORY_RECORD_TYPES, type MemoryRecordType } from '../../../shared/memoryRecordPresentation';
import { projectWorldMemoryGraph } from '../runtime/canonicalGraphProjection';

/** Command Center's Neural Map widget (F-459, 15 Dec 2026). It used to draw the client entity catalog
 * (useEntityStore.entities), which nothing in the app fills any more: that list is not persisted and its Unified Memory
 * read runs only for a legacy migration. So the widget was empty on every profile, even when the Neural Map drew a graph.
 * It now reads the page the Neural Map's own Load reads (/api/world-memory/graph-v2, investigative policy, no query or
 * scope), with a smaller limit, and projects it with the Neural Map's own projection. No node or link is added. */
export const GRAPH_WIDGET_PAGE_LIMIT = 24;
/** Records drawn at once: the chosen record, its recorded neighbours, then other loaded records. */
export const GRAPH_WIDGET_SHOWN = { summary: 6, detail: 9 } as const;

export interface GraphWidgetNode {
  /** The projection's node id (the graph node key). */
  id: string;
  /** The canonical Unified Memory object id, for opening this record in the Neural Map. */
  objectId: string;
  name: string;
  recordType: MemoryRecordType;
  typeLabel: string;
  color: string;
  /** Recorded links of this record on the loaded page. */
  links: number;
}
export interface GraphWidgetLink { id: string; source: string; target: string; label: string; inferred: boolean }
export interface GraphWidgetPage {
  nodes: GraphWidgetNode[];
  links: GraphWidgetLink[];
  /** Records Unified Memory returned for the page (before the projection leaves out unreadable labels). */
  returnedRecords: number;
  hasMore: boolean;
}

const recordTypeOf = (value: unknown): MemoryRecordType => typeof value === 'string' && value in MEMORY_RECORD_TYPES ? value as MemoryRecordType : 'other';

/** The loaded page as the Neural Map projects it: seed and context records up to the limit, links whose two ends are
 * both loaded, then the shared canonical projection (canonicalGraphProjection.ts). */
export function graphWidgetPage(page: Pick<WorldMemoryGraphPageV2, 'seedNodes' | 'contextNodes' | 'edges' | 'incidentEdges' | 'counts'>, limit = GRAPH_WIDGET_PAGE_LIMIT): GraphWidgetPage {
  const nodes: WorldMemoryNode[] = [...(page.seedNodes || []), ...(page.contextNodes || [])].slice(0, limit);
  const keys = new Set(nodes.map((node) => node.nodeKey));
  const edges: WorldMemoryEdge[] = [...(page.edges || []), ...(page.incidentEdges || [])]
    .filter((edge) => keys.has(edge.sourceNodeKey) && keys.has(edge.targetNodeKey));
  const projected = projectWorldMemoryGraph({ nodes, edges });
  const links: GraphWidgetLink[] = projected.links.map((link) => ({
    id: link.connection.id, source: String(link.source), target: String(link.target), label: link.label || 'Recorded link', inferred: Boolean(link.isVisualAffinity),
  }));
  const degree = new Map<string, number>();
  for (const link of links) {
    degree.set(link.source, (degree.get(link.source) || 0) + 1);
    if (link.target !== link.source) degree.set(link.target, (degree.get(link.target) || 0) + 1);
  }
  return {
    nodes: projected.nodes.map((node) => {
      const recordType = recordTypeOf(node.entity.metadata?.worldMemoryRecordType);
      return {
        id: node.id, objectId: String(node.entity.metadata?.canonicalObjectId || node.entity.metadata?.worldMemoryNodeId || node.id),
        name: node.name, recordType, typeLabel: MEMORY_RECORD_TYPES[recordType].label, color: node.color, links: degree.get(node.id) || 0,
      };
    }),
    links,
    returnedRecords: nodes.length,
    hasMore: Boolean(page.counts?.hasMore),
  };
}

/** What the widget draws: the chosen record (or, at first, the loaded record with the most recorded links), its
 * neighbours by those links, then other loaded records in page order, up to the bound. Only links between drawn records
 * are drawn; parallel links between one pair are drawn once. */
export function graphWidgetView(page: GraphWidgetPage, focusId: string | undefined, variant: 'summary' | 'detail') {
  const bound = GRAPH_WIDGET_SHOWN[variant];
  const byId = new Map(page.nodes.map((node) => [node.id, node]));
  const center = (focusId && byId.get(focusId)) || page.nodes.reduce<GraphWidgetNode | undefined>((best, node) => !best || node.links > best.links ? node : best, undefined);
  if (!center) return { center: undefined, nodes: [] as GraphWidgetNode[], links: [] as GraphWidgetLink[] };
  const shown = new Set([center.id]);
  for (const link of page.links) {
    if (shown.size >= bound) break;
    if (link.source === center.id) shown.add(link.target);
    else if (link.target === center.id) shown.add(link.source);
  }
  for (const node of page.nodes) { if (shown.size >= bound) break; shown.add(node.id); }
  const nodes = [center, ...page.nodes.filter((node) => node.id !== center.id && shown.has(node.id))];
  const pairs = new Set<string>();
  const links = page.links.filter((link) => {
    if (link.source === link.target || !shown.has(link.source) || !shown.has(link.target)) return false;
    const pair = [link.source, link.target].sort().join('\u0000');
    if (pairs.has(pair)) return false;
    pairs.add(pair);
    return true;
  });
  return { center, nodes, links };
}

/** Why there is nothing to draw, in one short sentence. */
export function graphWidgetEmptyReason(page: GraphWidgetPage): string {
  return page.returnedRecords > 0
    ? `Unified Memory returned ${page.returnedRecords} record${page.returnedRecords === 1 ? '' : 's'}, but none has a readable name to draw.`
    : 'Unified Memory has no records to map yet.';
}
