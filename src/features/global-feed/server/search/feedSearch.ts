import type { Express, RequestHandler } from 'express';
import type { WorldMemoryObject } from '../../../../types/worldMemory';
import type { UnifiedMemorySearchInput, UnifiedMemorySearchResult } from '../../../../platform/memory/server/search/unifiedMemorySearch';
import { createHttpRequestLifetime } from '../../../../server/httpRequestLifetime';
import { coverageOf, coversQuestion, normalizeName, QUESTION_STOP_WORDS as STOP } from '../../../../shared/questionCoverage';
import { nameSkeleton } from '../../../../platform/memory/server/search/lexicalRecordSearch';
import { readUpcomingMemory, type UpcomingMemoryReads } from '../timeline/upcomingProjection';

/** One search across every Global Feed tab (owner, 24 Nov 2026: "unified memory search across Watch, Social, For You,
 * Live Feed, Live Wire, Coverage Lens, Timeline, Memory Review … e.g. New York Giants"). Reads only what is already
 * retained: canonical articles through the retained Feed index, and videos, social posts, people and organizations
 * through the canonical Unified Memory search. No provider or model is called for a search.
 *
 * Names: a team is found under its full name, short name and code ("New York Giants", "Giants", "NYG") from the team
 * lists the Sports desk already reads; nothing here lists teams. A short name shared by teams ("Giants": New York, San
 * Francisco) is returned as choices, never merged. People and organizations are matched by the Memory search's own
 * names, aliases and spellings (Zelensky, Zelenskyy). */
export type TeamName = { name: string; shortName: string; abbreviation: string; league: string; logo?: string };
export type FeedSearchCard = { id: string; title: string; summary?: string; url?: string; publishedAt?: string; source?: string; image?: string; meta?: Record<string, unknown> };
type Article = { id: string; title: string; link?: string; url?: string; pubDate?: string; source?: string; contentSnippet?: string; image?: string } & Record<string, unknown>;
type Deps = {
  read: RequestHandler;
  searchArticles(query: string, signal: AbortSignal): Promise<Article[]>;
  searchMemory(input: UnifiedMemorySearchInput, signal: AbortSignal): Promise<UnifiedMemorySearchResult | null>;
  teams(): Promise<TeamName[]>;
  teamsWaitMs?: number;
  /** Newest retained records of one subtype (Unified Memory catalog, live records only). */
  listRecords?(subtype: string, limit: number): Promise<WorldMemoryObject[]> | WorldMemoryObject[];
  /** Full records for ids the search already allowed (search hits carry compact metadata). The server reads them on
   * the Memory read connection: up to 200 cold records on the request thread held every other request (17 Dec 2026). */
  objectsByIds?(ids: string[], signal: AbortSignal): Promise<WorldMemoryObject[]> | WorldMemoryObject[];
  upcomingMemory?: UpcomingMemoryReads;
};

const containsPhrase = (text: string, phrase: string) => !!phrase && ` ${text} `.includes(` ${phrase} `);
/** Every word of a phrase appears as a word in the text ("New York Giants" needs new, york and giants). Native check
 * on 24 Nov: ranked candidates that shared only "New York" (Huawei, Giuliani, Hochul) were listed for the team. */
export function mentions(text: string, phrase: string) {
  const tokens = normalizeName(text).split(' '), words = normalizeName(phrase).split(' ').filter((word) => word.length > 1 && !STOP.has(word));
  const exact = new Set(tokens), skeletons = new Set(tokens.filter((token) => token.length >= 5).map(nameSkeleton));
  // A name of five or more letters also matches its other spellings (Zelensky, Zelenskyy), as the Memory search does.
  return words.length > 0 && words.every((word) => exact.has(word) || (word.length >= 5 && skeletons.has(nameSkeleton(word))));
}
const recordText = (object: WorldMemoryObject) => { const m = (object.metadata || {}) as Record<string, any>; return [object.displayLabel, object.description, Array.isArray(m.hashtags) ? m.hashtags.join(' ') : '', m.channel?.name, m.author?.displayName, m.author?.handle].filter(Boolean).join(' '); };

/** Teams the query names: by full name (also inside a longer query), by a short name of four or more letters, or by a
 * code of three or more letters. */
