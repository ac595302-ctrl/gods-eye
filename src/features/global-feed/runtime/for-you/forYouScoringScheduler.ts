import type { Article } from '../../../../store/useNewsStore';
import type { GlobalForYouPreferences } from '../../../../store/useForYouStore';
import {
  assembleGlobalForYouFeedFromScores,
  buildGlobalForYouFeed,
  buildSemanticQuery,
  scoreGlobalArticle,
} from './forYouFeed';
import { getCachedQueryEmbedding } from './forYouEmbeddingCache';
import type { ForegroundWorkGate } from './foregroundWorkGate';

const BATCH_SIZE = 40;

const requestIdle = (callback: () => void) => {
  if (typeof window === 'undefined') return 0;
  const requestIdleCallback = (window as Window & {
    requestIdleCallback?: (handler: () => void, options?: { timeout: number }) => number;
  }).requestIdleCallback;
  if (requestIdleCallback) return requestIdleCallback(callback, { timeout: 2500 });
  return window.setTimeout(callback, 850);
};

const cancelIdle = (handle: number) => {
  if (typeof window === 'undefined' || !handle) return;
  const cancelIdleCallback = (window as Window & {
    cancelIdleCallback?: (handle: number) => void;
  }).cancelIdleCallback;
  if (cancelIdleCallback) {
    cancelIdleCallback(handle);
  } else {
    window.clearTimeout(handle);
  }
};

const prewarmQueryEmbeddings = (preferences: GlobalForYouPreferences) => {
  const semanticQuery = buildSemanticQuery([
    ...preferences.topics,
    ...preferences.regions,
    ...preferences.keywords,
  ]);
  getCachedQueryEmbedding(semanticQuery);
  preferences.topics.forEach((topic) => {
    getCachedQueryEmbedding(buildSemanticQuery([topic]));
  });
  if (preferences.topics.length) {
    getCachedQueryEmbedding(buildSemanticQuery(preferences.topics));
  }
};

export function scheduleForYouScoring(
  articles: Article[],
  preferences: GlobalForYouPreferences,
  onResult: (ranked: Article[]) => void,
  limit = 8,
  gate?: ForegroundWorkGate,
  options?: {foreground?:boolean;onProgress?(ranked:Article[]):void},
): () => void {
  if (typeof window === 'undefined') {
    onResult(buildGlobalForYouFeed(articles, preferences, limit));
    return () => undefined;
  }

  let cancelled = false;
  let idleHandle = 0;
  let index = 0;
  const scored: Array<{ article: Article; score: number }> = [];

  const controller = new AbortController();
  let warmed = false;

  const finish = () => {
    if (cancelled) return;
    onResult(assembleGlobalForYouFeedFromScores(scored, limit));
  };

  const schedule = (work:()=>void) => options?.foreground ? window.setTimeout(work,16) : requestIdle(work);
  const processBatch = () => {
    if (cancelled) return;
    const work = async () => {
      if (cancelled) return;
      if (!warmed) { prewarmQueryEmbeddings(preferences); warmed = true; }
      const end = Math.min(index + BATCH_SIZE, articles.length);
      for (; index < end; index += 1) {
        const article = articles[index];
        scored.push({ article, score: scoreGlobalArticle(article, preferences) });
      }
    };
    void (gate ? gate.run(controller.signal, work) : work()).then(() => {
      if (cancelled) return;
      if (index >= articles.length) finish();
      else { options?.onProgress?.(assembleGlobalForYouFeedFromScores(scored,limit)); idleHandle = schedule(processBatch); }
    }).catch(() => { /* Cancelled owner cannot publish old ranking. */ });
  };

  idleHandle = schedule(processBatch);

  return () => {
    cancelled = true;
    controller.abort();
    if(options?.foreground)window.clearTimeout(idleHandle);else cancelIdle(idleHandle);
  };
}
