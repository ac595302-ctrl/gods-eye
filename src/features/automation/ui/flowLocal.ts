import { useEffect, useState } from 'react';
import { useNewsStore, type Article } from '../../../store/useNewsStore';
import { isStoryImage } from '../../../shared/newsStoryImage';
import { articlePlaceResolution, isCurrentArticlePlace } from '../../world-map/runtime/geographic-data/articlePlace';
import { articleTopicDisplayAssignments } from '../../global-feed/runtime/canonical-news/canonicalArticleTopics';
import type { FlowItem } from '../runtime/flowClient';

/**
 * What this computer already holds, for the pictures of the start screen and for the words to choose from (21 Dec 2026):
 * the saved feed of Global Feed and the watchlist of Stock Desk. No model, no publisher request, nothing kept.
 */
const LIMIT = 100;

/** A story as a step's result. A story without a readable title is left out; a missing date stays missing. */
export function storyItem(article: Article): FlowItem | null {
  const title = (article.translation?.title || article.title || '').trim();
  if (!title) return null;
  const time = Date.parse(article.pubDate || ''), place = isCurrentArticlePlace(article.articlePlace) ? articlePlaceResolution(article.articlePlace) : null;
  const articleId = article.canonicalArticleId, revisionId = article.canonicalRevisionId, url = article.link || article.url || '';
  return {
    id: articleId || article.id || url, kind: 'article', title,
    ...(article.contentSnippet ? { text: article.contentSnippet } : {}),
    source: article.publisherDisplayName || article.source || '',
    ...(Number.isFinite(time) ? { at: new Date(time).toISOString() } : {}),
    ...(url ? { url } : {}),
    ...(isStoryImage(article.image) || article.image?.startsWith('/api/connectors/research/image?') ? { picture: article.image } : {}),
    ...(place ? { place: { lat: place.lat, lon: place.lng, label: place.label } } : {}),
    ...(articleId && revisionId ? { memory: { articleId, revisionId }, open: { app: 'reader', title: 'Article Reader', label: 'Open the story', data: { newsReference: { articleId, revisionId }, returnTo: { title: 'Tactical Tools' } } } } : {}),
  } as FlowItem;
}
const storyItems = (articles: Article[]) => {
  const seen = new Set<string>();
  return articles.flatMap(article => { const item = storyItem(article); if (!item || seen.has(item.id)) return []; seen.add(item.id); return [item]; })
    .sort((a, b) => Date.parse(b.at || '') - Date.parse(a.at || '') || 0);
};

async function articlesAt(url: string, signal: AbortSignal): Promise<Article[]> {
  const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]) });
  if (!response.ok) throw new Error('The saved feed could not be read.');
  const body = await response.json() as { articles?: Article[] };
  return (Array.isArray(body.articles) ? body.articles : []).slice(0, LIMIT);
}
// --- The newest stories, for the pictures of the start screen --------------------------------------------------------------
let articles: Article[] = [], newest: FlowItem[] = [], subjects: { words: string; count: number }[] | null = null;
function take(found: Article[]) { articles = found; newest = storyItems(found).slice(0, LIMIT); subjects = null; }
function inMemory(): FlowItem[] {
  if (newest.length) return newest;
  const news = useNewsStore.getState();
  const known = [...news.commandCenterNews, ...Object.values(news.globalNews).flat()].slice(0, 200);
  if (known.length) take(known);
  return newest;
}
/** Paints with what the app holds already, then reads the saved feed once. */
export function useNewestStories(active = true): FlowItem[] {
  const [items, setItems] = useState(inMemory);
  useEffect(() => {
    if (!active) return;
    const owner = new AbortController(), now = new Date(), pad = (value: number) => String(value).padStart(2, '0');
    const asOf = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`, zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    articlesAt(`/api/news/feed/articles/published?asOf=${asOf}&days=3&timeZone=${encodeURIComponent(zone)}`, owner.signal)
      .then(found => { if (found.length) { take(found); if (!owner.signal.aborted) setItems(newest); } }).catch(() => undefined);
    return () => owner.abort();
  }, [active]);
  return items;
}
/** The start screen's pictures stay for an instant return, at most 100 short lines; the whole articles do not. */
export function restStories() { newsSubjects(); articles = []; }
/** What the stories in the feed are about now: subjects to choose instead of typing, the most reported first. */
export function newsSubjects(): { words: string; count: number }[] {
  inMemory();
  if (subjects) return subjects;
  const counts = new Map<string, number>();
  for (const article of articles) for (const topic of articleTopicDisplayAssignments(article.articleTopics)) counts.set(topic.label, (counts.get(topic.label) || 0) + 1);
  return subjects = [...counts].filter(([, count]) => count > 1).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([words, count]) => ({ words, count }));
}

// --- The watchlist -----------------------------------------------------------------------------------------------------------
export function watchlist(): string[] {
  try {
    const list = JSON.parse(globalThis.localStorage?.getItem('alco_watchlist') || '[]') as unknown;
    return Array.isArray(list) ? list.filter((item): item is string => typeof item === 'string' && /^[A-Z0-9.^=-]{1,12}$/i.test(item)).map(item => item.toUpperCase()).slice(0, 60) : [];
  } catch { return []; }
}
