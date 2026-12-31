import {searchWords} from '../../../utils/wordSearch';
import { prepareFuzzyText, prepareFuzzyQuery, preparedFuzzyTextScore } from '../../../utils/fuzzyTextSearch';

export type NeuralSearchRecord = { id: string; name: string; description: string; source: string; tags: string; values: unknown[] };
// The raw alias/value tree is only an indexing input. Keep the ranking fields
// and prepared matcher, not a second copy of that tree in the worker index.
export type NeuralSearchIndex = Array<Omit<NeuralSearchRecord, 'values'> & { prepared: ReturnType<typeof prepareFuzzyText> }>;
export type NeuralSearchResult = { ids: string[]; suggestions: string[] };

export function neuralSearchRecord(node: any): NeuralSearchRecord {
  const entity = node.entity || {};
  const metadata = entity.metadata || {};
  const tags = Array.isArray(metadata.tags) ? metadata.tags.join(' ') : '';
  return {
    id: String(node.id), name: String(node.name || ''), description: String(entity.description || ''), source: String(entity.source || ''), tags,
    values: [node.name, entity.description, entity.source, metadata.jurisdiction, metadata.location, tags, entity.aliases || metadata.aliases || []],
  };
}

/** Chunking lets superseded worker generations cancel even during 100k searches. */
export async function buildNeuralSearchIndex(records: NeuralSearchRecord[], cancelled = () => false): Promise<NeuralSearchIndex> {
  const result: NeuralSearchIndex = [];
  for (let i = 0; i < records.length; i += 1) {
    if (i % 500 === 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      if (cancelled()) return [];
    }
    const { values, ...ranking } = records[i];
    result.push({ ...ranking, prepared: prepareFuzzyText(values) });
  }
  return result;
}

export async function searchNeuralIndex(index: NeuralSearchIndex, query: string, cancelled = () => false): Promise<NeuralSearchResult> {
  const ids: string[] = [];
  const best: Array<{ id: string; name: string; score: number }> = [];
  const similarities = new Map<string, number>();
  const preparedQuery = prepareFuzzyQuery(query);
  const needle = query.toLowerCase().trim();
  const shortRules=needle.length<=4?searchWords(preparedQuery.text).map(word=>new RegExp('(?:^|[^\\p{L}\\p{N}])'+word+(word.length<=2?'(?=$|[^\\p{L}\\p{N}])':''),'u')):undefined;
  if (!needle) return { ids: index.map((record) => record.id), suggestions: [] };
  let started = performance.now();
  for (const record of index) {
    if (performance.now() - started > 6) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      if (cancelled()) return { ids: [], suggestions: [] };
      started = performance.now();
    }
    const fuzzy = preparedFuzzyTextScore(query, record.prepared, similarities, preparedQuery);
    if (fuzzy <= 0 || (shortRules?.some(rule=>!rule.test(record.prepared.text)))) continue;
    ids.push(record.id);
    const name = record.name.toLowerCase();
    const exact = name === needle ? 3000 : name.includes(needle) ? 2000 : record.description.toLowerCase().includes(needle) ? 600
      : record.source.toLowerCase().includes(needle) ? 250 : record.tags.toLowerCase().includes(needle) ? 150 : 0;
    best.push({ id: record.id, name: record.name, score: exact + fuzzy });
    best.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
    if (best.length > 7) best.pop();
  }
  return { ids, suggestions: best.map((record) => record.id) };
}

export function neuralSearchWindow<Node extends { id: string }, Link extends { source: any; target: any }>(
  graph: { nodes: Node[]; links: Link[] }, ids: string[], limit: number,
) {
  const direct = new Set(ids);
  const expanded = new Set(direct);
  const endpoint = (value: any) => typeof value === 'string' ? value : String(value?.id || '');
  for (const link of graph.links) {
    const source = endpoint(link.source), target = endpoint(link.target);
    if (!direct.has(source) && !direct.has(target)) continue;
    expanded.add(source); expanded.add(target);
  }
  // Never evict the searched record in favor of its earlier neighbors.
  // Preserve the complete match/incident index; the render window alone is
  // bounded. All edges between displayed endpoints survive (no 700-edge cap).
  const nodes = graph.nodes.filter(node=>direct.has(node.id)).slice(0,limit);
  if (nodes.length<limit) for (const node of graph.nodes) {
    if (expanded.has(node.id)&&!direct.has(node.id)) nodes.push(node);
    if(nodes.length>=limit)break;
  }
  const visible = new Set(nodes.map((node) => node.id));
  return { nodes, links: graph.links.filter((link) => visible.has(endpoint(link.source)) && visible.has(endpoint(link.target))) };
}
