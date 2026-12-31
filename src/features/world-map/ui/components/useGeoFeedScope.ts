import type { ReadingItem } from '../../../../platform/readingList';
import { inReadingList, type MapReadingFrom } from '../newsReader';
import { useEffect, useRef, useState } from 'react';
import type { Article } from '../../../../store/useNewsStore';
import { useAppStore } from '../../../../store/useAppStore';
import { fetchNewsFeed } from '../../../../utils/newsFeedClient';
import { loadFeedTopics, useFeedTopics } from '../../../global-feed/ui/topics/feedTopicsClient';
import { extractNewsGeoPointBatch, newsArticlePlaceItem, type NewsGeoPoint } from '../../runtime/geographic-data/newsGeoExtraction';
import { normalizeMapArticle } from '../normalizeMapArticle';
import { articlePlaceKey } from '../../runtime/geographic-data/articlePlaceRequest';
import type { MediaSourceArea } from '../../../../shared/mediaSourceArea';
import { fetchArticlePlaces } from '../articlePlaces';

export const GEO_FEED_SCOPE_PAGE = 30;
export type GeoFeedScopeRow = { article: Article; point: NewsGeoPoint | null; sourceArea?: MediaSourceArea };
export type GeoFeedScopeState = { status: 'idle' | 'loading' | 'ready' | 'failed'; key: string; rows: GeoFeedScopeRow[]; error?: string; placesFailed?: boolean };

/** The Live Geo Feed's topic, niche and keyword scope (owner, 17 Dec 2026: World Map's separate left Feed panel moves
 * into the Live Geo Feed). With no topic and no search the feed shows the map's own located wire. A topic, a niche or a
 * search reads the operator's own topic record (the one versioned record Global Feed edits) through the same feed route,
 * so the stories match Global Feed; each story's place comes from the server's place resolver. A story with no place is
 * listed as unplaced and opens in Reader: no place is guessed. Choosing a scope runs no model and writes nothing. */
export function useGeoFeedScope() {
  const { set } = useFeedTopics();
  useEffect(() => { void loadFeedTopics(); }, []);
  const topics = set.topics;
  const [topicId, setTopicId] = useState('');
  const topic = topics.find((item) => item.id === topicId);
  const [nicheId, setNicheId] = useState('');
  const niche = topic?.niches.find((item) => item.id === nicheId);
  const [search, setSearch] = useState('');
  const scoped = Boolean(topic || search);
  const key = scoped ? [topic?.id || 'WORLD', niche?.id || '', search, set.revision].join('\u0001') : '';
  const [feed, setFeed] = useState<GeoFeedScopeState>({ status: 'idle', key: '', rows: [] });

  const requested = useRef('');
  const [turn, setTurn] = useState(0);
  function refresh() {
    requested.current = key;
    setTurn(previous => previous + 1);
  }
  useEffect(() => {
    const forced = requested.current === key;
    requested.current = '';
    if (!scoped) { setFeed({ status: 'idle', key: '', rows: [] }); return; }
    const owner = new AbortController();
    // A new scope never shows the last scope's stories under its name.
    setFeed(previous => ({ status: 'loading', key, rows: previous.key === key ? previous.rows : [] }));
    // Every region: the server reads "global" as all of them ("all" was an unknown region that dropped every source).
    const params = new URLSearchParams({ topic: topic?.id || 'WORLD', page: '0', pageSize: String(GEO_FEED_SCOPE_PAGE), region: 'global', language: 'any' });
    if (forced) params.set('refresh', '1');
    if (topic) params.set('topics', String(set.revision));
    if (niche) params.set('niche', niche.id);
    if (search) params.set('includeKeywords', search);
    void (async () => {
      try {
        const data = await fetchNewsFeed(`/api/news/feed?${params.toString()}`, { signal: owner.signal });
        const raw: unknown[] = Array.isArray(data?.articles) ? data.articles : [];
        const articles = raw.slice(0, GEO_FEED_SCOPE_PAGE).map((item, index) => normalizeMapArticle(item as Partial<Article>, index));
        const signal = AbortSignal.any([owner.signal, AbortSignal.timeout(15_000)]);
        let placesFailed = false;
        const places = await fetchArticlePlaces(articles.map(article => newsArticlePlaceItem(article)), signal)
          .catch(() => { placesFailed = true; return new Map(); });
        if (owner.signal.aborted) return;
        setFeed({ status: 'ready', key, placesFailed, rows: articles.map((article) => ({
          article, point: extractNewsGeoPointBatch({ articles: [article], places })[0] || null,
          sourceArea: places.get(articlePlaceKey(article))?.sourceArea,
        })) });
      } catch (error) {
        if (owner.signal.aborted) return;
        setFeed(previous => ({ status: 'failed', key, rows: previous.key === key ? previous.rows : [], error: error instanceof Error ? error.message : 'The feed could not be read.' }));
      }
    })();
    return () => owner.abort();
    // `key` names every input of the request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, turn]);

  const current = feed.key === key;
  return {
    topics, topic, niche, search, scoped, current, feed, refresh,
    label: niche?.label || topic?.label || (search ? 'all topics' : 'Located now'),
    chooseTopic: (id: string) => { setTopicId(id); setNicheId(''); },
    chooseNiche: setNicheId,
    setSearch: (value: string) => setSearch(value.trim().slice(0, 80)),
  };
}

/** Opens a story that names no place in the Secure Reader, as Global Feed does. */
export function useOpenArticleInReader() {
  const openWindow = useAppStore((state) => state.openWindow);
  return (article: Article, from?: MapReadingFrom) => openWindow('reader', 'SECURE READER PROTOCOL', inReadingList(unplacedStory(article), from));
}

export function unplacedStory(article: Article): ReadingItem & Record<string, unknown> {
  return {
    id: article.id, title: article.title, link: article.link || article.url, url: article.url || article.link, pubDate: article.pubDate || '',
    source: article.source, sourceId: article.sourceId || 'world-map', contentSnippet: article.contentSnippet || '', image: article.image || '', category: article.category || 'world',
    canonicalArticleId: article.canonicalArticleId, canonicalRevisionId: article.canonicalRevisionId, canonicalStoryId: article.canonicalStoryId, tags: ['world-map', 'geo-feed'],
  };
}
