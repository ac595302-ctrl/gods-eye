import type { IntelSearchResult } from '../../intel-search/contracts/legacySearchResult';
import type { safeExternalFetch as externalFetch, assertSafeExternalUrl as safeUrl } from '../../../platform/network/server/safeExternalFetch';
import { currentReaderSignal, withReaderWorkSignal } from './requestScope';
import { createExternalTransportDeadline } from '../../../platform/network/server/externalTransportDeadline';
import { verifyPublisherSearchIdentity } from './searchIdentity';
import { AsyncLocalStorage } from 'node:async_hooks';
type UrlCache = {
    get(key: string): {
        expires: number;
        value: string;
        via?: string;
    } | undefined;
    set(key: string, value: {
        expires: number;
        value: string;
        via?: string;
    }): unknown;
};
export function createGoogleNewsResolver(deps: {
    assertSafeExternalUrl: typeof safeUrl;
    safeExternalFetch: typeof externalFetch;
    readLimitedText(response: Response, maxBytes: number, signal?: AbortSignal): Promise<string>;
    searchDuckDuckGoProvider(query: string, depth: 'basic', maxResults: number, signal?: AbortSignal): Promise<IntelSearchResult[]>;
    searchBingProvider(query: string, depth: 'basic', maxResults: number): Promise<IntelSearchResult[]>;
    searchYahooProvider(query: string, depth: 'basic', maxResults: number): Promise<IntelSearchResult[]>;
    googleNewsResolvedUrlCache: UrlCache;
    publisherArticleResolvedUrlCache: UrlCache;
    userAgents: readonly string[];
    timeoutMs?: number;
}) {
    const publicationChecks = new AsyncLocalStorage<() => void>();
    const assertCanPublish = () => { currentReaderSignal()?.throwIfAborted(); publicationChecks.getStore()?.(); };
    const { assertSafeExternalUrl, safeExternalFetch, readLimitedText, searchDuckDuckGoProvider, searchBingProvider, searchYahooProvider, googleNewsResolvedUrlCache, publisherArticleResolvedUrlCache, userAgents: READER_FETCH_USER_AGENTS } = deps;
    type ReaderResolveHints = {
        fallbackTitle?: string;
        fallbackContent?: string;
        source?: string;
        sourceUrl?: string;
    };
    type ReaderResolvedUrl = {
        safeUrl: string;
        inputUrl: string;
        resolvedVia: string;
        unresolvedGoogleNews: boolean;
        resolvePending?: boolean;
    };
    function isGoogleNewsArticleUrl(rawUrl: string) {
        try {
            const parsed = new URL(rawUrl);
            return parsed.hostname === "news.google.com" && /\/(?:rss\/)?articles\//.test(parsed.pathname);
        }
        catch {
            return false;
        }
    }
    function getGoogleNewsArticleId(rawUrl: string) {
        try {
            const parsed = new URL(rawUrl);
            const parts = parsed.pathname.split("/").filter(Boolean);
            return parts[parts.length - 1] || "";
        }
        catch {
            return "";
        }
    }
    function normalizePublisherSearchTitle(value: unknown) {
        return String(value || "")
            .replace(/<[^>]+>/g, " ")
            .replace(/\s+/g, " ")
            .replace(/\s+-\s+[A-Z][^-\n]{2,90}$/u, "")
            .trim()
            .slice(0, 220);
    }
    function hostWithoutWww(rawUrl: string) {
        try {
            return new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, "");
        }
        catch {
            return "";
        }
    }
    function inferPublisherSourceUrl(hints: ReaderResolveHints = {}) {
        const explicitSourceUrl = String(hints.sourceUrl || "").trim();
        if (explicitSourceUrl)
            return explicitSourceUrl;
        const sourceLabel = String(hints.source || "").trim();
        if (!sourceLabel)
            return "";
        const domainLikeSource = sourceLabel
            .toLowerCase()
            .replace(/^https?:\/\//, "")
            .replace(/^www\./, "")
            .replace(/\/.*$/, "")
            .replace(/\s+/g, "");
        if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(domainLikeSource)) {
            return `https://www.${domainLikeSource}`;
        }
        return "";
    }
    function isSearchOrAggregatorHost(host: string) {
        return /(^|\.)google\.com$|(^|\.)duckduckgo\.com$|(^|\.)bing\.com$|(^|\.)yahoo\.com$|(^|\.)news\.google\.com$/i.test(host);
    }
    function candidateMatchesPublisher(candidateUrl: string, sourceUrl: string) {
        const candidateHost = hostWithoutWww(candidateUrl);
        const sourceHost = hostWithoutWww(sourceUrl);
        if (!candidateHost || !sourceHost || isSearchOrAggregatorHost(candidateHost))
            return false;
        return candidateHost === sourceHost || candidateHost.endsWith(`.${sourceHost}`);
    }
    function readerSearchTokens(value: string) {
        return value
            .normalize("NFKD")
            .toLowerCase()
            .split(/[^\p{L}\p{N}]+/u)
            .map((token) => token.trim())
            .filter((token) => token.length > 2 && !["the", "and", "for", "with", "from", "that", "this", "news"].includes(token));
    }
    function scorePublisherSearchResult(result: IntelSearchResult, title: string) {
        const tokens = readerSearchTokens(title);
        if (!tokens.length)
            return 0;
        let pathname = "";
        try {
            pathname = new URL(result.url).pathname.replace(/[-_/]+/g, " ");
        }
        catch {
            pathname = "";
        }
        const haystack = `${result.title} ${result.description} ${pathname}`.normalize("NFKD").toLowerCase();
        const hits = tokens.filter((token) => haystack.includes(token)).length;
        const ratio = hits / tokens.length;
        return hits * 10 + Math.round(ratio * 40);
    }
    async function resolveGoogleNewsViaPublisherSearch(rawUrl: string, hints: ReaderResolveHints = {}, budgetMs = 12000) {
        const startedAt = Date.now();
        const remainingMs = () => Math.max(0, budgetMs - (Date.now() - startedAt));
        if (remainingMs() <= 0)
            return "";
        const sourceUrl = inferPublisherSourceUrl(hints);
        const title = normalizePublisherSearchTitle(hints.fallbackTitle);
        if (!sourceUrl || !title || title.length < 12)
            return "";
        const safeSourceUrl = await assertSafeExternalUrl(sourceUrl, { signal: currentReaderSignal() }).catch(() => "");
        if (!safeSourceUrl || isGoogleNewsArticleUrl(safeSourceUrl))
            return "";
        const sourceHost = hostWithoutWww(safeSourceUrl);
        if (!sourceHost || isSearchOrAggregatorHost(sourceHost))
            return "";
        const cacheKey = `publisher-search:${rawUrl}:${sourceHost}:${title.toLowerCase()}`;
        const cached = publisherArticleResolvedUrlCache.get(cacheKey);
        if (cached && cached.expires > Date.now())
            return cached.value;
        const unquotedTitle = title.replace(/"/g, "");
        const compactTitle = readerSearchTokens(unquotedTitle).slice(0, 12).join(" ");
        const queries = [
            `site:${sourceHost} "${unquotedTitle}"`,
            compactTitle ? `site:${sourceHost} ${compactTitle}` : "",
        ].filter(Boolean);
        const providerSearches = [
            (query: string) => searchDuckDuckGoProvider(query, "basic", 6, currentReaderSignal()),
            (query: string) => searchBingProvider(query, "basic", 6),
            (query: string) => searchYahooProvider(query, "basic", 6),
        ];
        for (const query of queries.slice(0, 1)) {
            for (const searchProvider of providerSearches.slice(0, 1)) {
                if (remainingMs() <= 0)
                    return "";
                const results = await searchProvider(query).catch((error) => {
                    console.warn(`Publisher URL search failed for ${sourceHost}:`, error?.message || error);
                    return [] as IntelSearchResult[];
                });
                const candidates = results
                    .filter((result) => candidateMatchesPublisher(result.url, safeSourceUrl))
                    .map((result) => ({ result, score: scorePublisherSearchResult(result, title) }))
                    .filter((entry) => entry.score >= 42)
                    .sort((a, b) => b.score - a.score);
                for (const candidate of candidates.slice(0, 2)) {
                    const safeCandidateUrl = await assertSafeExternalUrl(candidate.result.url, { signal: currentReaderSignal() }).catch(() => "");
                    if (!safeCandidateUrl || isGoogleNewsArticleUrl(safeCandidateUrl))
                        continue;
                    if (remainingMs() <= 0)
                        return '';
                    try {
                        const { response, finalUrl } = await safeExternalFetch(safeCandidateUrl, { signal: currentReaderSignal(), headers: { 'User-Agent': READER_FETCH_USER_AGENTS[0], Accept: 'text/html' } }, { timeoutMs: Math.min(4000, remainingMs()), maxRedirects: 2, retries: 0 });
                        if (!response.ok || !candidateMatchesPublisher(finalUrl, safeSourceUrl)) {
                            void response.body?.cancel().catch(() => { });
                            continue;
                        }
                        const html = await readLimitedText(response, 850000, currentReaderSignal());
                        if (!verifyPublisherSearchIdentity(html, finalUrl, title))
                            continue;
                        assertCanPublish();
                        publisherArticleResolvedUrlCache.set(cacheKey, { expires: Date.now() + 30 * 60000, value: finalUrl });
                        return finalUrl;
                    }
                    catch {
                        currentReaderSignal()?.throwIfAborted();
                    }
                }
            }
        }
        return "";
    }
    async function resolveGoogleNewsArticleUrl(rawUrl: string) {
        // Historical saved links may reuse a previously verified mapping. New
        // acquisition is direct; never contact a Google shell or private RPC.
        const safeGoogleUrl = await assertSafeExternalUrl(rawUrl, { signal: currentReaderSignal() });
        const cached = googleNewsResolvedUrlCache.get(safeGoogleUrl);
        if(cached && cached.expires > Date.now() && !isSearchOrAggregatorHost(hostWithoutWww(cached.value)))
            return assertSafeExternalUrl(cached.value,{signal:currentReaderSignal()});
        return safeGoogleUrl;
    }
    async function resolveReaderFetchUrl(rawUrl: string, hints: ReaderResolveHints = {}): Promise<ReaderResolvedUrl> {
        const safeUrl = await assertSafeExternalUrl(rawUrl, { signal: currentReaderSignal() });
        if (!isGoogleNewsArticleUrl(safeUrl)) {
            return { safeUrl, inputUrl: safeUrl, resolvedVia: "direct", unresolvedGoogleNews: false };
        }
        const gnBudgetStartedAt = Date.now();
        const gnRemainingMs = () => Math.max(0, 20000 - (Date.now() - gnBudgetStartedAt));
        const resolvedUrl = await resolveGoogleNewsArticleUrl(safeUrl).catch((error) => {
            console.warn(`Google News wrapper decode failed for ${safeUrl}:`, error?.message || error);
            return safeUrl;
        });
        if (resolvedUrl !== safeUrl) {
            const cachedVia = googleNewsResolvedUrlCache.get(safeUrl)?.via;
            return {
                safeUrl: resolvedUrl,
                inputUrl: safeUrl,
                resolvedVia: cachedVia || "google-news-decoder",
                unresolvedGoogleNews: false,
            };
        }
        if (gnRemainingMs() > 3000) {
            const publisherUrl = await resolveGoogleNewsViaPublisherSearch(safeUrl, hints, gnRemainingMs()).catch((error) => {
                console.warn(`Google News publisher search failed for ${safeUrl}:`, error?.message || error);
                return "";
            });
            if (publisherUrl) {
                assertCanPublish();
                googleNewsResolvedUrlCache.set(safeUrl, { expires: Date.now() + 10 * 60000, value: publisherUrl, via: "publisher-search" });
                return {
                    safeUrl: publisherUrl,
                    inputUrl: safeUrl,
                    resolvedVia: "publisher-search",
                    unresolvedGoogleNews: false,
                };
            }
        }
        return {
            safeUrl,
            inputUrl: safeUrl,
            resolvedVia: "google-news-unresolved",
            unresolvedGoogleNews: true,
            resolvePending: true,
        };
    }
    const owned = async <T>(work: () => Promise<T>): Promise<T> => {
        const deadline = createExternalTransportDeadline(deps.timeoutMs ?? 20000, [currentReaderSignal()]);
        try {
            return await publicationChecks.run(() => deadline.throwIfAborted(), () => withReaderWorkSignal(deadline.signal, () => deadline.run(work)));
        }
        finally {
            deadline.cancel(Error('Reader resolver finished.'));
            deadline.dispose();
        }
    };
    return { isGoogleNewsArticleUrl, resolveGoogleNewsArticleUrl: (url: string) => owned(() => resolveGoogleNewsArticleUrl(url)), resolveReaderFetchUrl: (url: string, hints: ReaderResolveHints = {}) => owned(() => resolveReaderFetchUrl(url, hints)) };
}
