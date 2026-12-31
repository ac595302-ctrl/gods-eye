import dotenv from "dotenv";
import express from "express";
import path from "path";
import YahooFinance from "yahoo-finance2";
import { createReaderBrowserPool } from '../../features/article-reader/server/browserRuntime';
import { createGoogleNewsResolver } from '../../features/article-reader/server/googleNewsResolver';
import { createReaderHtmlHelpers } from '../../features/article-reader/server/htmlHelpers';
import { registerReaderRoutes } from '../../features/article-reader/server/legacyRoutes';
import { registerReaderMediaRoutes } from '../../features/article-reader/server/mediaRoutes';
import { READER_FETCH_USER_AGENTS,readerSafeExternalFetch,readLimitedArrayBuffer,readLimitedJson,readLimitedText } from "../../features/article-reader/server/networkHelpers";
import { readerParseService } from "../../features/article-reader/server/parse/service";
import { registerAIProviderRoutes } from '../../features/ask-ai/server/providerRoutes';
import { createProviderStateRuntime } from "../../features/ask-ai/server/providerStateRuntime";
import { registerProviderStatusRoutes } from '../../features/ask-ai/server/providerStatusRoutes';
import { X_MEDIA_FIELDS,X_TWEET_EXPANSIONS,X_TWEET_FIELDS,X_USER_FIELDS } from '../../features/external-apps/contracts/xReadFields';
import { registerBrowserReadRoute } from '../../features/external-apps/server/browserReadRoute';
import { ConnectorError } from "../../features/external-apps/server/connectors/types";
import { registerGmailLegacyRoutes } from '../../features/external-apps/server/gmailLegacyRoutes';
import { createOAuthRuntime } from "../../features/external-apps/server/oauth/runtime";
import { registerOAuthStatusRoutes } from '../../features/external-apps/server/oauthStatusRoutes';
import { registerScrapeRoute } from '../../features/external-apps/server/scrapeRoute';
import { registerXLegacyRoutes } from '../../features/external-apps/server/xLegacyRoutes';
import {
getMarketNewsFeed,
getUnifiedNewsFeed,
getUnifiedNewsFeedPage,
getUnifiedNewsSources,
searchUnifiedNews,
toLegacyGlobalArticle,
toLegacyMarketArticle,
translateNewsTextBatch
} from "../../features/global-feed/server/ingestion/unifiedNewsService";
import { registerNewsRoutes } from '../../features/global-feed/server/newsRoutes';
import {
getSportsAthleteDetails,
getSportsHealthReport,
getSportsLeagueBundle,
getSportsMatchDetails,
getSportsNews,
getSportsRssFeed,
getSportsScoreboard,
getSportsStandings,
getSportsTeamDetails,
getSportsTeams,
resolveSportsLeague,
searchSportsNews,
SPORTS_LEAGUES,
} from "../../features/global-feed/server/sports/service";
import { registerSportsRoutes } from '../../features/global-feed/server/sportsRoutes';
import { createBraveUsageRuntime } from "../../features/intel-search/server/braveUsageRuntime";
import { createLegacySearchRuntime } from '../../features/intel-search/server/legacyProviders';
import { registerLegacySearchRoutes } from '../../features/intel-search/server/legacySearchRoutes';
import { registerLogoRoutes } from "../../features/release/server/logoRoutes";
import { registerReleaseStatusRoutes } from '../../features/release/server/statusRoutes';
import { CONFIG_KEYS } from "../../features/settings/contracts/configKeys";
import { registerConfigRoutes } from '../../features/settings/server/configRoutes';
import { createSettingsStatusRuntime } from "../../features/settings/server/statusRuntime";
import { createStockDeskRuntime } from '../../features/stock-desk/server/legacyRuntime';
import { registerAlcoMarketRoutes } from "../../features/stock-desk/server/market/routes";
import { registerOpenSecretsRoutes } from "../../features/stock-desk/server/openSecretsRoutes";
import { registerDocumentRoutes } from '../../features/unified-files/server/documentRoutes';
import { createTrafficCameraRuntime } from "../../features/world-map/server/cameras/runtime";
import { createFixedProxy } from '../../features/world-map/server/fixedProxy';
import { registerPublicMapLookupRoutes } from "../../features/world-map/server/lookupRoutes";
import { parseCsvRecords,sanitizeProxyPath } from "../../features/world-map/server/proxyInput";
import { registerWorldMapProxyRoutes } from '../../features/world-map/server/proxyRoutes';
import { registerAdminSessionRoutes } from './adminSessionRoutes';
import { createDeploymentHttpRuntime } from "./deploymentHttpRuntime";
import { registerServerErrorBoundary } from './errorBoundary';
import { createIntegrationRuntime } from './integrationRuntime';
import { serveApplication } from './serveApplication';
import { BoundedRetentionCache } from "../../platform/cache/server/boundedRetentionCache";
import { godsEyeDataPath } from "../dataDirectory";
import {
resolveDeploymentAuthPolicy
} from "../deploymentAuth";
import { desktopRequestGuard } from '../desktopRequestGuard';
import { registerIntelRuntimeRoutes } from "../../features/intel-search/server/runtime/intelRuntimeRoutes";
import { registerNeuralContextRoutes } from "../../features/neural-map/server/context/neuralContextRoutes";
import { parseTrustProxy } from "../requestAccessPolicy";
import { runtimeEnvironmentDirectory,runtimeResourceDirectory } from '../runtimePaths';
import { assertSafeExternalUrl,safeExternalFetch } from "../../platform/network/server/safeExternalFetch";
import { registerWorkspaceRoutes } from "../../platform/workspace/server/workspaceRoutes";
import { getWorkspaceDb,workspaceStore } from "../../platform/workspace/server/workspaceStore";

