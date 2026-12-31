import { noJson } from '../../../shared/noJson';
import {
  MEMORY_ADAPTER_FEATURES,
  memoryPartPausedReason,
  normalizeMemoryAdapterConfig,
  type MemoryAdapterConfig,
  type MemoryAdapterFeature,
} from '../../../shared/memoryAdapterContracts';
import type { SharedSubject } from '../../../shared/sharedSubjects';
import type { WorldMemoryObject } from '../../../types/worldMemory';
import { setMemoryContributionBlocks, setResearchReadableSources } from './memoryAdapterGate';

/** Browser side of the one Unified Memory adapter: the operator's configuration (cached
 * so the write path can check it synchronously), per-feature counts and related reads. */

export interface MemoryAdapterStatus {
  features: MemoryAdapterFeature[];
  config: MemoryAdapterConfig;
  counts: Record<string, number>;
  /** Live record count per producing source app (for Library filters). */
  sources: Record<string, number>;
  unmappedSources: Record<string, number>;
}
/** An article whose subjects are looked for in other records. */
export interface RelatedArticle { articleId?: string; recordId?: string; url?: string; titles?: string[] }
export interface RelatedMemoryHit {
  object: WorldMemoryObject;
  score: number;
  lanes: Array<'keyword' | 'meaning'>;
  /** What it shares with the article it was asked for. */
  shared?: SharedSubject[];
}
export interface RelatedMemoryResult {
  featureId: string;
  query: string;
  hits: RelatedMemoryHit[];
  lanes: { keyword: string; meaning: string; meaningError?: string };
}
export class MemoryAdapterBlocked extends Error {
  constructor(message: string, readonly featureId: string, readonly direction: 'contribute' | 'receive') { super(message); }
}

export const MEMORY_ADAPTER_CHANGED = 'memory-adapter:changed';
let cachedConfig: MemoryAdapterConfig | null = null;

/** Publish the switched-off sources to the write path's gate. */
function publishBlocks(config: MemoryAdapterConfig, features: readonly MemoryAdapterFeature[]) {
  // Every declared source is listed ('' = saving), so the gate can tell a part's own key from a shorter prefix.
  const blocks = new Map<string, string>();
  for (const feature of features) {
    const setting = config.features[feature.id];
    for (const source of feature.sources) {
      blocks.set(source, setting?.contribute === false ? `Saving to Memory is off for ${feature.label}. Turn it on in Settings › Memory.`
        : setting?.pausedSources?.includes(source) ? memoryPartPausedReason(feature, source) : '');
    }
  }
  setMemoryContributionBlocks(blocks);
  setResearchReadableSources(features.filter((feature) => config.features[feature.id]?.research === true).flatMap((feature) => feature.sources));
}
let inflight: Promise<MemoryAdapterStatus> | null = null;

/** Last configuration the server confirmed; null until the first status read. */
export function currentMemoryAdapterConfig(): MemoryAdapterConfig | null {
  return cachedConfig;
}

async function json<T>(response: Response): Promise<T> {
  const body = await response.json().catch(noJson);
  if (!response.ok) {
    const adapter = (body as { adapter?: { featureId?: string; direction?: 'contribute' | 'receive' } }).adapter;
    const message = (body as { error?: string }).error || `Memory request failed (${response.status}).`;
    if (response.status === 409 && adapter?.featureId) throw new MemoryAdapterBlocked(message, adapter.featureId, adapter.direction || 'receive');
    throw new Error(message);
  }
  return body as T;
}

export function loadMemoryAdapterStatus(signal?: AbortSignal): Promise<MemoryAdapterStatus> {
  if (!signal && inflight) return inflight;
  const request = fetch('/api/memory/adapter', { credentials: 'same-origin', signal })
    .then((response) => json<MemoryAdapterStatus>(response))
    .then((status) => {
      // Validate the response: a Memory control must never take its host down.
      const numbers = (value: unknown) => Object.fromEntries(Object.entries(value && typeof value === 'object' ? value as Record<string, unknown> : {}).filter((entry): entry is [string, number] => typeof entry[1] === 'number' && Number.isFinite(entry[1])));
      cachedConfig = normalizeMemoryAdapterConfig(status?.config);
      const features = Array.isArray(status?.features) && status.features.length ? status.features : [...MEMORY_ADAPTER_FEATURES];
      publishBlocks(cachedConfig, features);
      return {
        features,
        config: cachedConfig, counts: numbers(status?.counts), sources: numbers(status?.sources), unmappedSources: numbers(status?.unmappedSources),
      };
    })
    .finally(() => { if (inflight === request) inflight = null; });
  if (!signal) inflight = request;
  return request;
}

export async function saveMemoryAdapterConfig(config: MemoryAdapterConfig): Promise<MemoryAdapterConfig> {
  const response = await fetch('/api/memory/adapter', {
    method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ config }),
  });
  const saved = normalizeMemoryAdapterConfig((await json<{ config: MemoryAdapterConfig }>(response)).config);
  cachedConfig = saved;
  publishBlocks(saved, MEMORY_ADAPTER_FEATURES);
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(MEMORY_ADAPTER_CHANGED, { detail: saved }));
  return saved;
}

export async function fetchRelatedMemory(
  featureId: string,
  input: { query?: string; recordId?: string; kinds?: string[]; limit?: number; article?: RelatedArticle },
  signal?: AbortSignal,
): Promise<RelatedMemoryResult> {
  const response = await fetch(`/api/memory/adapter/${encodeURIComponent(featureId)}/related`, {
    method: 'POST', credentials: 'same-origin', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  });
  return json<RelatedMemoryResult>(response);
}

// Prime the cache once in the browser so the write path sees the operator's choice early.
if (typeof window !== 'undefined' && typeof fetch === 'function') {
  queueMicrotask(() => { void loadMemoryAdapterStatus().catch(() => undefined); });
}
