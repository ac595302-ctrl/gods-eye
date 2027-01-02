import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { create } from "zustand";
import type { Article } from "../../../../store/useNewsStore";
import { isPromotionalNews } from "../../../../shared/newsPromotion";
import { publicationTime } from "../../shared/publicationFreshness";
import {
  useForYouStore,
  type GlobalForYouPreferences,
} from "../../../../store/useForYouStore";
import { articleMatchesFeedCategory } from "../feedCategoryMatch";
import {
  hasDiscoveryMediaAccess,
  mergeDiscoveryArticlePool,
} from "./discoveryArticlePool";
import {
  discoveryArticleKey,
  discoveryRankingInput,
} from "./useDiscoveryRanking";
import {
  assembleGlobalForYouFeedFromScores,
  buildGlobalForYouFeed,
  scoreGlobalArticle,
} from "./forYouFeed";
import { useScreenShown } from "../../../../platform/sessions/screenShown";
type Edition = {
  pool: Article[];
  category: string;
  limit: number;
  keys: string[];
  pending: string[] | null;
  preferenceKey: string;
};
const useEdition = create<Edition>(() => ({
  pool: [],
  category: "ALL",
  limit: 64,
  keys: [],
  pending: null,
  preferenceKey: "",
}));
let feedOwners = 0, inputKey = "";
// A missing photo must never move an older article ahead of breaking reports.
const order = (articles: Article[]) => articles.map(discoveryArticleKey);
/** An update is worth offering when new stories enter the edition, not when a late score moves the same stories around. */
const newKeys = (current: string[], next: string[]) => {
  const shown = new Set(current);
  return next.filter((key) => !shown.has(key));
};
export function changesEdition(current: string[], next: string[]) {
  return newKeys(current, next).length > 0;
}
/** With no input for two minutes nobody is reading: the new edition replaces the old one instead of waiting. */
const IDLE_MS = 120_000;
let lastInput = Date.now();
if (typeof document !== "undefined")
  for (const event of ["pointerdown", "pointermove", "wheel", "keydown"])
    document.addEventListener(event, () => (lastInput = Date.now()), {
      capture: true,
      passive: true,
    });
const readerActive = () => Date.now() - lastInput < IDLE_MS;
function selectedPool(state: Edition, articles = state.pool) {
  return articles.filter((article) =>
    articleMatchesFeedCategory(article, state.category, true),
  );
}
function effectivePreferences(state: Edition, preferences: GlobalForYouPreferences) {
  return state.category === "ALL" ? preferences : { ...preferences, topics: [state.category] };
}
// Compare what could actually lead this edition. A newer blocked, foreign or
// scheduled item must neither displace a report nor veto a valid update.
export function forYouLeadTime(articles: Article[], now: number) {
  const state = useEdition.getState();
  const candidates = selectedPool(state, articles).filter(article =>
    article.title && discoveryArticleKey(article) && hasDiscoveryMediaAccess(article));
  const [lead] = buildGlobalForYouFeed(candidates, effectivePreferences(state, useForYouStore.getState().global), 1);
  return lead ? publicationTime(lead, now) : 0;
}
function score(preferences: GlobalForYouPreferences, requested = false) {
  const state = useEdition.getState(),
    pool = selectedPool(state),
    effective = effectivePreferences(state, preferences);
  const preferenceKey = JSON.stringify(effective),
    key =
      state.category +
      "|" +
      state.limit +
      "|" +
      preferenceKey +
      "|" +
      discoveryRankingInput(pool);
  if (inputKey === key) {
    if (requested && state.pending) useEdition.setState({ keys: state.pending, pending: null });
    return;
  }
  inputKey = key;
  // publish() has deduplicated and sorted the pool by publication time.
  // Once the edition is full, only timestamp ties and rows still being read
  // can affect it. Promotions never consume a place ahead of editorial news.
  const pause = !requested && readerActive() && state.preferenceKey === preferenceKey;
  const shown = new Set(pause ? state.keys : []);
  const scored: Array<{article: Article; score: number}> = [];
  const now = Date.now();
  let eligible = 0;
  let cutoff: number | undefined;
  for (const article of pool) {
    if (cutoff !== undefined && publicationTime(article, now) < cutoff) {
      if (!shown.size) break;
      if (!shown.has(discoveryArticleKey(article))) continue;
    }
    const score = scoreGlobalArticle(article, effective);
    if (score < 0) continue;
    scored.push({article, score});
    if (cutoff === undefined && !isPromotionalNews(article) && ++eligible === state.limit) {
      cutoff = publicationTime(article, now);
    }
  }
  const next = order(assembleGlobalForYouFeedFromScores(scored, state.limit));
  if (shown.size) {
    const retained = scored.filter(({ article }) => shown.has(discoveryArticleKey(article)));
    // A reissued URL can move up even though its key has not changed. Only
    // genuinely new arrivals above the current lead need a reading pause.
    if (retained.length && next.length && !shown.has(next[0])) {
      useEdition.setState({
        keys: order(assembleGlobalForYouFeedFromScores(retained, state.limit)),
        pending: next,
        preferenceKey,
      });
      return;
    }
  }
  useEdition.setState({ pending: null, keys: next, preferenceKey });
}
function publish(articles: Article[], fromFeed: boolean, requested: boolean) {
  if (!fromFeed && feedOwners) return;
  const now = Date.now();
  const pool = mergeDiscoveryArticlePool(articles)
    .filter(
      (article) =>
        article.title &&
        discoveryArticleKey(article) &&
        !(Date.parse(article.pubDate || "") > now) &&
        hasDiscoveryMediaAccess(article),
    )
    .sort((a, b) => publicationTime(b, now) - publicationTime(a, now))
    .slice(0, 1000);
  // Retain new canonical metadata without restarting semantic ranking work.
  useEdition.setState({ pool });
  score(useForYouStore.getState().global, requested);
}
/** The stories that For You shows now. A page that is about to publish a newer list adds them to it, before its filters: a
 * newer first page without them took the lead story away from the reader (22 Dec 2026). */