export function createApplicationRuntime() {
  // BEGIN PRESERVED APPLICATION CONSTRUCTION
dotenv.config({ path: path.join(runtimeEnvironmentDirectory(),'.env.local') });
dotenv.config({ path: path.join(runtimeEnvironmentDirectory(),'.env') });

const yahooFinance = new YahooFinance({ suppressNotices: ["yahooSurvey"] });

const getEnv = (...names: string[]) =>
  names.map((name) => process.env[name]?.trim()).find(Boolean) || "";

const DEFAULT_JSON_BODY_LIMIT_BYTES = 12 * 1024 * 1024;
const MAX_JSON_BODY_LIMIT_BYTES = 25 * 1024 * 1024;

function configuredJsonBodyLimitBytes(rawValue = process.env.JSON_BODY_LIMIT) {
  const raw = String(rawValue || "").trim().toLowerCase();
  if (!raw) return DEFAULT_JSON_BODY_LIMIT_BYTES;
  const match = raw.match(/^(\d+(?:\.\d+)?)\s*(b|kb|mb)?$/);
  if (!match) return DEFAULT_JSON_BODY_LIMIT_BYTES;
  const unit = match[2] || "b";
  const multiplier = unit === "mb" ? 1024 * 1024 : unit === "kb" ? 1024 : 1;
  const requested = Math.floor(Number(match[1]) * multiplier);
  return Math.min(MAX_JSON_BODY_LIMIT_BYTES, Math.max(64 * 1024, requested));
}

function workspaceDatabaseReady() {
  try {
    const probe = getWorkspaceDb().prepare("SELECT 1 AS ready").get() as { ready?: number } | undefined;
    return probe?.ready === 1 && Boolean(workspaceStore.path);
  } catch {
    return false;
  }
}

const normalizeGeminiModelForApi = (model: unknown, fallback = "gemini-3.5-flash") => {
  const raw = String(model || fallback).trim();
  const withoutModelsPrefix = raw.replace(/^models\//, "");
  return withoutModelsPrefix.replace(/^(gemini|google):/, "") || fallback;
};

// CSV normalization is owned by World Map.

const isDevelopment = process.env.NODE_ENV !== "production";
const serverHost = process.env.HOST || process.env.GODS_EYE_HOST || "127.0.0.1";
const serverPort = Number(process.env.PORT || 3000);
const appVersion = process.env.npm_package_version || "0.0.0";
const evidenceVaultReadyAtStartup = getEnv("GODS_EYE_VAULT_KEY").length >= 32;
const deploymentAuthPolicy = resolveDeploymentAuthPolicy({
  nodeEnv: process.env.NODE_ENV,
  host: serverHost,
  authMode: process.env.GODS_EYE_AUTH_MODE,
  adminToken: getEnv("GODS_EYE_ADMIN_TOKEN"),
  vaultKey: getEnv("GODS_EYE_VAULT_KEY"),
  publicOrigin: getEnv("GODS_EYE_PUBLIC_ORIGIN", "APP_URL"),
  sessionTtlMs: Number(process.env.GODS_EYE_SESSION_TTL_MS || 0) || undefined,
});
// OAuth constants and caches are owned by the feature runtime.

// Configuration key definitions are owned by Settings.
const { braveUsageStatus, reserveBraveRequest, normalizeInvestigationId, getBraveInvestigationUsage, reserveBraveInvestigationRequest } = createBraveUsageRuntime(getEnv);

const { getConfigStatus, writeLocalEnvValues, runtimeEnvPayload } = createSettingsStatusRuntime({ getEnv, braveUsageStatus, runtimeEnvironmentDirectory });

const { isLoopbackRequest, requireLocalMutation, requireSensitiveRead, expensiveApiLimiter, newsApiLimiter, readerApiLimiter, searchApiLimiter, aiApiLimiter, adminLoginLimiter, applyProductionHeaders, deploymentLoginPage, requireDeploymentAuthentication } = createDeploymentHttpRuntime(deploymentAuthPolicy, isDevelopment);

// Reader network helpers are owned by Article Reader.

const oauthRuntime = createOAuthRuntime({ getEnv, serverHost, serverPort, isDevelopment, evidenceVaultReadyAtStartup });
const { GMAIL_DEFAULT_MESSAGE_LIMIT, GMAIL_DEFAULT_QUERY, GMAIL_DETAIL_CONCURRENCY, GMAIL_MAX_MESSAGE_LIMIT, GMAIL_MESSAGES_CACHE_TTL_MS, GMAIL_OAUTH_SCOPE, GMAIL_PAGE_SIZE, activeGmailApiCooldownUntil, assertGmailApiReady, boundedXQueryCursor, boundedXQueryInteger, clearOAuthToken, compactTweetText, ensureXAccountMetadata, exchangeGoogleCode, exchangeXCode, getAppBaseUrl, getGoogleRedirectUri, getOAuthTargetOrigin, getRequestOrigin, getValidGoogleToken, getValidXToken, getXCrcSecret, getXRedirectUri, getXSearchAccessToken, gmailAuthStatus, gmailMessageToWireEvent, gmailMessagesCache, gmailMessagesInFlight, gmailRouteStatus, gmailScopeErrorMessage, gmailScopeStatus, googleOAuthFlows, headlineFromTweet, isGmailRateLimit, isSafeOAuthTargetOrigin, legacyXMeta, legacyXRateLimit, makeGmailApiError, mapGmailDetailsWithConcurrency, maybeHandleXCrcChallenge, oauthExpiry, readOAuthTokens, rememberGmailApiCooldown, resolveGmailAccountEmail, saveOAuthToken, xApiJson, xEventFromGatewayPost, xIncludes, xOAuthFlows } = oauthRuntime;

const legacySearchRuntime = createLegacySearchRuntime({
  getEnv, safeExternalFetch, readLimitedText, readLimitedJson, getUnifiedNewsFeed, searchUnifiedNews, toLegacyGlobalArticle,
  activeAIProviderCooldown: provider => aiProviderRuntime.activeAIProviderCooldown(provider), bridgeIntelSearchCooldownToAI: (providerId, until, reason, status) => aiProviderRuntime.bridgeIntelSearchCooldownToAI(providerId, until, reason, status), getXSearchAccessToken, xApiJson, xIncludes, compactTweetText, headlineFromTweet,
  X_MEDIA_FIELDS, X_TWEET_EXPANSIONS, X_TWEET_FIELDS, X_USER_FIELDS,
});
const { INTEL_SEARCH_TO_AI_PROVIDER, intelSearchProviderCooldowns, openSecrets, canonicalSearchUrl, cleanSearchQuery,
  makeSearchResult, searchBingProvider, searchDuckDuckGoProvider, searchYahooProvider, toXRecentSearchQuery,
  searchGlobalFeedAcrossTopics } = legacySearchRuntime;

const secureBrowserPool = createReaderBrowserPool(getEnv);

const googleNewsResolvedUrlCache = new BoundedRetentionCache<{ expires: number; value: string; via?: string }>({ maxEntries: 500, maxBytes: 1024 * 1024 }, value => value.expires);
const publisherArticleResolvedUrlCache = new BoundedRetentionCache<{ expires: number; value: string }>({ maxEntries: 500, maxBytes: 1024 * 1024 }, value => value.expires);

const { isGoogleNewsArticleUrl, resolveGoogleNewsArticleUrl, resolveReaderFetchUrl } = createGoogleNewsResolver({
  assertSafeExternalUrl, safeExternalFetch, readLimitedText, searchDuckDuckGoProvider, searchBingProvider, searchYahooProvider,
  googleNewsResolvedUrlCache, publisherArticleResolvedUrlCache, userAgents: READER_FETCH_USER_AGENTS,
});

const proxyFixedUpstream = createFixedProxy({ safeExternalFetch, readLimitedText, readLimitedArrayBuffer });

const aiProviderRuntime = createProviderStateRuntime({ getEnv, INTEL_SEARCH_TO_AI_PROVIDER, intelSearchProviderCooldowns });
const { activeAIProviderCooldown, bridgeIntelSearchCooldownToAI, aiProviderCooldowns, persistAIProviderCooldowns, clearAIProviderCooldown, sendAIProviderCooldown, sendAIProviderError, getOpenAICompatibleProvider, geminiPromptCacheKey, readGeminiPromptCache, writeGeminiPromptCache } = aiProviderRuntime;

// Fixed-proxy path validation is owned by World Map.

// OAuth implementation is owned by the feature runtime.

const trafficCameraRuntime = createTrafficCameraRuntime({ getEnv, readLimitedJson, readLimitedArrayBuffer });

const stockDeskRuntime = createStockDeskRuntime({
  getEnv, yahooFinance, requireSensitiveRead, safeExternalFetch, readLimitedJson,
  getMarketNewsFeed, toLegacyMarketArticle, calendarFile: godsEyeDataPath('stock-desk', 'market-calendar.json'),
});

  // END PRESERVED APPLICATION CONSTRUCTION
  return { getEnv, configuredJsonBodyLimitBytes, workspaceDatabaseReady, normalizeGeminiModelForApi, isDevelopment, serverHost, serverPort, appVersion, deploymentAuthPolicy, braveUsageStatus, normalizeInvestigationId, getBraveInvestigationUsage, reserveBraveInvestigationRequest, getConfigStatus, writeLocalEnvValues, runtimeEnvPayload, isLoopbackRequest, requireLocalMutation, requireSensitiveRead, expensiveApiLimiter, newsApiLimiter, readerApiLimiter, searchApiLimiter, aiApiLimiter, adminLoginLimiter, applyProductionHeaders, deploymentLoginPage, requireDeploymentAuthentication, GMAIL_DEFAULT_MESSAGE_LIMIT, GMAIL_DEFAULT_QUERY, GMAIL_DETAIL_CONCURRENCY, GMAIL_MAX_MESSAGE_LIMIT, GMAIL_MESSAGES_CACHE_TTL_MS, GMAIL_OAUTH_SCOPE, GMAIL_PAGE_SIZE, activeGmailApiCooldownUntil, assertGmailApiReady, boundedXQueryCursor, boundedXQueryInteger, clearOAuthToken, compactTweetText, ensureXAccountMetadata, exchangeGoogleCode, exchangeXCode, getAppBaseUrl, getGoogleRedirectUri, getOAuthTargetOrigin, getRequestOrigin, getValidGoogleToken, getValidXToken, getXCrcSecret, getXRedirectUri, gmailAuthStatus, gmailMessageToWireEvent, gmailMessagesCache, gmailMessagesInFlight, gmailRouteStatus, gmailScopeErrorMessage, gmailScopeStatus, googleOAuthFlows, headlineFromTweet, isGmailRateLimit, isSafeOAuthTargetOrigin, legacyXMeta, legacyXRateLimit, makeGmailApiError, mapGmailDetailsWithConcurrency, maybeHandleXCrcChallenge, oauthExpiry, readOAuthTokens, rememberGmailApiCooldown, resolveGmailAccountEmail, saveOAuthToken, xEventFromGatewayPost, xOAuthFlows, legacySearchRuntime, openSecrets, cleanSearchQuery, makeSearchResult, toXRecentSearchQuery, searchGlobalFeedAcrossTopics, secureBrowserPool, googleNewsResolvedUrlCache, publisherArticleResolvedUrlCache, isGoogleNewsArticleUrl, resolveGoogleNewsArticleUrl, resolveReaderFetchUrl, proxyFixedUpstream, activeAIProviderCooldown, aiProviderCooldowns, persistAIProviderCooldowns, clearAIProviderCooldown, sendAIProviderCooldown, sendAIProviderError, getOpenAICompatibleProvider, geminiPromptCacheKey, readGeminiPromptCache, writeGeminiPromptCache, trafficCameraRuntime, stockDeskRuntime };
}
export type ApplicationRuntime=ReturnType<typeof createApplicationRuntime>;
