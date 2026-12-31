import {useEffect, useMemo, useRef, useState} from 'react';
import type {Article} from '../../../../store/useNewsStore';
import type {GlobalForYouPreferences} from '../../../../store/useForYouStore';
import {scoreGlobalArticle} from './forYouFeed';
import {scheduleForYouScoring} from './forYouScoringScheduler';

export const discoveryArticleKey = (article: Article) => article.link || article.url || article.id;

// Canonical record/revision IDs and projection status do not affect ranking.
// Include the complete topic envelope: changing evidence with an unchanged
// digest must not silently retain an obsolete classification.
export function discoveryRankingInput(articles: Article[]) {
  return JSON.stringify(articles.map(article => [
    discoveryArticleKey(article), article.title, article.contentSnippet, article.source,
    article.sourceId, article.category, article.pubDate, Boolean(article.image),
    article.language, article.translation?.sourceLanguage, article.tags, article.feedScopeTags,
    article.sourceProfile?.country, article.sourceProfile?.bias, article.sourceProfile?.factuality,
    article.factualityRating, article.articleTopics,
  ]));
}

type Ranking = {preferences: string; keys: string[]; limit:number};
const sameOrder = (left: string[], right: string[]) => left.length === right.length
  && left.every((key, index) => key === right[index]);
const readingOrder = (articles: Article[]) => {
  const lead = articles.find(article => article.image);
  return (lead ? [lead, ...articles.filter(article => article !== lead)] : articles).map(discoveryArticleKey);
};

export function useDiscoveryRanking(pool: Article[], preferences: GlobalForYouPreferences, limit=36) {
  const input = useMemo(() => discoveryRankingInput(pool), [pool]);
  const preferenceKey = JSON.stringify(preferences);
  // A new object from a metadata write must not cancel/restart full-pool work.
  const latest = useRef({pool, preferences});
  latest.current = {pool, preferences};
  const [accepted, setAccepted] = useState<Ranking | null>(null);
  const [pending, setPending] = useState<Ranking | null>(null);
  const [working, setWorking] = useState(false);
  const acceptedRef = useRef(accepted);
  acceptedRef.current = accepted;

  useEffect(() => {
    const current = latest.current;
    setPending(null);
    if (!current.pool.length) {
      setAccepted({preferences: preferenceKey, keys: [],limit});
      setWorking(false);
      return;
    }
    setWorking(true);
    return scheduleForYouScoring(current.pool, current.preferences, result => {
      const ranking = {preferences: preferenceKey, keys: readingOrder(result),limit};
      const previous = acceptedRef.current;
      if (!previous || previous.preferences !== preferenceKey || !previous.keys.length) setAccepted(ranking);
      else if(previous.limit<limit||previous.keys.length<limit){
        const retained=previous.keys.filter(key=>current.pool.some(article=>discoveryArticleKey(article)===key&&scoreGlobalArticle(article,current.preferences)>=0));
        setAccepted({...ranking,keys:[...new Set([...retained,...ranking.keys])].slice(0,limit)});
      }else if (!sameOrder(previous.keys, ranking.keys)) setPending(ranking);
      setWorking(false);
    }, limit, undefined, {foreground: true});
  }, [input, preferenceKey,limit]);

  const currentByKey = useMemo(() => new Map(pool.map(article => [discoveryArticleKey(article), article])), [pool]);
  // Only score visible eligibility when actual ranking inputs change, never on
  // projection writes. Removed/withdrawn records disappear immediately.
  const visibleKeys = useMemo(() => {
    const current = latest.current;
    const keys = accepted?.preferences === preferenceKey ? accepted.keys : readingOrder(current.pool.slice(0, 40));
    const byKey = new Map(current.pool.map(article => [discoveryArticleKey(article), article]));
    return keys.filter(key => {
      const article = byKey.get(key);
      return article && scoreGlobalArticle(article, current.preferences) >= 0;
    }).slice(0, limit);
  }, [input, preferenceKey, accepted,limit]);
  return {
    stories: visibleKeys.flatMap(key => currentByKey.has(key) ? [currentByKey.get(key)!] : []),
    scoring: working && accepted?.preferences !== preferenceKey,
    updatesAvailable: pending?.preferences === preferenceKey,
    showUpdates: () => {
      if (pending?.preferences === preferenceKey) {setAccepted(pending); setPending(null);}
    },
  };
}