export function forYouStories(): Article[] {
  const { keys, pending, pool } = useEdition.getState();
  if (!keys.length) return [];
  const shown = new Set(pending ? [...keys, ...pending] : keys);
  return pool.filter((article) => shown.has(discoveryArticleKey(article)));
}
export function useForYouEdition(articles?: Article[], fromFeed = false, refresh = 0) {
  const shown = useScreenShown();
  const acceptedRefresh = useRef(refresh);
  const adoptShared = useRef(false);
  const state = useEdition(),
    preferences = useForYouStore((store) => store.global);
  // A route kept mounted out of sight does not own the visible edition.
  useLayoutEffect(() => {
    if (!fromFeed || !shown) return;
    feedOwners++;
    return () => { feedOwners--; };
  }, [fromFeed, shown]);
  useLayoutEffect(() => {
    if (!articles || !shown) return;
    const requested = acceptedRefresh.current !== refresh;
    if (!fromFeed && feedOwners && requested) adoptShared.current = true;
    publish(articles, fromFeed, requested);
    acceptedRefresh.current = refresh;
  }, [articles, fromFeed, refresh, shown]);
  // A simultaneously visible full feed applies additional filters to the
  // shared Command Center cache. Adopt its filtered result after layout.
  useEffect(() => {
    if (!adoptShared.current) return;
    adoptShared.current = false;
    score(useForYouStore.getState().global, true);
  }, [refresh, shown]);
  useLayoutEffect(
    () => score(preferences),
    [preferences, state.category, state.limit],
  );
  const stories = useMemo(() => {
    const pool = selectedPool(state),
      byKey = new Map(
        pool.map((article) => [discoveryArticleKey(article), article]),
      );
    const effective = effectivePreferences(state, preferences);
    return state.keys.flatMap((key) => {
      const article = byKey.get(key);
      return article && scoreGlobalArticle(article, effective) >= 0
        ? [article]
        : [];
    });
  }, [state.pool, state.keys, state.category, preferences]);
  return {
    stories,
    category: state.category,
    /** Stories of the waiting edition that the one on screen does not show. */
    waiting: state.pending ? newKeys(state.keys, state.pending).length : 0,
    chooseCategory: (category: string) => useEdition.setState({ category }),
    more: (limit: number) => {
      if (limit > useEdition.getState().limit)
        useEdition.setState({ limit: Math.min(limit, 500) });
    },
    showUpdates: () => {
      const current = useEdition.getState();
      if (current.pending)
        useEdition.setState({ keys: current.pending, pending: null });
    },
  };
}
