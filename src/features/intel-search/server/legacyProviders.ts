import * as cheerio from 'cheerio';
import { analyzeWebSearchIntent, buildWebSearchQueryVariants, scoreWebSearchResult } from '../../../platform/search/runtime/webRetrievalPolicy';
import { createOpenSecretsService } from '../../stock-desk/server/alternative-data/openSecretsService';
import { readBoundedNewsJson } from '../../global-feed/server/ingestion/network/newsResponseBody';
import type { safeExternalFetch as externalFetch } from '../../../platform/network/server/safeExternalFetch';
import type { DurableXReadCooldownOwner } from '../../external-apps/server/connectors/xReadCooldown';
import type { XReadTransport } from '../../external-apps/server/connectors/drivers/x/xTransport';
import type { StoredOAuthToken } from '../../external-apps/server/oauth/oauthTokenStore';
import type { ServerAIProvider, AIProviderCooldown } from '../../ask-ai/server/providerRoutes';
import type { IntelSearchResult } from '../contracts/legacySearchResult';
export type IntelSearchDepth = 'basic' | 'advanced';
export type IntelSearchProvider = {
  id: string;
  label: string;
  keyed: boolean;
  lane?: "paid" | "self-hosted" | "free-web" | "free-reference" | "free-records" | "free-news" | "fallback";
  fallback?: boolean;
  timeoutMs?: number;
  applies?: (query: string, intent: ReturnType<typeof analyzeWebSearchIntent>) => boolean;
  search: (query: string, depth: IntelSearchDepth, maxResults: number) => Promise<IntelSearchResult[]>;
};
export interface LegacySearchDependencies {
  getEnv(...names: string[]): string;
  safeExternalFetch: typeof externalFetch;
  readLimitedText(response: Response, maxBytes: number, signal?: AbortSignal): Promise<string>;
  readLimitedJson(response: Response, maxBytes: number): Promise<any>;
  getUnifiedNewsFeed: typeof import('../../global-feed/server/ingestion/unifiedNewsService').getUnifiedNewsFeed;
  searchUnifiedNews: typeof import('../../global-feed/server/ingestion/unifiedNewsService').searchUnifiedNews;
  toLegacyGlobalArticle: typeof import('../../global-feed/server/ingestion/unifiedNewsService').toLegacyGlobalArticle;
  activeAIProviderCooldown(provider: ServerAIProvider): AIProviderCooldown | null | undefined;
  bridgeIntelSearchCooldownToAI(providerId: string, until: number, reason: string, status?: number): void;
  getXSearchAccessToken(access: DurableXReadCooldownOwner): Promise<StoredOAuthToken>;
  xApiJson(token: StoredOAuthToken, path: string, params: URLSearchParams | undefined, timeoutMs: number, access: DurableXReadCooldownOwner, transport: XReadTransport): Promise<{payload: any; rateLimit: unknown}>;
  xIncludes(payload: any): {users: Map<string, any>; tweets: Map<string, any>; media: Map<string, any>};
  compactTweetText(value: unknown, maxLength?: number): string; headlineFromTweet(text: string): string;
  X_MEDIA_FIELDS: string; X_TWEET_EXPANSIONS: string; X_TWEET_FIELDS: string; X_USER_FIELDS: string;
}
/** One legacy provider/cache owner. Native account Research remains separate. */
export function createLegacySearchRuntime(deps: LegacySearchDependencies) {
  const {getEnv, safeExternalFetch, readLimitedText, readLimitedJson, getUnifiedNewsFeed, searchUnifiedNews, toLegacyGlobalArticle,
    activeAIProviderCooldown, bridgeIntelSearchCooldownToAI, getXSearchAccessToken, xApiJson, xIncludes, compactTweetText, headlineFromTweet,
    X_MEDIA_FIELDS, X_TWEET_EXPANSIONS, X_TWEET_FIELDS, X_USER_FIELDS} = deps;
  // BEGIN PRESERVED SEARCH PROVIDERS
  type IntelSearchDepth = "basic" | "advanced";

  type IntelSearchProviderOutcome = {
    id?: string;
    provider: string;
    lane?: string;
    query: string;
    ok: boolean;
    count: number;
    durationMs: number;
    error?: string;
  };

  const INTEL_SEARCH_CACHE_TTL_MS = 8 * 60_000;
  const INTEL_SEARCH_CACHE_MAX_ENTRIES = 250;
  const INTEL_SEARCH_PROVIDER_COOLDOWN_MS = 3 * 60_000;
  const INTEL_SEARCH_USER_AGENT = "GodsEyeIntelSearch/3.0 (+local research assistant)";
  const intelSearchCache = new Map<string, { expiresAt: number; payload: any }>();
  const intelSearchProviderCooldowns = new Map<string, { until: number; reason: string }>();
  const INTEL_SEARCH_TO_AI_PROVIDER: Record<string, string> = {
    gemini: 'gemini',
    openai: 'openai',
    openrouter: 'openrouter',
    groq: 'groq',
    cerebras: 'cerebras',
    anthropic: 'anthropic',
  };

  function cleanSearchQuery(value: unknown) {
    return String(value || "").replace(/\s+/g, " ").trim().slice(0, 650);
  }

  function decodeSearchRedirectValue(value: string) {
    const decoded = decodeURIComponent(value || "").trim();
    if (/^https?:\/\//i.test(decoded)) return decoded;
    const candidates = [
      decoded,
      decoded.startsWith("a1") ? decoded.slice(2) : "",
    ].filter(Boolean);
    for (const candidate of candidates) {
      try {
        const base64 = candidate.replace(/-/g, "+").replace(/_/g, "/");
        const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
        const unwrapped = Buffer.from(padded, "base64").toString("utf8").trim();
        if (/^https?:\/\//i.test(unwrapped)) return unwrapped;
      } catch {
        // Ignore malformed redirect wrappers and fall back to the original URL.
      }
    }
    return "";
  }

  function unwrapSearchRedirectUrl(parsed: URL) {
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    const searchParamCandidates = [
      parsed.searchParams.get("uddg"),
      parsed.searchParams.get("q"),
      parsed.searchParams.get("url"),
      parsed.searchParams.get("u"),
    ].filter(Boolean) as string[];

    if (/(^|\.)duckduckgo\.com$|(^|\.)google\.com$|(^|\.)bing\.com$/.test(host)) {
      for (const candidate of searchParamCandidates) {
        const unwrapped = decodeSearchRedirectValue(candidate);
        if (unwrapped) return unwrapped;
      }
    }

    if (/(^|\.)yahoo\.com$/.test(host)) {
      const yahooPathMatch = parsed.pathname.match(/\/RU=([^/]+)/i);
      if (yahooPathMatch?.[1]) {
        const unwrapped = decodeSearchRedirectValue(yahooPathMatch[1]);
        if (unwrapped) return unwrapped;
      }
    }

    return "";
  }

  function canonicalSearchUrl(rawUrl: string) {
    try {
      const parsed = new URL(rawUrl);
      const unwrapped = unwrapSearchRedirectUrl(parsed);
      if (unwrapped && unwrapped !== rawUrl) return canonicalSearchUrl(unwrapped);
      parsed.hash = "";
      ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "fbclid", "gclid"].forEach((key) => parsed.searchParams.delete(key));
      return parsed.toString();
    } catch {
      return rawUrl;
    }
  }

  function makeSearchResult(result: Partial<IntelSearchResult>, source: string, query: string): IntelSearchResult | null {
    const title = String(result.title || "").replace(/\s+/g, " ").trim();
    const url = canonicalSearchUrl(String(result.url || "").trim());
    if (!title || !url || !/^https?:\/\//i.test(url)) return null;
    return {
      title: title.slice(0, 260),
      url,
      description: String(result.description || "").replace(/\s+/g, " ").trim().slice(0, 1000),
      source,
      query,
    };
  }

  function buildIntelSearchQueries(query: string, depth: IntelSearchDepth) {
    const base = cleanSearchQuery(query);
    if (!base) return [];
    const queries = new Set(buildWebSearchQueryVariants(base, depth));
    const financeLikely = /\b(stock|ticker|market|earnings|filing|sec|13f|institutional|ownership|flow|short|options|analyst|revenue|guidance|\$[A-Z]{1,5}\b)\b/i.test(base);
    if (financeLikely && depth === "advanced") {
      queries.add(`${base} SEC filings 13F insider ownership institutional flow catalyst`);
      queries.add(`${base} earnings guidance analyst rating ownership short interest options flow`);
      queries.add(`${base} site:opensecrets.org lobbying PAC contributions campaign finance outside spending`);
    }

    return [...queries].filter(Boolean).slice(0, depth === "advanced" ? 6 : 3);
  }

  function stripExternalSearchOperatorsForGlobalFeed(query: string) {
    const cleaned = cleanSearchQuery(query)
      .replace(/\b(?:site|filetype|inurl|intitle):[^\s)]+/gi, " ")
      .replace(/\bOR\b/gi, " ")
      .replace(/[()"']/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    return cleanSearchQuery(cleaned || query);
  }

  function buildGlobalFeedIntelQueries(query: string, depth: IntelSearchDepth) {
    const base = stripExternalSearchOperatorsForGlobalFeed(query);
    if (!base || depth !== "advanced") return [base].filter(Boolean);
    return [...new Set([base, `${base} latest news source`])].filter(Boolean).slice(0, 2);
  }

  function inferGlobalFeedTopics(query: string, depth: IntelSearchDepth) {
    const topics: string[] = [];
    const text = query.toLowerCase();
    const add = (topic: string) => {
      if (!topics.includes(topic)) topics.push(topic);
    };

    if (/\b(stock|ticker|market|earnings|filing|sec|13f|crypto|bitcoin|ethereum|fed|rates?|inflation|revenue|guidance|analyst|\$[a-z]{1,5}\b)\b/i.test(query)) add("FINANCE");
    if (/\b(cyber|ransomware|malware|breach|hacked?|cve-|zero-day|exploit|phishing|infosec|vulnerability)\b/i.test(query)) add("CYBERSECURITY");
    if (/\b(ai|artificial intelligence|machine learning|llm|large language model|claude|gemini|chip|semiconductor|software|app|startup|openai|anthropic|google|apple|microsoft|nvidia|tesla|robot|cloud)\b/i.test(text)) add("TECHNOLOGY");
    if (/\b(climate|weather|storm|hurricane|wildfire|flood|heatwave|emissions|environment|drought)\b/i.test(text)) add("CLIMATE");
    if (/\b(health|medical|medicine|hospital|cdc|fda|who|virus|disease|vaccine|public health)\b/i.test(text)) add("HEALTH");
    if (/\b(science|space|nasa|research|study|physics|astronomy|archaeology)\b/i.test(text)) add("SCIENCE");
    if (/\b(nfl|nba|mlb|nhl|soccer|football|basketball|baseball|tennis|golf|olympics|fifa|sports?)\b/i.test(text)) add("SPORTS");
    if (/\b(movie|film|music|celebrity|actor|singer|streaming|netflix|hollywood|entertainment|box office)\b/i.test(text)) add("ENTERTAINMENT");

    add("WORLD");
    return topics.slice(0, depth === "advanced" ? 3 : 2);
  }

  async function runLimitedConcurrency<T>(jobs: Array<() => Promise<T>>, concurrency: number) {
    const results: T[] = [];
    let index = 0;
    const workers = Array.from({ length: Math.max(1, Math.min(concurrency, jobs.length)) }, async () => {
      while (index < jobs.length) {
        const current = index;
        index += 1;
        results[current] = await jobs[current]();
      }
    });
    await Promise.all(workers);
    return results;
  }

  async function buildOpenSecretsNewsPacket(query: string, limit: number, signal?: AbortSignal) {
    const scopedQuery = `site:opensecrets.org ${query} lobbying campaign finance PAC contributions outside spending when:30d`;
    if (signal?.aborted) throw signal.reason;
    const feed = await getUnifiedNewsFeed(scopedQuery, limit, { signal });
    return {
      query: scopedQuery,
      generatedAt: feed.generatedAt,
      diagnostics: feed.diagnostics,
      articles: feed.articles.filter(article => { try { const host = new URL(article.link || article.url || "").hostname.toLowerCase(); return host === "opensecrets.org" || host.endsWith(".opensecrets.org"); } catch { return false; } }).map((article) => ({
        ...toLegacyGlobalArticle(article),
        source: article.source === "Google News" ? "OpenSecrets / Google News" : article.source,
        metadata: {
          source: "opensecrets",
          sourceId: article.sourceId,
          tags: article.tags,
          provider: article.provider,
        },
      })),
    };
  }

  const openSecrets = createOpenSecretsService({
    getApiKey: () => getEnv("OPENSECRETS_API_KEY"),
    fetchExternal: safeExternalFetch,
    readJson: readBoundedNewsJson,
    buildNewsPacket: buildOpenSecretsNewsPacket,
  });

  async function searchTavilyProvider(query: string, depth: IntelSearchDepth, maxResults: number) {
    const apiKey = getEnv("TAVILY_API_KEY");
    if (!apiKey) throw new Error("Tavily API key is not configured");
    const { response } = await safeExternalFetch("https://api.tavily.com/search", {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": INTEL_SEARCH_USER_AGENT },
      body: JSON.stringify({
        api_key: apiKey,
        query: query.slice(0, 400),
        search_depth: depth,
        max_results: maxResults,
        include_answer: false,
      }),
    }, { timeoutMs: 9000, maxRedirects: 1 });
    if (!response.ok) throw new Error(`Tavily failed: ${response.status}`);
    const data = await readLimitedJson(response, 1_500_000);
    return (Array.isArray(data?.results) ? data.results : [])
      .map((item: any) => makeSearchResult({
        title: item.title,
        url: item.url,
        description: item.content || item.snippet || "",
      }, "Tavily", query))
      .filter(Boolean) as IntelSearchResult[];
  }

  async function searchExaProvider(query: string, _depth: IntelSearchDepth, maxResults: number) {
    const apiKey = getEnv("EXA_API_KEY");
    if (!apiKey) throw new Error("Exa API key is not configured");
    const { response } = await safeExternalFetch("https://api.exa.ai/search", {
      method: "POST",
      headers: { "x-api-key": apiKey, "Content-Type": "application/json", "User-Agent": INTEL_SEARCH_USER_AGENT },
      body: JSON.stringify({
        query,
        type: "auto",
        num_results: maxResults,
      }),
    }, { timeoutMs: 9000, maxRedirects: 1 });
    if (!response.ok) throw new Error(`Exa failed: ${response.status}`);
    const data = await readLimitedJson(response, 1_500_000);
    return (Array.isArray(data?.results) ? data.results : [])
      .map((item: any) => makeSearchResult({
        title: item.title,
        url: item.url,
        description: item.text || item.snippet || item.summary || "",
      }, "Exa", query))
      .filter(Boolean) as IntelSearchResult[];
  }

  async function searchFirecrawlProvider(query: string, depth: IntelSearchDepth, maxResults: number) {
    const apiKey = getEnv("FIRECRAWL_API_KEY");
    if (!apiKey) throw new Error("Firecrawl API key is not configured");
    const { response } = await safeExternalFetch("https://api.firecrawl.dev/v2/search", {
      method: "POST",
      headers: { "Authorization": `Bearer ${apiKey}`, "Content-Type": "application/json", "User-Agent": INTEL_SEARCH_USER_AGENT },
      body: JSON.stringify({
        query,
        limit: maxResults,
        sources: ["web"],
        scrapeOptions: depth === "advanced" ? { formats: ["markdown"], onlyMainContent: true, maxAge: 3_600_000 } : undefined,
      }),
    }, { timeoutMs: 12_000, maxRedirects: 1 });
    if (!response.ok) throw new Error(`Firecrawl failed: ${response.status}`);
    const data = await readLimitedJson(response, 2_000_000);
    const items = Array.isArray(data?.data) ? data.data : (Array.isArray(data?.results) ? data.results : []);
    return items
      .map((item: any) => makeSearchResult({
        title: item.title || item.metadata?.title,
        url: item.url,
        description: item.description || item.markdown || item.content || "",
      }, "Firecrawl", query))
      .filter(Boolean) as IntelSearchResult[];
  }

  async function searchValyuProvider(query: string, _depth: IntelSearchDepth, maxResults: number) {
    const apiKey = getEnv("VALYU_API_KEY");
    if (!apiKey) throw new Error("Valyu API key is not configured");
    const { response } = await safeExternalFetch("https://api.valyu.ai/v1/search", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-API-Key": apiKey, "User-Agent": INTEL_SEARCH_USER_AGENT },
      body: JSON.stringify({ query, max_num_results: maxResults, search_type: "all" }),
    }, { timeoutMs: 9000, maxRedirects: 1 });
    if (!response.ok) throw new Error(`Valyu failed: ${response.status}`);
    const data = await readLimitedJson(response, 1_500_000);
    return (Array.isArray(data?.results) ? data.results : [])
      .map((item: any) => makeSearchResult({
        title: item.title,
        url: item.url,
        description: item.content || item.description || "",
      }, "Valyu", query))
      .filter(Boolean) as IntelSearchResult[];
  }

  async function searchBraveProvider(query: string, depth: IntelSearchDepth, maxResults: number) {
    const apiKey = getEnv("BRAVE_SEARCH_API_KEY");
    if (!apiKey) throw new Error("Brave Search API key is not configured");
    const params = new URLSearchParams({
      q: query,
      count: String(Math.max(1, Math.min(maxResults, 20))),
      search_lang: "en",
      safesearch: "moderate",
      extra_snippets: depth === "advanced" ? "true" : "false",
    });
    const { response } = await safeExternalFetch(`https://api.search.brave.com/res/v1/web/search?${params}`, {
      headers: {
        Accept: "application/json",
        "X-Subscription-Token": apiKey,
        "User-Agent": INTEL_SEARCH_USER_AGENT,
      },
    }, { timeoutMs: 10_000, maxRedirects: 1 });
    if (!response.ok) throw new Error(`Brave Search failed: ${response.status}`);
    const data = await readLimitedJson(response, 1_500_000);
    return (Array.isArray(data?.web?.results) ? data.web.results : [])
      .map((item: any) => makeSearchResult({
        title: item.title,
        url: item.url,
        description: [item.description, ...(Array.isArray(item.extra_snippets) ? item.extra_snippets : [])].filter(Boolean).join("\n"),
      }, "Brave Search", query))
      .filter(Boolean) as IntelSearchResult[];
  }

  function configuredSearxngUrl(query: string, maxResults: number) {
    const configured = getEnv("SEARXNG_URL");
    if (!configured) throw new Error("SearXNG endpoint is not configured");
    const parsed = new URL(configured);
    const localHost = ["localhost", "127.0.0.1", "::1"].includes(parsed.hostname);
    if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && localHost)) {
      throw new Error("SearXNG must use HTTPS, except for an explicitly configured loopback endpoint");
    }
    parsed.searchParams.set("q", query);
    parsed.searchParams.set("format", "json");
    parsed.searchParams.set("language", "en");
    parsed.searchParams.set("safesearch", "1");
    parsed.searchParams.set("pageno", "1");
    parsed.searchParams.set("count", String(maxResults));
    return parsed.toString();
  }

  async function searchSearxngProvider(query: string, _depth: IntelSearchDepth, maxResults: number) {
    const endpoint = configuredSearxngUrl(query, maxResults);
    const apiKey = getEnv("SEARXNG_API_KEY");
    const endpointUrl = new URL(endpoint);
    const isExplicitLoopback = ["localhost", "127.0.0.1", "::1"].includes(endpointUrl.hostname);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);
    try {
      const init: RequestInit = {
        signal: controller.signal,
        redirect: "error",
        headers: {
          Accept: "application/json",
          "User-Agent": INTEL_SEARCH_USER_AGENT,
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        },
      };
      // Loopback SearXNG is an explicitly local connector. Remote deployments
      // use the validated socket lookup so DNS rebinding cannot reach a private
      // address after the URL has passed configuration validation.
      const response = isExplicitLoopback
        ? await fetch(endpoint, init)
        : (await safeExternalFetch(endpoint, init, { timeoutMs: 10_000, maxRedirects: 0 })).response;
      if (!response.ok) throw new Error(`SearXNG failed: ${response.status}`);
      const data = await readLimitedJson(response, 2_000_000);
      return (Array.isArray(data?.results) ? data.results : [])
        .slice(0, maxResults)
        .map((item: any) => makeSearchResult({
          title: item.title,
          url: item.url,
          description: item.content || "",
        }, "SearXNG", query))
        .filter(Boolean) as IntelSearchResult[];
    } finally {
      clearTimeout(timeout);
    }
  }

  async function searchGdeltProvider(query: string, _depth: IntelSearchDepth, maxResults: number) {
    const params = new URLSearchParams({
      query: query.slice(0, 350),
      mode: "artlist",
      maxrecords: String(Math.max(1, Math.min(maxResults, 25))),
      format: "json",
      sort: "HybridRel",
    });
    const { response } = await safeExternalFetch(`https://api.gdeltproject.org/api/v2/doc/doc?${params}`, {
      headers: { Accept: "application/json", "User-Agent": INTEL_SEARCH_USER_AGENT },
    }, { timeoutMs: 2_500, maxRedirects: 1 });
    if (!response.ok) throw new Error(`GDELT failed: ${response.status}`);
    const text = await readLimitedText(response, 2_000_000);
    if (/limit requests to one every 5 seconds/i.test(text)) throw new Error("GDELT rate limit");
    const data = JSON.parse(text);
    return (Array.isArray(data?.articles) ? data.articles : [])
      .map((item: any) => makeSearchResult({
        title: item.title,
        url: item.url,
        description: [item.domain, item.language, item.seendate].filter(Boolean).join(" | "),
      }, "GDELT", query))
      .filter(Boolean) as IntelSearchResult[];
  }

  function flattenDuckDuckGoRelatedTopics(topics: any[], limit: number): any[] {
    const results: any[] = [];
    const visit = (items: any[]) => {
      for (const item of items || []) {
        if (results.length >= limit) return;
        if (Array.isArray(item?.Topics)) {
          visit(item.Topics);
          continue;
        }
        if (item?.FirstURL || item?.Text) results.push(item);
      }
    };
    visit(topics);
    return results;
  }

  async function searchDuckDuckGoInstantProvider(query: string, _depth: IntelSearchDepth, maxResults: number) {
    const params = new URLSearchParams({
      q: query,
      format: "json",
      no_html: "1",
      no_redirect: "1",
      skip_disambig: "0",
    });
    const { response } = await safeExternalFetch(`https://api.duckduckgo.com/?${params}`, {
      headers: { Accept: "application/json", "User-Agent": INTEL_SEARCH_USER_AGENT },
    }, { timeoutMs: 6_000, maxRedirects: 1 });
    if (!response.ok) throw new Error(`DuckDuckGo Instant Answer failed: ${response.status}`);
    const data = await readLimitedJson(response, 1_000_000);
    const results: IntelSearchResult[] = [];
    const abstractUrl = String(data?.AbstractURL || data?.AbstractSource || "").trim();
    if (data?.Heading && (abstractUrl || data?.AbstractText)) {
      const result = makeSearchResult({
        title: data.Heading,
        url: abstractUrl || `https://duckduckgo.com/?q=${encodeURIComponent(query)}`,
        description: [data.AbstractText, data.AbstractSource, data.Answer].filter(Boolean).join(" | "),
      }, "DuckDuckGo Instant Answer", query);
      if (result) results.push(result);
    }
    for (const item of flattenDuckDuckGoRelatedTopics(Array.isArray(data?.RelatedTopics) ? data.RelatedTopics : [], maxResults)) {
      const result = makeSearchResult({
        title: String(item.Text || "").split(" - ")[0] || data?.Heading || query,
        url: item.FirstURL,
        description: item.Text,
      }, "DuckDuckGo Instant Answer", query);
      if (result) results.push(result);
      if (results.length >= maxResults) break;
    }
    return results.slice(0, maxResults);
  }

  async function searchDuckDuckGoProvider(query: string, _depth: IntelSearchDepth, maxResults: number, signal?:AbortSignal) {
    const { response } = await safeExternalFetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
      },
    }, { timeoutMs: 9000, maxRedirects: 2, signal });
    if (!response.ok) {void response.body?.cancel().catch(()=>{});throw new Error(`DuckDuckGo failed: ${response.status}`);}
    const html = await readLimitedText(response, 1_200_000, signal);
    const $ = cheerio.load(html);
    const results: IntelSearchResult[] = [];
    $(".result").each((i, el) => {
      if (i >= maxResults) return false;
      const titleEl = $(el).find(".result__title a");
      let url = titleEl.attr("href") || "";
      if (url.startsWith("//duckduckgo.com/l/?uddg=")) {
        try {
          const parsed = new URL(`https:${url}`);
          url = decodeURIComponent(parsed.searchParams.get("uddg") || url);
        } catch {}
      }
      const result = makeSearchResult({
        title: titleEl.text(),
        url,
        description: $(el).find(".result__snippet").text(),
      }, "DuckDuckGo", query);
      if (result) results.push(result);
      return undefined;
    });
    return results;
  }

  async function searchBingProvider(query: string, _depth: IntelSearchDepth, maxResults: number) {
    const { response } = await safeExternalFetch(`https://www.bing.com/search?q=${encodeURIComponent(query)}`, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
        "Accept-Language": "en-US,en;q=0.9",
      },
    }, { timeoutMs: 9000, maxRedirects: 2 });
    if (!response.ok) throw new Error(`Bing failed: ${response.status}`);
    const html = await readLimitedText(response, 1_200_000);
    const $ = cheerio.load(html);
    const results: IntelSearchResult[] = [];
    $(".b_algo").each((i, el) => {
      if (i >= maxResults) return false;
      const titleEl = $(el).find("h2 a");
      const result = makeSearchResult({
        title: titleEl.text(),
        url: titleEl.attr("href") || "",
        description: $(el).find(".b_caption p").text(),
      }, "Bing", query);
      if (result) results.push(result);
      return undefined;
    });
    return results;
  }

  async function searchYahooProvider(query: string, _depth: IntelSearchDepth, maxResults: number) {
    const { response } = await safeExternalFetch(`https://search.yahoo.com/search?p=${encodeURIComponent(query)}`, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
        "Accept-Language": "en-US,en;q=0.9",
      },
    }, { timeoutMs: 9000, maxRedirects: 2 });
    if (!response.ok) throw new Error(`Yahoo failed: ${response.status}`);
    const html = await readLimitedText(response, 1_200_000);
    const $ = cheerio.load(html);
    const results: IntelSearchResult[] = [];
    $(".algo").each((i, el) => {
      if (i >= maxResults) return false;
      const titleEl = $(el).find("h3.title a");
      const result = makeSearchResult({
        title: titleEl.text(),
        url: titleEl.attr("href") || "",
        description: $(el).find(".compText").text(),
      }, "Yahoo", query);
      if (result) results.push(result);
      return undefined;
    });
    return results;
  }

  function extractLikelyRecordSubject(query: string) {
    const quoted = Array.from(query.matchAll(/"([^"]{3,120})"/g))
      .map((match) => match[1].replace(/\s+/g, " ").trim())
      .filter((value) => value.split(/\s+/).length >= 2);
    if (quoted.length > 0) return quoted[0].slice(0, 120);

    const titleCaseName = query.match(/\b([A-Z][\p{L}'-]+(?:\s+[A-Z][\p{L}'-]+){1,5})\b/u)?.[1];
    if (titleCaseName) {
      const recordContextWords = new Set([
        "canada", "canadian", "college", "disclosure", "holy", "list", "names",
        "oct", "ontario", "ottawa", "public", "register", "registry", "salary",
        "school", "sunshine", "teacher", "teachers", "toronto", "windsor",
      ]);
      const words = titleCaseName.split(/\s+/);
      const contextStart = words.findIndex((word, index) => (
        index >= 2 && recordContextWords.has(word.toLocaleLowerCase("en-CA"))
      ));
      const candidate = words.slice(0, contextStart >= 0 ? contextStart : words.length).join(" ");
      if (candidate.split(/\s+/).length >= 2) return candidate.slice(0, 120);
    }

    return query
      .replace(/\b(?:site|filetype|inurl|intitle):\S+/gi, " ")
      .split(/\b(?:from|in|near|ontario|canada|teacher|salary|sunshine|registry|register|official|public records?)\b/i)[0]
      .replace(/[()]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .split(/\s+/)
      .slice(0, 5)
      .join(" ")
      .slice(0, 120);
  }

  async function searchOntarioCollegeTeachersProvider(query: string, _depth: IntelSearchDepth, maxResults: number) {
    const subject = extractLikelyRecordSubject(query);
    if (!subject) return [];
    const csid = getEnv("OCT_PUBLIC_REGISTER_CSID")?.trim();
    if (!csid) return [];
    const params = new URLSearchParams({ parameter: subject, csid });
    const endpoint = `https://apps.oct.ca/FindATeacherWebApiWrapper/api/publicregister/search?${params}`;
    const { response } = await safeExternalFetch(endpoint, {
      headers: { Accept: "application/json", "User-Agent": INTEL_SEARCH_USER_AGENT },
    }, { timeoutMs: 7_000, maxRedirects: 0 }).catch(() => {
      // The register puts its session in the URL. Keep transport errors out of provider diagnostics.
      throw new Error("Ontario College of Teachers request failed");
    });
    if (!response.ok) throw new Error(`Ontario College of Teachers failed: ${response.status}`);
    const data = await readLimitedJson(response, 1_000_000);
    return (Array.isArray(data?.value) ? data.value : [])
      .slice(0, maxResults)
      .map((item: any) => makeSearchResult({
        title: `${item.phoenix_fullname1 || item.fullname1 || subject} - Ontario Certified Teacher`,
        url: `https://apps.oct.ca/FindATeacher/memberdetail?id=${encodeURIComponent(item.phoenix_regid1 || "")}`,
        description: [
          `Registration ID: ${item.phoenix_regid1 || "not returned"}`,
          `Status: ${item.phoenix_fullstatusdescriptionml1 || item.phoenix_fullstatusdescription1 || "not returned"}`,
          `First certified: ${item.phoenix_firstcertified1 || "not returned"}`,
          `Current application type: ${item.phoenix_currentapplicationtype1 || "not returned"}`,
          "Source record returned by the Ontario College of Teachers public register API.",
        ].join(" | "),
      }, "Ontario College of Teachers Public Register", query))
      .filter(Boolean) as IntelSearchResult[];
  }

  let ontarioSalaryYearsCache: { years: string[]; expiresAt: number } | null = null;

  async function getOntarioSalaryYears() {
    if (ontarioSalaryYearsCache && ontarioSalaryYearsCache.expiresAt > Date.now()) {
      return ontarioSalaryYearsCache.years;
    }
    const { response } = await safeExternalFetch(
      "https://www.ontario.ca/public-sector-salary-disclosure_artifacts/pssdfiles.json",
      { headers: { Accept: "application/json", "User-Agent": INTEL_SEARCH_USER_AGENT } },
      { timeoutMs: 5_000, maxRedirects: 1 },
    );
    if (!response.ok) throw new Error(`Ontario salary file index failed: ${response.status}`);
    const data = await readLimitedJson(response, 2_000_000);
    const years = Object.keys(data || {})
      .filter((year) => /^\d{4}$/.test(year) && data?.[year]?.Compendium?.en)
      .sort((left, right) => Number(right) - Number(left))
      .slice(0, 5);
    ontarioSalaryYearsCache = { years, expiresAt: Date.now() + 6 * 60 * 60_000 };
    return years;
  }

  async function searchOntarioSalaryDisclosureProvider(query: string, _depth: IntelSearchDepth, maxResults: number) {
    const subject = extractLikelyRecordSubject(query);
    if (!subject) return [];
    const subjectWords = subject.split(/\s+/).filter(Boolean);
    const givenName = subjectWords[0];
    const familyName = subjectWords.at(-1);
    const years = await getOntarioSalaryYears();
    const jobs = years.map(async (year) => {
      const body = {
        track_total_hits: true,
        size: Math.max(1, Math.min(maxResults, 20)),
        sort: ["_score", { _docID: "asc" }],
        query: givenName && familyName && givenName !== familyName
          ? {
            bool: {
              must: [
                { match: { "First Name.folded": givenName } },
                { match: { "Last Name.folded": familyName } },
              ],
            },
          }
          : {
            simple_query_string: {
              query: `${subject}*`,
              fields: [
                "Sector.folded",
                "Last Name.folded^3",
                "First Name.folded^2",
                "Employer.folded",
                "Job Title.folded",
              ],
            },
          },
      };
      const params = new URLSearchParams({
        source: JSON.stringify(body),
        source_content_type: "application/json",
      });
      const endpoint = `https://www.ontario.ca/es_pssd_${year}_compendium_en/_search?${params}`;
      const { response } = await safeExternalFetch(endpoint, {
        headers: { Accept: "application/json", "User-Agent": INTEL_SEARCH_USER_AGENT },
      }, { timeoutMs: 6_000, maxRedirects: 1 });
      if (!response.ok) throw new Error(`Ontario salary disclosure ${year} failed: ${response.status}`);
      const data = await readLimitedJson(response, 1_500_000);
      return (Array.isArray(data?.hits?.hits) ? data.hits.hits : []).map((hit: any) => {
        const item = hit?._source || {};
        return makeSearchResult({
          title: `${item["First Name"] || ""} ${item["Last Name"] || subject} - Ontario Salary Disclosure ${item.Year || year}`,
          url: `https://www.ontario.ca/public-sector-salary-disclosure/${year}/all-sectors-and-seconded-employees/`,
          description: [
            `Employer: ${item.Employer || "not returned"}`,
            `Job title: ${item["Job Title"] || "not returned"}`,
            `Salary: ${item.Salary || "not returned"} CAD`,
            `Taxable benefits: ${item.Benefits || "not returned"} CAD`,
            `Sector: ${item.Sector || "not returned"}`,
            `Year: ${item.Year || year}`,
          ].join(" | "),
        }, "Ontario Public Sector Salary Disclosure", query);
      }).filter(Boolean) as IntelSearchResult[];
    });
    const settled = await Promise.allSettled(jobs);
    return settled.flatMap((result) => result.status === "fulfilled" ? result.value : []).slice(0, maxResults);
  }

  async function searchWikipediaProvider(query: string, _depth: IntelSearchDepth, maxResults: number) {
    const params = new URLSearchParams({
      action: "query",
      list: "search",
      srsearch: query,
      srlimit: String(Math.max(1, Math.min(maxResults, 20))),
      format: "json",
      origin: "*",
    });
    const { response } = await safeExternalFetch(`https://en.wikipedia.org/w/api.php?${params}`, {
      headers: { Accept: "application/json", "User-Agent": INTEL_SEARCH_USER_AGENT },
    }, { timeoutMs: 6_000, maxRedirects: 1 });
    if (!response.ok) throw new Error(`Wikipedia failed: ${response.status}`);
    const data = await readLimitedJson(response, 1_200_000);
    return (Array.isArray(data?.query?.search) ? data.query.search : [])
      .map((item: any) => makeSearchResult({
        title: item.title,
        url: `https://en.wikipedia.org/wiki/${encodeURIComponent(String(item.title || "").replace(/ /g, "_"))}`,
        description: cheerio.load(`<div>${item.snippet || ""}</div>`).text(),
      }, "Wikipedia API", query))
      .filter(Boolean) as IntelSearchResult[];
  }

  async function searchCrossrefProvider(query: string, _depth: IntelSearchDepth, maxResults: number) {
    const params = new URLSearchParams({
      query,
      rows: String(Math.max(1, Math.min(maxResults, 20))),
    });
    const mailto = getEnv("CROSSREF_MAILTO");
    if (mailto) params.set("mailto", mailto);
    const { response } = await safeExternalFetch(`https://api.crossref.org/works?${params}`, {
      headers: { Accept: "application/json", "User-Agent": INTEL_SEARCH_USER_AGENT },
    }, { timeoutMs: 6_000, maxRedirects: 1 });
    if (!response.ok) throw new Error(`Crossref failed: ${response.status}`);
    const data = await readLimitedJson(response, 1_500_000);
    return (Array.isArray(data?.message?.items) ? data.message.items : [])
      .map((item: any) => makeSearchResult({
        title: Array.isArray(item.title) ? item.title[0] : item.title,
        url: item.URL || (item.DOI ? `https://doi.org/${item.DOI}` : ""),
        description: [
          Array.isArray(item.author) ? item.author.slice(0, 5).map((author: any) => [author.given, author.family].filter(Boolean).join(" ")).join(", ") : "",
          item.publisher,
          item.type,
        ].filter(Boolean).join(" | "),
      }, "Crossref", query))
      .filter(Boolean) as IntelSearchResult[];
  }

  async function searchOpenAlexProvider(query: string, _depth: IntelSearchDepth, maxResults: number) {
    const params = new URLSearchParams({
      search: query,
      "per-page": String(Math.max(1, Math.min(maxResults, 20))),
    });
    const apiKey = getEnv("OPENALEX_API_KEY");
    if (apiKey) params.set("api_key", apiKey);
    const { response } = await safeExternalFetch(`https://api.openalex.org/works?${params}`, {
      headers: { Accept: "application/json", "User-Agent": INTEL_SEARCH_USER_AGENT },
    }, { timeoutMs: 6_000, maxRedirects: 1 });
    if (!response.ok) throw new Error(`OpenAlex failed: ${response.status}`);
    const data = await readLimitedJson(response, 1_500_000);
    return (Array.isArray(data?.results) ? data.results : [])
      .map((item: any) => makeSearchResult({
        title: item.display_name || item.title,
        url: item.doi || item.primary_location?.landing_page_url || item.id,
        description: [
          item.publication_year ? `Published: ${item.publication_year}` : "",
          item.primary_location?.source?.display_name,
          Array.isArray(item.authorships) ? item.authorships.slice(0, 5).map((entry: any) => entry.author?.display_name).filter(Boolean).join(", ") : "",
        ].filter(Boolean).join(" | "),
      }, "OpenAlex", query))
      .filter(Boolean) as IntelSearchResult[];
  }

  async function searchInternetArchiveProvider(query: string, _depth: IntelSearchDepth, maxResults: number) {
    const params = new URLSearchParams({
      q: query,
      rows: String(Math.max(1, Math.min(maxResults, 20))),
      page: "1",
      output: "json",
    });
    ["identifier", "title", "description", "date"].forEach((field) => params.append("fl[]", field));
    const { response } = await safeExternalFetch(`https://archive.org/advancedsearch.php?${params}`, {
      headers: { Accept: "application/json", "User-Agent": INTEL_SEARCH_USER_AGENT },
    }, { timeoutMs: 7_000, maxRedirects: 1 });
    if (!response.ok) throw new Error(`Internet Archive failed: ${response.status}`);
    const data = await readLimitedJson(response, 1_500_000);
    return (Array.isArray(data?.response?.docs) ? data.response.docs : [])
      .map((item: any) => makeSearchResult({
        title: item.title || item.identifier,
        url: `https://archive.org/details/${encodeURIComponent(item.identifier || "")}`,
        description: [item.description, item.date].flat().filter(Boolean).join(" | "),
      }, "Internet Archive", query))
      .filter(Boolean) as IntelSearchResult[];
  }

  async function searchOpenLibraryProvider(query: string, _depth: IntelSearchDepth, maxResults: number) {
    const params = new URLSearchParams({ q: query, limit: String(Math.max(1, Math.min(maxResults, 20))) });
    const { response } = await safeExternalFetch(`https://openlibrary.org/search.json?${params}`, {
      headers: { Accept: "application/json", "User-Agent": INTEL_SEARCH_USER_AGENT },
    }, { timeoutMs: 6_000, maxRedirects: 1 });
    if (!response.ok) throw new Error(`Open Library failed: ${response.status}`);
    const data = await readLimitedJson(response, 1_500_000);
    return (Array.isArray(data?.docs) ? data.docs : [])
      .map((item: any) => makeSearchResult({
        title: item.title,
        url: item.key ? `https://openlibrary.org${item.key}` : "",
        description: [
          Array.isArray(item.author_name) ? item.author_name.slice(0, 5).join(", ") : "",
          item.first_publish_year ? `First published: ${item.first_publish_year}` : "",
        ].filter(Boolean).join(" | "),
      }, "Open Library", query))
      .filter(Boolean) as IntelSearchResult[];
  }

  async function searchStackExchangeProvider(query: string, _depth: IntelSearchDepth, maxResults: number) {
    const params = new URLSearchParams({
      order: "desc",
      sort: "relevance",
      q: query,
      site: "stackoverflow",
      pagesize: String(Math.max(1, Math.min(maxResults, 20))),
    });
    const { response } = await safeExternalFetch(`https://api.stackexchange.com/2.3/search/advanced?${params}`, {
      headers: { Accept: "application/json", "User-Agent": INTEL_SEARCH_USER_AGENT },
    }, { timeoutMs: 6_000, maxRedirects: 1 });
    if (!response.ok) throw new Error(`Stack Exchange failed: ${response.status}`);
    const data = await readLimitedJson(response, 1_500_000);
    return (Array.isArray(data?.items) ? data.items : [])
      .map((item: any) => makeSearchResult({
        title: cheerio.load(`<div>${item.title || ""}</div>`).text(),
        url: item.link,
        description: `Score: ${item.score || 0} | Answers: ${item.answer_count || 0} | Tags: ${(item.tags || []).join(", ")}`,
      }, "Stack Exchange", query))
      .filter(Boolean) as IntelSearchResult[];
  }

  async function searchGitHubProvider(query: string, _depth: IntelSearchDepth, maxResults: number) {
    const params = new URLSearchParams({
      q: query,
      per_page: String(Math.max(1, Math.min(maxResults, 10))),
      sort: "stars",
    });
    const { response } = await safeExternalFetch(`https://api.github.com/search/repositories?${params}`, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": INTEL_SEARCH_USER_AGENT,
        "X-GitHub-Api-Version": "2022-11-28",
      },
    }, { timeoutMs: 6_000, maxRedirects: 1 });
    if (!response.ok) throw new Error(`GitHub Search failed: ${response.status}`);
    const data = await readLimitedJson(response, 1_500_000);
    return (Array.isArray(data?.items) ? data.items : [])
      .map((item: any) => makeSearchResult({
        title: item.full_name || item.name,
        url: item.html_url,
        description: `${item.description || ""} | Stars: ${item.stargazers_count || 0} | Language: ${item.language || "unknown"}`,
      }, "GitHub Repository Search", query))
      .filter(Boolean) as IntelSearchResult[];
  }

  async function searchCkanProvider(
    query: string,
    _depth: IntelSearchDepth,
    maxResults: number,
    baseUrl: string,
    source: string,
  ) {
    const params = new URLSearchParams({ q: query, rows: String(Math.max(1, Math.min(maxResults, 20))) });
    const { response } = await safeExternalFetch(`${baseUrl.replace(/\/$/, "")}/api/3/action/package_search?${params}`, {
      headers: { Accept: "application/json", "User-Agent": INTEL_SEARCH_USER_AGENT },
    }, { timeoutMs: 7_000, maxRedirects: 1 });
    if (!response.ok) throw new Error(`${source} failed: ${response.status}`);
    const data = await readLimitedJson(response, 2_000_000);
    return (Array.isArray(data?.result?.results) ? data.result.results : [])
      .map((item: any) => makeSearchResult({
        title: item.title || item.name,
        url: `${baseUrl.replace(/\/$/, "")}/dataset/${encodeURIComponent(item.name || item.id || "")}`,
        description: [item.notes, item.organization?.title, item.metadata_modified ? `Updated: ${item.metadata_modified}` : ""].filter(Boolean).join(" | "),
      }, source, query))
      .filter(Boolean) as IntelSearchResult[];
  }

  async function searchTexasOpenDataProvider(query: string, _depth: IntelSearchDepth, maxResults: number) {
    const params = new URLSearchParams({
      q: query,
      search_context: "data.texas.gov",
      limit: String(Math.max(1, Math.min(maxResults, 20))),
    });
    const { response } = await safeExternalFetch(`https://api.us.socrata.com/api/catalog/v1?${params}`, {
      headers: { Accept: "application/json", "User-Agent": INTEL_SEARCH_USER_AGENT },
    }, { timeoutMs: 7_000, maxRedirects: 1 });
    if (!response.ok) throw new Error(`Texas Open Data failed: ${response.status}`);
    const data = await readLimitedJson(response, 2_000_000);
    return (Array.isArray(data?.results) ? data.results : [])
      .map((item: any) => makeSearchResult({
        title: item.resource?.name || item.resource?.id,
        url: item.permalink || `https://data.texas.gov/d/${item.resource?.id || ""}`,
        description: [item.resource?.description, item.classification?.domain_category, item.metadata?.domain].filter(Boolean).join(" | "),
      }, "Texas Open Data", query))
      .filter(Boolean) as IntelSearchResult[];
  }

  async function searchNominatimProvider(query: string, _depth: IntelSearchDepth, maxResults: number) {
    const params = new URLSearchParams({
      q: query,
      format: "jsonv2",
      addressdetails: "1",
      limit: String(Math.max(1, Math.min(maxResults, 10))),
    });
    const { response } = await safeExternalFetch(`https://nominatim.openstreetmap.org/search?${params}`, {
      headers: { Accept: "application/json", "User-Agent": INTEL_SEARCH_USER_AGENT },
    }, { timeoutMs: 6_000, maxRedirects: 1 });
    if (!response.ok) throw new Error(`OpenStreetMap Nominatim failed: ${response.status}`);
    const data = await readLimitedJson(response, 1_000_000);
    return (Array.isArray(data) ? data : [])
      .map((item: any) => makeSearchResult({
        title: item.display_name,
        url: `https://www.openstreetmap.org/${item.osm_type || "node"}/${item.osm_id || ""}`,
        description: `Type: ${item.type || item.category || "place"} | Latitude: ${item.lat || ""} | Longitude: ${item.lon || ""}`,
      }, "OpenStreetMap Nominatim", query))
      .filter(Boolean) as IntelSearchResult[];
  }

  async function searchArxivProvider(query: string, _depth: IntelSearchDepth, maxResults: number) {
    const params = new URLSearchParams({
      search_query: `all:${query}`,
      start: "0",
      max_results: String(Math.max(1, Math.min(maxResults, 20))),
      sortBy: "relevance",
    });
    const { response } = await safeExternalFetch(`https://export.arxiv.org/api/query?${params}`, {
      headers: { Accept: "application/atom+xml", "User-Agent": INTEL_SEARCH_USER_AGENT },
    }, { timeoutMs: 7_000, maxRedirects: 1 });
    if (!response.ok) throw new Error(`arXiv failed: ${response.status}`);
    const xml = await readLimitedText(response, 1_500_000);
    const $ = cheerio.load(xml, { xmlMode: true });
    return $("entry").toArray()
      .map((entry) => makeSearchResult({
        title: $(entry).find("title").first().text(),
        url: $(entry).find("id").first().text(),
        description: [
          $(entry).find("summary").first().text(),
          $(entry).find("published").first().text(),
          $(entry).find("author name").toArray().slice(0, 5).map((node) => $(node).text()).join(", "),
        ].filter(Boolean).join(" | "),
      }, "arXiv", query))
      .filter(Boolean) as IntelSearchResult[];
  }

  async function searchEuropePmcProvider(query: string, _depth: IntelSearchDepth, maxResults: number) {
    const params = new URLSearchParams({
      query,
      format: "json",
      pageSize: String(Math.max(1, Math.min(maxResults, 25))),
    });
    const { response } = await safeExternalFetch(`https://www.ebi.ac.uk/europepmc/webservices/rest/search?${params}`, {
      headers: { Accept: "application/json", "User-Agent": INTEL_SEARCH_USER_AGENT },
    }, { timeoutMs: 7_000, maxRedirects: 1 });
    if (!response.ok) throw new Error(`Europe PMC failed: ${response.status}`);
    const data = await readLimitedJson(response, 1_500_000);
    return (Array.isArray(data?.resultList?.result) ? data.resultList.result : [])
      .map((item: any) => makeSearchResult({
        title: item.title,
        url: item.doi
          ? `https://doi.org/${item.doi}`
          : `https://europepmc.org/article/${encodeURIComponent(item.source || "MED")}/${encodeURIComponent(item.id || item.pmid || "")}`,
        description: [item.authorString, item.journalTitle, item.pubYear, item.citedByCount ? `Cited by: ${item.citedByCount}` : ""].filter(Boolean).join(" | "),
      }, "Europe PMC", query))
      .filter(Boolean) as IntelSearchResult[];
  }

  function applyNcbiParams(params: URLSearchParams) {
    const apiKey = getEnv("NCBI_API_KEY");
    const email = getEnv("NCBI_EMAIL");
    if (apiKey) params.set("api_key", apiKey);
    if (email) params.set("email", email);
    params.set("tool", "GodsEyeIntelSearch");
  }

  async function searchPubMedProvider(query: string, _depth: IntelSearchDepth, maxResults: number) {
    const retmax = Math.max(1, Math.min(maxResults, 20));
    const searchParams = new URLSearchParams({
      db: "pubmed",
      term: query,
      retmode: "json",
      retmax: String(retmax),
      sort: "relevance",
    });
    applyNcbiParams(searchParams);
    const { response: searchResponse } = await safeExternalFetch(
      `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?${searchParams}`,
      { headers: { Accept: "application/json", "User-Agent": INTEL_SEARCH_USER_AGENT } },
      { timeoutMs: 7_000, maxRedirects: 1 },
    );
    if (!searchResponse.ok) throw new Error(`PubMed search failed: ${searchResponse.status}`);
    const searchData = await readLimitedJson(searchResponse, 1_000_000);
    const ids = (Array.isArray(searchData?.esearchresult?.idlist) ? searchData.esearchresult.idlist : [])
      .map((id: unknown) => String(id || "").trim())
      .filter(Boolean)
      .slice(0, retmax);
    if (!ids.length) return [];

    const summaryParams = new URLSearchParams({
      db: "pubmed",
      id: ids.join(","),
      retmode: "json",
    });
    applyNcbiParams(summaryParams);
    const { response: summaryResponse } = await safeExternalFetch(
      `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?${summaryParams}`,
      { headers: { Accept: "application/json", "User-Agent": INTEL_SEARCH_USER_AGENT } },
      { timeoutMs: 7_000, maxRedirects: 1 },
    );
    if (!summaryResponse.ok) throw new Error(`PubMed summary failed: ${summaryResponse.status}`);
    const summaryData = await readLimitedJson(summaryResponse, 1_500_000);
    return ids
      .map((id: string) => summaryData?.result?.[id])
      .filter(Boolean)
      .map((item: any) => makeSearchResult({
        title: item.title,
        url: `https://pubmed.ncbi.nlm.nih.gov/${encodeURIComponent(String(item.uid || ""))}/`,
        description: [
          item.fulljournalname || item.source,
          item.pubdate ? `Published: ${item.pubdate}` : "",
          Array.isArray(item.authors) ? item.authors.slice(0, 5).map((author: any) => author.name).filter(Boolean).join(", ") : "",
          Array.isArray(item.articleids) ? item.articleids.map((entry: any) => `${entry.idtype}: ${entry.value}`).filter(Boolean).join(" | ") : "",
        ].filter(Boolean).join(" | "),
      }, "PubMed / NCBI E-utilities", query))
      .filter(Boolean) as IntelSearchResult[];
  }

  async function searchSemanticScholarProvider(query: string, _depth: IntelSearchDepth, maxResults: number) {
    const params = new URLSearchParams({
      query,
      limit: String(Math.max(1, Math.min(maxResults, 20))),
      fields: "title,url,abstract,year,authors,externalIds",
    });
    const { response } = await safeExternalFetch(`https://api.semanticscholar.org/graph/v1/paper/search?${params}`, {
      headers: { Accept: "application/json", "User-Agent": INTEL_SEARCH_USER_AGENT },
    }, { timeoutMs: 7_000, maxRedirects: 1 });
    if (!response.ok) throw new Error(`Semantic Scholar failed: ${response.status}`);
    const data = await readLimitedJson(response, 1_500_000);
    return (Array.isArray(data?.data) ? data.data : [])
      .map((item: any) => makeSearchResult({
        title: item.title,
        url: item.url || (item.externalIds?.DOI ? `https://doi.org/${item.externalIds.DOI}` : ""),
        description: [
          item.abstract,
          item.year ? `Published: ${item.year}` : "",
          Array.isArray(item.authors) ? item.authors.slice(0, 5).map((author: any) => author.name).filter(Boolean).join(", ") : "",
        ].filter(Boolean).join(" | "),
      }, "Semantic Scholar", query))
      .filter(Boolean) as IntelSearchResult[];
  }

  async function searchGoogleBooksProvider(query: string, _depth: IntelSearchDepth, maxResults: number) {
    const params = new URLSearchParams({
      q: query,
      maxResults: String(Math.max(1, Math.min(maxResults, 20))),
      printType: "all",
    });
    const { response } = await safeExternalFetch(`https://www.googleapis.com/books/v1/volumes?${params}`, {
      headers: { Accept: "application/json", "User-Agent": INTEL_SEARCH_USER_AGENT },
    }, { timeoutMs: 7_000, maxRedirects: 1 });
    if (!response.ok) throw new Error(`Google Books failed: ${response.status}`);
    const data = await readLimitedJson(response, 1_500_000);
    return (Array.isArray(data?.items) ? data.items : [])
      .map((item: any) => makeSearchResult({
        title: item.volumeInfo?.title,
        url: item.volumeInfo?.infoLink || item.selfLink,
        description: [
          Array.isArray(item.volumeInfo?.authors) ? item.volumeInfo.authors.join(", ") : "",
          item.volumeInfo?.publishedDate,
          item.volumeInfo?.description,
        ].filter(Boolean).join(" | "),
      }, "Google Books", query))
      .filter(Boolean) as IntelSearchResult[];
  }

  async function searchWikidataProvider(query: string, _depth: IntelSearchDepth, maxResults: number) {
    const params = new URLSearchParams({
      action: "wbsearchentities",
      search: query,
      language: "en",
      uselang: "en",
      format: "json",
      limit: String(Math.max(1, Math.min(maxResults, 20))),
      origin: "*",
    });
    const { response } = await safeExternalFetch(`https://www.wikidata.org/w/api.php?${params}`, {
      headers: { Accept: "application/json", "User-Agent": INTEL_SEARCH_USER_AGENT },
    }, { timeoutMs: 6_000, maxRedirects: 1 });
    if (!response.ok) throw new Error(`Wikidata failed: ${response.status}`);
    const data = await readLimitedJson(response, 1_000_000);
    return (Array.isArray(data?.search) ? data.search : [])
      .map((item: any) => makeSearchResult({
        title: `${item.label || item.id}${item.description ? ` - ${item.description}` : ""}`,
        url: item.concepturi || `https://www.wikidata.org/wiki/${item.id || ""}`,
        description: `Wikidata entity ${item.id || ""}: ${item.match?.text || item.label || ""}`,
      }, "Wikidata API", query))
      .filter(Boolean) as IntelSearchResult[];
  }

  async function searchHackerNewsProvider(query: string, _depth: IntelSearchDepth, maxResults: number) {
    const params = new URLSearchParams({
      query,
      hitsPerPage: String(Math.max(1, Math.min(maxResults, 20))),
    });
    const { response } = await safeExternalFetch(`https://hn.algolia.com/api/v1/search?${params}`, {
      headers: { Accept: "application/json", "User-Agent": INTEL_SEARCH_USER_AGENT },
    }, { timeoutMs: 6_000, maxRedirects: 1 });
    if (!response.ok) throw new Error(`Hacker News Search failed: ${response.status}`);
    const data = await readLimitedJson(response, 1_000_000);
    return (Array.isArray(data?.hits) ? data.hits : [])
      .map((item: any) => makeSearchResult({
        title: item.title || item.story_title,
        url: item.url || item.story_url || `https://news.ycombinator.com/item?id=${item.objectID || ""}`,
        description: [item.author, item.points != null ? `Points: ${item.points}` : "", item.num_comments != null ? `Comments: ${item.num_comments}` : ""].filter(Boolean).join(" | "),
      }, "Hacker News Search", query))
      .filter(Boolean) as IntelSearchResult[];
  }

  function toXRecentSearchQuery(query: string) {
    const cleaned = query
      .replace(/site:[^\s)]+/gi, " ")
      .replace(/filetype:[^\s)]+/gi, " ")
      .replace(/\bOR\b/gi, " ")
      .replace(/[()"]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    const base = (cleaned || query).slice(0, 430).trim();
    return `${base} -is:retweet lang:en`.slice(0, 500);
  }

  let xNativeSearchAccess: DurableXReadCooldownOwner | undefined;
  let xNativeSearchTransport: XReadTransport | undefined;

  async function searchXNativeProvider(
    query: string,
    _depth: IntelSearchDepth,
    maxResults: number,
  ) {
    const access = xNativeSearchAccess;
    const transport = xNativeSearchTransport;
    if (!access || !transport) throw new Error('X Native search is not initialized.');
    const token = await getXSearchAccessToken(access);
    const params = new URLSearchParams({
      query: toXRecentSearchQuery(query),
      max_results: String(Math.max(10, Math.min(maxResults, 100))),
      "tweet.fields": X_TWEET_FIELDS,
      expansions: X_TWEET_EXPANSIONS,
      "user.fields": X_USER_FIELDS,
      "media.fields": X_MEDIA_FIELDS,
    });
    const { payload } = await xApiJson(token, "/tweets/search/recent", params, 10_000, access, transport);
    const { users } = xIncludes(payload);
    return (payload.data || [])
      .map((tweet: any) => {
        const author = users.get(String(tweet.author_id)) || {};
        const username = author.username ? String(author.username) : "";
        const url = username
          ? `https://x.com/${username}/status/${tweet.id}`
          : `https://x.com/i/web/status/${tweet.id}`;
        return makeSearchResult({
          title: `${username ? `@${username}: ` : "X post: "}${headlineFromTweet(String(tweet.text || ""))}`,
          url,
          description: compactTweetText(tweet.text, 900),
        }, "X Native", query);
      })
      .filter(Boolean) as IntelSearchResult[];
  }

  async function searchGlobalFeedProvider(query: string, depth: IntelSearchDepth, maxResults: number) {
    const topics = inferGlobalFeedTopics(query, depth);
    const limit = Math.max(maxResults, depth === "advanced" ? 18 : 12);
    const topicResults = await Promise.allSettled(topics.map((topic) => searchUnifiedNews(query, topic, limit)));
    const articles = topicResults
      .flatMap((result) => (result.status === "fulfilled" ? result.value.articles : []))
      .sort((left, right) => (right.score || 0) - (left.score || 0) || (Date.parse(right.pubDate || "") || 0) - (Date.parse(left.pubDate || "") || 0));
    const results: IntelSearchResult[] = [];
    const seen = new Set<string>();

    for (const article of articles) {
      const result = makeSearchResult({
        title: article.title,
        url: article.link || article.url,
        description: [
          article.contentSnippet,
          article.source ? `Source: ${article.source}` : "",
          article.pubDate ? `Published: ${article.pubDate}` : "",
          article.sourceUrl ? `Publisher root: ${article.sourceUrl}` : "",
          article.biasRating && article.biasRating !== "unknown" ? `Bias: ${article.biasRating}` : "",
          article.factualityRating && article.factualityRating !== "unknown" ? `Factuality: ${article.factualityRating}` : "",
        ].filter(Boolean).join("\n"),
        source: `Global Feed / ${article.source || article.provider || "News"}`,
        query,
      }, `Global Feed / ${article.source || "News"}`, query);
      if (!result) continue;
      const canonicalUrl = canonicalSearchUrl(result.url);
      if (seen.has(canonicalUrl)) continue;
      seen.add(canonicalUrl);
      results.push({ ...result, url: canonicalUrl });
      if (results.length >= maxResults) break;
    }

    return results;
  }

  async function searchGlobalFeedAiProvider(query: string, _depth: IntelSearchDepth, maxResults: number) {
    const result = await searchGlobalFeedAcrossTopics(query, "AUTO", Math.max(12, maxResults), true);
    return result.articles.slice(0, maxResults).map((article) => makeSearchResult({
      title: article.title,
      url: article.link || article.url,
      description: [
        article.contentSnippet,
        article.source ? `Source: ${article.source}` : "",
        article.pubDate ? `Published: ${article.pubDate}` : "",
        article.provider ? `Discovery: ${article.provider}` : "",
      ].filter(Boolean).join("\n"),
      source: `Global Feed AI / ${article.source || article.provider || "Web Discovery"}`,
      query,
    }, `Global Feed AI / ${article.source || "Web Discovery"}`, query))
      .filter(Boolean) as IntelSearchResult[];
  }

  async function searchGlobalFeedAcrossTopics(query: string, topic: string, limit: number, rapid = false, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const requestedTopic = String(topic || "WORLD").trim();
    const normalizedTopic = requestedTopic.toUpperCase();
    const inferredTopics = ["AUTO", "ALL"].includes(normalizedTopic)
      ? inferGlobalFeedTopics(query, "advanced")
      : [requestedTopic || "WORLD"];
    // Rapid mode should reduce work inside each provider, not silently discard
    // relevant inferred topics. A query such as "Claude" needs both technology
    // and world coverage even when a low-latency caller is used.
    const topics = inferredTopics;
    const perTopicLimit = topics.length > 1 ? Math.max(limit, Math.ceil(limit / topics.length) + 12) : limit;
    const topicResults = await Promise.allSettled(topics.map((searchTopic) => searchUnifiedNews(query, searchTopic, perTopicLimit, { rapid, signal })));
    signal?.throwIfAborted();
    const fulfilled = topicResults.flatMap((result, index) => (
      result.status === "fulfilled"
        ? [{ topic: topics[index], result: result.value }]
        : []
    ));
    const seen = new Set<string>();
    const sortedArticles = fulfilled
      .flatMap(({ result }) => result.articles || [])
      .sort((left, right) => (right.score || 0) - (left.score || 0) || (Date.parse(right.pubDate || "") || 0) - (Date.parse(left.pubDate || "") || 0))
      .filter((article) => {
        const key = canonicalSearchUrl(article.link || article.url || article.title);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    const articles = sortedArticles.slice(0, limit);
    const selectedKeys = new Set(articles.map((article) => canonicalSearchUrl(article.link || article.url || article.title)));
    const selectedWebCount = articles.filter((article) => article.provider === "web-discovery").length;
    const webCandidates = sortedArticles.filter((article) => article.provider === "web-discovery");
    const personSearch = fulfilled.some(({ result }) => Boolean((result.diagnostics?.webDiscovery as any)?.personSearch));
    const webShare = personSearch ? 0.75 : 0.35;
    const webTarget = webCandidates.length ? Math.min(webCandidates.length, Math.max(2, Math.ceil(limit * webShare))) : 0;
    if (selectedWebCount < webTarget) {
      const additions = webCandidates
        .filter((article) => !selectedKeys.has(canonicalSearchUrl(article.link || article.url || article.title)))
        .slice(0, webTarget - selectedWebCount);
      articles.splice(Math.max(0, limit - additions.length), additions.length, ...additions);
    }

    return {
      query,
      topic: requestedTopic,
      topicsSearched: topics,
      generatedAt: new Date().toISOString(),
      articles,
      analysis: fulfilled[0]?.result.analysis || null,
      diagnostics: {
        autoTopic: ["AUTO", "ALL"].includes(normalizedTopic),
        topicsSearched: topics,
        poolSize: fulfilled.reduce((total, entry) => total + (entry.result.diagnostics?.poolSize || entry.result.articles.length || 0), 0),
        returnedCount: articles.length,
        webDiscoveryReturnedCount: sortedArticles.filter((article) => article.provider === "web-discovery").length,
        webDiscoverySelectedCount: articles.filter((article) => article.provider === "web-discovery").length,
        personSearch,
        topicResults: topicResults.map((result, index) => ({
          topic: topics[index],
          ok: result.status === "fulfilled",
          returnedCount: result.status === "fulfilled" ? result.value.articles.length : 0,
          diagnostics: result.status === "fulfilled" ? result.value.diagnostics : undefined,
          error: result.status === "rejected" ? result.reason?.message || "failed" : undefined,
        })),
      },
    };
  }

  type IntelSearchProvider = {
    id: string;
    label: string;
    keyed: boolean;
    lane?: "paid" | "self-hosted" | "free-web" | "free-reference" | "free-records" | "free-news" | "fallback";
    fallback?: boolean;
    timeoutMs?: number;
    applies?: (query: string, intent: ReturnType<typeof analyzeWebSearchIntent>) => boolean;
    search: (query: string, depth: IntelSearchDepth, maxResults: number) => Promise<IntelSearchResult[]>;
  };

  const academicQuery = (query: string) => /\b(research|study|paper|journal|doi|citation|academic|scientific|clinical|medicine|health|physics|biology|chemistry|arxiv|publication)\b/i.test(query);
  const biomedicalQuery = (query: string) => /\b(pubmed|ncbi|pmid|medicine|medical|health|clinical|disease|drug|therapy|biology|biomedical|patient|epidemiology|sleep|caffeine|neuroscience|psychiatry|psychology)\b/i.test(query);
  const bookQuery = (query: string) => /\b(book|author|isbn|edition|novel|publication|library|bibliograph)\w*/i.test(query);
  const locationQuery = (query: string) => /\b(address|location|map|coordinates?|latitude|longitude|geocode|where is|near|route)\b/i.test(query);
  const ontarioTeacherQuery = (query: string) => /\b(ontario|windsor|toronto|ottawa|canada|canadian)\b/i.test(query)
    && /\b(teacher|college of teachers|\boct\b|certif(?:ied|ication)|disciplin(?:e|ary)|public register)\b/i.test(query);
  const ontarioSalaryQuery = (query: string) => /\b(ontario|windsor|toronto|ottawa|canada|canadian|school board)\b/i.test(query)
    && /\b(salary|sunshine list|public sector salary disclosure|taxable benefits|school board)\b/i.test(query);
  const governmentDataQuery = (query: string, intent: ReturnType<typeof analyzeWebSearchIntent>) => (
    intent.kind === "public-records"
    || intent.kind === "document"
    || /\b(open data|dataset|government data|data portal|csv|json|registry)\b/i.test(query)
  );
  const companyAuditSupplementLikely = (query: string) => (
    /\b(company|audit|acquisition|acquisitions|product|service|partnership|partner|contract|federal|government|startup|vendor|reseller|integrator|founder|ceo|leadership|customer)\b/i.test(query)
  );

  const INTEL_SEARCH_PROVIDERS: IntelSearchProvider[] = [
    { id: "searxng", label: "SearXNG", keyed: true, lane: "self-hosted", search: searchSearxngProvider },
    { id: "oct-public-register", label: "Ontario College of Teachers Public Register", keyed: true, lane: "free-records", timeoutMs: 9_000, applies: (query) => ontarioTeacherQuery(query), search: searchOntarioCollegeTeachersProvider },
    { id: "ontario-salary-disclosure", label: "Ontario Public Sector Salary Disclosure", keyed: false, lane: "free-records", timeoutMs: 9_000, applies: (query) => ontarioSalaryQuery(query), search: searchOntarioSalaryDisclosureProvider },
    { id: "ontario-open-data", label: "Ontario Open Data", keyed: false, lane: "free-records", timeoutMs: 8_000, applies: (query, intent) => governmentDataQuery(query, intent) && /\b(ontario|windsor|toronto|ottawa|canada)\b/i.test(query), search: (query, depth, limit) => searchCkanProvider(query, depth, limit, "https://data.ontario.ca", "Ontario Open Data") },
    { id: "canada-open-data", label: "Canada Open Government", keyed: false, lane: "free-records", timeoutMs: 8_000, applies: (query, intent) => governmentDataQuery(query, intent) && /\b(canada|canadian|federal|ontario|quebec|alberta|british columbia)\b/i.test(query), search: (query, depth, limit) => searchCkanProvider(query, depth, limit, "https://open.canada.ca/data/en", "Canada Open Government") },
    { id: "data-gov", label: "Data.gov", keyed: false, lane: "free-records", timeoutMs: 8_000, applies: (query, intent) => governmentDataQuery(query, intent) && /\b(united states|\bu\.?s\.?\b|federal|state|county|city|government)\b/i.test(query), search: (query, depth, limit) => searchCkanProvider(query, depth, limit, "https://catalog.data.gov", "Data.gov") },
    { id: "texas-open-data", label: "Texas Open Data", keyed: false, lane: "free-records", timeoutMs: 8_000, applies: (query, intent) => governmentDataQuery(query, intent) && /\b(texas|austin|houston|dallas|fort worth|san antonio|el paso)\b/i.test(query), search: searchTexasOpenDataProvider },
    { id: "duckduckgo", label: "DuckDuckGo", keyed: false, lane: "free-web", search: searchDuckDuckGoProvider },
    { id: "bing", label: "Bing", keyed: false, lane: "free-web", search: searchBingProvider },
    { id: "yahoo", label: "Yahoo", keyed: false, lane: "free-web", search: searchYahooProvider },
    { id: "duckduckgo-instant", label: "DuckDuckGo Instant Answer", keyed: false, lane: "free-reference", timeoutMs: 7_000, search: searchDuckDuckGoInstantProvider },
    { id: "wikipedia", label: "Wikipedia API", keyed: false, lane: "free-reference", timeoutMs: 7_000, search: searchWikipediaProvider },
    { id: "wikidata", label: "Wikidata API", keyed: false, lane: "free-reference", timeoutMs: 7_000, applies: (_query, intent) => intent.kind === "general" || intent.kind === "primary-source" || intent.kind === "public-records", search: searchWikidataProvider },
    { id: "crossref", label: "Crossref", keyed: false, lane: "free-reference", timeoutMs: 7_000, applies: (query) => academicQuery(query), search: searchCrossrefProvider },
    { id: "openalex", label: "OpenAlex", keyed: false, lane: "free-reference", timeoutMs: 7_000, applies: (query) => academicQuery(query), search: searchOpenAlexProvider },
    { id: "arxiv", label: "arXiv", keyed: false, lane: "free-reference", timeoutMs: 8_000, applies: (query) => academicQuery(query), search: searchArxivProvider },
    { id: "europe-pmc", label: "Europe PMC", keyed: false, lane: "free-reference", timeoutMs: 8_000, applies: (query) => biomedicalQuery(query), search: searchEuropePmcProvider },
    { id: "pubmed", label: "PubMed / NCBI E-utilities", keyed: false, lane: "free-reference", timeoutMs: 9_000, applies: (query) => biomedicalQuery(query), search: searchPubMedProvider },
    { id: "semantic-scholar", label: "Semantic Scholar", keyed: false, lane: "free-reference", timeoutMs: 8_000, applies: (query) => academicQuery(query), search: searchSemanticScholarProvider },
    { id: "internet-archive", label: "Internet Archive", keyed: false, lane: "free-reference", timeoutMs: 8_000, applies: (query, intent) => intent.kind === "document" || /\b(archive|historical|old copy|snapshot|recording|audio|video)\b/i.test(query), search: searchInternetArchiveProvider },
    { id: "open-library", label: "Open Library", keyed: false, lane: "free-reference", timeoutMs: 7_000, applies: (query) => bookQuery(query), search: searchOpenLibraryProvider },
    { id: "google-books", label: "Google Books", keyed: false, lane: "free-reference", timeoutMs: 8_000, applies: (query) => bookQuery(query), search: searchGoogleBooksProvider },
    { id: "nominatim", label: "OpenStreetMap Nominatim", keyed: false, lane: "free-reference", timeoutMs: 7_000, applies: (query) => locationQuery(query), search: searchNominatimProvider },
    { id: "stack-exchange", label: "Stack Exchange", keyed: false, lane: "free-web", timeoutMs: 7_000, applies: (_query, intent) => intent.kind === "technical", search: searchStackExchangeProvider },
    { id: "github", label: "GitHub Repository Search", keyed: false, lane: "free-web", timeoutMs: 7_000, applies: (_query, intent) => intent.kind === "technical", search: searchGitHubProvider },
    { id: "hacker-news", label: "Hacker News Search", keyed: false, lane: "free-web", timeoutMs: 7_000, applies: (_query, intent) => intent.kind === "technical", search: searchHackerNewsProvider },
    { id: "gdelt", label: "GDELT", keyed: false, lane: "free-news", timeoutMs: 3_000, applies: (_query, intent) => intent.newsLike, search: searchGdeltProvider },
    { id: "x-native", label: "X Native", keyed: true, lane: "paid", applies: (_query, intent) => intent.kind === "social", search: searchXNativeProvider },
    { id: "tavily", label: "Tavily", keyed: true, lane: "paid", search: searchTavilyProvider },
    { id: "exa", label: "Exa", keyed: true, lane: "paid", search: searchExaProvider },
    { id: "firecrawl", label: "Firecrawl", keyed: true, lane: "paid", search: searchFirecrawlProvider },
    { id: "valyu", label: "Valyu", keyed: true, lane: "paid", search: searchValyuProvider },
    { id: "brave", label: "Brave Search", keyed: true, lane: "paid", search: searchBraveProvider },
    { id: "global-feed-ai", label: "Global Feed AI Emergency Fallback", keyed: false, lane: "fallback", fallback: true, search: searchGlobalFeedAiProvider },
    { id: "global-feed", label: "Global Feed Emergency Fallback", keyed: false, lane: "fallback", fallback: true, search: searchGlobalFeedProvider },
  ];

  async function withIntelProviderTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
    let timeoutId: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        promise,
        new Promise<never>((_, reject) => {
          timeoutId = setTimeout(
            () => reject(new Error(`${label} timed out after ${timeoutMs}ms`)),
            timeoutMs,
          );
        }),
      ]);
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
  }

  async function runIntelSearchProvider(provider: IntelSearchProvider, query: string, depth: IntelSearchDepth, maxResults: number) {
    const cooldown = intelSearchProviderCooldowns.get(provider.id);
    if (cooldown && cooldown.until > Date.now()) {
      return {
        results: [] as IntelSearchResult[],
        outcome: {
          id: provider.id,
          provider: provider.label,
          lane: provider.lane,
          query,
          ok: false,
          count: 0,
          durationMs: 0,
          error: `Provider temporarily skipped after recent entitlement/rate-limit failure: ${cooldown.reason}`,
        } satisfies IntelSearchProviderOutcome,
      };
    }

    const mappedAiProvider = INTEL_SEARCH_TO_AI_PROVIDER[provider.id];
    if (mappedAiProvider) {
      const aiCooldown = activeAIProviderCooldown(mappedAiProvider as ServerAIProvider);
      if (aiCooldown) {
        return {
          results: [] as IntelSearchResult[],
          outcome: {
            id: provider.id,
            provider: provider.label,
            lane: provider.lane,
            query,
            ok: false,
            count: 0,
            durationMs: 0,
            error: `Provider temporarily skipped after recent AI provider cooldown: ${aiCooldown.reason}`,
          } satisfies IntelSearchProviderOutcome,
        };
      }
    }

    const startedAt = Date.now();
    try {
      const timeoutMs = provider.timeoutMs || (provider.id === "global-feed" || provider.id === "global-feed-ai"
        ? (depth === "advanced" ? 12_000 : 6_000)
        : provider.id === "gdelt"
          ? 5_500
          : (depth === "advanced" ? 12_000 : 9_000));
      const results = await withIntelProviderTimeout(
        provider.search(query, depth, maxResults),
        timeoutMs,
        provider.label,
      );
      return {
        results: results.map((result) => ({
          ...result,
          providerId: provider.id,
          score: scoreWebSearchResult(query, { ...result, providerId: provider.id }),
        })),
        outcome: {
          id: provider.id,
          provider: provider.label,
          lane: provider.lane,
          query,
          ok: true,
          count: results.length,
          durationMs: Date.now() - startedAt,
        } satisfies IntelSearchProviderOutcome,
      };
    } catch (error) {
      const reason = error instanceof Error ? error.message : "Provider failed";
      if (/credit|quota|rate.?limit|too many|payment|unauthorized|forbidden|401|402|403/i.test(reason)) {
        const until = Date.now() + INTEL_SEARCH_PROVIDER_COOLDOWN_MS;
        intelSearchProviderCooldowns.set(provider.id, {
          until,
          reason: reason.slice(0, 240),
        });
        bridgeIntelSearchCooldownToAI(provider.id, until, reason);
      }
      return {
        results: [] as IntelSearchResult[],
        outcome: {
          id: provider.id,
          provider: provider.label,
          lane: provider.lane,
          query,
          ok: false,
          count: 0,
          durationMs: Date.now() - startedAt,
          error: reason,
        } satisfies IntelSearchProviderOutcome,
      };
    }
  }

  // END PRESERVED SEARCH PROVIDERS
  return { INTEL_SEARCH_CACHE_MAX_ENTRIES, INTEL_SEARCH_CACHE_TTL_MS, INTEL_SEARCH_PROVIDERS, INTEL_SEARCH_TO_AI_PROVIDER,
  intelSearchCache, intelSearchProviderCooldowns, openSecrets, buildGlobalFeedIntelQueries, buildIntelSearchQueries,
  canonicalSearchUrl, cleanSearchQuery, companyAuditSupplementLikely, makeSearchResult, runIntelSearchProvider,
  runLimitedConcurrency, searchBingProvider, searchDuckDuckGoProvider, searchYahooProvider, toXRecentSearchQuery, searchGlobalFeedAcrossTopics,
    bindNativeXRead(access: DurableXReadCooldownOwner, transport: XReadTransport) {
      xNativeSearchAccess = access; xNativeSearchTransport = transport;
    },
  };
}
