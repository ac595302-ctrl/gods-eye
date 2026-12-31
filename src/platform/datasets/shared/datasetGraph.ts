import { DATASET_LIMITS, type DatasetCell } from './datasetVocabulary';
import { isPlacesRef } from './datasetPlaces';

/**
 * A live dataset on Neural Map (F-407 A4, plan section 12): which columns become nodes, which pairs of them make links,
 * and the numbers each node takes from its latest row. Pure and zod-free, so the server, Analytics and the tests share
 * it. Node identity comes from the column's meaning (a code is normalized as that kind of code); a name column only
 * labels a node. Nothing here reads Memory: the server decides which nodes are already there.
 */
export type GraphColumn = {
  id: string; name: string; type: string; role: string; unit?: string; missingSince?: number;
  place?: { match: string }; entity?: { kind: string; scheme: string };
};
export type GraphMapping = { nodes: Array<{ column: string; label?: string }>; links: Array<{ from: string; to: string; label: string }>; numbers: string[] };

export type GraphNodePlan = {
  ref: string; column: string; value: string; label: string; rows: number;
  /** The node's latest row (by the dataset's time column), or null when it has several rows and no time column. */
  latest: { rowKey: string; time: string | null; numbers: Record<string, number | null> } | null;
};
export type GraphLinkPlan = { ref: string; link: number; from: string; to: string; rows: number; rowKeys: string[] };
export type GraphPlan = {
  nodes: GraphNodePlan[]; links: GraphLinkPlan[]; rows: number;
  /** Rows with no value in a node column, per column. */
  blank: Record<string, number>;
  timeColumn: string | null;
  /** Set when the mapping makes more nodes or linked pairs than one dataset may put on Neural Map. */
  overflow: null | 'nodes' | 'pairs';
};

/** What a graph would put in Memory, from the latest accepted version (POST /api/datasets/:id/graph/preview). */
export type DatasetGraphPreview = {
  datasetId: string; revision: number; rows: number;
  nodes: Array<{ column: string; name: string; meaning: string; total: number; found: number; created: number; kept: number; sameName: number; notCodes: number; blank: number; examples: string[] }>;
  links: Array<{ from: string; to: string; label: string; pairs: number }>;
  numbers: Array<{ column: string; name: string; unit?: string; nodes: number }>;
  latestBy: string | null; unclearLatest: number;
  problem?: string;
};

const present = (columns: readonly GraphColumn[]) => new Map(columns.filter(column => column.missingSince === undefined).map(column => [column.id, column]));

/** Why this mapping cannot be used with these columns, or null when it can. */
export function graphMappingProblem(columns: readonly GraphColumn[], graph: GraphMapping): string | null {
  const live = present(columns);
  const name = (id: string) => live.get(id)?.name ?? columns.find(column => column.id === id)?.name ?? 'That column';
  const nodes = new Set<string>();
  for (const node of graph.nodes) {
    const column = live.get(node.column);
    if (!column) return `“${name(node.column)}” is not in the latest version, so it cannot be a node.`;
    if (column.role !== 'entity' && column.role !== 'place') return `“${column.name}” is not marked as a Thing or a Place. Set its meaning in Columns first.`;
    if (column.role === 'place' && !column.place) return `Say what kind of place “${column.name}” holds (a code or a name) in Columns first.`;
    if (nodes.has(node.column)) return `“${column.name}” is chosen twice.`;
    nodes.add(node.column);
    if (node.label === undefined) continue;
    const label = live.get(node.label);
    if (!label) return `The name column for “${column.name}” is not in the latest version.`;
    if (label.type !== 'text') return `“${label.name}” is not a text column, so it cannot name the nodes.`;
    if (label.id === node.column) return `“${column.name}” cannot name itself; leave its name column empty.`;
  }
  const pairs = new Set<string>();
  for (const link of graph.links) {
    if (!nodes.has(link.from)) return `A link joins two node columns; “${name(link.from)}” is not one.`;
    if (!nodes.has(link.to)) return `A link joins two node columns; “${name(link.to)}” is not one.`;
    if (link.from === link.to) return 'A link joins two different columns.';
    const pair = [link.from, link.to].sort().join('|');
    if (pairs.has(pair)) return `“${name(link.from)}” and “${name(link.to)}” are linked twice.`;
    pairs.add(pair);
  }
  const numbers = new Set<string>();
  for (const id of graph.numbers) {
    const column = live.get(id);
    if (!column) return `“${name(id)}” is not in the latest version.`;
    if (column.type !== 'number') return `“${column.name}” is not a number column.`;
    if (numbers.has(id)) return `“${column.name}” is chosen twice.`;
    numbers.add(id);
  }
  return null;
}

/** The columns a graph reads, so a new version that removes one waits for the operator instead of breaking the graph. */
export function graphColumns(graph: GraphMapping): string[] {
  return [...new Set([...graph.nodes.flatMap(node => [node.column, ...(node.label ? [node.label] : [])]), ...graph.numbers])];
}
/** The dataset's own columns a graph reads (its places list's columns, `p.` refs, are recorded on the list). */
export const graphOwnColumns = (graph: GraphMapping) => graphColumns(graph).filter(ref => !isPlacesRef(ref));
/** Whether the graph reads columns of the dataset's places list. */
export const graphUsesPlaces = (graph: GraphMapping) => graphColumns(graph).some(isPlacesRef);

