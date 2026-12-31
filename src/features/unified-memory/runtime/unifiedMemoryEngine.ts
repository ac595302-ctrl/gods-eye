import type { AgentMemory } from '../../../types/intelRuntime';
import { stableHash } from '../../../utils/stableHash';

/** Client embeddings use lexical_hash_fallback until /api/ai/embed is wired for hybrid memory. */
export type MemoryEmbeddingMethod = 'lexical_hash_fallback' | 'external_embedding';

export interface MemoryEmbedding {
  method: MemoryEmbeddingMethod;
  dimensions: number;
  values: number[];
}

export interface MemoryGraphNode {
  id: string;
  label: string;
  kind: 'memory' | 'entity' | 'tag' | 'domain' | 'claim_type' | 'source_run';
  weight: number;
}

export interface MemoryGraphEdge {
  source: string;
  target: string;
  relation: 'mentions' | 'tagged_with' | 'scoped_to' | 'claim_type' | 'originated_from' | 'co_occurs_with';
  weight: number;
}

export interface HybridMemoryRecord {
  memory: AgentMemory;
  embedding: MemoryEmbedding;
  nodes: MemoryGraphNode[];
  edges: MemoryGraphEdge[];
  tokens: string[];
  contentHash?: string;
}

export interface RankedMemoryResult {
  memory: AgentMemory;
  score: number;
  vectorScore: number;
  lexicalScore: number;
  graphScore: number;
  operationalScore: number;
  matchedNodes: string[];
}

import { WORLD_MEMORY_EMBEDDING_DIMENSIONS } from './worldMemoryEngine';

const DEFAULT_DIMENSIONS = WORLD_MEMORY_EMBEDDING_DIMENSIONS;

const SYNONYMS: Record<string, string[]> = {
  car: ['automobile', 'vehicle'],
  automobile: ['car', 'vehicle'],
  vendor: ['supplier', 'provider'],
  supplier: ['vendor', 'provider'],
  breach: ['incident', 'compromise'],
  incident: ['breach', 'event'],
  face: ['facial', 'biometric'],
  facial: ['face', 'biometric'],
  biometric: ['face', 'facial'],
  company: ['corporation', 'business', 'organization'],
  corporation: ['company', 'business', 'organization'],
  stock: ['ticker', 'equity'],
  ticker: ['stock', 'equity'],
  pentest: ['penetration', 'security', 'authorized'],
  penetration: ['pentest', 'security', 'authorized'],
  exploit: ['replay', 'verification', 'proof'],
  replay: ['exploit', 'verification', 'proof'],
  oracle: ['verification', 'proof', 'replay'],
  verified: ['confirmed', 'validated', 'proved'],
  candidate: ['unverified', 'lead', 'finding'],
  attack: ['mitre', 'technique', 'tactic'],
  mitre: ['attack', 'att&ck', 'technique'],
  cve: ['vulnerability', 'advisory'],
  vulnerability: ['cve', 'advisory', 'finding'],
  cis: ['benchmark', 'control'],
  owasp: ['application', 'security'],
  nist: ['framework', 'control'],
};

const CYBER_FRAMEWORK_PATTERNS: Array<{ label: string; pattern: RegExp }> = [
  { label: 'MITRE ATT&CK', pattern: /\bmitre\b|\batt&ck\b|\battack technique\b/i },
  { label: 'Atomic Red Team', pattern: /\batomic tests?\b|\batomic red team\b/i },
  { label: 'CIS Benchmarks', pattern: /\bcis benchmarks?\b|\bcis controls?\b/i },
  { label: 'OWASP', pattern: /\bowasp\b|\btop 10\b/i },
  { label: 'NIST', pattern: /\bnist\b|\b800-53\b|\bcybersecurity framework\b/i },
  { label: 'CVE', pattern: /\bcve-\d{4}-\d{4,}\b|\bcve\b/i },
  { label: 'Authorized Testing', pattern: /\bauthorized\b|\baup\b|\bresponsible use\b|\bpermission\b/i },
  { label: 'Verification Oracle', pattern: /\boracle\b|\breplay(?:ed|s)?\b|\breproduc(?:e|ible|ed)\b|\bverified finding\b/i },
];

function stableId(prefix: string, value: string) {
  return `${prefix}_${stableHash(value).slice(0, 16)}`;
}

export function tokenizeMemoryText(text: string) {
  const base = text
    .toLowerCase()
    .split(/[^a-z0-9$@._-]+/)
    .map((token) => token.trim())
    .filter((token) => token.length > 2 && token.length < 80);
  const expanded = new Set<string>();
  const maxExpanded = 96;
  for (const token of base) {
    if (expanded.size >= maxExpanded) break;
    expanded.add(token);
    for (const synonym of (Object.hasOwn(SYNONYMS, token) ? SYNONYMS[token] : [])) { // own entries only ("constructor" is a word, not a key)
      if (expanded.size >= maxExpanded) break;
      expanded.add(synonym);
    }
    if (token.endsWith('ies') && token.length > 5 && expanded.size < maxExpanded) expanded.add(`${token.slice(0, -3)}y`);
    if (token.endsWith('s') && token.length > 4 && expanded.size < maxExpanded) expanded.add(token.slice(0, -1));
  }
  return [...expanded];
}

