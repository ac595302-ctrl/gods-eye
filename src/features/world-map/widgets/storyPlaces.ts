import type { Article } from '../../../store/useNewsStore';
import type { ArticlePlaceResult } from '../runtime/geographic-data/articlePlace';
import { articlePlaceKey, type ArticlePlaceRequestItem } from '../runtime/geographic-data/articlePlaceRequest';

/** Today's stories by the place that their text names (22 Dec 2026, the overview's map). The place comes from the same
 * service as World Map's news layer; a story whose text names no place is not on the map. */
export type PlacedStory = Pick<Article, 'id' | 'title' | 'link' | 'source' | 'pubDate' | 'image'>;
export interface StoryPlace { key: string; label: string; lat: number; lng: number; count: number; stories: PlacedStory[] }
const RECENT_MS = 36 * 3_600_000, MOST_STORIES = 120, MOST_PLACES = 24;

export function storiesToPlace(articles: readonly Article[], now = Date.now()): Article[] {
  const seen = new Set<string>();
  return articles.filter(article => {
    const key = articlePlaceKey(article), at = Date.parse(article.pubDate || '');
    if (!article.title || seen.has(key) || !Number.isFinite(at) || now - at > RECENT_MS || at - now > 3_600_000) return false;
    seen.add(key);
    return true;
  }).sort((a, b) => Date.parse(b.pubDate) - Date.parse(a.pubDate)).slice(0, MOST_STORIES);
}
export const placeRequest = (article: Article): ArticlePlaceRequestItem => ({ key: articlePlaceKey(article), ...(article.canonicalRevisionId ? { revisionId: article.canonicalRevisionId } : {}),
  title: article.title, summary: article.contentSnippet || '', source: article.source, category: article.category, ...(article.tags?.length ? { tags: article.tags } : {}) } as ArticlePlaceRequestItem);

export function groupStories(articles: readonly Article[], places: ReadonlyMap<string, ArticlePlaceResult>): StoryPlace[] {
  const groups = new Map<string, StoryPlace>();
  for (const article of articles) {
    const answer = places.get(articlePlaceKey(article)), place = answer?.status === 'resolved' ? answer.place : undefined;
    if (!place) continue;
    // One mark for one spot: two spellings of a city must not draw two marks on top of each other.
    const key = `${place.lat.toFixed(1)}:${place.lng.toFixed(1)}`, group = groups.get(key);
    const story: PlacedStory = { id: article.id, title: article.title, link: article.link, source: article.source, pubDate: article.pubDate, image: article.image };
    if (!group) groups.set(key, { key, label: place.label, lat: place.lat, lng: place.lng, count: 1, stories: [story] });
    else { group.count++; if (group.stories.length < 3) group.stories.push(story); }
  }
  return [...groups.values()].sort((a, b) => b.count - a.count || Date.parse(b.stories[0].pubDate) - Date.parse(a.stories[0].pubDate)).slice(0, MOST_PLACES);
}
