import { startReadingList, type ReadingItem } from '../../../platform/readingList';
import { NEWS_REGION_LABELS, type NewsGeoPoint } from '../runtime/geographic-data/newsGeoExtraction';
import { newsPointRecordedDate } from '../runtime/recordedNewsDate';
import { geoFeedImage } from './newsPresentation';

/** The stories of one place, as the map groups them. */
export interface StoryCluster { id: string; place: string; members: NewsGeoPoint[] }
/** The list a story is opened from: the reader goes on through it (owner, 25 Dec 2026). */
export interface MapReadingFrom { label: string; items(): ReadingItem[]; onOpen?(item: ReadingItem): void }

/** A chosen story keeps the cluster it came from; the marker of a cluster holds its stories itself. */
export function storyCluster(info: any): StoryCluster | null {
  if (info?.newsCluster) return info.newsCluster;
  const point = info?.newsGeoPoint as NewsGeoPoint | undefined;
  return point?.clusterMembers?.length ? { id: point.id, place: point.locationName, members: point.clusterMembers } : null;
}

/** Keep archived photos behind recent reporting. Never use read time to infer
 * when the publisher wrote an undated or future-dated piece. */
export function orderNearbyStories(members: readonly NewsGeoPoint[], failed: ReadonlySet<string> = new Set()) {
  const photo = (point: NewsGeoPoint) => Number(Boolean(geoFeedImage(point.image)) && !failed.has(point.id));
  const now = Date.now();
  const ids = new Set<string>(), publications = new Set<string>();
  const unique = members.filter(point => {
    // Only a repeated publication/revision or an identical source address is a
    // duplicate. A shared headline/topic is never proof of identity.
    const publication = point.canonicalRevisionId || point.canonicalArticleId || point.url?.trim();
    if (ids.has(point.id) || publication && publications.has(publication)) return false;
    ids.add(point.id);
    if (publication) publications.add(publication);
    return true;
  });
  const ranked = unique.map(point => {
    const date = Date.parse(newsPointRecordedDate(point, now) || '');
    const age = now - date;
    return { point, bucket: age < 86_400_000 ? 0 : age < 7 * 86_400_000 ? 1 : Number.isFinite(date) ? 2 : 3, photo: photo(point) };
  }).sort((a, b) => a.bucket - b.bucket || b.photo - a.photo);
  const buckets = new Map<number, Map<string, NewsGeoPoint[]>>();
  for (const row of ranked) {
    const publishers = buckets.get(row.bucket) || new Map<string, NewsGeoPoint[]>();
    const name = (row.point.source || '').trim().toLowerCase() || row.point.id;
    const queue = publishers.get(name) || [];
    queue.push(row.point); publishers.set(name, queue); buckets.set(row.bucket, publishers);
  }
  // Rotate publishers inside each date bucket before a single busy desk gets
  // another card, retaining that desk's original ordering.
  const out: NewsGeoPoint[] = [];
  for (const publishers of buckets.values()) {
    let queues = [...publishers.values()];
    for (let index = 0; queues.length; index++) {
      const remaining: NewsGeoPoint[][] = [];
      for (const queue of queues) {
        out.push(queue[index]);
        if (queue.length > index + 1) remaining.push(queue);
      }
      queues = remaining;
    }
  }
  return out;
}

const searchable = (value: string) => value.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
/** A text filter scoped to the cluster's actual source metadata, including quoted phrases. */
export function filterNearbyStories(members: readonly NewsGeoPoint[], query: string) {
  const phrase = searchable(query), terms = [...phrase.matchAll(/"([^"]+)"|([^\s"]+)/g)].map(match => match[1] || match[2]);
  if (!terms.length) return [...members];
  const rows = members.map(point => ({ point, fields: [point.title, point.summary, point.source, ...(point.sourceNames || []), point.locationName].filter(Boolean).map(searchable) }));
  if (!phrase.includes('"') && terms.length > 1) {
    const direct = rows.filter(row => row.fields.some(field => field.includes(phrase)));
    if (direct.length) return direct.map(row => row.point);
  }
  return rows.filter(row => terms.every(term => row.fields.some(field => field.includes(term)))).map(row => row.point);
}

