import { useCallback, useEffect, useRef, useState } from 'react';
import type { Article } from '../../../store/useNewsStore';
import { localDay } from '../../../shared/localDay';
import { useScreenShown } from '../../../platform/sessions/screenShown';
import { useOwnerWindow } from '../../../platform/windows/ownerWindow';
import { invalidatedSources, isSeenMedia, listenForMemoryChanges } from '../../unified-memory/runtime/worldMemoryInvalidation';
import { isRegionalSweepReceipt } from './regionalNewsSweeps';
import { normalizeMapArticle } from './normalizeMapArticle';

type Kept = { status: 'reading' | 'ready' | 'failed'; articles: Article[] };
type MapReadArticle = Partial<Article> & { mapMemorySourceId?: string | null };
const PAGES = 3, NOTHING: Article[] = [];

/** Today's and yesterday's reporting, read from Unified Memory. A displayed copy
 * is retired on a relevant change and never used to authorize the next opening. */
export function useKeptReporting() {
  const [kept, setKept] = useState<Kept>({ status: 'reading', articles: NOTHING });
  const [turn, setTurn] = useState(0);
  const [epoch, setEpoch] = useState(0);
  const host = useOwnerWindow(), shown = useScreenShown(), shownRef = useRef(shown);
  shownRef.current = shown;
  const synchronize = useRef<() => void>(() => undefined);
  useEffect(() => {
    let stopped = false, queued = false, dirty = true, reading = false, untracked = true;
    let owner: AbortController | null = null;
    let sources = new Set<string>();
    const active = () => shownRef.current && host.document.visibilityState !== 'hidden';
    const read = async () => {
      if (stopped || !active() || !dirty) return;
      dirty = false; reading = true;
      const current = new AbortController(); owner = current;
      const articles: Article[] = [], checked = new Set<string>(); let missingSource = false;
      const asOf = localDay(), timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
      try {
        for (let page = 0, offset: number | null = 0; page < PAGES && offset !== null; page += 1) {
          const query = new URLSearchParams({ asOf, days: '2', timeZone, mapInvalidation: '1', ...(offset ? { offset: String(offset) } : {}) });
          const response: Response = await fetch('/api/news/feed/articles/published?' + query, { signal: AbortSignal.any([current.signal, AbortSignal.timeout(20_000)]), credentials: 'same-origin', cache: 'no-store' });
          if (!response.ok) throw new Error(`Kept reporting could not be read (${response.status}).`);
          const value = await response.json() as { articles?: MapReadArticle[]; nextOffset?: number | null };
          if (current.signal.aborted || stopped) return;
          if (!active()) { dirty = true; return; }
          for (const article of value.articles || []) {
            if (typeof article.mapMemorySourceId === 'string' && article.mapMemorySourceId) checked.add(article.mapMemorySourceId);
            else missingSource = true;
            articles.push(normalizeMapArticle(article, articles.length));
          }
          offset = value.nextOffset ?? null;
          setKept({ status: page + 1 < PAGES && offset !== null ? 'reading' : 'ready', articles: [...articles] });
        }
        if (current.signal.aborted || stopped) return;
        sources = checked; untracked = missingSource;
      } catch {
        if (!current.signal.aborted && !stopped) { untracked = true; setKept({ status: 'failed', articles }); }
      } finally {
        if (owner === current) { owner = null; reading = false; }
      }
    };
    const schedule = () => {
      if (queued || stopped || !active()) return;
      queued = true;
      queueMicrotask(() => { queued = false; void read(); });
    };
    let recheck: number | undefined;
    const changed = (event: Event) => {
      if (isSeenMedia(event)) return;
      const ids = invalidatedSources(event);
      const policy = (event as CustomEvent<{ kind?: string }>).detail?.kind === 'policy';
      // Saving a view or recording a map session cannot withdraw a publication.
      // Keep the current read through these writes even when a legacy page lacks
      // source IDs. A mixed batch, policy change or direct match still rechecks.
      if (!policy && ids?.every(id => !sources.has(id) && (isRegionalSweepReceipt(id) ||
        id.startsWith('wm_app_data_world-map-views_') || id.startsWith('wm_app_data_world-map-activity_')))) return;
      // A new canonical-news revision has a new source ID. Unknown or partial
      // reads and unscoped actions must also be rechecked conservatively.
      if (ids && !policy && !reading && !untracked && !ids.some(id => sources.has(id) || id.startsWith('wm_news_'))) return;
      dirty = true; owner?.abort(); owner = null; reading = false;
      sources.clear(); untracked = true;
      setEpoch(n => n+1);
      setKept({ status: 'reading', articles: NOTHING });
      // Retire immediately. Local and cross-window notices for one write can
      // arrive in adjacent tasks. Group only the fresh read, without starvation.
      if (recheck === undefined && active()) {
        recheck = host.setTimeout(() => { recheck = undefined; schedule(); }, 24);
      }
    };
    const resume = () => {
      if (!active()) {
        if (owner) { owner.abort(); owner = null; reading = false; dirty = true; }
        return;
      }
      if (dirty) schedule();
    };
    synchronize.current = resume;
    host.addEventListener('world-memory:invalidated', changed);
    if (typeof window !== 'undefined' && host !== window) window.addEventListener('world-memory:invalidated', changed);
    const stopReceiving = listenForMemoryChanges();
    host.document.addEventListener('visibilitychange', resume);
    resume();
    return () => {
      host.clearTimeout(recheck);
      stopped = true; owner?.abort(); stopReceiving();
      host.removeEventListener('world-memory:invalidated', changed);
      if (typeof window !== 'undefined' && host !== window) window.removeEventListener('world-memory:invalidated', changed);
      host.document.removeEventListener('visibilitychange', resume);
      synchronize.current = () => undefined;
    };
  }, [host, turn]);
  useEffect(() => { synchronize.current(); }, [shown]);
  const retry = useCallback(() => { setEpoch(n => n+1); setKept({ status: 'reading', articles: NOTHING }); setTurn(value => value + 1); }, []);
  return { ...kept, retry, epoch };
}
