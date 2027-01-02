import { useEffect, useMemo, useRef, useState } from 'react';
import { useScreenShown } from '../../../platform/sessions/screenShown';
import type { Article } from '../../../store/useNewsStore';
import type { WireEvent } from '../../../store/useFlashWireStore';
import { articlePlaceResolution, isCurrentArticlePlace, type ArticlePlaceResult } from '../runtime/geographic-data/articlePlace';
import { extractNewsGeoPointBatch, flashEventPlaceItem, mergeNewsGeoPoints, newsArticlePlaceItem, type NewsGeoPoint } from '../runtime/geographic-data/newsGeoExtraction';
import { settleNewsProjection } from '../runtime/settleNewsProjection';
import { knownArticlePlace, useArticlePlaces, type PlaceWish } from './articlePlaces';
import { cancelGeoIdleCallback, requestGeoIdleCallback, type IdleDeadlineLike } from './geoIdle';

type Kind = 'flash' | 'news' | 'sports';
type Story = { kind: Kind; source: Article | WireEvent; wish: PlaceWish };
type Placed = { kind: Kind; place: ArticlePlaceResult | undefined; content: string | undefined; point: NewsGeoPoint | null };
type Version = { source: Article | WireEvent; content: string | undefined; place: ArticlePlaceResult | undefined };
type Projection = { points: NewsGeoPoint[]; versions: ReadonlyMap<string, Version> };
// Metadata only, tied to the lifetime of the already-retained display array.
// A later opening must match its current inputs before reusing any point.
const pointVersions = new WeakMap<readonly NewsGeoPoint[], ReadonlyMap<string, Version>>();

/** A merged point may carry text, coordinates and IDs from several inputs.
 * Keep it only while every one of those exact inputs is still current. */
function currentPoints(projection: Projection, versions: ReadonlyMap<string, Version>) {
  return projection.points.filter(point => point.sourceArticleIds?.length &&
    // The merger caps its recorded source IDs at 24; after any input changes,
    // a saturated point must be rebuilt because its omitted inputs are unknown.
    (point.sourceArticleIds.length < 24 || projection.versions === versions) && point.sourceArticleIds.every(id => {
    const old = projection.versions.get(id), current = versions.get(id);
    return Boolean(old && current && old.source === current.source && old.content === current.content && old.place === current.place);
  }));
}

/** On a complete replacement the previous points must retire immediately.
 * Before the reader follows the new list, project at most the feed's first
 * page from its own stored or exactly matched evidence. No network or city
 * lookup here. The background pass can then continue past those rows. */
function incomingStories(stories: readonly Story[], texts: Record<string, string>) {
  const points: NewsGeoPoint[] = [], resolved = new Map<Story['source'], Placed>();
  for (const { kind, source, wish } of stories.slice(0, 60)) {
    if (kind !== 'news') continue;
    const place = knownArticlePlace(wish);
    if (!place || !isCurrentArticlePlace(place) || !articlePlaceResolution(place)) continue;
    const point = extractNewsGeoPointBatch({ articles: [source as Article], articleTextByUrl: texts,
      places: new Map([[wish.key, place]]) })[0] || null;
    resolved.set(source, { kind, place, content: wish.content, point });
    if (point) points.push(point);
  }
  return { points: mergeNewsGeoPoints([], points, 60), resolved };
}

/** An article with a usable place of its own is not asked again. A stored "no place" saw less than the server sees now. */
export function articleWish(article: Article, texts: Record<string, string>, kind: 'unified-news' | 'sports-feed' | 'custom-layer' = 'unified-news'): PlaceWish {
  const item = newsArticlePlaceItem(article, texts, kind), own = article.articlePlace;
  return !item.content && isCurrentArticlePlace(own) && articlePlaceResolution(own) ? { ...item, stored: own } : item;
}

/** The stories of the map and of the Live Geo Feed: every loaded report that has a place. They stand as soon as the
 * first places are known, and grow with each answer. News that arrives meanwhile adds to them; it never starts the
 * reading again. Results from unchanged inputs remain while other places are read. */