export function matchTeams(query: string, teams: TeamName[]): TeamName[] {
  const asked = normalizeName(query);
  if (!asked) return [];
  const found = teams.filter((team) => {
    const name = normalizeName(team.name), short = normalizeName(team.shortName), code = normalizeName(team.abbreviation);
    return asked === name || containsPhrase(asked, name) || (short.length >= 4 && asked === short) || (code.length >= 3 && asked === code);
  });
  return found.filter((team, index) => found.findIndex((other) => other.name === team.name && other.league === team.league) === index).slice(0, 4);
}

/** The phrases searched: the query as typed, then each named team's full name and code. */
export function searchPhrases(query: string, teams: TeamName[]): string[] {
  const phrases = [query.trim(), ...teams.flatMap((team) => [team.name, ...(normalizeName(team.abbreviation).length >= 3 ? [team.abbreviation] : [])])];
  return phrases.filter((phrase, index) => phrase && phrases.findIndex((other) => normalizeName(other) === normalizeName(phrase)) === index).slice(0, 6);
}

const text = (value: unknown, limit = 400) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, limit) : undefined;
const meta = (object: WorldMemoryObject) => (object.metadata || {}) as Record<string, any>;
/** The words of a Bluesky post from its record description (line one says who posted; the words follow). */
const postWords = (description: string) => description.split('\n').slice(1).filter((line) => !/^(Linked:|Images:|Video|Quotes @|\d+ likes,)/.test(line)).join(' ');
export function cardFor(object: WorldMemoryObject): { group: 'videos' | 'posts' | 'people' | 'more' | null; card: FeedSearchCard } {
  const m = meta(object), subtype = String(object.subtype || '').toLowerCase();
  const base: FeedSearchCard = { id: object.id, title: object.displayLabel || object.canonicalKey || 'Record', summary: text(object.description, 280), publishedAt: text(m.publishedAt, 40), url: text(m.url, 600) };
  if (subtype === 'video') return { group: 'videos', card: { ...base, title: text(String(object.displayLabel || '').replace(/ · [^·]+$/, ''), 300) || base.title, image: text(m.thumbnail, 600), source: text(m.channel?.name, 120),
    meta: { key: object.canonicalKey, platform: m.platform, videoRetention: m.videoRetention, platformId: Object.values(object.identifiers || {})[0], channel: m.channel, live: m.live, knownAt: text(m.knownAt, 40),
      ...(m.liveDetails && typeof m.liveDetails === 'object' ? { liveDetails: Object.fromEntries(
        ['scheduledStart', 'actualStart', 'actualEnd'].flatMap(key => {
          const value = (m.liveDetails as Record<string, unknown>)[key];
          return typeof value === 'string' && value.length <= 64 && Number.isFinite(Date.parse(value)) ? [[key, value]] : [];
        }),
      ) } : {}),
      duration: m.duration, stats: m.stats, hashtags: m.hashtags, categories: m.categories } } };
  if (subtype === 'social_post') return { group: 'posts', card: { ...base, title: text(postWords(String(object.description || '')), 300) || base.title, source: text(m.author?.displayName || m.author?.handle, 120), image: text(m.images?.[0]?.thumb || m.image, 600),
    meta: { uri: object.identifiers?.xPostId ? `x:${object.identifiers.xPostId}` : object.identifiers?.blueskyUri, platform: m.platform, author: m.author, stats: m.stats, publisherRating: m.publisherRating } } };
  if (subtype === 'news_article') return { group: null, card: base };
  if (object.kind === 'entity' && ['person', 'organization', 'company', 'online_account'].includes(subtype)) return { group: 'people', card: { ...base, source: subtype === 'person' ? 'Person' : subtype === 'online_account' ? 'Account' : 'Organization', image: text(m.avatar, 600) } };
  if (['evidence', 'entity', 'event'].includes(object.kind)) return { group: 'more', card: { ...base, source: subtype.replace(/_/g, ' ') || object.kind } };
  return { group: null, card: base };
}

/** Publisher posts in turn from left, centre and right (newest first within each side), at most `limit`. */
export function balancedPosts(cards: FeedSearchCard[], limit: number) {
  const sides = (['left', 'center', 'right'] as const).map((lean) => cards.filter((card) => { const rating = card.meta?.publisherRating as { lean?: string; bias?: string } | undefined; return rating?.lean === lean && rating.bias !== 'not rated'; })
    .sort((a, b) => String(b.publishedAt || '').localeCompare(String(a.publishedAt || ''))));
  const out: FeedSearchCard[] = [];
  for (let index = 0; out.length < limit && sides.some((side) => index < side.length); index += 1) for (const side of sides) if (side[index] && out.length < limit) out.push(side[index]);
  return out;
}