function hashToken(token: string, dimensions: number) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < token.length; index += 1) {
    hash ^= token.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash % dimensions;
}

export function buildMemoryEmbedding(text: string, dimensions = DEFAULT_DIMENSIONS): MemoryEmbedding {
  const values = Array.from({ length: dimensions }, () => 0);
  const tokens = tokenizeMemoryText(text);
  for (const token of tokens) {
    const sign = token.charCodeAt(0) % 2 === 0 ? 1 : -1;
    values[hashToken(token, dimensions)] += sign / Math.sqrt(Math.max(1, tokens.length));
  }
  const norm = Math.sqrt(values.reduce((sum, value) => sum + value * value, 0)) || 1;
  return {
    method: 'lexical_hash_fallback',
    dimensions,
    values: values.map((value) => Number((value / norm).toFixed(6))),
  };
}

export function cosineSimilarity(left: MemoryEmbedding, right: MemoryEmbedding) {
  const dimensions = Math.min(left.values.length, right.values.length);
  let dot = 0;
  for (let index = 0; index < dimensions; index += 1) dot += left.values[index] * right.values[index];
  return Math.max(0, Math.min(1, dot));
}

function extractEntityLabels(text: string) {
  const labels = new Set<string>();
  const tickerMatches: string[] = text.match(/\$[A-Z][A-Z0-9.]{1,9}\b/g) ?? [];
  tickerMatches.forEach((match) => labels.add(match));
  const handleMatches: string[] = text.match(/@[A-Za-z0-9_]{3,32}\b/g) ?? [];
  handleMatches.forEach((match) => labels.add(match));
  const domainMatches: string[] = text.match(/\b[a-z0-9-]+\.(?:com|org|net|gov|edu|io|ai|co)\b/gi) ?? [];
  domainMatches.forEach((match) => labels.add(match.toLowerCase()));
  const phraseMatches: string[] = text.match(/\b[A-Z][a-zA-Z0-9&.-]*(?:\s+[A-Z][a-zA-Z0-9&.-]*){0,4}\b/g) ?? [];
  let phraseCount = 0;
  for (const match of phraseMatches) {
    if (phraseCount >= 24) break;
    const trimmed = match.trim();
    if (trimmed.length <= 3 || /^(The|This|That|When|Where|What|Tags|Sources|Image)$/i.test(trimmed)) continue;
    const key = trimmed.toLowerCase();
    if ([...labels].some((label) => label.toLowerCase() === key)) continue;
    labels.add(trimmed);
    phraseCount += 1;
  }
  return [...labels].slice(0, 32);
}

export function extractCyberFrameworkLabels(text: string) {
  return CYBER_FRAMEWORK_PATTERNS
    .filter((entry) => entry.pattern.test(text))
    .map((entry) => entry.label);
}

export function memoryContentHash(memory: Pick<AgentMemory, 'title' | 'content' | 'tags' | 'domain' | 'claimType'>) {
  return stableHash([
    memory.title,
    memory.content,
    memory.tags.join('\n'),
    memory.domain || '',
    memory.claimType || '',
  ].join('\n'));
}

export function buildHybridMemoryRecord(memory: AgentMemory): HybridMemoryRecord {
  const text = [
    memory.title,
    memory.content,
    memory.tags.join(' '),
    memory.domain || '',
    memory.claimType || '',
  ].join('\n');
  const memoryNodeId = stableId('mem', memory.id);
  const nodes: MemoryGraphNode[] = [{ id: memoryNodeId, label: memory.title, kind: 'memory', weight: 1 }];
  const edges: MemoryGraphEdge[] = [];

  for (const label of extractEntityLabels(text)) {
    const nodeId = stableId('entity', label.toLowerCase());
    nodes.push({ id: nodeId, label, kind: 'entity', weight: 0.9 });
    edges.push({ source: memoryNodeId, target: nodeId, relation: 'mentions', weight: 0.9 });
  }
  const cyberFrameworkTags = extractCyberFrameworkLabels(text);
  for (const tag of [...memory.tags, ...cyberFrameworkTags].slice(0, 24)) {
    const nodeId = stableId('tag', tag.toLowerCase());
    nodes.push({ id: nodeId, label: tag, kind: 'tag', weight: 0.65 });
    edges.push({ source: memoryNodeId, target: nodeId, relation: 'tagged_with', weight: 0.65 });
  }
  if (memory.domain) {
    const nodeId = stableId('domain', memory.domain.toLowerCase());
    nodes.push({ id: nodeId, label: memory.domain, kind: 'domain', weight: 0.75 });
    edges.push({ source: memoryNodeId, target: nodeId, relation: 'scoped_to', weight: 0.75 });
  }
  if (memory.claimType) {
    const nodeId = stableId('claim', memory.claimType.toLowerCase());
    nodes.push({ id: nodeId, label: memory.claimType, kind: 'claim_type', weight: 0.75 });
    edges.push({ source: memoryNodeId, target: nodeId, relation: 'claim_type', weight: 0.75 });
  }
  for (const runId of memory.sourceRunIds.slice(0, 8)) {
    const nodeId = stableId('run', runId);
    nodes.push({ id: nodeId, label: runId, kind: 'source_run', weight: 0.5 });
    edges.push({ source: memoryNodeId, target: nodeId, relation: 'originated_from', weight: 0.5 });
  }

  const entityNodes = nodes.filter((node) => node.kind === 'entity').slice(0, 10);
  let coOccurrencePairs = 0;
  const maxCoOccurrencePairs = 20;
  for (let left = 0; left < entityNodes.length; left += 1) {
    for (let right = left + 1; right < entityNodes.length; right += 1) {
      if (coOccurrencePairs >= maxCoOccurrencePairs) break;
      edges.push({ source: entityNodes[left].id, target: entityNodes[right].id, relation: 'co_occurs_with', weight: 0.35 });
      coOccurrencePairs += 1;
    }
    if (coOccurrencePairs >= maxCoOccurrencePairs) break;
  }

  return {
    memory,
    embedding: buildMemoryEmbedding(text),
    nodes,
    edges,
    tokens: tokenizeMemoryText(text),
    contentHash: memoryContentHash(memory),
  };
}

