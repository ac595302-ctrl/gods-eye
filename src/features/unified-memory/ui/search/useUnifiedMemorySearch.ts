import { noJson } from '../../../../shared/noJson';
import { WindowCache } from '../../../../platform/windowCache';
import { useEffect, useRef, useState } from 'react';
import type { WorldMemoryObject, WorldMemoryObjectKind } from '../../../../types/worldMemory';

/** The one Unified Memory search every search bar uses (owner, 20 Nov 2026). It runs the canonical
 * keyword-plus-meaning search, keeps exactly one request in flight per bar, discards stale
 * answers, reuses recent results, and reports every state explicitly. */

/** A longer, different name that shares the query phrase (see server/search/nameSenses.ts); the first is the asked one. */
export interface MemorySearchSense { label: string; count: number; asked: boolean }
export interface MemorySearchScope {
  readonly id: string;
  readonly label: string;
  readonly kinds?: readonly WorldMemoryObjectKind[];
  readonly subtypes?: readonly string[];
  readonly modalities?: readonly ('text' | 'image' | 'audio' | 'video')[];
}
export interface MemorySearchHit {
  object: WorldMemoryObject;
  score: number;
  lanes: Array<'keyword' | 'meaning'>;
  matches?: Array<{ modality?: string; locator?: unknown; text?: string }>;
}
export type MemorySearchState =
  | { state: 'idle' }
  | { state: 'searching'; previous: MemorySearchHit[] }
  /** meaning: 'pending' while the meaning lane is still running; word matches are already shown. */
  | { state: 'ready'; hits: MemorySearchHit[]; meaning: string; meaningError?: string; senses?: MemorySearchSense[]; spellings?: string[] }
  | { state: 'failed'; reason: string; previous: MemorySearchHit[] };

export const MEMORY_SEARCH_MIN_CHARS = 2;
const CACHE_LIMIT = 40;
const cache = new WindowCache<{ at: number; value: Extract<MemorySearchState, { state: 'ready' }> }>('memory-search', CACHE_LIMIT, 2 * 2 ** 20, true);
const CACHE_MS = 45_000;

function cacheKey(query: string, scope?: MemorySearchScope, limit?: number) {
  return JSON.stringify([query.toLowerCase(), scope?.kinds || null, scope?.subtypes || null, scope?.modalities || null, limit || 12]);
}
export function invalidateMemorySearchCache() { cache.clear(); }
if (typeof window !== 'undefined') window.addEventListener('world-memory:invalidated', invalidateMemorySearchCache);

export async function searchMemory(query: string, scope: MemorySearchScope | undefined, limit: number, signal: AbortSignal, mode: 'auto' | 'keyword' | 'meaning' = 'auto') {
  const response = await fetch('/api/world-memory/search', {
    method: 'POST', credentials: 'same-origin', signal, headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, limit, mode, ...(scope?.kinds?.length ? { kinds: scope.kinds } : {}), ...(scope?.subtypes?.length ? { subtypes: scope.subtypes } : {}), ...(scope?.modalities?.length ? { modalities: scope.modalities } : {}) }),
  });
  const body = await response.json().catch(noJson);
  if (!response.ok) throw Error((body as { error?: string }).error || `Memory search failed (${response.status}).`);
  return body as { hits: MemorySearchHit[]; lanes: { meaning: string; meaningError?: string }; senses?: MemorySearchSense[]; spellings?: string[] };
}

/** Search Memory by an image, audio or video file (the meaning index); no model call beyond local embedding. */
export async function searchMemoryByFile(file: File, signal: AbortSignal, limit = 12) {
  const response = await fetch(`/api/world-memory/embeddings/search?limit=${limit}&name=${encodeURIComponent(file.name)}`, {
    method: 'POST', credentials: 'same-origin', signal, headers: { 'Content-Type': file.type || 'application/octet-stream' }, body: file,
  });
  const body = await response.json().catch(noJson);
  if (!response.ok) throw Error((body as { error?: string }).error || `File search failed (${response.status}).`);
  return body as { results?: Array<{ objectId?: string; score?: number; matches?: unknown[] }>; hits?: MemorySearchHit[] };
}

let warmed = false;
/** Warm the canonical read path once per session (the first word search otherwise pays a cold start of
 * several seconds). One small word-lane read; no model run, no write. */
let modelWarmedAt = 0;
/** Ask the server to load the local embedding model (a no-op when the semantic index is off). */
function warmMeaningModel() {
  if (typeof fetch !== 'function' || Date.now() - modelWarmedAt < 90_000) return;
  modelWarmedAt = Date.now();
  const owner = new AbortController();
  setTimeout(() => owner.abort(), 20_000);
  void fetch('/api/world-memory/embeddings/warm', { method: 'POST', credentials: 'same-origin', signal: owner.signal }).catch(() => { modelWarmedAt = 0; });
}

/** Warm what a search will need: the local meaning model always (hosts such as World Map and Unified Files
 * run meaning search through their own lanes), and the shared keyword read path when the host lists Memory. */
export function warmMemorySearch(includeKeyword = true) {
  warmMeaningModel();
  if (!includeKeyword || warmed || typeof fetch !== 'function') return;
  warmed = true;
  const owner = new AbortController();
  setTimeout(() => owner.abort(), 20_000);
  void searchMemory('the', undefined, 1, owner.signal, 'keyword').catch(() => { warmed = false; });
}