export function useLocatedStories({ news, sports, flash, texts, performanceMode, kept, onStatus }: {
  news: Article[]; sports: Article[]; flash: WireEvent[]; texts: Record<string, string>; performanceMode: boolean;
  /** A previous display can be shown only where its inputs still match. */ kept: NewsGeoPoint[];
  onStatus(status: string | null): void;
}) {
  const [projection, setProjection] = useState<Projection>(() => ({ points: kept, versions: pointVersions.get(kept) || new Map() })), [ready, setReady] = useState(false);
  const active = useScreenShown();
  const shown = useRef(0), placed = useRef(new WeakMap<object, Placed>());
  const stories = useMemo<Story[]>(() => [
    ...news.slice(0, performanceMode ? 1250 : news.length).map((source): Story => ({ kind: 'news', source, wish: articleWish(source, texts) })),
    ...sports.slice(0, performanceMode ? 220 : 320).map((source): Story => ({ kind: 'sports', source, wish: articleWish(source, texts, 'sports-feed') })),
    ...flash.slice(0, performanceMode ? 160 : 260).map((source): Story => ({ kind: 'flash', source, wish: flashEventPlaceItem(source) })),
  ], [news, sports, flash, texts, performanceMode]);
  const wishes = useMemo(() => stories.map(story => story.wish), [stories]);
  const { read, retry } = useArticlePlaces(wishes);
  const versions = useMemo(() => new Map(stories.map(({ kind, source, wish }) => [
    `${kind === 'flash' ? 'flash-wire' : kind === 'sports' ? 'sports-feed' : 'unified-news'}:${source.id}`,
    { source, content: wish.content, place: read.places.get(wish.key) },
  ] as const)), [stories, read.places]);
  const retained = useMemo(() => {
    const current = currentPoints(projection, versions);
    pointVersions.set(current, versions);
    return current;
  }, [projection, versions]);
  const replacing = !retained.length && projection.points.length > 0 && stories.length > 0;
  const incoming = useMemo(() => replacing ? incomingStories(stories, texts) : undefined, [replacing, stories, texts]);
  const points = incoming?.points ?? retained;
  shown.current = points.length;

  useEffect(() => {
    if (!active) return;
    if (!stories.length) { setReady(true); return; }
    // The reader answers for this list in a moment; places of an older list would only be worked through twice.
    if (read.wishes !== wishes) return;
    incoming?.resolved.forEach((value, source) => placed.current.set(source, value));
    const { places } = read, budget = performanceMode ? 34 : 54, maxPerRegion = performanceMode ? 72 : 120, all: NewsGeoPoint[] = [];
    let index = 0, sent = 0, sentAt = 0, handle: number | null = null;
    const step = (deadline: IdleDeadlineLike) => {
      handle = null;
      // An article seen before with the same place keeps its point: only new ones cost work.
      for (let worked = 0; index < stories.length && (!worked || worked < budget && (deadline.didTimeout || deadline.timeRemaining() > 5)); index += 1) {
        const { kind, source, wish } = stories[index], place = places.get(wish.key);
        // Server-backed articles cannot produce a point before a usable place arrives. They
        // do not consume the expensive-work budget; wire events may carry own coordinates.
        if (kind !== 'flash' && (!place || place.status === 'unresolved')) continue;
        const known = placed.current.get(source);
        if (known && known.kind === kind && known.place === place && known.content === wish.content) { if (known.point) all.push(known.point); continue; }
        const one = kind === 'flash' ? { flashEvents: [source as WireEvent] } : kind === 'news' ? { articles: [source as Article] } : { sportsArticles: [source as Article] };
        const point = extractNewsGeoPointBatch({ ...one, articleTextByUrl: texts, places })[0] || null;
        placed.current.set(source, { kind, place, content: wish.content, point });
        if (point) all.push(point);
        worked += 1;
      }
      const done = index >= stories.length, now = performance.now();
      if (done) {
        const complete = mergeNewsGeoPoints([], all, maxPerRegion);
        // Keep only points whose full known input set is still current.
        setProjection(previous => {
          const current = currentPoints(previous, versions);
          return { points: read.waiting || read.failed ? mergeNewsGeoPoints(current, complete, maxPerRegion) : settleNewsProjection(current, complete, maxPerRegion), versions };
        });
        onStatus(read.failed ? `${read.failed} article places could not be read. They are asked again.` : read.waiting ? `Reading ${read.waiting} article places` : null);
        if (all.length || !read.waiting) setReady(true);
        return;
      }
      if (all.length > sent && (!sentAt || now - sentAt > 250)) { const more = all.slice(sent); sent = all.length; sentAt = now; setProjection(previous => ({ points: mergeNewsGeoPoints(currentPoints(previous, versions), more, maxPerRegion), versions })); }
      handle = requestGeoIdleCallback(step);
    };
    // An empty list does not wait for a quiet moment.
    if (!shown.current && places.size) step({ didTimeout: true, timeRemaining: () => 8 }); else handle = requestGeoIdleCallback(step);
    return () => { if (handle !== null) cancelGeoIdleCallback(handle); };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `read` names its list; the list names the articles, texts and mode
  }, [active, read, wishes]);

  return { points, ready, /** Reports whose place is asked. */ waiting: read.waiting, failed: read.failed, retry };
}
