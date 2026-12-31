export type IntelligenceObjectType =
  | 'article'
  | 'event'
  | 'entity'
  | 'location'
  | 'source'
  | 'media'
  | 'market-asset'
  | 'sports-game'
  | 'email'
  | 'dossier'
  | 'file'
  | 'automation'
  | 'map-layer'
  | 'hypothesis'
  | 'task';

export type IntelligenceLinkType =
  | 'mentions'
  | 'located_at'
  | 'derived_from'
  | 'same_as'
  | 'covers'
  | 'belongs_to'
  | 'routes_to'
  | 'triggers'
  | 'triggered_by'
  | 'escalated_to'
  | 'delivered_to'
  | 'supports_alert'
  | 'requires_review'
  | 'scenario_for'
  | 'supports'
  | 'contradicts'
  | 'observed_in'
  | 'owned_by'
  | 'about'
  | 'near_duplicate_of';

export type EvidenceReliability =
  | 'direct'
  | 'official'
  | 'wire'
  | 'specialist'
  | 'secondary'
  | 'user-provided'
  | 'ai-generated'
  | 'unknown';

export type ActionRunStatus = 'queued' | 'running' | 'completed' | 'partial' | 'failed' | 'cancelled';

export interface IntelligenceProvenance {
  sourceApp: string;
  sourceType: string;
  sourceId?: string;
  sourceUrl?: string;
  provider?: string;
  capturedAt: number;
  confidence?: number;
  method?: string;
}

export interface IntelligenceObject {
  id: string;
  type: IntelligenceObjectType;
  label: string;
  summary?: string;
  aliases?: string[];
  tags?: string[];
  confidence: number;
  appIds: string[];
  sourceIds: string[];
  evidenceIds: string[];
  createdAt: number;
  updatedAt: number;
  provenance: IntelligenceProvenance[];
  data?: Record<string, unknown>;
}

export interface IntelligenceLink {
  id: string;
  type: IntelligenceLinkType;
  sourceObjectId: string;
  targetObjectId: string;
  confidence: number;
  evidenceIds: string[];
  createdAt: number;
  updatedAt: number;
  provenance: IntelligenceProvenance[];
  data?: Record<string, unknown>;
}

export interface EvidenceArtifact {
  id: string;
  title: string;
  sourceApp: string;
  sourceType: string;
  sourceUrl?: string;
  capturedAt: number;
  contentHash: string;
  summary?: string;
  rawExcerpt?: string;
  mediaRefs?: string[];
  reliability: EvidenceReliability;
  objectIds: string[];
  data?: Record<string, unknown>;
}

export interface ActionRun {
  id: string;
  type: string;
  sourceApp: string;
  targetApp?: string;
  status: ActionRunStatus;
  startedAt: number;
  finishedAt?: number;
  inputObjectIds: string[];
  outputObjectIds: string[];
  inputEvidenceIds: string[];
  outputEvidenceIds: string[];
  logs: Array<{ timestamp: number; level: 'info' | 'success' | 'warning' | 'error'; message: string; detail?: unknown }>;
  error?: string;
  data?: Record<string, unknown>;
}

export interface IntelligenceGraphSnapshot {
  objects: Record<string, IntelligenceObject>;
  links: Record<string, IntelligenceLink>;
  evidence: Record<string, EvidenceArtifact>;
  actions: Record<string, ActionRun>;
}

export interface IntelligencePacket {
  id: string;
  kind: string;
  sourceApp: string;
  title: string;
  timestamp: number;
  objects: IntelligenceObject[];
  links: IntelligenceLink[];
  evidence: EvidenceArtifact[];
  actions?: ActionRun[];
  provenance: IntelligenceProvenance[];
  diagnostics?: Record<string, unknown>;
}
/** Graph snapshots older than this are treated as stale for cross-app reads. */
export const INTELLIGENCE_GRAPH_STALE_AFTER_MS = 90_000;

export function stableHash(input: unknown, prefix = 'ig') {
  const text = typeof input === 'string' ? input : JSON.stringify(input ?? '');
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `${prefix}-${(hash >>> 0).toString(36)}`;
}

export function canonicalUrl(value?: string) {
  if (!value) return '';
  try {
    const url = new URL(value);
    url.hash = '';
    const trackingPrefixes = ['utm_', 'fbclid', 'gclid', 'mc_cid', 'mc_eid'];
    [...url.searchParams.keys()].forEach((key) => {
      if (trackingPrefixes.some((prefix) => key === prefix || key.startsWith(prefix))) {
        url.searchParams.delete(key);
      }
    });
    if (url.pathname.length > 1) {
      url.pathname = url.pathname.replace(/\/+$/, '');
    }
    return url.toString();
  } catch {
    return value.trim();
  }
}

export function compactText(value: unknown, maxLength = 1200) {
  let raw = '';
  if (value == null) raw = '';
  else if (typeof value === 'string') raw = value;
  else if (typeof value === 'number' || typeof value === 'boolean') raw = String(value);
  else {
    try {
      raw = JSON.stringify(value);
    } catch {
      raw = String(value);
    }
  }
  const text = raw.replace(/\s+/g, ' ').trim();
  return text.length > maxLength ? `${text.slice(0, maxLength)}...[truncated]` : text;
}

export function mergeUnique<T>(left: T[] = [], right: T[] = []) {
  return Array.from(new Set([...left, ...right].filter((item) => item !== undefined && item !== null)));
}

