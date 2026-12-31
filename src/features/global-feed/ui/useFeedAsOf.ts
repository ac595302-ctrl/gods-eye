import { useCallback, useEffect, useRef, useState } from 'react';
import type { Article } from '../../../store/useNewsStore';
import type { DayWindow } from '../../../shared/newsDays';

type Page = { key: string; articles: Article[]; status: 'loading' | 'ready' | 'failed'; nextOffset: number | null; loadingMore?: boolean };
const EMPTY: Article[] = [];

/** The Feed as of a date (owner, 7 Dec 2026): saved reporting published by the end of the chosen day, within the Published
 * window counted back from it. The rows belong to their date and window: a change shows nothing old under the new scope,
 * and a late answer for an earlier choice is dropped. Reads only what the app already holds; no provider or model call. */
export function useFeedAsOf(asOf: string | undefined, days: DayWindow) {
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const key = asOf ? `${asOf}:${days ?? 'any'}:${timeZone}` : '';
  const [page, setPage] = useState<Page | null>(null);
  const [epoch, setEpoch] = useState(0);
  const more = useRef<AbortController | null>(null);
  const url = useCallback((offset: number) => '/api/news/feed/articles/published?' + new URLSearchParams({ asOf: asOf || '', timeZone, ...(days ? { days: String(days) } : {}), ...(offset ? { offset: String(offset) } : {}) }), [asOf, days, timeZone]);
  useEffect(() => {
    more.current?.abort(); more.current = null;
    if (!asOf) { setPage(null); return; }
    const owner = new AbortController();
    setPage({ key, articles: EMPTY, status: 'loading', nextOffset: null });
    fetch(url(0), { signal: AbortSignal.any([owner.signal, AbortSignal.timeout(15000)]), credentials: 'same-origin', cache: 'no-store' })
      .then(response => response.ok ? response.json() : Promise.reject(Error('unavailable')))
      .then((value: { articles?: Article[]; nextOffset?: number | null }) => { if (!owner.signal.aborted) setPage({ key, articles: Array.isArray(value.articles) ? value.articles : EMPTY, status: 'ready', nextOffset: value.nextOffset ?? null }); })
      .catch(() => { if (!owner.signal.aborted) setPage({ key, articles: EMPTY, status: 'failed', nextOffset: null }); });
    return () => owner.abort();
  }, [key, url, asOf, epoch]);
  useEffect(() => () => more.current?.abort(), []);
  const own = page?.key === key ? page : null;
  const loadMore = useCallback(() => {
    if (!own || own.status !== 'ready' || own.nextOffset === null || own.loadingMore) return;
    const owner = new AbortController(), offset = own.nextOffset;
    more.current?.abort(); more.current = owner;
    setPage(current => current?.key === key ? { ...current, loadingMore: true } : current);
    fetch(url(offset), { signal: AbortSignal.any([owner.signal, AbortSignal.timeout(15000)]), credentials: 'same-origin', cache: 'no-store' })
      .then(response => response.ok ? response.json() : Promise.reject(Error('unavailable')))
      .then((value: { articles?: Article[]; nextOffset?: number | null }) => {
        if (owner.signal.aborted) return;
        setPage(current => {
          if (current?.key !== key) return current;
          const seen = new Set(current.articles.map(article => article.link || article.url || article.id));
          const added = (Array.isArray(value.articles) ? value.articles : []).filter(article => !seen.has(article.link || article.url || article.id));
          return { ...current, articles: [...current.articles, ...added], nextOffset: value.nextOffset ?? null, loadingMore: false };
        });
      })
      .catch(() => { if (!owner.signal.aborted) setPage(current => current?.key === key ? { ...current, loadingMore: false } : current); });
  }, [own, key, url]);
  return {
    articles: own?.articles || EMPTY,
    loading: Boolean(asOf) && (!own || own.status === 'loading'),
    failed: own?.status === 'failed',
    hasMore: own?.nextOffset !== null && own?.nextOffset !== undefined,
    loadingMore: Boolean(own?.loadingMore),
    loadMore,
    retry: () => setEpoch(value => value + 1),
  };
}