export function useUnifiedMemorySearch(query: string, options: { scope?: MemorySearchScope; limit?: number; enabled?: boolean; debounceMs?: number } = {}) {
  const [result, setResult] = useState<MemorySearchState>({ state: 'idle' });
  const last = useRef<MemorySearchHit[]>([]);
  const resultKey = useRef('');
  const trimmed = query.trim().slice(0, 600);
  const limit = options.limit || 12;
  const enabled = options.enabled !== false;
  const scopeKey = JSON.stringify([options.scope?.kinds, options.scope?.subtypes, options.scope?.modalities]);
  useEffect(() => {
    if (!enabled || trimmed.length < MEMORY_SEARCH_MIN_CHARS) { setResult({ state: 'idle' }); return; }
    const key = cacheKey(trimmed, options.scope, limit);
    if (resultKey.current !== key) { last.current = []; resultKey.current = key; }
    const cached = cache.get(key);
    if (cached && Date.now() - cached.at < CACHE_MS) { last.current = cached.value.hits; setResult(cached.value); return; }
    const owner = new AbortController();
    setResult({ state: 'searching', previous: last.current });
    // Progressive search: word matches answer in milliseconds and are shown at once; the meaning
    // lane (a local model run on the query) merges in when it is ready and never blocks them.
    const timer = setTimeout(() => {
      let keywordHits: MemorySearchHit[] | null = null, meaningHits: MemorySearchHit[] | null = null;
      let meaning = 'pending', meaningError: string | undefined, keywordError: string | undefined, settled = 0, senses: MemorySearchSense[] | undefined, spellings: string[] | undefined;
      const publish = () => {
        if (owner.signal.aborted) return;
        if (keywordHits === null && meaningHits === null) {
          if (settled === 2) setResult({ state: 'failed', reason: keywordError || meaningError || 'Memory search failed.', previous: last.current });
          return;
        }
        const seen = new Set<string>(), hits: MemorySearchHit[] = [];
        // Once the server's hybrid ranking (word + meaning) arrives it decides the order; word matches it
        // judged too weak are dropped. Until then, and when meaning search is off, word matches are shown.
        if (meaning === 'used' && meaningHits) for (const hit of meaningHits) if (!seen.has(hit.object.id)) { seen.add(hit.object.id); hits.push(hit); }
        for (const hit of meaning === 'used' && meaningHits ? [] : keywordHits || []) if (!seen.has(hit.object.id)) { seen.add(hit.object.id); hits.push(hit); }
        for (const hit of meaningHits || []) {
          const existing = hits.find((entry) => entry.object.id === hit.object.id);
          if (existing) { existing.lanes = [...new Set([...existing.lanes, ...hit.lanes])]; continue; }
          seen.add(hit.object.id); hits.push(hit);
        }
        const ready = { state: 'ready' as const, hits: hits.slice(0, limit), meaning, ...(meaningError ? { meaningError } : {}), ...(senses && senses.length > 1 ? { senses } : {}), ...(spellings?.length ? { spellings } : {}) };
        if (meaning !== 'pending' && meaning !== 'failed') { cache.set(key, { at: Date.now(), value: ready }); }
        last.current = ready.hits;
        setResult(ready);
      };
      const valid = (value: { hits?: MemorySearchHit[] }) => Array.isArray(value?.hits) ? value.hits.filter((hit) => hit?.object?.id) : [];
      const lane = (mode: 'keyword' | 'auto', ms: number) => {
        const local = new AbortController();
        const stop = () => local.abort();
        owner.signal.addEventListener('abort', stop);
        const timeout = setTimeout(() => local.abort(Error(mode === 'keyword' ? 'Memory search took too long. Try again.' : 'Meaning search is slow right now; showing word matches.')), ms);
        return searchMemory(trimmed, options.scope, limit, local.signal, mode)
          .then((value) => {
            if (Array.isArray(value.spellings)) spellings = value.spellings.filter((word): word is string => typeof word === 'string').slice(0, 4);
            if (mode === 'keyword') keywordHits = valid(value);
            else { meaningHits = valid(value); meaning = value.lanes?.meaning || 'used'; meaningError = value.lanes?.meaningError; senses = Array.isArray((value as { senses?: unknown }).senses) ? (value as { senses: MemorySearchSense[] }).senses : undefined; }
          })
          .catch((error) => {
            const reason = local.signal.reason instanceof Error ? local.signal.reason.message : error instanceof Error ? error.message : 'Memory search failed.';
            if (mode === 'keyword') keywordError = reason; else { meaning = 'failed'; meaningError = reason; }
          })
          .finally(() => { clearTimeout(timeout); owner.signal.removeEventListener('abort', stop); settled++; publish(); });
      };
      void lane('keyword', 12_000);
      void lane('auto', 25_000);
    }, options.debounceMs ?? 140);
    return () => { clearTimeout(timer); owner.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trimmed, scopeKey, limit, enabled, options.debounceMs]);
  // Effects run after paint; do not render a prior query's rows under the new input.
  return enabled && resultKey.current === cacheKey(trimmed, options.scope, limit) ? result : { state: 'idle' as const };
}