function mergeProvenance(left: IntelligenceProvenance[] = [], right: IntelligenceProvenance[] = []) {
  const keyed = new Map<string, IntelligenceProvenance>();
  [...left, ...right].forEach((item) => {
    const key = `${item.sourceApp}:${item.sourceType}:${item.sourceId || ''}:${item.sourceUrl || ''}:${item.method || ''}`;
    keyed.set(key, item);
  });
  return [...keyed.values()].sort((a, b) => b.capturedAt - a.capturedAt).slice(0, 12);
}

export function mergeObject(existing: IntelligenceObject | undefined, incoming: IntelligenceObject): IntelligenceObject {
  if (!existing) return incoming;
  return {
    ...existing,
    ...incoming,
    label: incoming.label || existing.label,
    summary: incoming.summary || existing.summary,
    confidence:
      (incoming.updatedAt || 0) >= (existing.updatedAt || 0)
        ? Math.max(existing.confidence, incoming.confidence)
        : existing.confidence,
    aliases: mergeUnique(existing.aliases, incoming.aliases).slice(0, 20),
    tags: mergeUnique(existing.tags, incoming.tags).slice(0, 24),
    appIds: mergeUnique(existing.appIds, incoming.appIds),
    sourceIds: mergeUnique(existing.sourceIds, incoming.sourceIds).slice(0, 32),
    evidenceIds: mergeUnique(existing.evidenceIds, incoming.evidenceIds).slice(0, 64),
    createdAt: Math.min(existing.createdAt, incoming.createdAt),
    updatedAt: Math.max(existing.updatedAt, incoming.updatedAt),
    provenance: mergeProvenance(existing.provenance, incoming.provenance),
    data: { ...(existing.data || {}), ...(incoming.data || {}) },
  };
}

export function mergeLink(existing: IntelligenceLink | undefined, incoming: IntelligenceLink): IntelligenceLink {
  if (!existing) return incoming;
  return {
    ...existing,
    ...incoming,
    confidence:
      (incoming.updatedAt || 0) >= (existing.updatedAt || 0)
        ? Math.max(existing.confidence, incoming.confidence)
        : existing.confidence,
    evidenceIds: mergeUnique(existing.evidenceIds, incoming.evidenceIds).slice(0, 64),
    createdAt: Math.min(existing.createdAt, incoming.createdAt),
    updatedAt: Math.max(existing.updatedAt, incoming.updatedAt),
    provenance: mergeProvenance(existing.provenance, incoming.provenance),
    data: { ...(existing.data || {}), ...(incoming.data || {}) },
  };
}

export function createObject(input: {
  id?: string;
  type: IntelligenceObjectType;
  label: string;
  summary?: string;
  aliases?: string[];
  tags?: string[];
  confidence?: number;
  appIds?: string[];
  sourceIds?: string[];
  evidenceIds?: string[];
  provenance: IntelligenceProvenance[];
  data?: Record<string, unknown>;
}): IntelligenceObject {
  const now = Date.now();
  return {
    id: input.id || stableHash(`${input.type}:${input.label}:${input.sourceIds?.join('|') || ''}`, 'obj'),
    type: input.type,
    label: input.label,
    summary: input.summary,
    aliases: input.aliases || [],
    tags: input.tags || [],
    confidence: input.confidence ?? 0.75,
    appIds: input.appIds || [],
    sourceIds: input.sourceIds || [],
    evidenceIds: input.evidenceIds || [],
    createdAt: now,
    updatedAt: now,
    provenance: input.provenance,
    data: input.data,
  };
}

export function createEvidence(input: {
  id?: string;
  title: string;
  sourceApp: string;
  sourceType: string;
  sourceUrl?: string;
  capturedAt?: number;
  summary?: string;
  rawExcerpt?: string;
  mediaRefs?: string[];
  reliability?: EvidenceReliability;
  objectIds?: string[];
  data?: Record<string, unknown>;
}): EvidenceArtifact {
  const capturedAt = input.capturedAt || Date.now();
  const contentHash = stableHash(`${input.title}|${input.sourceUrl || ''}|${input.summary || ''}|${input.rawExcerpt || ''}`, 'evhash');
  return {
    id: input.id || stableHash(`${input.sourceApp}:${input.sourceType}:${input.sourceUrl || input.title}:${contentHash}`, 'evidence'),
    title: input.title,
    sourceApp: input.sourceApp,
    sourceType: input.sourceType,
    sourceUrl: input.sourceUrl,
    capturedAt,
    contentHash,
    summary: input.summary,
    rawExcerpt: input.rawExcerpt,
    mediaRefs: input.mediaRefs,
    reliability: input.reliability || 'unknown',
    objectIds: input.objectIds || [],
    data: input.data,
  };
}

export function createLink(input: {
  id?: string;
  type: IntelligenceLinkType;
  sourceObjectId: string;
  targetObjectId: string;
  confidence?: number;
  evidenceIds?: string[];
  provenance: IntelligenceProvenance[];
  data?: Record<string, unknown>;
}): IntelligenceLink {
  const now = Date.now();
  return {
    id: input.id || stableHash(`${input.type}:${input.sourceObjectId}:${input.targetObjectId}`, 'link'),
    type: input.type,
    sourceObjectId: input.sourceObjectId,
    targetObjectId: input.targetObjectId,
    confidence: input.confidence ?? 0.72,
    evidenceIds: input.evidenceIds || [],
    createdAt: now,
    updatedAt: now,
    provenance: input.provenance,
    data: input.data,
  };
}
