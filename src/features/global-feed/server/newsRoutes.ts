import { regionalNewsWindows } from '../../world-map/runtime/regionalNewsWindows';
import { noteNewsSearch } from './ingestion/newsCollector';
import { decorateArticle, recoverNewsArticleImage } from './ingestion/unifiedNewsService';
import { findNewReports, findWideReports, wideReportsWaiting } from './search/newReports';
import {z} from 'zod';
import type express from 'express';
import type { RequestHandler } from 'express';
import crypto from 'node:crypto';
import { TLSSocket } from 'node:tls';
import { permitsUnauthenticatedLocalAccess } from '../../../server/requestAccessPolicy';
import { createHttpRequestLifetime } from '../../../server/httpRequestLifetime';
import type { FeedResearchSourceIndex } from '../../ask-ai/server/research/feedSources';
import {retainedFeedArticle} from './retainedFeedArticle';
import { newsTimeZone } from '../../ask-ai/server/research/feedOverview';
import { asOfBounds, asOfDayStart, validAsOfDay } from '../../../shared/researchAsOf';
import type { UnifiedNewsArticle, UnifiedNewsFeedOptions } from './ingestion/unifiedNewsService';
import { feedKeywordMatcher, feedTopicWidenMatcher, resolveFeedTopic, type FeedTopicSet } from '../shared/feedTopics';
import type { FeedResearchSource } from '../../ask-ai/server/research/feedSources';
import { coverageStoryPool } from './coverageStoryPool';
import { cardCoverage } from '../runtime/sources-review/cardCoverage';
type NewsServices = Pick<typeof import('./ingestion/unifiedNewsService'),
  'recoverNewsArticleImage' | 'getUnifiedNewsFeed' | 'getUnifiedNewsFeedPage' | 'getUnifiedNewsSources' | 'toLegacyGlobalArticle' | 'translateNewsTextBatch'>;
export type NewsRouteDependencies = Omit<NewsServices,'recoverNewsArticleImage'> & Partial<Pick<NewsServices,'recoverNewsArticleImage'>>
  & Partial<Pick<typeof import('./ingestion/unifiedNewsService'),'feedSessionArticles'|'getRegionalNewsWindows'>> & {
  newsApiLimiter: RequestHandler;
  searchApiLimiter: RequestHandler;
  requireSensitiveRead: RequestHandler;
  feedResearchSources: Pick<FeedResearchSourceIndex, 'register' | 'search'> & Partial<Pick<FeedResearchSourceIndex,'scope'|'get'|'retainImage'|'keywordScan'|'publishedBetween'>>;
  /** The operator's feed topics (shared/feedTopics.ts). Without it, topics are the built-in source pools only. */
  topics?: () => { read(): FeedTopicSet };
  searchGlobalFeedAcrossTopics(query: string, topic: string, limit: number, rapid?: boolean, signal?: AbortSignal): Promise<{
    topic: string; topicsSearched: string[]; articles: UnifiedNewsArticle[];
    analysis: unknown; diagnostics: unknown; generatedAt: string;
  }>;
};
/** How far back a topic's keyword scan reads retained articles (the feed shows recent reporting). */
const RETAINED_TOPIC_WINDOW_MS = 3 * 24 * 60 * 60 * 1000;
/** A retained article that matched a topic's keywords, shaped like a live one. Its stored presentation (topics, source
 * profile, place) comes along, and it is tagged with the topic so the browser keeps it under that button. */
function retainedTopicArticle(item: FeedResearchSource, topicId: string, base: string, category: string): UnifiedNewsArticle {
  const card = retainedFeedArticle(item) as Record<string, unknown>;
  const tags = Array.isArray(card.tags) ? card.tags.filter((tag): tag is string => typeof tag === "string") : [];
  const scope = Array.isArray(card.feedScopeTags) ? card.feedScopeTags.filter((tag): tag is string => typeof tag === "string") : [];
  return { ...card, id: item.id, title: item.title, link: item.url, url: item.url, pubDate: item.date, source: item.publisher,
    sourceId: typeof card.sourceId === "string" ? card.sourceId : "retained", contentSnippet: item.summary, image: item.image || "",
    category, tags, provider: card.provider === "google-news" || card.provider === "web-discovery" ? card.provider : "rss",
    feedScopeTags: [...new Set([...scope, `feed-category:${topicId}`, ...(base === "NONE" ? [] : [`feed-category:${base}`])])] } as UnifiedNewsArticle;
}

