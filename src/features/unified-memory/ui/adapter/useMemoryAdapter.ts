import { useCallback, useEffect, useRef, useState } from 'react';
import {
  MEMORY_ADAPTER_CHANGED,
  MemoryAdapterBlocked,
  fetchRelatedMemory,
  loadMemoryAdapterStatus,
  saveMemoryAdapterConfig,
  type MemoryAdapterStatus,
  type RelatedArticle, type RelatedMemoryHit,
} from '../../../../platform/memory/adapter/memoryAdapterClient';
import { WindowCache } from '../../../../platform/windowCache';
import { normalizeName, relatedByWords } from '../../../../shared/questionCoverage';
import type { MemoryAdapterConfig } from '../../../../shared/memoryAdapterContracts';

let lastStatus: MemoryAdapterStatus | null = null;

/** Adapter status shared by every Memory control. Reads are event-owned: a settings
 * change, a delivery or a Memory invalidation refreshes it; there is no polling. */
export function useMemoryAdapterStatus() {
  const [status, showStatus] = useState<MemoryAdapterStatus | null>(lastStatus);
  // The next control that opens starts from what this one shows, so its label does not arrive after its header.
  const setStatus = useCallback((next: MemoryAdapterStatus | null | ((current: MemoryAdapterStatus | null) => MemoryAdapterStatus | null)) => showStatus((current) => lastStatus = typeof next === 'function' ? next(current) : next), []);
  const [error, setError] = useState('');
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    const owner = ++generation.current;
    try {
      const next = await loadMemoryAdapterStatus();
      if (owner === generation.current) { setStatus(next); setError(''); }
    } catch (failure) {
      if (owner === generation.current) setError(failure instanceof Error ? failure.message : 'Memory status is unavailable.');
    }
  }, []);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const changed = () => { clearTimeout(timer); timer = setTimeout(() => void refresh(), 250); };
    void refresh();
    for (const name of [MEMORY_ADAPTER_CHANGED, 'world-memory:delivery', 'world-memory:invalidated']) window.addEventListener(name, changed);
    return () => {
      generation.current++;
      clearTimeout(timer);
      for (const name of [MEMORY_ADAPTER_CHANGED, 'world-memory:delivery', 'world-memory:invalidated']) window.removeEventListener(name, changed);
    };
  }, [refresh]);
  const save = useCallback(async (config: MemoryAdapterConfig) => {
    const saved = await saveMemoryAdapterConfig(config);
    setStatus((current) => (current ? { ...current, config: saved } : current));
    return saved;
  }, []);
  return { status, error, refresh, save };
}

export type RelatedMemoryState =
  | { state: 'idle' }
  | { state: 'loading' }
  | { state: 'ready'; hits: RelatedMemoryHit[]; meaning: string }
  | { state: 'off'; reason: string }
  | { state: 'failed'; reason: string };

/** The last related records of what was shown, in memory for this window only: a feature that opens again shows them at once
 * and reads them again behind. Memory owns the records: a refused one empties this too (platform/windowCache.ts). */
const keptAnswers = new WindowCache<RelatedMemoryState>('related-memory', 24, 2 ** 20, true);
// A switch that turns a feature's reads off, and a removed record, hold at once: nothing kept is shown after them.
if (typeof window !== 'undefined') for (const name of [MEMORY_ADAPTER_CHANGED, 'world-memory:invalidated']) window.addEventListener(name, () => keptAnswers.clear());

/** Related records for what a feature shows. One explicit state at a time; a newer
 * context retires the older request, and switching the feature's reads off is a state. */
export function useRelatedMemory(featureId: string, context: { query?: string; recordId?: string; kinds?: string[]; limit?: number; /** The title of the work on screen, whose own saved record is not news to its writer. One title per line where the work
 * goes by more than one (an article's feed headline and the one read from its page). */ ownTitle?: string; /** What the query describes (a note's ID). While it is edited, its records stay in view until the next answer. */ subject?: string;
  /** An article: records linked to the same people, places, organizations, events or topics are asked for, not a search by words. */ article?: RelatedArticle }) {
  const query = (context.query || '').trim().slice(0, 600);
  const kinds = (context.kinds || []).join(','), wanted = context.limit || 6, article = context.article?.articleId || context.article?.recordId || context.article?.url ? context.article : undefined, asks = Boolean(query || context.recordId || article);
  const key = JSON.stringify([featureId, query, context.recordId, kinds, wanted, context.ownTitle, article]);
  // Its first picture is the kept answer, or the line that says it is looking: a part that came later moved what stood there.
  const opening = (): RelatedMemoryState => !asks ? { state: 'idle' } : keptAnswers.get(key) || { state: 'loading' };
  const [held, setHeld] = useState(() => ({ key, subject: context.subject, result: opening() }));
  const [retry, setRetry] = useState(0);
  const current = held.key === key || (asks && context.subject !== undefined && held.subject === context.subject && held.result.state === 'ready');
  const result = current ? held.result : opening();
  useEffect(() => {
    if (!asks) { setHeld({ key, subject: context.subject, result: { state: 'idle' } }); return; }
    const setResult = (answer: RelatedMemoryState) => { if (answer.state === 'ready') keptAnswers.set(key, answer); else keptAnswers.delete(key); setHeld({ key, subject: context.subject, result: answer }); };
    const owner = new AbortController();
    const timer = setTimeout(() => {
      fetchRelatedMemory(featureId, article ? { article, limit: wanted } : { query, recordId: context.recordId, kinds: kinds ? kinds.split(',') : undefined, limit: query && !context.recordId ? wanted * 2 : wanted }, owner.signal)
        .then((value) => { if (!owner.signal.aborted) setResult({ state: 'ready', hits: (Array.isArray(value?.hits) ? value.hits.filter((hit) => hit?.object?.id) : [])
          // A record found by its words alone must say something of the same thing; one found by meaning has been compared already.
          .filter((hit) => article || !query || context.recordId || hit.lanes?.includes('meaning') || relatedByWords(query, hit.object.displayLabel, hit.object.description || '')).filter((hit) => !context.ownTitle?.split('\n').some((title) => normalizeName(title) === normalizeName(hit.object.displayLabel))).slice(0, wanted), meaning: value?.lanes?.meaning || 'skipped' }); })
        .catch((failure) => {
          if (owner.signal.aborted) return;
          if (failure instanceof MemoryAdapterBlocked) setResult({ state: 'off', reason: failure.message });
          else setResult({ state: 'failed', reason: failure instanceof Error ? failure.message : 'Related records are unavailable.' });
        });
    }, 220);
    const changed = () => setRetry((value) => value + 1);
    window.addEventListener(MEMORY_ADAPTER_CHANGED, changed);
    return () => { owner.abort(); clearTimeout(timer); window.removeEventListener(MEMORY_ADAPTER_CHANGED, changed); };
  // The key names every part of the question.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, context.subject, retry]);
  return { result, retry: () => { setHeld({ key, subject: context.subject, result: { state: 'loading' } }); setRetry((value) => value + 1); } };
}
