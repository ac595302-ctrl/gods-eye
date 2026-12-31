import type { Express, Request, RequestHandler } from 'express';
import { analyzeWebSearchIntent, rankAndDiversifyWebResults } from '../../../platform/search/runtime/webRetrievalPolicy';
import { getFreshTimedCacheEntry, setBoundedTimedCacheEntry } from '../runtime/execution/intelRuntimeHardening';
import { timingSafeSecretEqual } from '../../../server/deploymentAuth';
import { UNIFIED_NEWS_SOURCES } from '../../global-feed/server/ingestion/unifiedNewsService';
import type { StoredOAuthToken, OAuthProvider } from '../../external-apps/server/oauth/oauthTokenStore';
import type { createLegacySearchRuntime, IntelSearchDepth, IntelSearchProvider } from './legacyProviders';
import type { IntelSearchResult } from '../contracts/legacySearchResult';
type InvestigationUsage = {budget: number; used: number; touchedAt: number};
type MonthlyUsage = {month: string; requests: number; limit: number; remaining: number; exhausted: boolean; policy: string};
export interface LegacySearchRouteDependencies {
  runtime: ReturnType<typeof createLegacySearchRuntime>;
  searchApiLimiter: RequestHandler; requireSensitiveRead: RequestHandler; isDevelopment: boolean;
  getEnv(...names: string[]): string; isLoopbackRequest(req: Request): boolean;
  readOAuthTokens(): Partial<Record<OAuthProvider,StoredOAuthToken>>;
  normalizeInvestigationId(value: unknown): string;
  braveUsageStatus(): MonthlyUsage;
  getBraveInvestigationUsage(id: string, budget: number, usageFloor?: number): InvestigationUsage;
  reserveBraveInvestigationRequest(input:{investigationId:string;budget:number;usageFloor:number;bypassMonthlyLimit:boolean}): {monthly: MonthlyUsage; investigation: {budget:number;used:number;remaining:number}};
}
/** Preserve aliases, query selection and host-held monthly/investigation authority. */
export function registerLegacySearchRoutes(app: Express, deps: LegacySearchRouteDependencies) {
  const { searchApiLimiter, requireSensitiveRead, isDevelopment, getEnv, isLoopbackRequest, readOAuthTokens,
    normalizeInvestigationId, braveUsageStatus, getBraveInvestigationUsage, reserveBraveInvestigationRequest } = deps;
  const { buildGlobalFeedIntelQueries, buildIntelSearchQueries, canonicalSearchUrl, cleanSearchQuery, companyAuditSupplementLikely,
    INTEL_SEARCH_CACHE_MAX_ENTRIES, INTEL_SEARCH_CACHE_TTL_MS, INTEL_SEARCH_PROVIDERS, intelSearchCache,
    intelSearchProviderCooldowns, runIntelSearchProvider, runLimitedConcurrency } = deps.runtime;
  // BEGIN PRESERVED SEARCH ROUTE
  const handleIntelSearch: RequestHandler = async (req, res) => {
    try {
      const query = cleanSearchQuery(req.body?.query);
      const searchDepth: IntelSearchDepth = req.body?.search_depth === "advanced" ? "advanced" : "basic";
      const parsedMaxResults = Number(req.body?.max_results);
      const requestedMaxResults = Number.isFinite(parsedMaxResults) && parsedMaxResults > 0
        ? parsedMaxResults
        : (searchDepth === "advanced" ? 32 : 15);
      const finalLimit = Math.max(1, Math.min(requestedMaxResults, searchDepth === "advanced" ? 48 : 15));
      const perProviderLimit = searchDepth === "advanced" ? 8 : 10;
      const forceExternal = Boolean(req.body?.force_external);
      const intent = analyzeWebSearchIntent(query);
      const includeGlobalFeed = req.body?.include_global_feed === true;
      const investigationId = normalizeInvestigationId(req.body?.investigation_id);
      const braveUsageFloor = Math.max(0, Math.floor(Number(req.body?.brave_usage_floor) || 0));
      const legacyRemaining = Math.max(0, Math.floor(Number(req.body?.brave_budget_remaining) || 0));
      const requestedBraveBudget = Number.isFinite(Number(req.body?.brave_budget_total))
        ? Number(req.body?.brave_budget_total)
        : braveUsageFloor + legacyRemaining;
      let braveInvestigation = getBraveInvestigationUsage(
        investigationId,
        requestedBraveBudget,
        braveUsageFloor,
      );
      // Bypassing the operator-configured Brave monthly cap is an admin-only
      // capability; never honor the flag from unauthenticated callers.
      const adminToken = getEnv("GODS_EYE_ADMIN_TOKEN");
      const providedAdminToken = req.header("x-gods-eye-admin-token")
        || req.header("authorization")?.replace(/^Bearer\s+/i, "")
        || "";
      const callerIsAdmin = Boolean(adminToken) && timingSafeSecretEqual(providedAdminToken, adminToken);
      const braveBypassMonthlyLimit = req.body?.brave_bypass_monthly_limit === true
        && (callerIsAdmin || (isDevelopment && isLoopbackRequest(req)));
      let braveRequestsUsed = 0;
      const braveDiagnostics = () => ({
        monthly: braveUsageStatus(),
        investigationId,
        investigationBudget: braveInvestigation.budget,
        investigationTotalUsed: braveInvestigation.used,
        investigationRequestsUsed: braveRequestsUsed,
        investigationRemaining: Math.max(0, braveInvestigation.budget - braveInvestigation.used),
        bypassMonthlyLimit: braveBypassMonthlyLimit,
      });

      if (!query) {
        return res.status(400).json({ error: "Query is required" });
      }

      const cacheKey = JSON.stringify({ query, searchDepth, finalLimit, forceExternal, includeGlobalFeed, intent: intent.kind });
      const cached = getFreshTimedCacheEntry(intelSearchCache, cacheKey);
      if (cached) {
        return res.json({
          ...cached.payload,
          cached: true,
          diagnostics: {
            ...cached.payload?.diagnostics,
            brave: { ...braveDiagnostics(), investigationRequestsUsed: 0 },
          },
        });
      }

      const queries = buildIntelSearchQueries(query, searchDepth);
      const internalQueries = buildGlobalFeedIntelQueries(query, searchDepth);
      const providers = INTEL_SEARCH_PROVIDERS
        .filter((provider) => (
          !provider.keyed ||
          (provider.id === "oct-public-register" && Boolean(getEnv("OCT_PUBLIC_REGISTER_CSID")?.trim())) ||
          (provider.id === "tavily" && Boolean(getEnv("TAVILY_API_KEY"))) ||
          (provider.id === "exa" && Boolean(getEnv("EXA_API_KEY"))) ||
          (provider.id === "firecrawl" && Boolean(getEnv("FIRECRAWL_API_KEY"))) ||
          (provider.id === "valyu" && Boolean(getEnv("VALYU_API_KEY"))) ||
          (provider.id === "brave" && Boolean(getEnv("BRAVE_SEARCH_API_KEY"))) ||
          (provider.id === "searxng" && Boolean(getEnv("SEARXNG_URL"))) ||
          (provider.id === "x-native" && Boolean(getEnv("X_BEARER_TOKEN") || readOAuthTokens().x?.accessToken))
        ))
        .filter((provider) => !provider.applies || provider.applies(query, intent));
      const providerCatalog = providers.map((provider) => ({
        id: provider.id,
        label: provider.label,
        lane: provider.lane || (provider.keyed ? "paid" : "free-web"),
        keyed: provider.keyed,
        fallback: Boolean(provider.fallback),
      }));
      const internalProviders = providers.filter((provider) => provider.fallback);
      const externalProviders = providers.filter((provider) => !provider.fallback);

      const allResults: IntelSearchResult[] = [];
      const resultIndexByUrl = new Map<string, number>();
      const addResults = (results: IntelSearchResult[]) => {
        for (const result of results) {
          const canonicalUrl = canonicalSearchUrl(result.url);
          const candidate = { ...result, url: canonicalUrl };
          const existingIndex = resultIndexByUrl.get(canonicalUrl);
          if (existingIndex === undefined) {
            resultIndexByUrl.set(canonicalUrl, allResults.length);
            allResults.push(candidate);
            continue;
          }
          const existing = allResults[existingIndex];
          const candidateIsStructuredRecord = /\b(oct-public-register|ontario-salary-disclosure)\b/i.test(candidate.providerId || "");
          const existingIsStructuredRecord = /\b(oct-public-register|ontario-salary-disclosure)\b/i.test(existing.providerId || "");
          const candidateScore = Number(candidate.score || 0);
          const existingScore = Number(existing.score || 0);
          if (
            (candidateIsStructuredRecord && !existingIsStructuredRecord)
            || (candidateIsStructuredRecord === existingIsStructuredRecord && candidateScore > existingScore)
          ) {
            allResults[existingIndex] = candidate;
          }
        }
      };

      const selectedExternalProviders = searchDepth === "basic"
        ? externalProviders.filter((provider) => (
            provider.keyed
            || ["oct-public-register", "ontario-salary-disclosure", "wikipedia", "wikidata", "duckduckgo-instant", "duckduckgo", "bing", "gdelt"].includes(provider.id)
          ))
        : externalProviders;
      const providerById = new Map(selectedExternalProviders.map((provider) => [provider.id, provider]));
      const broadProviderOrder = [
        "searxng",
        "duckduckgo",
        "bing",
        "yahoo",
        "duckduckgo-instant",
        "wikipedia",
        "wikidata",
        "tavily",
        "exa",
        "firecrawl",
        "valyu",
      ];
      const broadProviderIds = new Set(broadProviderOrder);
      const broadProviders = broadProviderOrder
        .map((id) => providerById.get(id))
        .filter(Boolean) as IntelSearchProvider[];
      const specialistProviders = selectedExternalProviders
        .filter((provider) => (
          provider.id !== "brave"
          && provider.id !== "gdelt"
          && !broadProviderIds.has(provider.id)
        ))
        .slice(0, searchDepth === "advanced" ? 8 : 4);
      const primaryProviders = [
        ...broadProviders.slice(0, searchDepth === "advanced" ? 6 : 4),
        ...specialistProviders,
      ];
      const firstQuery = queries[0] || query;
      const primaryJobs = primaryProviders.map(
        (provider) => () => runIntelSearchProvider(provider, firstQuery, searchDepth, perProviderLimit),
      );
      const providerResults = await runLimitedConcurrency(
        primaryJobs,
        searchDepth === "advanced" ? 6 : 4,
      );
      let outcomes = providerResults.map((result) => result.outcome);
      providerResults.forEach((result) => addResults(result.results));
      let rankedResults = rankAndDiversifyWebResults(allResults, query, finalLimit);
      const initialWeakResultSet = rankedResults.length > 0
        && Math.max(...rankedResults.map((result) => Number(result.score) || 0)) < 12;
      const needsQueryExpansion = (
        rankedResults.length < Math.min(finalLimit, searchDepth === "advanced" ? 8 : 5)
        || initialWeakResultSet
      );
      if (needsQueryExpansion && queries.length > 1) {
        const expansionProviders = broadProviders.slice(0, searchDepth === "advanced" ? 5 : 3);
        const expansionQueries = queries.slice(1, searchDepth === "advanced" ? 6 : 3);
        const expansionJobs = expansionQueries.flatMap((variant) => expansionProviders.map(
          (provider) => () => runIntelSearchProvider(provider, variant, searchDepth, perProviderLimit),
        ));
        const gdeltProvider = intent.newsLike ? providerById.get("gdelt") : undefined;
        if (gdeltProvider) {
          expansionJobs.push(
            () => runIntelSearchProvider(gdeltProvider, firstQuery, searchDepth, perProviderLimit),
          );
        }
        const expansionResults = await runLimitedConcurrency(expansionJobs, 4);
        outcomes = [...outcomes, ...expansionResults.map((result) => result.outcome)];
        expansionResults.forEach((result) => addResults(result.results));
        rankedResults = rankAndDiversifyWebResults(allResults, query, finalLimit);
      }
      const braveProvider = selectedExternalProviders.find((provider) => provider.id === "brave");
      const braveMonthly = braveUsageStatus();
      const braveCooldown = intelSearchProviderCooldowns.get("brave");
      const braveIsAvailable = !braveCooldown || braveCooldown.until <= Date.now();
      braveInvestigation = getBraveInvestigationUsage(
        investigationId,
        braveInvestigation.budget,
        braveInvestigation.used,
      );
      const weakResultSet = rankedResults.length > 0
        && Math.max(...rankedResults.map((result) => Number(result.score) || 0)) < 12;
      if (
        (rankedResults.length < 5 || weakResultSet)
        && braveProvider
        && braveIsAvailable
        && braveInvestigation.used < braveInvestigation.budget
        && (!braveMonthly.exhausted || braveBypassMonthlyLimit)
      ) {
        const reservation = reserveBraveInvestigationRequest({
          investigationId,
          budget: braveInvestigation.budget,
          usageFloor: braveInvestigation.used,
          bypassMonthlyLimit: braveBypassMonthlyLimit,
        });
        braveInvestigation = getBraveInvestigationUsage(
          investigationId,
          reservation.investigation.budget,
          reservation.investigation.used,
        );
        braveRequestsUsed = 1;
        const braveResult = await runIntelSearchProvider(
          braveProvider,
          queries[0] || query,
          searchDepth,
          perProviderLimit,
        );
        outcomes = [...outcomes, braveResult.outcome];
        addResults(braveResult.results);
        rankedResults = rankAndDiversifyWebResults(allResults, query, finalLimit);
      }
      const needsGlobalFeedSupplement = (
        rankedResults.length === 0
        || includeGlobalFeed
        || (forceExternal && searchDepth === "advanced" && companyAuditSupplementLikely(query) && rankedResults.length < 12)
      );
      if (needsGlobalFeedSupplement && (includeGlobalFeed || forceExternal)) {
        const fallbackJobs = internalQueries.flatMap((variant) => internalProviders
          .map((provider) => () => runIntelSearchProvider(provider, variant, searchDepth, perProviderLimit)));
        const fallbackResults = await runLimitedConcurrency(fallbackJobs, 1);
        outcomes = [...outcomes, ...fallbackResults.map((result) => result.outcome)];
        fallbackResults.forEach((result) => addResults(result.results));
        rankedResults = rankAndDiversifyWebResults(allResults, query, finalLimit);
      }

      if (allResults.length === 0) {
        const payload = {
          results: [],
          error: "All search providers returned zero results or were rate limited. Suggest trying a more specific query or a different search strategy.",
          diagnostics: {
            searchMode: searchDepth === "advanced" ? "advanced-federated-swarm" : "rapid-federated-search",
            queries,
            internalQueries,
            providers: providers.map((provider) => provider.label),
            providerCatalog,
            outcomes,
            retrievalPolicy: "free-federated-primary-source-first-paid-fallback",
            intent: intent.kind,
            includeGlobalFeed,
            brave: braveDiagnostics(),
            forceExternal,
            globalFeedSourceCount: UNIFIED_NEWS_SOURCES.length,
            generatedAt: new Date().toISOString(),
          },
        };
        setBoundedTimedCacheEntry(
          intelSearchCache,
          cacheKey,
          { expiresAt: Date.now() + INTEL_SEARCH_CACHE_TTL_MS, payload },
          INTEL_SEARCH_CACHE_MAX_ENTRIES,
        );
        return res.status(200).json(payload);
      }

      const payload = {
        results: rankedResults,
        diagnostics: {
          searchMode: searchDepth === "advanced" ? "advanced-federated-swarm" : "rapid-federated-search",
          queries,
          internalQueries,
          providers: providers.map((provider) => provider.label),
          providerCatalog,
          outcomes,
          retrievalPolicy: "free-federated-primary-source-first-paid-fallback",
          intent: intent.kind,
          includeGlobalFeed,
          brave: braveDiagnostics(),
          forceExternal,
          externalSkipped: false,
          globalFeedSourceCount: UNIFIED_NEWS_SOURCES.length,
          totalDeduped: allResults.length,
          returned: rankedResults.length,
          generatedAt: new Date().toISOString(),
        },
      };
      setBoundedTimedCacheEntry(
        intelSearchCache,
        cacheKey,
        { expiresAt: Date.now() + INTEL_SEARCH_CACHE_TTL_MS, payload },
        INTEL_SEARCH_CACHE_MAX_ENTRIES,
      );
      res.json(payload);

    } catch (error) {
      console.error("Search error:", error);
      res.status(500).json({ error: "Failed to perform search" });
    }
  };

  // Federated search fans out to paid providers (Brave, Tavily, Exa, ...);
  // gate it like the AI routes so a public deployment cannot be used to
  // drain the operator's API keys.
  app.post("/api/intel/search", searchApiLimiter, requireSensitiveRead, handleIntelSearch);
  app.post("/api/search", searchApiLimiter, requireSensitiveRead, handleIntelSearch);

  // END PRESERVED SEARCH ROUTE
}