/** A Unified Memory match records its source on the object, so it opens in the same reader as a news pin. */
export const newsAddress = (info: any) => String(info?.newsGeoPoint?.url || info?.url || info?.sourceUrl || '').trim();

const escaped = (text: string) => text.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]!));

/** What the reader needs to know of a story on the map. */
export function newsReaderArticle(info: any): ReadingItem & Record<string, unknown> {
  const point = info?.newsGeoPoint as NewsGeoPoint | undefined, address = newsAddress(info);
  const isMemorySource = Boolean(info?.objectId) && !point, home = isMemorySource ? 'unified-memory' : 'world-map';
  const canonical = point?.canonicalArticleId && point.canonicalArticleIds?.includes(point.canonicalArticleId) ? point : undefined;
  return {
    id: point?.id || `world-map-${Date.now()}`,
    title: point?.title || info?.name || 'World Map News',
    link: address,
    url: address,
    pubDate: point?.timestamp ? new Date(point.articleTimestamp ?? point.timestamp).toISOString() : '',
    source: point?.source || info?.source || (isMemorySource ? 'Unified Memory' : 'World Map'),
    sourceId: point?.sourceType || home,
    // An email stays an email: no public extraction, no model on open, sensitive grant (F-096).
    ...(point?.privateSourceType === 'email' ? { sourceType: 'email', preParsed: true, article: { title: point.title, content: point.summary || '', htmlContent: '<p>' + escaped(point.summary || '') + '</p>', excerpt: (point.summary || '').slice(0, 320), byline: point.source || 'Email', siteName: point.source || 'Email', length: (point.summary || '').length, extractionMethod: 'email-preview' } } : {}),
    contentSnippet: point?.summary || info?.summary || '',
    image: point?.image || info?.image || '',
    category: point?.category || 'world',
    canonicalArticleId: canonical?.canonicalArticleId,
    canonicalRevisionId: canonical?.canonicalRevisionId,
    canonicalStoryId: canonical?.canonicalStoryId,
    tags: [...(point?.tags || []), 'world-map', isMemorySource ? 'unified-memory' : undefined, point?.category, point?.sourceType, point?.locationName, point?.region ? NEWS_REGION_LABELS[point.region] : undefined].filter(Boolean),
    provider: point?.sourceType || home,
    ...(info?.objectId ? { worldMemoryObjectId: info.objectId,...(isMemorySource?{readerAccess:'retained-display/v1',retainedReaderRecord:{recordId:info.objectId}}:{}) } : {}),
  };
}

/** The stories of a cluster in the order of its board, each address once. */
export function clusterReading(cluster: StoryCluster, onOpen?: (member: NewsGeoPoint) => void): MapReadingFrom {
  const members = orderNearbyStories(cluster.members);
  return {
    label: cluster.place, onOpen: item => { const member = members.find(point => point.url?.trim() === item.url); if (member) onOpen?.(member); },
    items: () => readable(members.map(point => newsReaderArticle({ newsGeoPoint: point }))),
  };
}

export function readable<T extends ReadingItem>(items: readonly T[]) {
  const seen = new Set<string>();
  return items.filter(item => item.url && !seen.has(item.url) && seen.add(item.url));
}

/** A story with its place in the list it is opened from. A cluster's marker opens as the story it shows. */
export function inReadingList<T extends ReadingItem>(article: T, from?: MapReadingFrom): T {
  const items = from?.items() || [], listed = items.find(item => item.url === article.url);
  const readingList = listed && from ? startReadingList(from.label, items, listed, from.onOpen) : undefined;
  return readingList ? { ...article, ...listed, readingList } : article;
}
