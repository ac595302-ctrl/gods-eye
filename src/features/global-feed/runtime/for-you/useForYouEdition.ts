import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { create } from "zustand";
import type { Article } from "../../../../store/useNewsStore";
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
  scoreGlobalArticle,
} from "./forYouFeed";
import { scheduleForYouScoring } from "./forYouScoringScheduler";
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
let feedOwners = 0,
  inputKey = "",
  cancel: (() => void) | undefined,
  generation = 0;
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
function selectedPool(state: Edition) {
  return state.pool.filter((article) =>
    articleMatchesFeedCategory(article, state.category, true),
  );
}
function score(preferences: GlobalForYouPreferences, requested = false) {
  const state = useEdition.getState(),
    pool = selectedPool(state),
    effective =
      state.category === "ALL"
        ? preferences
        : { ...preferences, topics: [state.category] };
  const preferenceKey = JSON.stringify(effective),
    key =
      state.category +
      "|" +
      state.limit +
      "|" +
      preferenceKey +
      "|" +
      discoveryRankingInput(pool);
  if (!requested && inputKey === key) return;
  inputKey = key;
  cancel?.();
  const owner = ++generation;
  const scored = pool
    .map((article) => ({
      article,
      score: scoreGlobalArticle(article, effective),
    }))
    .filter((entry) => entry.score >= 0);
  const eligible = new Set(
    scored.map((entry) => discoveryArticleKey(entry.article)),
  );
  const retained =
    state.preferenceKey === preferenceKey
      ? state.keys.filter((key) => eligible.has(key))
      : [];
  // The first edition for these interests is ranked at once from the scores above: the newest stories stood on the page
  // for a moment and the ranked ones then took their places (22 Dec 2026).
  if (requested || !retained.length) {
    useEdition.setState({
      pending: null,
      keys: order(assembleGlobalForYouFeedFromScores(scored, state.limit)),
      preferenceKey,
    });
    return;
  }
  // A waiting edition stays offered while it is ranked again: clearing it here made "Updated stories available" appear
  // and disappear with every article that arrived (owner, 30 Nov 2026).
  useEdition.setState({ keys: retained, preferenceKey });
  cancel = scheduleForYouScoring(
    pool,
    effective,
    (result) => {
      if (owner !== generation) return;
      const next = order(result),
        current = useEdition.getState();
      // A short edition can still have a new lead. Appending that lead to
      // the bottom made it invisible and suppressed the new-stories button.
      if (next.length && !retained.includes(next[0])) {
        useEdition.setState(readerActive() ? { pending: next } : { pending: null, keys: next });
      } else if (retained.length < Math.min(state.limit, pool.length))
        useEdition.setState({
          keys: [...new Set([...retained, ...next])].slice(0, state.limit), pending: null,
        });
      else
        useEdition.setState(
          !readerActive() && changesEdition(current.keys, next)
            ? { pending: null, keys: next }
            : { pending: changesEdition(current.keys, next) ? next : null },
        );
    },
    state.limit,
    undefined,
    { foreground: true },
  );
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
  const { keys, pool } = useEdition.getState();
  if (!keys.length) return [];
  const shown = new Set(keys);
  return pool.filter((article) => shown.has(discoveryArticleKey(article)));
}
export function useForYouEdition(articles?: Article[], fromFeed = false, refresh = 0) {
  const acceptedRefresh = useRef(refresh);
  const state = useEdition(),
    preferences = useForYouStore((store) => store.global);
  useEffect(() => {
    if (fromFeed) feedOwners++;
    return () => {
      if (fromFeed) feedOwners--;
    };
  }, [fromFeed]);
  // Before the page is painted: its first picture already has these stories in their order.
  useLayoutEffect(() => {
    if (!articles) return;
    publish(articles, fromFeed, acceptedRefresh.current !== refresh);
    acceptedRefresh.current = refresh;
  }, [articles, fromFeed, refresh]);
  useLayoutEffect(
    () => score(preferences),
    [preferences, state.category, state.limit],
  );
  const stories = useMemo(() => {
    const pool = selectedPool(state),
      byKey = new Map(
        pool.map((article) => [discoveryArticleKey(article), article]),
      );
    const effective =
      state.category === "ALL"
        ? preferences
        : { ...preferences, topics: [state.category] };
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
