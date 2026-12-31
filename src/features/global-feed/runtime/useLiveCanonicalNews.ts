import { useEffect, useState, useSyncExternalStore } from 'react';
import type { Article } from '../../../store/useNewsStore';
import { useScreenShown } from '../../../platform/sessions/screenShown';
import { useOwnerWindow } from '../../../platform/windows/ownerWindow';
import { invalidatedSources, isSeenMedia, listenForMemoryChanges } from '../../unified-memory/runtime/worldMemoryInvalidation';

type Snapshot = { articles: Article[]; checkedAt?: number; problem?: string };
const EMPTY: Snapshot = { articles: [] };
const NEWS_CHANGED = 'gods-eye:news-changed';
const listeners = new Set<() => void>();
let state = EMPTY, dirty = true, owner: AbortController | null = null;
let timer: ReturnType<typeof setTimeout> | undefined, releaseMemory: (() => void) | undefined;
const update = (next: Snapshot) => { state = next; listeners.forEach(listener => listener()); };

const schedule = () => {
  dirty = true;
  if (!listeners.size || owner || timer) return;
  // A burst of canonical admissions has one read, shared by Wire and Map.
  timer = setTimeout(() => {
    timer = undefined;
    if (!listeners.size || owner || !dirty) return;
    dirty = false;
    const controller = new AbortController();
    owner = controller;
    void (async () => {
      try {
        const response = await fetch('/api/news/canonical/live', {
          cache: 'no-store', credentials: 'same-origin', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]),
        });
        if (!response.ok) throw Error('Latest collected reporting is unavailable.');
        const next = await response.json() as { version?: number; articles?: Article[]; checkedAt?: number };
        if (next.version !== 1 || !Array.isArray(next.articles) || next.articles.length > 160 || !Number.isFinite(next.checkedAt)) throw Error('Latest collected reporting could not be checked.');
        if (owner !== controller || controller.signal.aborted) return;
        // Reuse unchanged editions where the display contract is identical.
        const old = new Map(state.articles.map(article => [article.canonicalRevisionId, article]));
        const articles = next.articles.map(article => {
          const previous = old.get(article.canonicalRevisionId);
          return previous && JSON.stringify(previous) === JSON.stringify(article) ? previous : article;
        });
        update({ articles, checkedAt: next.checkedAt });
      } catch {
        if (owner === controller && !controller.signal.aborted) update({ ...state, problem: 'Live updates unavailable. Showing the last checked reports.' });
      } finally {
        if (owner === controller) { owner = null; if (dirty) schedule(); }
      }
    })();
  }, 300);
};

const invalidate = (event: Event) => {
  if (isSeenMedia(event)) return;
  const ids = invalidatedSources(event);
  const policy = (event as CustomEvent<{ kind?: string }>).detail?.kind === 'policy';
  // Ordinary new sources are coalesced in place. An unscoped withdrawal or
  // policy change may revoke a source, so retire the current projection first.
  if (ids && !policy) { if (ids.some(id => id.startsWith('wm_news_'))) schedule(); return; }
  owner?.abort(); owner = null;
  update(EMPTY); schedule();
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  if (listeners.size === 1) {
    window.addEventListener(NEWS_CHANGED, schedule);
    window.addEventListener('world-memory:invalidated', invalidate);
    window.addEventListener('online', schedule);
    releaseMemory = listenForMemoryChanges();
    schedule();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size) return;
    window.removeEventListener(NEWS_CHANGED, schedule);
    window.removeEventListener('world-memory:invalidated', invalidate);
    window.removeEventListener('online', schedule);
    releaseMemory?.(); releaseMemory = undefined;
    clearTimeout(timer); timer = undefined;
    owner?.abort(); owner = null; dirty = true; state = EMPTY;
  };
};
const noop = () => () => undefined;
const getSnapshot = () => state;
const emptySnapshot = () => EMPTY;

/** Display projection only. The app's existing Alerts connection signals
 * committed canonical changes, with one catch-up read whenever a view returns. */
export function useLiveCanonicalNews(enabled: boolean) {
  const host = useOwnerWindow(), shown = useScreenShown();
  const [visible, setVisible] = useState(() => host.document?.visibilityState !== 'hidden');
  useEffect(() => {
    if (!enabled || !shown) return;
    const changed = () => setVisible(host.document.visibilityState !== 'hidden');
    changed();
    host.document.addEventListener('visibilitychange', changed);
    return () => host.document.removeEventListener('visibilitychange', changed);
  }, [enabled, host, shown]);
  const active = enabled && shown && visible;
  const snapshot = useSyncExternalStore(active ? subscribe : noop, active ? getSnapshot : emptySnapshot, emptySnapshot);
  return { ...snapshot, refresh: schedule };
}