export { coverageOf, coversQuestion, normalizeName };

export function registerFeedSearchRoutes(app: Express, deps: Deps) {
  // On demand only: project existing Memory observations without starting any provider or model work.
  app.get('/api/global-feed/timeline/upcoming', deps.read, async (req, res) => {
    if (!deps.upcomingMemory) return void res.status(503).json({ error: 'Memory schedules are unavailable.' });
    const category = String(req.query.category || 'ALL').toUpperCase();
    if (!['ALL', 'WORLD', 'TECHNOLOGY', 'FINANCE', 'SPORTS', 'CYBERSECURITY'].includes(category)) return void res.status(400).json({ error: 'Unknown Timeline category.' });
    const lifetime = createHttpRequestLifetime(req, res);
    try {
      const result = await readUpcomingMemory(deps.upcomingMemory, category, lifetime.signal);
      if (!lifetime.signal.aborted) { res.setHeader('Cache-Control', 'no-store'); res.json(result); }
    } catch { if (!lifetime.signal.aborted) res.status(503).json({ error: 'Memory schedules could not be read.' }); }
    finally { lifetime.dispose(); }
  });
  // Timeline's videos and Bluesky posts (owner, 24 Nov 2026), read from Unified Memory, newest first, bounded. Videos
  // follow their section; publishers' posts are general news and appear under All and World.
  app.get('/api/global-feed/timeline/retained', deps.read, async (req, res) => {
    if (!deps.listRecords) return void res.status(503).json({ error: 'Memory is unavailable.' });
    const category = String(req.query.category || 'ALL').toUpperCase();
    try {
      const wantsPosts = category === 'ALL' || category === 'WORLD';
      const [videoRecords, postRecords] = await Promise.all([deps.listRecords('video', 120), wantsPosts ? deps.listRecords('social_post', 300) : []]);
      const videos = videoRecords.map((object) => cardFor(object).card).filter((card) => category === 'ALL' || (Array.isArray(card.meta?.categories) && card.meta!.categories.includes(category))).slice(0, 60);
      // Publishers' own posts only (replies read with a thread are kept in Memory but are not publisher posts), taken in
      // turn from each side of the app's source ratings so the newest batch of one publisher cannot fill the list
      // (native check, 24 Nov: all 60 were the New York Post).
      const posts = wantsPosts ? balancedPosts(postRecords.map((object) => cardFor(object).card), 60) : [];
      res.setHeader('Cache-Control', 'no-store');
      res.json({ category, videos, posts, readAt: new Date().toISOString() });
    } catch { res.status(503).json({ error: 'Memory is unavailable.' }); }
  });
  app.get('/api/global-feed/search', deps.read, async (req, res) => {
    const query = String(req.query.q || '').trim().slice(0, 200);
    if (query.length < 2) return void res.status(400).json({ error: 'Type at least two characters.' });
    const lifetime = createHttpRequestLifetime(req, res), signal = lifetime.signal;
    try {
      // Team lists come from the Sports desk's cached reads; a cold list is not waited for long.
      let teamsReady = true, timer: ReturnType<typeof setTimeout> | undefined;
      const teams = await Promise.race([deps.teams().catch(() => [] as TeamName[]), new Promise<TeamName[]>((resolve) => { timer = setTimeout(() => { teamsReady = false; resolve([]); }, deps.teamsWaitMs ?? 2500); })]);
      clearTimeout(timer);
      const named = matchTeams(query, teams), phrases = searchPhrases(query, named);
      const searched = await Promise.all(phrases.slice(0, 4).map((phrase) => deps.searchMemory({ query: phrase, mode: 'keyword', limit: 50 }, signal).catch(() => null)));
      const memory = searched.filter(Boolean) as UnifiedMemorySearchResult[];
      // Hits keep the search's order; each must mention every word of the name it was found under, read from its full
      // record (the search returns compact records without stills, authors or counts).
      const found: Array<{ id: string; phrases: string[] }> = [];
      searched.forEach((result, index) => { for (const hit of result?.hits || []) { const known = found.find((entry) => entry.id === hit.object.id); if (known) known.phrases.push(phrases[index]); else found.push({ id: hit.object.id, phrases: [phrases[index]] }); } });
      const compact = new Map(memory.flatMap((result) => result.hits.map((hit) => [hit.object.id, hit.object] as const)));
      let full = new Map<string, WorldMemoryObject>();
      try { full = new Map(((await deps.objectsByIds?.(found.slice(0, 200).map((entry) => entry.id), signal)) || []).map((object) => [object.id, object])); } catch { /* compact records still list */ }
      const groups = { videos: [] as FeedSearchCard[], posts: [] as FeedSearchCard[], people: [] as FeedSearchCard[], more: [] as FeedSearchCard[] };
      for (const entry of found) {
        const object = full.get(entry.id) || compact.get(entry.id);
        if (!object || !entry.phrases.some((phrase) => mentions(recordText(object), phrase))) continue;
        const { group, card } = cardFor(object);
        if (group && groups[group].length < (group === 'more' ? 12 : 40)) groups[group].push(card);
      }
      // Other spellings the Memory search used (Zelenskyy for Zelensky) also search the articles.
      const spellings = [...new Set(memory.flatMap((result) => result.spellings || []))].slice(0, 2);
      const articlePhrases = [...phrases, ...spellings].filter((phrase, index, all) => all.findIndex((other) => normalizeName(other) === normalizeName(phrase)) === index).slice(0, 5);
      const words = (article: Article) => `${article.title} ${article.contentSnippet || ''}`;
      const articleRows = await Promise.all(articlePhrases.map((phrase) => deps.searchArticles(phrase, signal).catch(() => [] as Article[])));
      const articleLists = articleRows.map((rows, index) => rows.filter((article) => mentions(words(article), articlePhrases[index])));
      const articles = [...new Map(articleLists.flat().map((article) => [article.id, article])).values()]
        .sort((a, b) => String(b.pubDate || '').localeCompare(String(a.pubDate || ''))).slice(0, 60);
      // Reports about the same thing in other words ("Canada cyberattack": a Canadian government, an A.I. attack). Listed apart,
      // the ones that cover most of the question first; a team's short name or code stays an exact name.
      const listed = new Set(articles.map((article) => article.id)), eachWord = named.length ? [] : await relatedRows(query, deps, signal);
      const related = named.length ? [] : [...new Map([...articleRows.flat(), ...eachWord].map((article) => [article.id, article])).values()]
        .filter((article) => !listed.has(article.id) && coversQuestion(words(article), query))
        .map((article) => ({ article, share: coverageOf(words(article), query).share }))
        .sort((a, b) => b.share - a.share || String(b.article.pubDate || '').localeCompare(String(a.article.pubDate || ''))).slice(0, 30).map(({ article }) => article);
      if (signal.aborted) return;
      const byDate = (a: FeedSearchCard, b: FeedSearchCard) => String(b.publishedAt || '').localeCompare(String(a.publishedAt || ''));
      res.setHeader('Cache-Control', 'no-store');
      res.json({ query, phrases, spellings, teams: named, teamsReady,
        articles, related, videos: groups.videos.sort(byDate), posts: groups.posts.sort(byDate), people: groups.people, more: groups.more,
        senses: memory[0]?.senses, note: 'Saved results come from Unified Memory. New reports are looked up at publishers and on the web. No model runs.' });
    } catch (error) {
      if (!signal.aborted) res.status(503).json({ error: 'Search is unavailable right now. Try again.' });
    } finally { lifetime.dispose(); }
  });
}

/** Reports found by each word of the question alone, so that other forms of the other words can match them. */
async function relatedRows(query: string, deps: Deps, signal: AbortSignal) {
  const words = [...new Set(normalizeName(query).split(' ').filter((word) => word.length > 3 && !STOP.has(word)))].slice(0, 4);
  const stems = words.flatMap((word) => { const stem = word.slice(0, Math.max(4, Math.ceil(word.length * 0.8))); return stem === word ? [word] : [word, stem]; });
  return (await Promise.all(stems.slice(0, 6).map((word) => deps.searchArticles(word, signal).catch(() => [] as Article[])))).flat();
}

/** The team names the Sports desk reads (its own cached team lists, twelve hours), gathered once and shared. */
export function createTeamDirectory(read: () => Promise<TeamName[][]>, ttlMs = 12 * 3_600_000) {
  let cached: { at: number; teams: TeamName[] } | null = null, pending: Promise<TeamName[]> | null = null;
  return () => {
    if (cached && Date.now() - cached.at < ttlMs) return Promise.resolve(cached.teams);
    pending ||= read().then((lists) => { const teams = lists.flat(); if (teams.length) cached = { at: Date.now(), teams }; return teams; }).finally(() => { pending = null; });
    return pending;
  };
}