function parseMemoryExpiresAt(value: string | undefined | null): number | null {
  if (!value || typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  // Date-only values are UTC midnight; timezone-less ISO strings parse as local.
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? `${trimmed}T23:59:59.999Z` : trimmed;
  const parsed = Date.parse(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

export function rankHybridMemoryRecords(input: {
  query: string;
  records: HybridMemoryRecord[];
  excludedIds?: string[];
  limit?: number;
}): RankedMemoryResult[] {
  const excluded = new Set(input.excludedIds || []);
  const queryTokens = new Set(tokenizeMemoryText(input.query));
  const queryEmbedding = buildMemoryEmbedding(input.query);
  const queryEntities = new Set(extractEntityLabels(input.query).map((label) => label.toLowerCase()));

  const scored = input.records
    .filter((record) => !excluded.has(record.memory.id))
    .filter((record) => {
      const expiresAt = parseMemoryExpiresAt(record.memory.expiresAt);
      return expiresAt == null || expiresAt > Date.now();
    })
    .map((record) => {
      const tokenOverlap = record.tokens.filter((token) => queryTokens.has(token)).length;
      const lexicalScore = tokenOverlap / Math.max(1, queryTokens.size);
      const vectorScore = cosineSimilarity(queryEmbedding, record.embedding);
      const matchedNodes = record.nodes
        .filter((node) => queryEntities.has(node.label.toLowerCase()) || queryTokens.has(node.label.toLowerCase()))
        .map((node) => node.label);
      const graphScore = Math.min(1, matchedNodes.length / 3 + record.edges.filter((edge) => edge.weight >= 0.75).length * 0.015);
      const operationalDecay = (() => {
        const updatedAt = Date.parse(record.memory.updatedAt || '');
        if (!Number.isFinite(updatedAt)) return 1;
        const ageDays = Math.max(0, (Date.now() - updatedAt) / 86_400_000);
        return Math.max(0.35, 1 - ageDays / 180);
      })();
      const operationalScore = Math.min(1, (
        record.memory.confidence * 0.55
        + (record.memory.pinned ? 0.2 : 0)
        + Math.min(0.25, record.memory.successCount / Math.max(1, record.memory.useCount + record.memory.failureCount))
      ) * operationalDecay);
      const score = Number((vectorScore * 0.36 + lexicalScore * 0.24 + graphScore * 0.24 + operationalScore * 0.16).toFixed(6));
      return {
        memory: record.memory,
        score,
        vectorScore: Number(vectorScore.toFixed(6)),
        lexicalScore: Number(lexicalScore.toFixed(6)),
        graphScore: Number(graphScore.toFixed(6)),
        operationalScore: Number(operationalScore.toFixed(6)),
        matchedNodes,
      };
    });

  const limit = Math.max(1, Math.min(Number(input.limit || 8), 20));
  let ranked = scored.filter((entry) => entry.score > 0.28);
  if (!ranked.length) ranked = scored.filter((entry) => entry.score > 0.15);
  if (!ranked.length) {
    ranked = [...scored].sort((left, right) => right.operationalScore - left.operationalScore).slice(0, 3);
  }
  return ranked.sort((left, right) => right.score - left.score).slice(0, limit);
}

export function rankHybridAgentMemories(input: {
  query: string;
  memories: AgentMemory[];
  excludedIds?: string[];
  limit?: number;
}): RankedMemoryResult[] {
  return rankHybridMemoryRecords({
    query: input.query,
    records: input.memories.map(buildHybridMemoryRecord),
    excludedIds: input.excludedIds,
    limit: input.limit,
  });
}