/** Feature routes share bounded publisher acquisition; injected transports support isolated qualification. */
export function registerNewsRoutes(app: express.Express, deps: NewsRouteDependencies) {
  const { newsApiLimiter, searchApiLimiter, requireSensitiveRead, feedResearchSources,
    getUnifiedNewsFeed, getUnifiedNewsFeedPage, getUnifiedNewsSources, toLegacyGlobalArticle,
    translateNewsTextBatch, searchGlobalFeedAcrossTopics, feedSessionArticles } = deps;
  app.post('/api/news/feed/articles/scope',requireSensitiveRead,searchApiLimiter,async(req,res)=>{
    const parsed=z.object({queries:z.array(z.string().trim().min(2).max(200)).max(16),urls:z.array(z.string().url().max(4000)).max(120),limit:z.number().int().min(1).max(200).default(200)}).strict().safeParse(req.body);
    if(!parsed.success){res.status(400).json({error:'Choose up to 16 search phrases and 120 source links.'});return;}
    if(!feedResearchSources.scope){res.status(503).json({error:'Retained feed scope is unavailable.'});return;}
    const lifetime=createHttpRequestLifetime(req,res);
    try{
    const result=await feedResearchSources.scope(parsed.data,lifetime.signal);
    res.setHeader('Cache-Control','no-store');res.json({articles:result.sources.map(retainedFeedArticle),truncated:result.truncated});
    }catch{if(!lifetime.signal.aborted)res.status(503).json({error:'Retained Feed sources are unavailable. Retry shortly.'});}finally{lifetime.dispose();}
  });

  // IDs must already belong to the host index; arbitrary URLs never reach acquisition.
  app.post('/api/news/feed/articles/media', requireSensitiveRead, newsApiLimiter, async (req,res) => {
    const locator=z.string().min(1).max(256);
    const parsed=z.object({ids:z.array(locator).min(1).max(8),larger:z.literal(true).optional(),
      revisions:z.array(z.object({id:locator,revision:locator}).strict()).max(8).optional()}).strict().safeParse(req.body);
    if(!parsed.success){res.status(400).json({error:'Choose up to eight known article IDs.'});return;}
    const revisions=new Map(parsed.data.revisions?.map(({id,revision})=>[id,revision]));
    if(revisions.size!==(parsed.data.revisions?.length??0)||[...revisions.keys()].some(id=>!parsed.data.ids.includes(id))){
      res.status(400).json({error:'Choose one revision per requested article.'});return;
    }
    const resolveImage=deps.recoverNewsArticleImage||recoverNewsArticleImage;
    const lifetime=createHttpRequestLifetime(req,res);
    try {
      const images=await Promise.all([...new Set(parsed.data.ids)].map(async id=>{
        const source=await feedResearchSources.get?.(id,lifetime.signal);
        const revision=revisions.get(id);
        if(!source||revision&&revision!==source.canonicalRevisionId)return {id,image:''};
        const answer=(image:string)=>revision?{id,image,revision}:{id,image};
        if(source.image&&!parsed.data.larger)return answer(source.image);
        const image=await resolveImage(source.url,lifetime.signal);
        lifetime.signal.throwIfAborted();
        // A larger photo for a large place is shown, not kept: the record keeps the photo that it came with.
        if(source.image){
          // The publisher read can outlive the source or its current revision.
          const now=await feedResearchSources.get?.(id,lifetime.signal);
          if(!now||now.url!==source.url||now.canonicalRevisionId!==source.canonicalRevisionId||now.canonicalArticleId!==source.canonicalArticleId)return {id,image:''};
          return answer(image);
        }
        return answer(image?await feedResearchSources.retainImage?.(source,image,lifetime.signal)||'':'');
      }));
      lifetime.signal.throwIfAborted();res.setHeader('Cache-Control','no-store');res.json({images});
    } catch(error) { if(!lifetime.signal.aborted)res.status(503).json({error:'Publisher media is unavailable.'}); }
    finally {lifetime.dispose();}
  });

  // BEGIN PRESERVED GLOBAL FEED
  app.get("/api/news/sources", (req, res) => {
    if (req.query.projection === 'map-windows-v1') {
      res.json(deps.getRegionalNewsWindows?.() ?? regionalNewsWindows(getUnifiedNewsSources()));
      return;
    }
    res.json({ sources: getUnifiedNewsSources() });
  });

  app.get('/api/news/feed/articles/search', requireSensitiveRead, async(req, res) => {
    const query = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 200) : '';
    if (query.length < 2) { res.json({ articles: [] }); return; }
    const lifetime=createHttpRequestLifetime(req,res);
    try{
    const articles = (await feedResearchSources.search(query, 100, false,true,lifetime.signal)).map(retainedFeedArticle);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ articles });
    }catch{if(!lifetime.signal.aborted)res.status(503).json({error:'Retained Feed search is unavailable. Retry shortly.'});}finally{lifetime.dispose();}
  });

  // The Feed as of a date (owner, 7 Dec 2026): saved reporting published by the end of that day in the reader's zone,
  // newest first, within the Published window counted back from it. Reads only what the app already holds.
  app.get('/api/news/feed/articles/published', requireSensitiveRead, async (req, res) => {
    const parsed = z.object({ asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), days: z.coerce.number().int().min(1).max(30).optional(),
      timeZone: newsTimeZone.optional(), offset: z.coerce.number().int().min(0).max(10_000).default(0), mapInvalidation: z.literal('1').optional() }).safeParse(req.query);
    if (!parsed.success) { res.status(400).json({ error: 'Choose a date and a window of up to 30 days.' }); return; }
    if (!feedResearchSources.publishedBetween) { res.status(503).json({ error: 'Saved reporting by date is unavailable.' }); return; }
    const zone = parsed.data.timeZone || 'UTC', day = validAsOfDay(parsed.data.asOf, Date.now(), zone);
    if (!day) { res.status(400).json({ error: 'Choose a date that is today or earlier.' }); return; }
    const bounds = asOfBounds(day, zone);
    const first = parsed.data.days ? new Date(Date.parse(day + 'T00:00:00Z') - (parsed.data.days - 1) * 86_400_000).toISOString().slice(0, 10) : undefined;
    const from = first ? asOfDayStart(asOfBounds(first, zone)) : 0;
    const lifetime = createHttpRequestLifetime(req, res);
    try {
      // Only the local app can request the authority locator. Remote or proxy
      // clients still get the ordinary article representation and recheck broadly.
      const mapInvalidation = parsed.data.mapInvalidation === '1' && permitsUnauthenticatedLocalAccess({
        remoteAddress: req.socket.remoteAddress, host: req.get('host'), origin: req.header('origin'),
        secFetchSite: req.header('sec-fetch-site'), secure: req.socket instanceof TLSSocket,
      });
      const page = await feedResearchSources.publishedBetween(from, bounds.end, parsed.data.offset, 60, lifetime.signal, mapInvalidation);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ articles: page.sources.map(source => ({ ...retainedFeedArticle(source), ...(mapInvalidation ? { mapMemorySourceId: source.worldMemorySourceId ?? null } : {}) })), nextOffset: page.nextOffset, asOf: day, from: from ? new Date(from).toISOString() : null, to: new Date(bounds.end).toISOString() });
    } catch { if (!lifetime.signal.aborted) res.status(503).json({ error: 'Saved reporting is unavailable. Retry shortly.' }); } finally { lifetime.dispose(); }
  });

  // Fetch News Feeds
  app.get("/api/news/feed", newsApiLimiter, async (req, res) => {
    const lifetime = createHttpRequestLifetime(req, res);
    // Which of this route's reads it was, for the slow-request line.
    res.locals.part = req.query.coverage === "1" ? (req.query.marks === "1" ? "card-marks" : req.query.kept === "1" ? "kept-stories" : "stories")
      : req.query.refresh === "1" ? "refresh" : typeof req.query.page !== "string" ? "whole-feed" : Number(req.query.page) > 0 ? "next-page" : "first-page";
    try {
      const topic = req.query.topic as string || 'WORLD';
      const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 220);
      const splitList = (value: unknown) => String(value || "")
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean)
        .slice(0, 80);
      const options: UnifiedNewsFeedOptions = {
        region: typeof req.query.region === "string" ? req.query.region : undefined,
        language: typeof req.query.language === "string" ? req.query.language : undefined,
        includeSources: splitList(req.query.includeSources),
        excludeSources: splitList(req.query.excludeSources),
        includeKeywords: splitList(req.query.includeKeywords),
        excludeKeywords: splitList(req.query.excludeKeywords),
      };
      // Feed topics (4 Dec 2026): a topic ID or a built-in name reads its own sources plus every retained article that uses
      // its keywords; a niche narrows both. Unknown values (regions, free text) keep the older behaviour.
      const definition = deps.topics ? resolveFeedTopic(deps.topics().read(), topic, typeof req.query.niche === "string" ? req.query.niche : null) : null;
      let sourceTopic = topic;
      if (definition) {
        sourceTopic = definition.base === "NONE" ? [definition.label, ...definition.keywords].join(" ").slice(0, 300) : definition.base;
        const niche = definition.niche?.keywords;
        // A topic with no built-in pool reads the sources whose names match it, so its own keywords decide what stays.
        options.topicMatch = { id: definition.topicId, keywords: definition.keywords, ...(niche ? { niche } : {}), strict: definition.base === "NONE" };
        const scan = feedResearchSources.keywordScan?.bind(feedResearchSources);
        if (scan && (definition.keywords.length || niche?.length)) {
          const topicWords = feedKeywordMatcher(definition.keywords), nicheWords = niche ? feedKeywordMatcher(niche) : null;
          const widens = feedTopicWidenMatcher(definition.keywords);
          const category = definition.base === "NONE" ? "custom" : definition.base.toLowerCase();
          options.retainedMatches = async (signal) => {
            const found = await scan(niche || definition.keywords, Date.now() - RETAINED_TOPIC_WINDOW_MS, 120, signal);
            // A niche ("Barcelona") inside a topic ("Sports") needs both, so the city's council news stays out. Without a
            // niche, a topic with its own sources takes other sources' articles only on stronger evidence (feedTopicWidenMatcher).
            return found.filter((item) => {
              const text = `${item.title} ${item.summary}`;
              if (nicheWords) return nicheWords(text) && (!definition.keywords.length || topicWords(text));
              return definition.base === "NONE" ? topicWords(text) : widens(item.title, item.summary);
            })
              .map((item) => retainedTopicArticle(item, definition.topicId, definition.base, category));
          };
        }
      }
      const requestedPage = typeof req.query.page === "string" ? Number(req.query.page) : null;
      const requestedPageSize = typeof req.query.pageSize === "string" ? Number(req.query.pageSize) : null;
      // Stories from the reports of two days that this app keeps, without a read of any news source: they show at once
      // where the newest minute does not matter (the starting points of Predictions, 21 Dec 2026).
      if (req.query.coverage === "1" && req.query.kept === "1") {
        const pool = await coverageStoryPool({ key: `kept:${sourceTopic}`, topic: sourceTopic, topicReports: () => [], keptOnly: true,
          published: feedResearchSources.publishedBetween?.bind(feedResearchSources), owner: feedResearchSources, register: (articles) => feedResearchSources.register(articles as never) });
        lifetime.signal.throwIfAborted();
        res.setHeader("Cache-Control", "no-store");
        res.json({ ...pool, generatedAt: new Date().toISOString() });
        return;
      }
      const feed = requestedPage !== null || requestedPageSize !== null
        ? await getUnifiedNewsFeedPage(
          sourceTopic,
          Number.isFinite(requestedPage) ? requestedPage! : 0,
	          Number.isFinite(requestedPageSize) ? requestedPageSize! : Math.min(limit, 60),
	          options,
	          req.query.refresh === "1",
	          lifetime.signal,
	          false,
	          req.get("X-GodsEye-Feed-Prefetch") !== "0",
	        )
        : await getUnifiedNewsFeed(sourceTopic, limit, { ...options, signal: lifetime.signal });
      lifetime.signal.throwIfAborted();
      // Every article in a configured topic's feed carries that topic, so the browser keeps it under the topic's button
      // (a renamed or added topic has its own ID; its articles come from the base pool or from any source by keyword).
      const topicTag = definition && definition.topicId !== definition.base ? `feed-category:${definition.topicId}` : null;
      // Coverage Lens (16 Dec 2026): the same topic and options, but the stories across everything the session has read
      // plus the last 48 hours of retained reports. No source is read again and no model runs.
      if (req.query.coverage === "1") {
        const pageSize = Number.isFinite(requestedPageSize) ? requestedPageSize! : Math.min(limit, 60);
        const session = feedSessionArticles?.(sourceTopic, pageSize, options) || null;
        const tagged = (list: UnifiedNewsArticle[]) => list.map(toLegacyGlobalArticle).map((article) => topicTag
          ? { ...article, feedScopeTags: [...new Set([...(article.feedScopeTags || []), topicTag])] } : article);
        const pool = await coverageStoryPool({
          key: JSON.stringify([topic, req.query.niche || "", options.region || "", options.language || "", options.includeSources, options.excludeSources,
            options.includeKeywords, options.excludeKeywords, session?.generatedAt || feed.generatedAt, session?.pages || 0]),
          topic: sourceTopic,
          topicReports: () => tagged(session?.articles || feed.articles) as never,
          published: feedResearchSources.publishedBetween?.bind(feedResearchSources),
          owner: feedResearchSources,
          register: (articles) => feedResearchSources.register(articles as never),
        });
        lifetime.signal.throwIfAborted();
        res.setHeader("Cache-Control", "no-store");
        // A page of news cards asks only who else carries each story; Coverage Lens then finds the same pool ready.
        if (req.query.marks === "1") { res.json({ stories: cardCoverage(pool.analysis, pool.articles), generatedAt: session?.generatedAt || feed.generatedAt }); return; }
        res.json({ ...pool, generatedAt: session?.generatedAt || feed.generatedAt });
        return;
      }
      const payload = {
        articles: feed.articles.map(toLegacyGlobalArticle).map((article) => topicTag
          ? { ...article, feedScopeTags: [...new Set([...(article.feedScopeTags || []), topicTag])] } : article),
        analysis: feed.analysis,
        diagnostics: feed.diagnostics,
        generatedAt: feed.generatedAt,
        pagination: "pagination" in feed ? feed.pagination : undefined,
      };
      feedResearchSources.register(payload.articles);
      const etag = `"${crypto.createHash("sha1").update(JSON.stringify({
        topic,
        niche: req.query.niche,
        limit,
        options,
        page: requestedPage,
        pageSize: requestedPageSize,
        generatedAt: payload.generatedAt,
        articleCount: payload.articles.length,
        // A provisional last page must never validate as a completed read.
        refreshing: (feed.diagnostics as { refreshing?: boolean }).refreshing,
        editions: payload.articles.map(article => [article.id, article.pubDate, article.title]),
        imagesEnriched: payload.pagination?.imagesEnriched,
        imageUrls: payload.articles.map((article) => article.image),
      })).digest("hex")}"`;
      res.setHeader("ETag", etag);
      // A refresh is a request to read the sources now. The browser cache once answered a second Refresh within three
      // minutes with the first one's reply, which then said "Feed refreshed" (26 Nov 2026).
      res.setHeader("Cache-Control", req.query.refresh === "1" || (feed.diagnostics as { refreshing?: boolean }).refreshing ? "no-store" : "private, no-cache");
      if (req.headers["if-none-match"] === etag) {
        return res.status(304).end();
      }
      res.json(payload);
    } catch (error) {
      if (lifetime.signal.aborted || (error as { name?: unknown })?.name === 'AbortError') return;
      console.error("Error fetching news:", error);
      res.status(500).json({ error: "Failed to fetch news feed" });
    } finally {
      lifetime.dispose();
    }
  });

  app.get("/api/news/search", searchApiLimiter, async (req, res) => {
    const lifetime = createHttpRequestLifetime(req, res);
    try {
      const query = String(req.query.q || req.query.query || "").trim();
      if (!query) return res.status(400).json({ error: "Search query is required" });
      const topic = String(req.query.topic || "WORLD");
      const limit = Math.min(Math.max(Number(req.query.limit) || 30, 1), 220);
      // AI Search is the thorough external-discovery path shown in the UI.
      // Reserve the reduced provider path for callers that explicitly request
      // `mode=rapid`; treating `mode=ai` as rapid caused sparse results.
      const rapid = String(req.query.mode || "").toLowerCase() === "rapid";
      const result = await searchGlobalFeedAcrossTopics(query, topic, limit, rapid, lifetime.signal);
      lifetime.signal.throwIfAborted();
      // Thin results make this a watch topic for the background collector (newsCollector.ts).
      noteNewsSearch(query, result.topic || topic, result.articles.length);
      res.json({
        query,
        topic: result.topic,
        topicsSearched: result.topicsSearched,
        articles: result.articles.map(toLegacyGlobalArticle),
        analysis: result.analysis,
        diagnostics: result.diagnostics,
        generatedAt: result.generatedAt,
      });
    } catch (error: unknown) {
      if (lifetime.signal.aborted || (error as { name?: unknown })?.name === 'AbortError') return;
      console.error("News search error:", error);
      res.status(500).json({ error: error instanceof Error ? error.message : "Failed to search news" });
    } finally {
      lifetime.dispose();
    }
  });

  // Current, dated reports about a question (no model; nothing is kept until one is opened or used).
  app.get("/api/news/new-reports", searchApiLimiter, async (req, res) => {
    const query = String(req.query.q || "").trim();
    if (!query) return res.status(400).json({ error: "Search query is required" });
    try {
      // wide=1: a story's other publishers for Coverage Lens (two indexes; see findWideReports). It answers with what is here
      // and `waiting` when the slow index can still add to it; whole=1 waits for that one too.
      const wide = req.query.wide === "1", whole = wide && req.query.whole === "1";
      res.locals.part = whole ? "whole" : wide ? "wide" : "quick";
      const articles = (await (wide ? findWideReports(query, { whole }) : findNewReports(query))).map((article) => toLegacyGlobalArticle(decorateArticle(article)));
      // Only what someone searched for becomes a watched topic, not every story or question the app looks up by itself.
      if (req.query.watch === "1") noteNewsSearch(query, "WORLD", articles.length);
      res.json({ query, articles, ...(wide && !whole && wideReportsWaiting(query) ? { waiting: true } : {}), generatedAt: new Date().toISOString() });
    } catch (error) {
      console.error("New reports error:", error instanceof Error ? error.message : error);
      res.status(502).json({ error: "New reports could not be looked up." });
    }
  });

  app.post("/api/news/translate", searchApiLimiter, async (req, res) => {
    try {
      const items = Array.isArray(req.body?.items) ? req.body.items : [];
      if (!items.length) return res.status(400).json({ error: "Translation items are required" });
      const targetLanguage = typeof req.body?.targetLanguage === "string" ? req.body.targetLanguage : "en";
      const translations = await translateNewsTextBatch(items, targetLanguage);
      res.json({
        targetLanguage,
        translations,
        translatedCount: translations.filter((item) => item.title || item.contentSnippet).length,
        generatedAt: new Date().toISOString(),
      });
    } catch (error: any) {
      console.error("News translation error:", error);
      res.status(500).json({ error: error?.message || "Failed to translate news text" });
    }
  });

  // END PRESERVED GLOBAL FEED
}
