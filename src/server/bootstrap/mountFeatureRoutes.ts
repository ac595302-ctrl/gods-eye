import {installGraphWriter} from '../../platform/export/graph/nativeGraphWriter';
import { mapArticleReader, reportMapPolicy } from '../../features/report-studio/server/reportMapPolicy';
import { registerReportPublishRoutes } from '../../features/report-studio/server/reportPublishRoutes';
import {EvidenceWatchRuntime} from '../../features/investigations/server/evidenceWatchRuntime';
import {investigationAttention} from '../../features/investigations/server/investigationAttention';
import {registerAttentionContributor} from '../../platform/memory/server/attention/memoryAttention';
import {InvestigationRecords,registerInvestigationRoutes} from '../../features/investigations/server/investigationRecords';
import {registerEvidenceWatchRoutes} from '../../features/investigations/server/evidenceWatchRoutes';
import {isResearchConversationActive} from '../../features/ask-ai/server/research/conversationRoutes';
import { backupFiles } from './backupFiles';
import { registerColdFileKinds } from './coldFileKinds';
import { registerWindowStateRoutes } from '../../platform/workspace/server/windowState';
import {contextCheckBaseline} from '../../shared/investigationChecks';
import {AnalyticsIntakeService} from '../../features/analytics/server/intakeService';
import {registerAnalyticsIntakeRoutes} from '../../features/analytics/server/intakeRoutes';
import {getIntelRuntimeStore} from '../../platform/memory/server/intelRuntimeStore';
import { registerVideoRoutes } from '../../features/global-feed/server/video/videoRoutes';
import { createTeamDirectory, registerFeedSearchRoutes } from '../../features/global-feed/server/search/feedSearch';
import { registerEarningsCallRoutes } from '../../features/stock-desk/server/earnings/callRoomRoutes';
import { lookupSecRegistration } from '../../features/stock-desk/server/market/publicIdentifiers';
import { sharedFiledFacts } from '../../features/stock-desk/server/market/filedFactsTable';
import { retainedFeedArticle } from '../../features/global-feed/server/retainedFeedArticle';
import { serverUnifiedMemorySearch } from '../../platform/memory/server/search/unifiedMemorySearch';
import {registerMarketFilingsRoute,registerMarketFinancialsRoute,registerMarketIdentifierRoute,registerMarketIssuerRoute} from '../../features/stock-desk/server/market/issuerRoute';
import {startMarketRules} from '../../features/stock-desk/server/market/marketRulesRoute';
import {registerReadableMemoryLabels} from '../../platform/memory/server/readableLabels';
import {relatedRecordObjects} from '../../platform/memory/server/relatedRecords';
import {MemoryAdapterSettingsStore,memoryAdapterIngestGuard,memorySourceCounts,registerMemoryAdapterRoutes,researchModelsMayReadOnServer} from '../../platform/memory/server/adapter/memoryAdapterRoutes';
import dotenv from "dotenv";
import express from "express";
import path from "path";
import YahooFinance from "yahoo-finance2";
import { createReaderBrowserPool } from '../../features/article-reader/server/browserRuntime';
import { createGoogleNewsResolver } from '../../features/article-reader/server/googleNewsResolver';
import { createReaderHtmlHelpers } from '../../features/article-reader/server/htmlHelpers';
import { registerReaderRoutes } from '../../features/article-reader/server/legacyRoutes';
import {registerReaderSourceSnapshotRoute} from '../../features/article-reader/server/sourceSnapshotRoute';
import {internalReaderHeaders} from '../../features/article-reader/server/internalReaderHeaders';
import { registerReaderMediaRoutes } from '../../features/article-reader/server/mediaRoutes';
import { READER_FETCH_USER_AGENTS,readerSafeExternalFetch,readLimitedArrayBuffer,readLimitedJson,readLimitedText } from "../../features/article-reader/server/networkHelpers";
import { readerParseService } from "../../features/article-reader/server/parse/service";
import {readerOwnerCheck} from '../../features/article-reader/server/readerOwner';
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
feedSessionArticles,
getUnifiedNewsSources,
getRegionalNewsWindows,
searchUnifiedNews,
toLegacyGlobalArticle,
toLegacyMarketArticle,
translateNewsTextBatch
} from "../../features/global-feed/server/ingestion/unifiedNewsService";
import { registerNewsRoutes } from '../../features/global-feed/server/newsRoutes';
import { startFlows } from '../../features/automation/server/sharedFlows';
import { registerPlanRoutes } from '../../features/intel-search/server/planRoutes';
import { createFeedTopicStore, type FeedTopicStore } from '../../features/global-feed/server/topics/feedTopicStore';
import { registerFeedTopicRoutes } from '../../features/global-feed/server/topics/feedTopicRoutes';
import { registerRadioRoutes } from '../../features/global-feed/server/radio/radioRoutes';
import { registerPublisherMarkRoutes } from '../../features/global-feed/server/publisherMarks';
import {
getSportsAthleteDetails,
getSportsLeagueMoves,
getSportsHealthReport,
getSportsLeagueBundle,
getSportsMatchDetails,
getSportsNews,
getSportsRssFeed,
getSportsScoreboard,
readSportsScoreboard,readSportsStandings,readSportsTeams,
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
import { registerGpsInterference } from '../../features/world-map/server/gpsInterference';
import { registerPublicMapLookupRoutes } from "../../features/world-map/server/lookupRoutes";
import { registerMapPictureRequestRoutes } from "../../features/world-map/server/mapPictureRequests";
import { parseCsvRecords,sanitizeProxyPath } from "../../features/world-map/server/proxyInput";
import { registerWorldMapProxyRoutes } from '../../features/world-map/server/proxyRoutes';
import { featureDataRegistry } from "../../platform/featureDataRegistry";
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
import { foregroundRequestTracker } from '../foregroundPriority';
import { registerIntelRuntimeRoutes } from "../../features/intel-search/server/runtime/intelRuntimeRoutes";
import { mountMemoryEmbeddingSpace } from "../../platform/memory/server/embedding/memoryEmbeddingRuntime";
import { registerNeuralContextRoutes } from "../../features/neural-map/server/context/neuralContextRoutes";
import { parseTrustProxy } from "../requestAccessPolicy";
import { runtimeEnvironmentDirectory,runtimeResourceDirectory } from '../runtimePaths';
import { assertSafeExternalUrl,safeExternalFetch } from "../../platform/network/server/safeExternalFetch";
import { registerWorkspaceRoutes } from "../../platform/workspace/server/workspaceRoutes";
import { getWorkspaceDb,workspaceStore } from "../../platform/workspace/server/workspaceStore";

import type {ApplicationRuntime} from './createApplicationRuntime';
import {registerPredictionRoutes} from '../../features/predictions/server/predictionRoutes';
import {getAlcoMarketStore} from '../../features/stock-desk/server/market/store';
import {driveBackupActivityTracker,mountDriveBackup} from '../../features/external-apps/server/drive/mountDriveBackup';
import {retainInvestigation} from '../../features/tactical-tools/server/investigationMemory';
import {registerInvestigateRoutes} from '../../features/tactical-tools/server/investigateRoutes';
import {registerLensRoutes} from '../../features/lens/server/lensRoutes';
import { registerCyberIndicatorRoutes } from '../../features/world-map/server/cyberIndicators';
import { mapLiveSources } from '../../features/world-map/server/live/mapLiveSources';
import { CIVILIAN_ALERT_FEED_POLICIES, checkedCivilianGeometry, registerCivilianAlertRoutes } from '../../features/world-map/server/live/civilianAlerts';
import { createIfrcAlertReader, IFRC_GRAPHQL_ENDPOINT, IFRC_GRAPHQL_RESPONSE_BYTES } from '../../features/world-map/server/live/ifrcAlerts';
import { liveSources } from '../../platform/live-sources/server/liveSources';
import { registerLiveSourceRoutes } from '../../platform/live-sources/server/liveSourceRoutes';
import { blueskyLiveSource, newsLiveSource, xLiveSource } from '../../features/global-feed/server/live/feedLiveSources';
import { findNewReports } from '../../features/global-feed/server/search/newReports';
import { registerInternetOutageRoutes } from '../../features/world-map/server/internetOutages';
import { publicReportIntake } from '../../features/global-feed/server/social/publicReports';
import { searchPublicPublishers } from '../../features/global-feed/server/social/xPublicSearch';
import { registerBlueskyRoutes, type BlueskyPost } from '../../features/global-feed/server/social/blueskyFeed';
import { retainBlueskyPosts } from '../../features/global-feed/server/social/blueskyMemory';
import { blueskyCredentials, createBlueskyAccount } from '../../features/global-feed/server/social/blueskyAccount';
import { createXReading } from '../../features/global-feed/server/social/xReading';
import { retainCyberIndicators } from '../../features/world-map/server/cyberMemory';
import { registerActivityRoutes } from '../../features/world-map/server/activity/routes';
import { EASA_POLICY } from '../../features/world-map/server/activity/internationalAirspace';
import { FAA_RESTRICTIONS_POLICY } from '../../features/world-map/server/activity/airRestrictions';
import { SEA_RESTRICTIONS_POLICIES } from '../../features/world-map/server/activity/seaRestrictions';
import { BALTIC_POLICY } from '../../features/world-map/server/activity/providers';
import { EUROSTAT_MARITIME_POLICY } from '../../features/world-map/server/maritime/eurostat';
import { SINGAPORE_MARITIME_POLICY } from '../../features/world-map/server/maritime/singapore';
import { PROXIED_FEED_POLICIES, ProxiedFeedCache, installProxiedFeedCache } from '../../features/world-map/server/proxiedFeedCache';
import { createWorldBankRetention } from '../../features/world-map/server/worldBankMemory';
import { registerWorldPlaceRoutes } from '../../features/world-map/server/worldPlaceRoutes';
import { registerMapRelationsRoute } from '../../features/world-map/server/mapRelations';
import {readNewsCitationEvidence} from '../../platform/citations/server/newsCitationEvidence';
import { registerCitationRoutes } from '../../platform/citations/server/citationRoutes';
import { sharedMemoryReads } from '../../platform/memory/server/sharedMemoryReads';
import { registerSituationRoutes } from '../../features/world-map/server/situationRoutes';
import { createArticlePlaceService, registerArticlePlaceRoute } from '../../features/world-map/server/articlePlaceRoutes';
import type { ArticlePlaceRequestItem } from '../../features/world-map/runtime/geographic-data/articlePlaceRequest';
import { socialPostPlaceItem } from '../../features/world-map/runtime/geographic-data/mediaPlaces';
import { readRetainedRadioStations, retainRadioStations } from '../../features/global-feed/server/radio/radioMemory';
import { publicSocialPostMatchesRule, submitPublicSocialAlerts, sharedAlerts, sharedAlertServices, connectAlertModels, startFirstReports } from '../../features/alerts/server/sharedAlerts';
import { registerAlertRoutes } from '../../features/alerts/server/alertRoutes';
import { startHub } from '../../features/external-apps/server/hub/startHub';
import { registerDatasetRoutes } from '../../platform/datasets/server/datasetRoutes';
import { registerSheetRoutes } from '../../platform/sheets/server/sheetRoutes';
import { registerStudioDocumentRoutes } from '../../platform/documents/server/docRoutes';
import { registerStudioDeckRoutes } from '../../platform/decks/server/deckRoutes';
import { registerAccountFileRoutes } from '../../features/external-apps/server/account-files/accountFileRoutes';
import { registerStudioOriginalRoutes } from '../../platform/studio/originals/server/originalRoutes';
import { registerStudioTogetherRoutes } from '../../platform/studio/together/server/togetherRoutes';
import { registerStudioAiRoutes, studioAiDatasets } from '../../platform/studio-ai/server/studioAiRoutes';
import { liveDatasets } from '../../platform/datasets/server/datasetStore';
import { liveDatasetIngest } from '../../platform/datasets/server/datasetIngest';
import { startLiveDatasets } from '../../platform/datasets/server/sharedDatasets';
import { newestRowsText } from '../../platform/datasets/server/datasetResearch';
import { onNewsRevisionCreated } from '../../platform/memory/server/newsRevisionSignal';
import { TileDiskStore, WorldTileService, registerWorldTileRoutes } from '../../features/world-map/server/worldTileService';
import { WorldDatasetStore } from '../../features/world-map/server/datasets/datasetStore';
import { WorldDatasetIntake, WorldLayerCache } from '../../features/world-map/server/datasets/worldDatasetIntake';
import { registerWorldDatasetRoutes } from '../../features/world-map/server/datasets/worldDatasetRoutes';
import { TerrainTileCache } from '../../features/world-map/server/datasets/terrainTiles';
import { PlaceImageCache } from '../../features/world-map/server/datasets/placeImageCache';
import { registerNeuralPictureRoutes, WikidataPictureNames } from '../../features/neural-map/server/neuralPictureRoutes';
import { WikidataPlacePictures, lookupPlacePicture } from '../../features/world-map/server/datasets/wikidataPlaces';
import type { FetchUrl } from '../../features/world-map/server/datasets/datasetStore';
import { yieldToForeground } from '../foregroundPriority';
import fs from 'node:fs';
import { runArchiveWorker } from '../../platform/memory/server/memoryArchiveWorker';
import { readBoundedResponseBody } from '../../platform/network/server/boundedResponseBody';
export function mountFeatureRoutes(app: express.Express,runtime:ApplicationRuntime) {
  const { getEnv, configuredJsonBodyLimitBytes, workspaceDatabaseReady, normalizeGeminiModelForApi, isDevelopment, serverHost, serverPort, appVersion, deploymentAuthPolicy, braveUsageStatus, normalizeInvestigationId, getBraveInvestigationUsage, reserveBraveInvestigationRequest, getConfigStatus, writeLocalEnvValues, runtimeEnvPayload, isLoopbackRequest, requireLocalMutation, requireSensitiveRead, expensiveApiLimiter, newsApiLimiter, readerApiLimiter, searchApiLimiter, aiApiLimiter, adminLoginLimiter, applyProductionHeaders, deploymentLoginPage, requireDeploymentAuthentication, GMAIL_DEFAULT_MESSAGE_LIMIT, GMAIL_DEFAULT_QUERY, GMAIL_DETAIL_CONCURRENCY, GMAIL_MAX_MESSAGE_LIMIT, GMAIL_MESSAGES_CACHE_TTL_MS, GMAIL_OAUTH_SCOPE, GMAIL_PAGE_SIZE, activeGmailApiCooldownUntil, assertGmailApiReady, boundedXQueryCursor, boundedXQueryInteger, clearOAuthToken, compactTweetText, ensureXAccountMetadata, exchangeGoogleCode, exchangeXCode, getAppBaseUrl, getGoogleRedirectUri, getOAuthTargetOrigin, getRequestOrigin, getValidGoogleToken, getValidXToken, getXCrcSecret, getXRedirectUri, gmailAuthStatus, gmailMessageToWireEvent, gmailMessagesCache, gmailMessagesInFlight, gmailRouteStatus, gmailScopeErrorMessage, gmailScopeStatus, googleOAuthFlows, headlineFromTweet, isGmailRateLimit, isSafeOAuthTargetOrigin, legacyXMeta, legacyXRateLimit, makeGmailApiError, mapGmailDetailsWithConcurrency, maybeHandleXCrcChallenge, oauthExpiry, readOAuthTokens, rememberGmailApiCooldown, resolveGmailAccountEmail, saveOAuthToken, xEventFromGatewayPost, xOAuthFlows, legacySearchRuntime, openSecrets, cleanSearchQuery, makeSearchResult, toXRecentSearchQuery, searchGlobalFeedAcrossTopics, secureBrowserPool, googleNewsResolvedUrlCache, publisherArticleResolvedUrlCache, isGoogleNewsArticleUrl, resolveGoogleNewsArticleUrl, resolveReaderFetchUrl, proxyFixedUpstream, activeAIProviderCooldown, aiProviderCooldowns, persistAIProviderCooldowns, clearAIProviderCooldown, sendAIProviderCooldown, sendAIProviderError, getOpenAICompatibleProvider, geminiPromptCacheKey, readGeminiPromptCache, writeGeminiPromptCache, trafficCameraRuntime, stockDeskRuntime } = runtime;
  // BEGIN PRESERVED FEATURE MOUNTS
  app.set("trust proxy", parseTrustProxy(process.env.TRUST_PROXY, isDevelopment));
  // Memory responses carry readable labels for publisher-encoded headlines; stored text is unchanged (24 Nov 2026).
  registerReadableMemoryLabels(app);
  app.disable("x-powered-by");
  // Views first: background upkeep waits while a view's request is in flight (24 Nov 2026, see foregroundPriority.ts).
  app.use(foregroundRequestTracker);
  app.use(applyProductionHeaders);
  app.use('/api',desktopRequestGuard(process.env.GODS_EYE_DESKTOP_TOKEN));
  app.use(express.json({ limit: configuredJsonBodyLimitBytes() }));
  app.use(express.urlencoded({ extended: false, limit: "8kb" }));
  app.use(driveBackupActivityTracker);

  registerAdminSessionRoutes(app, { deploymentAuthPolicy, deploymentLoginPage, adminLoginLimiter });

  const { connectorStore, worldViewUsageDb, feedResearchSources, researchService, researchConversations, agentLiveKeys, researchAutomations, gmailConnector, gmailLegacyBridge, trustOperator, requireGmailMutation, assertLegacyGmailReadEnabled, invokeXRead, requireXConnection, assertXConnectionCurrent, xReadAccess, xReadTransport, sendGmailApprovalError, gmailProposalKey, missionConnectorActor, connectorGateway } = createIntegrationRuntime(app, { getEnv, serverPort, requireSensitiveRead, requireLocalMutation, requireDeploymentAuthentication, expensiveApiLimiter, legacySearchRuntime, chartCandles: stockDeskRuntime.readChartCandles, getAppBaseUrl, readOAuthTokens, getValidGoogleToken, getValidXToken, ensureXAccountMetadata, assertGmailApiReady, rememberGmailApiCooldown, makeGmailApiError, resolveGmailAccountEmail, gmailRouteStatus, gmailScopeErrorMessage });
  if(process.env.GODS_EYE_DESKTOP_TOKEN)installGraphWriter(getIntelRuntimeStore(),
    deploymentAuthPolicy.mode==='local'&&deploymentAuthPolicy.bindHost==='127.0.0.1');
  const analyticsIntakeService = new AnalyticsIntakeService(researchService.engine('codex'),getIntelRuntimeStore());
  registerAnalyticsIntakeRoutes(app,analyticsIntakeService,{read:requireSensitiveRead,mutate:requireLocalMutation});
  const evidenceWatches=new EvidenceWatchRuntime({conversations:researchConversations,active:isResearchConversationActive,read:async(context,signal)=>{
    signal.throwIfAborted();const receipt={checkedAt:new Date().toISOString(),baseline:contextCheckBaseline(context)};
    try{if(context.kind==='artifact')return analyticsIntakeService.artifacts.check(context);
      if(context.kind==='analytics'){const source=analyticsIntakeService.sources.get(context.sourceId),observedVersion=(context.evidenceRevision?source.evidenceRevision:source.sourceRevision)+':'+(source.admission?.withdrawnAt?'withdrawn':'active');return{...receipt,observedVersion,state:(context.evidenceRevision?source.evidenceRevision:source.sourceRevision)!==(context.evidenceRevision||context.sourceRevision)||Boolean(source.admission?.withdrawnAt)!==Boolean(context.withdrawn)?'changed':'unchanged',detail:'Retained original and contribution status; extraction/review revisions are compared when captured in the pin.'};}
      if(context.kind==='memory'&&context.textRevision){const result=researchService.readNeuralCitation({id:context.objectId,scope:{objectIds:[context.objectId]},textOffset:0});return{...receipt,observedVersion:result.textPage.revision,state:result.textPage.revision===context.textRevision?'unchanged':'changed',detail:'Current investigative policy; text and review state only. Relationship changes are not included.'};}
      return{...receipt,state:'untracked',detail:'This source kind has no supported retained-version comparison.'};
    }catch{return{...receipt,state:'unavailable',detail:'Source is unavailable under the current policy. Earlier pending changes are preserved.'};}
  }});
  registerEvidenceWatchRoutes(app,evidenceWatches,requireSensitiveRead,requireLocalMutation);
  const investigationRecords=new InvestigationRecords(getIntelRuntimeStore(),getWorkspaceDb(),undefined,{chart:stockDeskRuntime.readChartCandles,analytics:{get:id=>analyticsIntakeService.sources.get(id),original:id=>analyticsIntakeService.sources.original(id)}});
  registerInvestigationRoutes(app,()=>investigationRecords,requireSensitiveRead,requireLocalMutation);
  // The operator's own Bluesky account: post search, and Report Studio posts the operator confirms (4 Dec 2026).
  const blueskyAccount = createBlueskyAccount(() => blueskyCredentials(getEnv), {
      getJson: async (url, headers, signal) => { const { response } = await safeExternalFetch(url, { headers: { ...headers, Accept: 'application/json' } }, { timeoutMs: 10000, maxRedirects: 0, signal });
        if (!response.ok) throw Object.assign(Error(`Bluesky HTTP ${response.status}`), { status: response.status });
        return JSON.parse(new TextDecoder().decode(await readBoundedResponseBody(response, 2_000_000, { timeoutMs: 10000, signal }))); },
      postJson: async (url, body, signal, headers = {}) => { const { response } = await safeExternalFetch(url, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body) }, { timeoutMs: 10000, maxRedirects: 0, signal });
        if (!response.ok) throw Object.assign(Error(`Bluesky HTTP ${response.status}`), { status: response.status });
        return JSON.parse(new TextDecoder().decode(await readBoundedResponseBody(response, 200_000, { timeoutMs: 10000, signal }))); },
      // A picture for a post that the operator sends (20 Dec 2026).
      postBytes: async (url, bytes, mimeType, headers, signal) => { const { response } = await safeExternalFetch(url, { method: 'POST', headers: { ...headers, 'Content-Type': mimeType, Accept: 'application/json' }, body: bytes as BodyInit }, { timeoutMs: 30000, maxRedirects: 0, signal });
        if (!response.ok) throw Object.assign(Error(`Bluesky HTTP ${response.status}`), { status: response.status });
        return JSON.parse(new TextDecoder().decode(await readBoundedResponseBody(response, 200_000, { timeoutMs: 10000, signal }))); },
    });
  // Report Studio publishing: one confirmed Bluesky post or one webhook delivery per press (news program pass 3).
  const readMapArticles = mapArticleReader(batch => sharedAlertServices().readAlertSources(batch));
  const authorizeReport = reportMapPolicy((id, signal) => sharedMemoryReads().record({ id }, signal), readMapArticles);
  registerReportPublishRoutes(app, { authorizeReport, readMapArticles, read: requireSensitiveRead, mutate: requireLocalMutation, bluesky: blueskyAccount, getEnv: (name) => getEnv(name),
    postWebhook: async (url, body, signal) => {
      const { response } = await safeExternalFetch(url.toString(), { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': 'GodsEye/1.0 report webhook' }, body }, { timeoutMs: 15000, maxRedirects: 0, signal });
      await readBoundedResponseBody(response, 64_000, { timeoutMs: 15000, signal }).catch(() => undefined);
      return { status: response.status };
    } });
  // The universal geolocator (17 Dec 2026): one place service (answer cache and city catalogue) for World Map's article
  // places and for the videos and posts Global Feed keeps, so a medium's place is decided once and kept on its record.
  const articlePlaces = createArticlePlaceService({ store: getIntelRuntimeStore, reads: sharedMemoryReads });
  const placeMedia = (items: ArticlePlaceRequestItem[]) => articlePlaces.places(items);
  // Bluesky publisher accounts, balanced across the app's source ratings; public API, no account (24 Nov 2026).
  const readSocialJson = async (url: string, signal?: AbortSignal) => {
    const { response } = await safeExternalFetch(url, { headers: { 'User-Agent': 'GodsEye/1.0 public news research', Accept: 'application/json' } }, { timeoutMs: 10000, maxRedirects: 1, signal });
    if (!response.ok) throw Object.assign(Error(`${new URL(url).hostname} HTTP ${response.status}`), { status: response.status });
    // A 100-post author page with link cards and images fits well inside 4 MB.
    return JSON.parse(new TextDecoder().decode(await readBoundedResponseBody(response, 4_000_000, { timeoutMs: 10000, signal })));
  };
  const retainSocial = async (posts: BlueskyPost[]) => retainBlueskyPosts(getIntelRuntimeStore(), posts, await placeMedia(posts.map(socialPostPlaceItem)).catch(() => ({})));
  const onPublic = publicReportIntake(retainSocial, submitPublicSocialAlerts, Date.now, publicSocialPostMatchesRule);
  const xReading = createXReading({
    file: godsEyeDataPath('global-feed-x.json'), fetchJson: readSocialJson, onPublic,
    searchPublic: (handles) => searchPublicPublishers(() => getEnv('X_BEARER_TOKEN'), xReadAccess, xReadTransport, handles),
  });
  // The same readers answer every AI surface (platform/live-sources, 26 Dec 2026).
  for (const source of [xLiveSource(xReading), blueskyLiveSource({ fetchJson: readSocialJson }), newsLiveSource(query => findNewReports(query))]) liveSources.register(source);
  registerLiveSourceRoutes(app, { read: requireSensitiveRead });
  const socialFeed = registerBlueskyRoutes(app, requireSensitiveRead, readSocialJson, {
  // Seen posts and fresh public reports are kept in Unified Memory; the first read happens 20 s after start.
    retain: retainSocial, onPublic, shouldWatchSocial: () => sharedAlerts().wantsSocialAlerts('bluesky'), warmAfterMs: 20_000, mutate: requireLocalMutation,
    // The operator's own account (handle and app password from the local key store): search, timeline, posts they send.
    account: blueskyAccount, models: researchService,
    // Public X posts without an account, off until the operator turns it on (23 Dec 2026).
    x: xReading,
    situationPosts: async (query, signal) => (await memoryReads.catalog({
      ...(query ? { query } : {}), subtypes: ['social_post'], provenance: { app: 'global-feed', kind: 'feed_item' },
      limit: 80, includeTotal: false, includeRelations: false, policyProfile: 'operator-catalog',
    }, signal)).objects,
    // Which shared articles Unified Memory already holds: exact addresses, read on the Memory reader.
    articles: async (urls) => { const found = await sharedMemoryReads().feedReferences(urls.map((url) => ({ id: '', url }))); return new Map(found.flatMap((record, index): Array<[string, string]> => record.status === 'available' && record.objectId ? [[urls[index], record.objectId]] : [])); } });
  // One search across every Global Feed tab over retained articles and Unified Memory, with team names from the
  // Sports desk's own team lists (24 Nov 2026).
  registerFeedSearchRoutes(app, { read: requireSensitiveRead,
    searchArticles: (query, signal) => feedResearchSources.search(query, 40, false, true, signal).then((rows) => rows.map(retainedFeedArticle)),
    searchMemory: (input, signal) => serverUnifiedMemorySearch(input, signal),
    listRecords: async (subtype, limit) => (await memoryReads.catalog({ subtypes: [subtype], limit, includeTotal: false })).objects,
    upcomingMemory: {
      list: async (subtype, limit, signal) => (await memoryReads.catalog({ subtypes: [subtype], ...(subtype === 'market_workspace_snapshot' ? { query: 'Market calendar' } : {}), limit, includeTotal: false }, signal)).objects,
      listBound: async (ids, sourceId, signal) => (await memoryReads.catalog({ objectIds: ids, provenance: { sourceId, app: 'global-feed', kind: 'feed_item' }, limit: ids.length, includeTotal: false }, signal)).objects,
      record: (id, sourceId, payloadNamespace, signal) => memoryReads.record({ id, sourceId, ...(payloadNamespace ? { payloadNamespace } : {}) }, signal),
    },
    objectsByIds: async (ids, signal) => ids.length ? (await memoryReads.objectsByIds(ids, signal)).objects : [],
    teams: createTeamDirectory(() => Promise.all((['NFL', 'NBA', 'MLB', 'NHL', 'WNBA', 'MLS', 'PL', 'LL'] as const).map((id) =>
      getSportsTeams(SPORTS_LEAGUES[id]).then((teams) => teams.map((team) => ({ name: team.name, shortName: team.shortName, abbreviation: team.abbreviation, league: id, logo: team.logo }))).catch(() => [])))) });
  // Earnings call room (24 Nov 2026): results releases from SEC EDGAR (8-K item 2.02), the operator's local transcript,
  // all kept in Unified Memory. SEC asks automated clients to name themselves; the generic client name is sent.
  const secRead = async (url: string, accept: string, limit: number) => {
    const { response } = await safeExternalFetch(url, { headers: { 'User-Agent': 'GodsEye-desktop/1.0 (research app)', Accept: accept } }, { timeoutMs: 10000, maxRedirects: 1 });
    if (!response.ok) { void response.body?.cancel().catch(() => undefined); throw Object.assign(Error(`SEC EDGAR answered ${response.status}.`), { status: response.status }); }
    return new TextDecoder().decode(await readBoundedResponseBody(response, limit, { timeoutMs: 10000 }));
  };
  registerEarningsCallRoutes(app, { read: requireSensitiveRead, mutate: requireLocalMutation, memory: getIntelRuntimeStore,
    registration: (symbol) => lookupSecRegistration(symbol, (url, init) => safeExternalFetch(url, init || {}, { timeoutMs: 10000, maxRedirects: 1 }).then((result) => result.response)),
    secJson: async (url) => JSON.parse(await secRead(url, 'application/json', 6_000_000)),
    secText: (url) => secRead(url, 'text/html', 3_000_000),
    consensus: (symbol) => stockDeskRuntime.earningsConsensus(symbol) });
  // Public threat indicators (Feodo Tracker, TweetFeed; CC0) for World Map and Global Feed Cyber, 24 Nov 2026.
  registerCyberIndicatorRoutes(app, requireSensitiveRead, async (url, signal) => {
    const { response } = await safeExternalFetch(url, { headers: { 'User-Agent': 'GodsEye/1.0 public security research', Accept: '*/*' } }, { timeoutMs: 12000, maxRedirects: 2, signal });
    if (!response.ok) throw Error(`Source HTTP ${response.status}`);
    return new TextDecoder().decode(await readBoundedResponseBody(response, 4_000_000, { timeoutMs: 12000, signal }));
  // Every indicator read is kept in Unified Memory, after the answer (24 Nov 2026).
  }, (indicators) => retainCyberIndicators(getIntelRuntimeStore(), indicators));
  // Internet outages for World Map (28 Nov 2026): Cloudflare Radar reports with the operator's token, IODA detections.
  const internetOutages = registerInternetOutageRoutes(app, requireSensitiveRead, async (url, init, signal) => {
    const { response } = await safeExternalFetch(url, { headers: { 'User-Agent': 'GodsEye/1.0 public research', ...init.headers }, signal }, { timeoutMs: 12000, maxRedirects: 2, signal });
    if (!response.ok) throw Error(`Source HTTP ${response.status}`);
    return JSON.parse(new TextDecoder().decode(await readBoundedResponseBody(response, 4_000_000, { timeoutMs: 12000, signal })));
  }, () => getEnv('CLOUDFLARE_RADAR_TOKEN') || null);
  // Proxied public feeds read once per interval for every window, with a rolling budget where the provider sets one
  // (ADSB.lol keyless: 500 a day). World Bank revisions are kept in Unified Memory from those same answers (27 Nov 2026).
  const proxiedFeeds = installProxiedFeedCache(app, new ProxiedFeedCache({ db: worldViewUsageDb,
    policies: [...PROXIED_FEED_POLICIES, ...CIVILIAN_ALERT_FEED_POLICIES, FAA_RESTRICTIONS_POLICY, EASA_POLICY, ...SEA_RESTRICTIONS_POLICIES, BALTIC_POLICY, EUROSTAT_MARITIME_POLICY, SINGAPORE_MARITIME_POLICY],
    fetchAnswer: async (url, request, signal) => {
    // One reserved aircraft read is one upstream attempt. The cache owns 429 pauses.
    const aircraftProvider = ['api.adsb.lol', 'opensky-network.org'].includes(new URL(url).hostname);
    const { response } = await safeExternalFetch(url, { headers: request.headers, signal }, { timeoutMs: request.timeoutMs,
      ...(aircraftProvider ? { maxRedirects: 0, retries: 0 } : { maxRedirects: 2 }) });
    const body = request.base64 && response.ok
      ? Buffer.from(await readLimitedArrayBuffer(response, request.maxBytes, signal)).toString('base64')
      : await readLimitedText(response, response.ok ? request.maxBytes : 200_000, signal);
    const retry = response.headers.get('x-rate-limit-retry-after-seconds') || response.headers.get('retry-after');
    const retryAfterSeconds = retry && !/^\d+$/.test(retry) ? Math.ceil((Date.parse(retry) - Date.now()) / 1000) : Number(retry);
    return { status: response.status, contentType: response.headers.get('content-type') || 'text/plain; charset=utf-8', body,
      ...(response.status === 429 && retryAfterSeconds > 0 ? { retryAfterSeconds } : {}) };
  } }));
  proxiedFeeds.onFreshAnswer(createWorldBankRetention(getIntelRuntimeStore, proxiedFeeds));
  const internationalAlerts = createIfrcAlertReader(async (body, signal) => {
    const {response} = await safeExternalFetch(IFRC_GRAPHQL_ENDPOINT, {
      method: 'POST', headers: {'Content-Type':'application/json', Accept:'application/json', 'User-Agent':'GodsEye/1.0 public warning viewer'}, body, signal,
    }, { timeoutMs: 8000, maxRedirects: 0, retries: 0, signal });
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      const retry = response.headers.get('retry-after')?.trim() ?? '';
      const seconds = /^\d+$/.test(retry) ? Number(retry) : Math.ceil((Date.parse(retry) - Date.now()) / 1000);
      throw Object.assign(Error(`Warning service HTTP ${response.status}`), {
        status: response.status, retryAfterSeconds: Number.isFinite(seconds) && seconds > 0 ? seconds : undefined,
      });
    }
    return JSON.parse(new TextDecoder().decode(await readBoundedResponseBody(response, IFRC_GRAPHQL_RESPONSE_BYTES, {timeoutMs:8000, signal})));
  }, checkedCivilianGeometry);
  registerCivilianAlertRoutes(app, requireSensitiveRead, (url, request, signal) => proxiedFeeds.read(url, request, signal), internationalAlerts);
  // Outbound fetch for approved World Map sources (datasets, Wikidata, Wikimedia Commons): the guarded external fetch.
  const datasetFetch: FetchUrl = async (url, init, options) => (await safeExternalFetch(url, { ...init, signal: options.signal }, { timeoutMs: options.timeoutMs, maxRedirects: 3 })).response;
  // Place photos named on place records, fetched from Wikimedia Commons on first view (bounded disk cache).
  let placeImageCache: PlaceImageCache | null = null;
  const placeImages = () => placeImageCache ||= new PlaceImageCache({ directory: godsEyeDataPath('world-datasets', 'place-pictures'), fetchUrl: datasetFetch });
  registerMapRelationsRoute(app, { read: requireSensitiveRead, store: getIntelRuntimeStore });
  // Citation checks for every cited surface (7 Dec 2026): link and quote verdicts; reads on the Memory read worker.
  registerCitationRoutes(app, { read: requireSensitiveRead, check: { reads: () => ({ record: (id, signal) => sharedMemoryReads().record({ id }, signal), feedReferences: (inputs, signal) => sharedMemoryReads().feedReferences(inputs as any, signal) as any }),exactNews:(reference,url,signal)=>readNewsCitationEvidence(getIntelRuntimeStore(),sharedMemoryReads(),reference,url,signal) } });
  registerArticlePlaceRoute(app, { read: requireSensitiveRead, store: getIntelRuntimeStore, service: articlePlaces });
  const activity = registerActivityRoutes(app, {
    read: requireSensitiveRead, mutate: requireLocalMutation, cache: proxiedFeeds, store: getIntelRuntimeStore, worker: sharedMemoryReads,
    regional: {
      index: (from, to, limit, signal) => feedResearchSources.publicationCandidates(from, to, limit, signal),
      references: (ids, signal) => memoryReads.feedReferences(ids, signal),
      catalog: async (ids, signal) => (await memoryReads.catalog({
        objectIds: ids, compactMetadata: true, includeTotal: false, includeRelations: false,
        policyProfile: 'operator-catalog', limit: ids.length,
      }, signal)).objects,
      objects: async (ids, signal) => (await memoryReads.objectsByIds(ids, signal)).objects,
      places: (ids, signal) => memoryReads.articlePlaces(ids, signal),
    },
  });
  registerSituationRoutes(app, requireSensitiveRead, {
    mutate: requireLocalMutation, owner: getIntelRuntimeStore,
    editions: (ids,signal) => memoryReads.feedEditions(ids,signal),
    review: (query, signal) => memoryReads.reviewEvidence(query, signal),
    source: (pin, signal) => memoryReads.record({ id: pin.objectId, sourceId: pin.sourceId, payloadNamespace: 'saved-file-' + pin.version }, signal),
    candidates: (query, signal) => feedResearchSources.search(query, 32, true, false, signal, 'sparse'),
    references: (ids, signal) => memoryReads.feedReferences(ids, signal),
    places: articlePlaces.places,
    media: async (query, signal) => (await memoryReads.catalog({
      query, subtypes: ['video', 'social_post', 'radio_station'], provenance: { app: 'global-feed', kind: 'feed_item' },
      limit: 48, includeTotal: false, includeRelations: false, policyProfile: 'operator-catalog',
    }, signal)).objects,
  });
  // Ranked alerts (7 Dec 2026): rules, developing stories and filings ranked by fixed rules (no model), retained in
  // Unified Memory and sent to the operator's delivery targets.
  connectAlertModels(researchService);
  registerAlertRoutes(app, { read: requireSensitiveRead, mutate: requireLocalMutation, engine: sharedAlerts(), ...sharedAlertServices(), firstReports: startFirstReports(xReading), models: researchService, subscribe: onNewsRevisionCreated, places: articlePlaces.places });
  // Workflows and automations (21 Dec 2026): saved flows, due times and runs; the app windows do the work.
  startFlows(app, { read: requireSensitiveRead, mutate: requireLocalMutation, models: researchService });
  // "Describe it" (23 Dec 2026): a person's words become a research plan to check; one press is one model call.
  registerPlanRoutes(app, { mutate: requireLocalMutation, models: researchService });
  // The hub (20 Dec 2026): the person's own bots and mail in one inbox, setup help, and the link for other AI apps.
  const hub = startHub(app, { read: requireSensitiveRead, mutate: requireLocalMutation, port: serverPort, connectorStore, research: () => researchService, googleToken: getValidGoogleToken,
    bluesky: blueskyAccount, getEnv, saveKeys: values => writeLocalEnvValues(values) });
  // Live datasets (F-407, 7 Dec 2026): tables that keep updating (uploads, watched files, web addresses) with numbered
  // revisions by key, held changes, consumer bindings and an event stream. No model runs here.
  // Filed facts (B3) come from the Stock Desk filings owner's shared company-facts copy.
  const datasetSources = startLiveDatasets(safeExternalFetch, { filings: sharedFiledFacts() });
  // Data rules (F-407 A4): each accepted, held or late version is checked against the alert rules on its dataset.
  sharedAlertServices().datasets.start();
  registerDatasetRoutes(app, { read: requireSensitiveRead, mutate: requireLocalMutation, store: liveDatasets, ingest: liveDatasetIngest, sources: () => datasetSources, assertSafeUrl: (url) => assertSafeExternalUrl(url),
    memoryRecord: (objectId) => { const object = getIntelRuntimeStore().readMemoryRecord({ id: objectId })?.object; return object ? { id: object.id, revision: object.revision, kind: object.kind, subtype: object.subtype ?? null, displayLabel: object.displayLabel } : null; },
    memory: getIntelRuntimeStore, modelsMayRead: researchModelsMayReadOnServer });
  // Sheet files (F-407 C1c): opened and saved in their own worker thread; operator only.
  registerSheetRoutes(app, { mutate: requireLocalMutation });
  registerStudioDocumentRoutes(app, { mutate: requireLocalMutation });
  registerStudioDeckRoutes(app, { mutate: requireLocalMutation });
  registerStudioOriginalRoutes(app, { read: requireSensitiveRead, mutate: requireLocalMutation }); // a document is saved into the file it came from
  registerStudioTogetherRoutes(app, { read: requireSensitiveRead, mutate: requireLocalMutation }); // editing together; off until a person shares a document
  // AI Assist: a preview from the operator's chosen model on an explicit Preview; live datasets keep their own grants.
  registerStudioAiRoutes(app, { authorizeReport, mutate: requireLocalMutation, research: researchService, datasets: studioAiDatasets(liveDatasets, researchModelsMayReadOnServer) });
  registerWorldPlaceRoutes(app, { read: requireSensitiveRead, store: getIntelRuntimeStore, images: placeImages,
    // A place opened before the picture pass reached it: looked up now, only while dataset intake is on.
    lookup: (geonamesId, signal) => datasetFiles().settings().intake === 'on' ? lookupPlacePicture(datasetFetch, geonamesId, signal) : Promise.resolve(undefined) });
  // Neural Map token pictures (12 Dec 2026): the record's own place photo or Wikidata image, from the same Commons cache.
  let wikidataPictureNames: WikidataPictureNames | null = null;
  registerNeuralPictureRoutes(app, { read: requireSensitiveRead, store: getIntelRuntimeStore, images: placeImages,
    names: () => wikidataPictureNames ||= new WikidataPictureNames({ fetchUrl: datasetFetch, file: godsEyeDataPath('world-datasets', 'place-pictures', 'wikidata-pictures.json'),
      allowed: () => datasetFiles().settings().intake === 'on' }),
    lookup: (geonamesId, signal) => datasetFiles().settings().intake === 'on' ? lookupPlacePicture(datasetFetch, geonamesId, signal) : Promise.resolve(undefined) });
  // World Map tile archives: local *.pmtiles in app data, and remote archives only once listed in world-tiles/sources.json.
  // Created on the first tile request, so the app starts exactly as before.
  let worldTiles: WorldTileService | null = null;
  registerWorldTileRoutes(app, { read: requireSensitiveRead, service: () => worldTiles ||= new WorldTileService({ directory: godsEyeDataPath('world-tiles'),
    store: new TileDiskStore(godsEyeDataPath('world-tiles', 'remote-tile-cache.sqlite')),
    fetchRange: async (url, range, signal) => {
      const { response } = await safeExternalFetch(url, { headers: { Range: `bytes=${range.offset}-${range.offset + range.length - 1}` }, signal }, { timeoutMs: 10000, maxRedirects: 2 });
      // A server that ignores Range would send the whole archive: the bound refuses it.
      const bytes = new Uint8Array(await readLimitedArrayBuffer(response, range.length + 1024, signal));
      return { status: response.status, etag: response.headers.get('etag'), bytes };
    } }) });
  // World Map datasets the owner approved (27 Nov 2026): originals in app data, outlines and points for the map, and the
  // places and per-place figures in Unified Memory. Created on first use; the intake runs at quiet moments (serveApplication).
  let worldDatasetFiles: WorldDatasetStore | null = null, worldLayers: WorldLayerCache | null = null, worldDatasetIntake: WorldDatasetIntake | null = null;
  const datasetFiles = () => worldDatasetFiles ||= new WorldDatasetStore({ directory: godsEyeDataPath('world-datasets'), fetchUrl: datasetFetch });
  let placePictures: WikidataPlacePictures | null = null;
  // Layer files are read for a request the operator is waiting on: short slices (about 0.6 s of work for every outline),
  // not a yield to every other request, which held the first borders 48 s at start-up (native, 27 Nov 2026).
  const datasetLayers = () => worldLayers ||= new WorldLayerCache(datasetFiles(), () => new Promise<void>(resolve => setImmediate(resolve)));
  const datasetIntake = () => worldDatasetIntake ||= new WorldDatasetIntake({ store: getIntelRuntimeStore, files: datasetFiles(), layers: datasetLayers(), directory: godsEyeDataPath('world-datasets'),
    pause: () => yieldToForeground(),
    checkpoint: signal => runArchiveWorker('checkpoint', { databasePath: getIntelRuntimeStore().path, truncate: true }, signal, { timeoutMs: 180_000 }),
    walBytes: () => { try { return fs.statSync(getIntelRuntimeStore().path + '-wal').size; } catch { return 0; } },
    log: line => { if (process.env.GODS_EYE_DESKTOP_TOKEN) console.error('[GodsEyeDiagnostic]' + JSON.stringify(line)); },
    fetchUrl: datasetFetch,
    pictures: () => placePictures ||= new WikidataPlacePictures({ store: getIntelRuntimeStore, fetchUrl: datasetFetch, directory: godsEyeDataPath('world-datasets'), images: placeImages() }) });
  // Terrain tiles for located Neural Map scenes (owner approval, 28 Nov 2026), fetched per box and kept (300 MB at most).
  let terrainTiles: TerrainTileCache | null = null;
  const terrain = () => terrainTiles ||= new TerrainTileCache({ directory: godsEyeDataPath('world-datasets', 'terrain-tiles'), fetchUrl: datasetFetch });
  // World Map's layers answer every AI surface, through the same feed cache and dataset files as the map (26 Dec 2026).
  const publicText = async (url: string, signal: AbortSignal) => { const { response } = await safeExternalFetch(url, { headers: { 'User-Agent': 'GodsEyeLocal/1.0 public research', Accept: '*/*' }, signal }, { timeoutMs: 10000, maxRedirects: 1, signal });
    if (!response.ok) throw Error(`${new URL(url).hostname} answered ${response.status}.`); return new TextDecoder().decode(await readBoundedResponseBody(response, 4_000_000, { timeoutMs: 10000, signal })); };
  for (const source of mapLiveSources({ ships: activity.ships, feed: (url, request, signal) => proxiedFeeds.read(url, request, signal), text: publicText, json: async (url, signal) => JSON.parse(await publicText(url, signal)), outages: () => internetOutages.snapshot(),
    points: id => datasetLayers().pointRows(id), firesKey: () => getEnv('NASA_FIRMS_MAP_KEY', 'FIRMS_MAP_KEY') || null })) liveSources.register(source);
  registerWorldDatasetRoutes(app, { read: requireSensitiveRead, mutate: requireLocalMutation, intake: datasetIntake, files: datasetFiles, layers: datasetLayers, store: getIntelRuntimeStore, terrain });
  // Stock Desk public identifiers (SEC EDGAR, OpenFIGI) on the operator's request only (23 Nov).
  registerMarketIdentifierRoute(app, requireLocalMutation, getIntelRuntimeStore);
  registerMarketFilingsRoute(app, requireLocalMutation, getIntelRuntimeStore);
  registerMarketFinancialsRoute(app, requireLocalMutation, getIntelRuntimeStore);
  // Investigations add changed pinned sources and stopped evidence watches to the one attention list (23 Nov).
  registerAttentionContributor(investigationAttention({investigations:()=>researchConversations.investigationStates?.()||[],revision:()=>researchConversations.revision?.()||'',
    watches:()=>evidenceWatches.list(),watchRevision:()=>evidenceWatches.revision()}));
  // Followed records with something new join the same list (4 Dec 2026).
  registerAttentionContributor(getIntelRuntimeStore().followAttention());
  // Predictions: model runs use Ask AI's Codex engine under the owner's recorded cloud permission (9 November 2026), a daily run limit and the account-allowance floor.
  // Instrument subjects bind only through Stock Desk's listing-review decisions.
  registerPredictionRoutes(app,{chart:stockDeskRuntime.readChartCandles,store:getIntelRuntimeStore(),read:requireSensitiveRead,mutate:requireLocalMutation,listings:symbol=>getAlcoMarketStore().listingDecisionForSymbol(symbol),list:query=>sharedMemoryReads().catalog(query),engine:()=>researchService.engine('codex'),tableText:id=>newestRowsText(liveDatasets,researchModelsMayReadOnServer,id)});
  registerInvestigateRoutes(app,{read:requireSensitiveRead,mutate:requireLocalMutation,memory:getIntelRuntimeStore});
  // Lens: reads pictures on this Mac; every outside search and model run is started by the operator.
  registerLensRoutes(app,{saveLookup:result=>retainInvestigation(getIntelRuntimeStore(),result,true),memory:()=>getIntelRuntimeStore().lensMemoryOwner(),read:requireSensitiveRead,mutate:requireLocalMutation,getEnv,engine:()=>researchService.engine('codex'),braveReserve:()=>{reserveBraveInvestigationRequest({investigationId:'lens-'+new Date().toISOString().slice(0,10),budget:40,usageFloor:0,bypassMonthlyLimit:false});}});

  const logoOverrides = process.env.GODS_EYE_DESKTOP_TOKEN ? godsEyeDataPath('public') : undefined;
  registerLogoRoutes(app, path.join(runtimeResourceDirectory(), 'public'), logoOverrides);

  // API routes FIRST
  registerReleaseStatusRoutes(app, {
    version: appVersion,
    isDevelopment,
    configStatus: getConfigStatus,
    workspaceReady: workspaceDatabaseReady,
    jsonBodyLimitBytes: configuredJsonBodyLimitBytes,
  });

  registerProviderStatusRoutes(app, { getConfigStatus, activeAIProviderCooldown, aiProviderCooldowns, persistAIProviderCooldowns, requireLocalMutation });

  stockDeskRuntime.registerAlcoRoutes(app);
  registerWorkspaceRoutes(app, {
    authorizeMapParent: (pin, signal) => authorizeReport([pin], 'local', signal),
    requireLocalMutation,
    requireSensitiveRead,
    safeExternalFetch,
  });
  const memoryEmbeddingSpace = mountMemoryEmbeddingSpace(app, requireSensitiveRead, requireLocalMutation);
  // Alerts are compared with the person's records by the vectors this index already made, after each of its rounds.
  sharedAlertServices().personal.useVectors({ enabled: () => memoryEmbeddingSpace.indexer.enabled, read: ids => memoryEmbeddingSpace.store.recordVectors(ids) });
  memoryEmbeddingSpace.onIndexed(() => void sharedAlertServices().personal.refresh());
  // One configurable Unified Memory adapter (owner, 20 Nov): the guard runs before canonical ingest.
  const memoryAdapterSettings = new MemoryAdapterSettingsStore(getIntelRuntimeStore().path);
  app.post(['/api/world-memory/ingest-v2','/api/world-memory/library/captures'], requireLocalMutation, memoryAdapterIngestGuard(memoryAdapterSettings));
  registerMemoryAdapterRoutes(app, requireSensitiveRead, requireLocalMutation, {
    settings: memoryAdapterSettings,
    sourceCounts: memorySourceCounts(() => memoryReads),
    relatedRecords: async (query, signal) => { const hits = await memoryReads.relatedRecords(query, signal); return hits.length ? relatedRecordObjects(hits, (await memoryReads.objectsByIds(hits.map(hit => hit.id), signal)).objects) : []; },
  });
  const { memoryReads } = registerIntelRuntimeRoutes(app, {
    requireLocalMutation,
    requireSensitiveRead,
    memorySearch: { semantic: memoryEmbeddingSpace.indexer, resolveRedirects: memoryEmbeddingSpace.resolveRedirects, rerank: memoryEmbeddingSpace.rerank },
  });
  // Stock Desk market rules: checked on the server, fired items in the one attention list (24 Nov 2026).
  startMarketRules(app, { read: requireSensitiveRead, mutate: requireLocalMutation, marketDb: getAlcoMarketStore().db, alerts: sharedAlerts(), memory: getIntelRuntimeStore, memoryReads,
    screen: (filters) => stockDeskRuntime.screenMembers(filters), chart: stockDeskRuntime.readChartCandles });
  registerMarketIssuerRoute(app, requireSensitiveRead, getIntelRuntimeStore().path);
  registerAlcoMarketRoutes(app, {
    requireLocalMutation,
    requireSensitiveRead,
  });
  registerNeuralContextRoutes(app, {
    requireSensitiveRead,
    resolveAuthorization: (req) => {
      const issuedAt = new Date();
      const approvedFeatureIds = [
        ...featureDataRegistry.list({ status: "published" }).map((contract) => contract.featureId),
        "alco-market",
      ];
      return {
        authorizationId: "embedded-local-neural-context-v1",
        actorId: "local-owner",
        workspaceId: process.env.GODS_EYE_WORKSPACE_ID?.trim() || "local-workspace",
        sessionId: String(req.headers["x-gods-eye-session-id"] || "embedded-local-session").trim().slice(0, 200) || "embedded-local-session",
        allowedViews: ["knowledge"],
        allowedFeatureIds: [...new Set(approvedFeatureIds)],
        allowedInstrumentIds: [],
        allowAllInstruments: true,
        maxSensitivity: "internal",
        maxNodes: 200,
        maxEdges: 400,
        maxTokenBudget: 32_000,
        includeRawSamples: false,
        issuedAt: issuedAt.toISOString(),
        expiresAt: new Date(issuedAt.getTime() + 5 * 60_000).toISOString(),
        provenance: { issuer: "embedded-server", policy: "local-owner-v1" },
      };
    },
  });
  // F-028 (7 Dec): the data packet routes are retired. They had no caller; the Memory adapter contracts
  // (memoryAdapterContracts) are the configurable adapter. The packet store module and its data file stay, inert.
  registerConfigRoutes(app, {
    requireSensitiveRead, requireLocalMutation, deploymentAuthPolicy, logoOverrides, CONFIG_KEYS,
    getEnv, getConfigStatus, runtimeEnvPayload, writeLocalEnvValues, clearAIProviderCooldown,
  });

  // Sentinel mission control is retired (owner, 6 Nov 2026). Gmail sending stays in
  // External Apps; mission data files stay on disk untouched.

  registerAIProviderRoutes(app, {
    aiApiLimiter, requireSensitiveRead, getEnv, getAppBaseUrl, normalizeGeminiModelForApi,
    activeAIProviderCooldown, sendAIProviderCooldown, sendAIProviderError, getOpenAICompatibleProvider,
    geminiPromptCacheKey, readGeminiPromptCache, writeGeminiPromptCache,
    readerOwner:input=>readerOwnerCheck(getIntelRuntimeStore(),input,'model'),
  });

  // Global Feed videos: curated public channel feeds, retained in Unified Memory (video plan, 24 Nov 2026).
  registerVideoRoutes(app, { read: requireSensitiveRead, mutate: requireLocalMutation, safeFetch: safeExternalFetch as never, store: getIntelRuntimeStore, getEnv, places: placeMedia });

  registerSportsRoutes(app, {
    expensiveApiLimiter, getSportsHealthReport, getSportsLeagueBundle, getSportsMatchDetails,
    getSportsNews, getSportsRssFeed, searchSportsNews, getSportsScoreboard, readSportsScoreboard, readSportsStandings,readSportsTeams,getSportsStandings,
    getSportsTeams, getSportsTeamDetails, getSportsAthleteDetails, getSportsLeagueMoves, resolveSportsLeague, SPORTS_LEAGUES, memory: getIntelRuntimeStore,
    research: researchService, requireSensitiveRead, requireLocalMutation,
  });

  registerOpenSecretsRoutes(app, { openSecrets, expensiveApiLimiter, requireSensitiveRead });

  // Feed topics (4 Dec 2026): the operator's topic buttons, keywords and niches, in Global Feed's settings table.
  let feedTopicStore: FeedTopicStore | undefined;
  const feedTopics = () => (feedTopicStore ??= createFeedTopicStore(getWorkspaceDb()));
  registerFeedTopicRoutes(app, { topics: feedTopics, read: requireSensitiveRead, mutate: requireLocalMutation, research: researchService });
  registerRadioRoutes(app, { read: requireSensitiveRead, mutate: requireLocalMutation, safeFetch: safeExternalFetch as never, logoFolder: godsEyeDataPath('radio-logos'),
    retain: (stations, observedAt) => { retainRadioStations(getIntelRuntimeStore(), stations, observedAt); },
    recover: signal => readRetainedRadioStations({
      catalog: async s => (await memoryReads.catalog({ subtypes: ['radio_station'], limit: 60,
        includeTotal: false, includeRelations: false, policyProfile: 'investigative' }, s)).objects,
      record: (id, sourceId, s) => memoryReads.record({ id, sourceId }, s),
    }, signal),
  });
  registerPublisherMarkRoutes(app, { read: requireSensitiveRead, safeFetch: safeExternalFetch as never, folder: godsEyeDataPath('publisher-marks') });
  registerNewsRoutes(app, {
    newsApiLimiter, searchApiLimiter, requireSensitiveRead, feedResearchSources, topics: feedTopics,
    getUnifiedNewsFeed, getUnifiedNewsFeedPage, feedSessionArticles, getUnifiedNewsSources, getRegionalNewsWindows, toLegacyGlobalArticle,
    translateNewsTextBatch, searchGlobalFeedAcrossTopics,
  });

  registerGpsInterference(app, expensiveApiLimiter, requireSensitiveRead, safeExternalFetch);
  registerPublicMapLookupRoutes(app, { expensiveApiLimiter, requireSensitiveRead, safeExternalFetch, readLimitedText });
  // Map pictures an outside agent asked for, after the operator's approval; the operator takes or declines each in World Map.
  registerMapPictureRequestRoutes(app, { read: requireSensitiveRead, mutate: requireLocalMutation });

  const { escapeArticleHtml, textFromHtml } = createReaderHtmlHelpers();

  const { extractJinaReaderArticle, extractStructuredArticleFromHtml, hasMeaningfulArticleText } = registerReaderRoutes(app, {
    readerApiLimiter, requireSensitiveRead, serverPort, getEnv, escapeArticleHtml, textFromHtml,
    assertSafeExternalUrl, safeExternalFetch, readerSafeExternalFetch, readLimitedText, readLimitedJson,
    readerParseService, isGoogleNewsArticleUrl, resolveGoogleNewsArticleUrl, resolveSportsLeague, resolveReaderFetchUrl,
  });

  registerReaderSourceSnapshotRoute(app,{mutate:requireLocalMutation,memory:getIntelRuntimeStore(),capture:async(source,signal)=>{
    const response=await fetch(`http://127.0.0.1:${serverPort}/api/news/reader-bundle`,{method:'POST',headers:internalReaderHeaders({GODS_EYE_DESKTOP_TOKEN:process.env.GODS_EYE_DESKTOP_TOKEN,GODS_EYE_ADMIN_TOKEN:getEnv('GODS_EYE_ADMIN_TOKEN')}),body:JSON.stringify({url:source.url,fallbackTitle:source.title,source:source.publisher}),signal:AbortSignal.any([signal,AbortSignal.timeout(45_000)])});
    const bundle=await readLimitedJson(response,2*1024*1024);
    if(!response.ok||bundle.blocked||!bundle.parsed?.content)throw Object.assign(Error(bundle.error||'The publisher text is not available yet. Reader previews are not saved as full articles.'),{statusCode:422});
    return bundle.parsed;
  }});

  registerOAuthStatusRoutes(app, {
    getEnv, getAppBaseUrl, getGoogleRedirectUri, getXRedirectUri, getXCrcSecret,
    readOAuthTokens, getValidGoogleToken, getValidXToken, ensureXAccountMetadata, gmailAuthStatus,
    connectorStore, xReadAccess, xReadTransport, requireSensitiveRead,
  });

  const driveBackup = mountDriveBackup(app, { getEnv, getAppBaseUrl, requireSensitiveRead, requireLocalMutation, exchangeGoogleCode, files: () => backupFiles(researchConversations.storageIndex?.() ?? []) });
  registerWindowStateRoutes(app, { read: requireSensitiveRead, mutate: requireLocalMutation });
  registerColdFileKinds({ chats: () => researchConversations.storageIndex?.() ?? [], busy: isResearchConversationActive, liveKeys: agentLiveKeys, retire: () => researchConversations.retireOldFile?.() });
  registerAccountFileRoutes(app, { read: requireSensitiveRead, mutate: requireLocalMutation, getEnv, getAppBaseUrl, getGoogleRedirectUri }); // before Gmail's: they share Google's return address
  registerGmailLegacyRoutes(app, {
    driveBackupAuthorization: driveBackup.authorization,
    getEnv, getAppBaseUrl, getGoogleRedirectUri, readOAuthTokens, getValidGoogleToken, gmailAuthStatus, connectorStore,
    requireSensitiveRead, requireLocalMutation, requireGmailMutation, googleOAuthFlows, gmailConnector, gmailLegacyBridge,
    GMAIL_OAUTH_SCOPE, GMAIL_DEFAULT_MESSAGE_LIMIT, GMAIL_MAX_MESSAGE_LIMIT, GMAIL_DEFAULT_QUERY, GMAIL_DETAIL_CONCURRENCY,
    GMAIL_PAGE_SIZE, GMAIL_MESSAGES_CACHE_TTL_MS, gmailMessagesCache, gmailMessagesInFlight,
    getOAuthTargetOrigin, getRequestOrigin, isSafeOAuthTargetOrigin, exchangeGoogleCode, oauthExpiry, saveOAuthToken, clearOAuthToken,
    assertLegacyGmailReadEnabled, assertGmailApiReady, activeGmailApiCooldownUntil, isGmailRateLimit, gmailRouteStatus,
    makeGmailApiError, gmailScopeStatus, gmailMessageToWireEvent, mapGmailDetailsWithConcurrency, gmailProposalKey, sendGmailApprovalError,
  });

  registerXLegacyRoutes(app, {
    connectorStore,
    getEnv, getAppBaseUrl, getXRedirectUri, getXCrcSecret, readOAuthTokens, ensureXAccountMetadata, xReadAccess, xReadTransport,
    requireSensitiveRead, requireLocalMutation, searchApiLimiter, xOAuthFlows, getOAuthTargetOrigin, getRequestOrigin, isSafeOAuthTargetOrigin,
    exchangeXCode, oauthExpiry, saveOAuthToken, clearOAuthToken, maybeHandleXCrcChallenge, boundedXQueryInteger, boundedXQueryCursor,
    invokeXRead, requireXConnection, assertXConnectionCurrent, legacyXMeta, legacyXRateLimit, xEventFromGatewayPost,
    cleanSearchQuery, toXRecentSearchQuery, compactTweetText, headlineFromTweet, makeSearchResult,
  });

  registerReaderMediaRoutes(app, { expensiveApiLimiter, requireSensitiveRead, safeExternalFetch, assertSafeExternalUrl, readLimitedArrayBuffer });

  registerLegacySearchRoutes(app, {
    runtime: legacySearchRuntime, searchApiLimiter, requireSensitiveRead, isDevelopment, getEnv, isLoopbackRequest, readOAuthTokens,
    normalizeInvestigationId, braveUsageStatus, getBraveInvestigationUsage, reserveBraveInvestigationRequest,
  });

  trafficCameraRuntime.register(app, { expensiveApiLimiter, requireSensitiveRead });

  registerScrapeRoute(app, {
    expensiveApiLimiter, requireSensitiveRead, getEnv, assertSafeExternalUrl, safeExternalFetch,
    readLimitedArrayBuffer, readLimitedText, readLimitedJson, readerParseService,
    readerHelpers: { extractJinaReaderArticle, extractStructuredArticleFromHtml, hasMeaningfulArticleText },
  });

  registerBrowserReadRoute(app, { expensiveApiLimiter, requireSensitiveRead, assertSafeExternalUrl, secureBrowserPool });

  registerDocumentRoutes(app, { aiApiLimiter, requireSensitiveRead, getEnv });

  registerWorldMapProxyRoutes(app, {
    expensiveApiLimiter, requireSensitiveRead, getEnv, safeExternalFetch, readLimitedText,
    parseCsvRecords, sanitizeProxyPath, proxyFixedUpstream,
  });

  registerServerErrorBoundary(app);

  // END PRESERVED FEATURE MOUNTS
  // BEGIN PRESERVED SERVING DEPENDENCIES
  return { evidenceWatches, analyticsIntakeService, isDevelopment, serverPort, serverHost, secureBrowserPool, gmailMessagesCache, googleNewsResolvedUrlCache, publisherArticleResolvedUrlCache, trafficCameraRuntime, stockDeskRuntime, researchService, researchConversations, researchAutomations, connectorStore, worldViewUsageDb, driveBackup: { stop: () => { hub.stop(); driveBackup.service.stop(); } }, socialFeed, worldDatasetIntake: datasetIntake,
    /** What World Map's reads hold; all of it is on this disk or asked again (server/power/idleMemory.ts). */
    releaseMapMemory: () => { worldLayers?.release(); proxiedFeeds.release(); articlePlaces.release(); trafficCameraRuntime.clearCaches(); } };
  // END PRESERVED SERVING DEPENDENCIES
}