/** How a cell becomes a node value: a code as that kind of code (upper case, no spaces; an IMO number without its
 * prefix; a CIK with ten digits), a name with its runs of spaces collapsed. An empty cell is no node. */
export function graphNodeValue(column: GraphColumn, cell: DatasetCell | undefined): string | null {
  if (cell === null || cell === undefined) return null;
  const text = String(cell).replace(/\s+/g, ' ').trim();
  if (!text) return null;
  const code = column.role === 'place' ? column.place?.match : column.entity?.scheme;
  if (!code || code === 'name') return text.slice(0, 200);
  const compact = text.replace(/\s+/g, '').toUpperCase().slice(0, 40);
  if (code === 'imo') return compact.replace(/^IMO/, '');
  if (code === 'cik') return /^\d{1,10}$/.test(compact) ? compact.padStart(10, '0') : compact;
  return compact;
}

/** Row keys as the operator reads them ("NLRTM · 2026-12-01"). */
export const graphRowKey = (key: string) => key.replace(/\u001f/g, ' · ');

const timeOrder = (a: string | number, b: string | number) => typeof a === 'number' && typeof b === 'number' ? a - b : String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;

/** Reads the rows of one revision, one at a time, into nodes and links. Bounded by the graph limits. */
export class GraphPlanner {
  private readonly nodes = new Map<string, GraphNodePlan & { at: string | number | null; atKey: string }>();
  private readonly links = new Map<string, GraphLinkPlan>();
  private readonly blank: Record<string, number> = {};
  private readonly columns: Map<string, GraphColumn>;
  private readonly time: GraphColumn | undefined;
  private rows = 0;
  private overflow: GraphPlan['overflow'] = null;

  constructor(columns: readonly GraphColumn[], private readonly graph: GraphMapping) {
    this.columns = present(columns);
    this.time = [...this.columns.values()].find(column => column.role === 'time' && ['date', 'datetime', 'number'].includes(column.type));
    for (const node of graph.nodes) this.blank[node.column] = 0;
  }

  add(row: { key: string; values: Record<string, DatasetCell> }) {
    if (this.overflow) return;
    this.rows++;
    const at = this.time ? row.values[this.time.id] : null;
    const time = typeof at === 'string' || typeof at === 'number' ? at : null;
    const refs = new Map<string, string>();
    for (const mapped of this.graph.nodes) {
      const column = this.columns.get(mapped.column);
      if (!column) continue;
      const value = graphNodeValue(column, row.values[column.id]);
      if (value === null) { this.blank[column.id]++; continue; }
      const ref = `${column.id}:${value}`;
      refs.set(column.id, ref);
      const label = mapped.label ? String(row.values[mapped.label] ?? '').replace(/\s+/g, ' ').trim().slice(0, 200) : '';
      let node = this.nodes.get(ref);
      if (!node) {
        if (this.nodes.size >= DATASET_LIMITS.graphNodes) { this.overflow = 'nodes'; return; }
        node = { ref, column: column.id, value, label: label || value, rows: 0, latest: null, at: null, atKey: '' };
        this.nodes.set(ref, node);
      }
      node.rows++;
      // The latest row wins; equal times are settled by the row key, so the answer never depends on file order.
      const later = node.rows === 1 || (time !== null && (node.at === null || timeOrder(time, node.at) > 0 || (timeOrder(time, node.at) === 0 && row.key > node.atKey)));
      if (later) {
        node.at = time; node.atKey = row.key;
        if (label) node.label = label;
        node.latest = { rowKey: row.key, time: time === null ? null : String(time), numbers: Object.fromEntries(this.graph.numbers.map(id => [id, typeof row.values[id] === 'number' && Number.isFinite(row.values[id]) ? row.values[id] as number : null])) };
      }
    }
    this.graph.links.forEach((link, index) => {
      const from = refs.get(link.from), to = refs.get(link.to);
      if (!from || !to || this.overflow) return;
      const ref = `${index}:${from}>${to}`;
      let found = this.links.get(ref);
      if (!found) {
        if (this.links.size >= DATASET_LIMITS.graphPairs) { this.overflow = 'pairs'; return; }
        found = { ref, link: index, from, to, rows: 0, rowKeys: [] };
        this.links.set(ref, found);
      }
      found.rows++;
      if (found.rowKeys.length < 5) found.rowKeys.push(row.key);
    });
  }

  finish(): GraphPlan {
    // Without a time column, a node seen on several rows has no single latest row: its numbers are not chosen by file order.
    const nodes = [...this.nodes.values()].map(({ at: _at, atKey: _key, ...node }) => !this.time && node.rows > 1 ? { ...node, latest: null } : node);
    return { nodes, links: [...this.links.values()], rows: this.rows, blank: this.blank, timeColumn: this.time?.id ?? null, overflow: this.overflow };
  }
}
