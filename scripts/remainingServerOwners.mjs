// Domain owner plan. Shared engines remain explicitly shared, not assigned to
// whichever screen happens to inspect them. Runtime behavior is not changed.
const groups={
  'src/platform/network/server':['safeExternalFetch','boundedResponseBody','boundedBase64','externalTransportScheduler','externalTransportDeadline','externalTransportRetry'],
  'src/platform/cache/server':['idleSessionRegistry','boundedRetentionCache','boundedJsonTtlCache'],
  'src/platform/browser/server':['browserLeasePool','browserAccountBroker'],
  'src/platform/data-plane/server':['dataPacketStore','dataPacketRoutes'],
  'src/platform/memory/server':['intelRuntimeStore','intelRuntimeMigrations','worldMemoryGraphV2','worldMemoryReadService','worldMemoryRead.worker','worldMemoryReadPolicySql','worldMemoryReadTimings','localVaultPromotion','unifiedIntelligenceReleaseAudit'],
  'src/platform/workspace/server':['workspaceStore','workspaceRoutes'],
  'src/features/neural-map/server/context':['neuralContextRoutes','neuralContextService'],
  'src/features/intel-search/server/runtime':['intelRuntimeRoutes'],
  'src/features/ask-ai/server/providers/stream':['aiStreamReasoning','geminiStreamParts'],
  'src/features/sentinel/server/missions':['missionControl','missionRegistrySanitizer','gmailTemplates'],// gmailTemplates later moved to external-apps/server/gmail (service-owner-migration.json),
  'src/features/external-apps/server/oauth':['googleOAuthFlow','xOAuthFlow','oauthTokenStore','oauthRefreshFlights','oauthCallbackHealth','oauthSecurity','oauthStartHandoff'],
  'src/features/global-feed/server/ingestion/cache':['feedSnapshotCache','rssConditionalCache','sharedNewsRequests','feedSourceRecovery'],
  'src/features/global-feed/server/ingestion/network':['feedExternalFetch','newsResponseBody'],
  'src/features/global-feed/server/ingestion/sources':['globalExpandedNewsSources','regionalNorthAmericaNewsSources','newsSourceContractAudit'],
  'src/features/global-feed/server/canonical':['canonicalNewsBridge'],
  'src/features/release/server':['logoAssets'],
};
export const remainingServerOwners=Object.fromEntries(Object.entries(groups).flatMap(([owner,names])=>names.map(name=>['src/server/'+name+'.ts',owner+'/'+name+'.ts'])));
// dataDirectory/runtimePaths, deployment trust and desktop guard remain at the
// host composition boundary; bootstrap modules are intentionally not features.
export const retainedHostServerFiles=new Set(['dataDirectory.ts','runtimePaths.ts','desktopRequestGuard.ts','precompressedAssets.ts','deploymentAuth.ts','deploymentAccessGuards.ts','requestAccessPolicy.ts','httpRequestLifetime.ts']);
