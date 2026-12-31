import {readBootstrapComposition} from './bootstrapComposition';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import crypto from 'node:crypto';
import ts from 'typescript';
import {requireGitHistory} from './gitHistory';
import {restoreReviewedGitSource} from './reviewedHistoricalSource';
requireGitHistory('residualServerCompositionParity', ["f49a019"]);
const refinement=JSON.parse(fs.readFileSync('tests/ledgers/flow-retirement-bootstrap-refinement.json','utf8'));
// Reviewed 29 Dec registered owner seams: Map review, shared chart and sports
// reads, native graph publication, file receipt guard, exact Reader citations,
// and required price evidence. Live-source, Gmail and X binding changes are reversed before
// the original connector seam proof. The old composition SHA is unchanged.
const laterReviewedSources:Record<string,readonly string[]> = {
  "src/server/bootstrap/mountFeatureRoutes.ts": [
    // Regional ADS-B quota shared across consumers and scoped source-catalog acquisition.
    "42836d6bdd10b071e23f1408b17c615ec3372b35",
    "5402a6caf34b728dd5ab18b17368571afabbf091",
    // Use the sparse canonical fallback only for saved Map coverage. Same grants, order and cap.
    "02b42e5f9714c9244e9f00174f979ff9c8f617a9",
    "cd89db269afde4160fc186bedbfba11b9bbf17c2",
    "b2f152bd343f8fa29c3b681ef1827ca7f9650793",
    "2247d9a60a20384d99cbe7843fb04692b34779f7",
    "0d47356394eec73fb41a4b638ba31f6b4579eb7f",
    "2cdb08a3c0bbe464fce3f21f58fc8aff43a332e9",
    "99f2036bf990b99798e35904824c66cf7e559956",
    "96b37c47d4f6f61ee20f624d26406548439d134d",
    "7042e39029d39b0ff638548f61a8dba95971b902",
    "16d1f5f70598bf89ea0d1b28028db120d36fa7c0",
    "61d42aecf86d2f7fef89df9906c584f6821444e1",
    "95b12b7dbbe2b6de12995532c39f56db2379a308",
    "eddabb807f06368f377a4ed28c0699f61066356d",
  ],
  "src/server/bootstrap/integrationRuntime.ts": [
    "2247d9a60a20384d99cbe7843fb04692b34779f7",
    "3ff1b28f707f96426cab7698aaf79bf4fd688bc1",
    "89e3dc13bf1345218b74cf2c2776b09fd2379963",
    "eddabb807f06368f377a4ed28c0699f61066356d",
  ],
  "src/features/external-apps/server/gmail/attachmentRoutes.ts": [
    "89e3dc13bf1345218b74cf2c2776b09fd2379963",
    "eddabb807f06368f377a4ed28c0699f61066356d",
  ],
};
const currentReviewedSource=(file:string)=>restoreReviewedGitSource(file,fs.readFileSync(file,'utf8'),laterReviewedSources[file]);
assert.equal(crypto.createHash('sha256').update(readBootstrapComposition(currentReviewedSource)).digest('hex'),refinement.sha256,'Only the explicit reviewed flow retirement changes the composed bootstrap');
// Files of this composition that changed later: today's file must be exactly its reviewed commit's, and the comparison below
// goes on from the version before (as for integrationRuntime.ts). The reviewed changes and their tests stand in
// flow-retirement-bootstrap-refinement.json; the former workflow runtime's two shutdown calls left with 6c80239e8.
const reviewedSources = JSON.parse(fs.readFileSync('tests/ledgers/bootstrap-source-reviewed-commits.json','utf8')) as Record<string,[string,string]>;
function reviewedSource(file: string) {
  const source = currentReviewedSource(file), pair = reviewedSources[file];
  if (!pair) return source;
  const at = (commit: string) => execFileSync('git',['show',commit+':'+file],{encoding:'utf8',maxBuffer:8*1024*1024});
  assert.equal(source, at(pair[0]), file+' changed outside its reviewed commit');
  return at(pair[1]);
}
let root = readBootstrapComposition(file=>execFileSync('git',['show',refinement.originCommit+':'+file],{encoding:'utf8'}));
let integration = currentReviewedSource('src/server/bootstrap/integrationRuntime.ts');
// 20 Dec reviewed seam (Claude, self-review): mail can go through an app password (gmailFetch) and the connector gateway
// reads the hub's messages; the agent chats share the staged files of research and have their own limits. hubMail,
// hubApps, hubAgents and the agent chat tests cover it. The file must be exactly the reviewed commit; then the parity
// below continues from the version before it.
// 22 Dec reviewed (Claude, self-review): speech routes and service, a page bound for the usage database, sound tools per system.
const integrationAt = (commit: string) => execFileSync('git',['show',commit+':src/server/bootstrap/integrationRuntime.ts'],{encoding:'utf8'});
assert.equal(integration,integrationAt('4594dcd41'),'integrationRuntime.ts changed outside its reviewed commit');
integration=integrationAt('b5c7ccfd5');
// The private Neural adapter is independently qualified by gmailNeuralRoutes.
// Reverse its exact registration block; retain the original root token hash.
const privateNeuralRegistration=`  if (evidenceIdentityKey.length >= 32) {
    const privateEvidenceDeps = { store:connectorStore,gateway:connectorGateway,key:evidenceIdentityKey,
      guardRead:trustOperator(requireSensitiveRead),guardMutation:requireGmailMutation,source:(id:string)=>getIntelRuntimeStore().getWorldMemorySourceById(id) };
    registerGmailMapRoutes(app, privateEvidenceDeps);
    registerGmailNeuralRoutes(app, privateEvidenceDeps);
  }`;
assert.equal(integration.split(privateNeuralRegistration).length,2,'Only the explicitly reviewed private registration seam is reversed');
integration=integration.replace(privateNeuralRegistration,`  if (evidenceIdentityKey.length >= 32) registerGmailMapRoutes(app, { store:connectorStore,gateway:connectorGateway,key:evidenceIdentityKey,
    guardRead:trustOperator(requireSensitiveRead),guardMutation:requireGmailMutation,source:id=>getIntelRuntimeStore().getWorldMemorySourceById(id) });`);
// bec673aa reviewed seam (Codex, 19 Nov): opted-in research plugin results are bound to revocable connection
// grants; researchPluginGateway covers revocation and current-generation checks. Reviewed by Claude 22 Nov.
// Reverse only these three exact edits to integrationRuntime.ts.
for (const [now, before, label] of [
  // 7 Dec reviewed seam (Claude, self-review): connector evidence saved for a session ends with its connection; the
  // token store reports each connection change and a start-up catch-up withdraws session items from an ended
  // connection (F-043). researchPrivateConnectorRetention and oauthTokenStore cover it. Reversed first.
  ["      // F-043: session evidence ends with its connection. The token store is read first: an unreadable store or a\n      // connection whose account is not resolved yet withdraws nothing.\n      currentConnection: (connectorId) => {\n        const token = oauthTokenStore.read()[connectorId];\n        if (!token) return null;\n        const current = connectorId === 'gmail' ? gmailConnector.connection()\n          : connectorId === 'x' ? xReadConnector.resolveConnection('x') : redditConnector.resolveConnection('reddit');\n        if (!current) throw Error('The connection is not resolved yet; session evidence is kept.');\n        return { accountId: current.accountId, connectionGeneration: String(current.generation) };\n      },\n",
   "", "connector session evidence: live connection"],
  ["  if (connectorEvidence) {\n    const endSessions = (provider: OAuthProvider) => {\n      if (provider !== 'gmail' && provider !== 'x' && provider !== 'reddit') return;\n      try {\n        const ended = connectorEvidence.endSessionEvidence(provider);\n        if (ended.revoked) console.log(`Connector evidence: ${ended.revoked} ${provider} item(s) saved for an ended session were withdrawn.`);\n      } catch (error) {\n        console.warn('Connector session evidence was kept:', error instanceof Error ? error.message : error);\n      }\n    };\n    oauthTokenStore.onConnectionChanged(endSessions);\n    // Catch up a disconnect or reconnect made while the app was closed, after start-up settles (one indexed read).\n    setTimeout(() => { for (const provider of ['gmail', 'x', 'reddit'] as const) endSessions(provider); }, 20_000).unref?.();\n  }\n",
   "", "connector session evidence: end trigger"],
  // 0da24aed + 532369b5 reviewed seam (recorded 6 Dec, Claude self-review): God's Eye's own features as a connector for
  // outside agents (Memory reads, news alerts, report drafts, map picture requests, price candles) under the connector
  // gateway's grants, approvals and audit; appConnector, chartCandles and mapPictureRequests cover it. Reversed first.
  ["  // God's Eye's own features for agents (news program pass 4): Memory reads, alerts and decisions on them, report drafts,\n  // map picture requests, price candles and citation checks, under the same grants, approvals and audit.\n  const appConnector = createAppConnector({ store: getIntelRuntimeStore, alerts: sharedAlerts, mapPictures: sharedMapPictureRequests,\n    chart: () => chartCandles, contributionRefusal: serverContributionRefusal, researchAllowed: researchModelsMayReadOnServer,\n    alertDecided: id => sharedAlertServices().memory.queue(id),\n    memoryReads: () => ({ record: (id, signal) => sharedMemoryReads().record({ id }, signal), feedReferences: (inputs, signal) => sharedMemoryReads().feedReferences(inputs as any, signal) as any }) });\n",
   "", "agent connector construction"],
  // 390fcc86 + 9ca4004a (7 Dec, Claude self-review): the connector also proposes alert decisions and checks citations;
  // tests godseyeAppConnector and alerts cover it. The seam text above is the current construction.
  ["    drivers: [gmailConnector.driver, xReadConnector.driver, redditConnector.driver, appConnector.driver],",
   "    drivers: [gmailConnector.driver, xReadConnector.driver, redditConnector.driver],", "agent connector driver"],
  ["      : connectorId === 'x' ? xReadConnector.resolveConnection('x') : connectorId === 'reddit' ? redditConnector.resolveConnection('reddit')\n      : connectorId === 'godseye' ? appConnector.connection() : null,",
   "      : connectorId === 'x' ? xReadConnector.resolveConnection('x') : connectorId === 'reddit' ? redditConnector.resolveConnection('reddit') : null,", "agent connector connection"],
  ["import { ResearchMemoryRetention } from '../../features/ask-ai/server/research/researchMemory';\nimport { revokeResearchPluginGeneration } from '../../features/ask-ai/server/research/pluginMemory';\n",
   "import { ResearchMemoryRetention } from '../../features/ask-ai/server/research/researchMemory';\n", 'plugin revocation import'],
  ["  const researchPlugins = new ResearchPluginGateway(undefined, (serverId,generation) => {\n    revokeResearchPluginGeneration(getIntelRuntimeStore(),serverId,generation);\n  });\n",
   "  const researchPlugins = new ResearchPluginGateway();\n", 'plugin gateway revocation callback'],
  ["    memoryRetention: new ResearchMemoryRetention(getIntelRuntimeStore(), {\n      isCurrentPluginGeneration: (serverId,generation) => researchPlugins.isCurrentGeneration(serverId,generation),\n      savedOriginal:",
   "    memoryRetention: new ResearchMemoryRetention(getIntelRuntimeStore(), { savedOriginal:", 'retention current-generation check'],
  // 8e8a25b7 reviewed seam (Claude, 8 Dec, self-review; recorded with C1d-2d after this check failed): research reads a
  // live dataset's rows for a dataset whose Memory record the turn found, under the dataset's own grants and the
  // operator's Analytics research switch; researchDatasetRead covers it. Reversed before the Stock Desk seam.
  ["    // Live dataset rows for research, read for a dataset whose Memory record the turn found, under its own grants.\n    datasets: createDatasetResearchSource(liveDatasets, researchModelsMayReadOnServer),\n",
   "", 'live dataset rows for research'],
  // a3c175b5 reviewed seam (Claude, 24 Nov): Ask AI reads Stock Desk fundamentals (SEC filings and statements as filed,
  // retained in Memory); stockDeskFinancials and researchMarketFundamentals cover it. Recorded 24 Nov after a bisect.
  ["    neuralSources: new NeuralResearchSources(getIntelRuntimeStore()),\n    // Stock Desk fundamentals for Ask AI: SEC filings and statements as filed, retained in Memory as they are read.\n    marketFundamentals: (input) => readMarketFundamentals(getIntelRuntimeStore, input),\n",
   "    neuralSources: new NeuralResearchSources(getIntelRuntimeStore()),\n", 'Stock Desk fundamentals for Ask AI'],
  // f824c594 reviewed seam (Claude, 3 Dec): deleting a chat removes its native thread folder (and OpenCode's thread),
  // and Settings → Data lists chat sizes, leftovers and exports; chatFiles covers it. Reversed before the 946687e6 seam.
  ["  // Chat files: a deleted chat's native folder and OpenCode thread go with it (3 Dec 2026); Settings → Data shows the sizes.\n  let agentSessions: AgentSessionHost | undefined;\n  const chatFiles = new ChatFiles({ liveKeys: () => agentSessions?.liveKeys() ?? [],\n    forgetThread: (engine, session, signal) => researchService.engine(engine).forget?.(session, signal) ?? Promise.resolve() });\n  const researchConversations = createResearchConversationPersistence(undefined, {\n    forget: native => { void chatFiles.forget(native).then(result => { if (result.problems.length) console.warn(`Deleted chat: ${result.problems.join(' ')}`); }, () => console.warn('Deleted chat: its native folder could not be removed.')); },\n    transcript: native => chatFiles.transcript(native) });\n",
   "  const researchConversations = createResearchConversationPersistence();\n", "deleted chat native files"],
  ["  agentSessions = new AgentSessionHost({",
   "  const agentSessions = new AgentSessionHost({", "agent sessions assigned after chat files"],
  ["  registerChatStorageRoutes(app, { conversations: researchConversations, files: chatFiles, requireRead: trustOperator(requireSensitiveRead), requireMutation: requireGmailMutation, assertOperator: actor => { connectorGateway.assertOperator(actor); },\n    notes: { withdraw: chat => researchService.withdrawInvestigationNotes(chat), sync: chat => researchService.syncInvestigationNotes(chat) } });\n",
   "", "chat storage routes"],
  // 946687e6 reviewed seam (Claude, 27 Nov): Codex and OpenCode views in External Apps share the research engines with
  // read-only tools; agentSessionHost and agentProtocol cover them, and their dispose runs before the engines stop.
  ["  // Codex and OpenCode views in External Apps: the same engine instances and coalesced discovery as research, a\n  // separate surface with an explicit read-only tool list (docs/AGENT_VIEWS_DESIGN_2026-11-26.md).\n  const agentSessions = new AgentSessionHost({ engines: [researchService.engine('codex'), researchService.engine('opencode')],\n    status: async (engine, signal) => (await researchService.status(signal, engine)).engines.find(item => item.id === engine) ?? null,\n    memory: new NeuralResearchSources(getIntelRuntimeStore()), feed: { search: (query, limit) => feedResearchSources.search(query, limit) } });\n  registerAgentSessionRoutes(app, { host: agentSessions, requireRead: trustOperator(requireSensitiveRead), requireMutation: requireGmailMutation, assertOperator: actor => { connectorGateway.assertOperator(actor); } });\n  // Stop agent turns and remove their per-process native session folders before the shared engines stop.\n  const disposeResearch = researchService.dispose.bind(researchService);\n  researchService.dispose = async () => { await agentSessions.dispose().catch(() => undefined); await disposeResearch(); };\n",
   "", 'Codex and OpenCode agent sessions'],
] as const) {
  assert.equal(integration.split(now).length, 2, 'Only the reviewed plugin-grant seam is reversed: ' + label);
  integration = integration.replace(now, before);
}
root = root.replace("  const { connectorStore, worldViewUsageDb, feedResearchSources, researchService, researchAutomations, gmailConnector, gmailLegacyBridge, trustOperator, requireGmailMutation, assertLegacyGmailReadEnabled, invokeXRead, requireXConnection, assertXConnectionCurrent, xReadAccess, xReadTransport, sendGmailApprovalError, gmailProposalKey, missionConnectorActor, connectorGateway } = createIntegrationRuntime(app, { getEnv, serverPort, requireSensitiveRead, requireLocalMutation, requireDeploymentAuthentication, expensiveApiLimiter, legacySearchRuntime, getAppBaseUrl, readOAuthTokens, getValidGoogleToken, getValidXToken, ensureXAccountMetadata, assertGmailApiReady, rememberGmailApiCooldown, makeGmailApiError, resolveGmailAccountEmail, gmailRouteStatus, gmailScopeErrorMessage });", integration.split('  // BEGIN PRESERVED CONNECTOR AND RESEARCH INTEGRATION\n')[1].split('  // END PRESERVED CONNECTOR AND RESEARCH INTEGRATION')[0].trimEnd());
for (const [file, marker, seam] of [
  [
    "src/features/world-map/server/fixedProxy.ts",
    "FIXED MAP PROXY",
    "const proxyFixedUpstream = createFixedProxy({ safeExternalFetch, readLimitedText, readLimitedArrayBuffer });"
  ],
  [
    "src/server/bootstrap/adminSessionRoutes.ts",
    "ADMIN SESSION ROUTES",
    "  registerAdminSessionRoutes(app, { deploymentAuthPolicy, deploymentLoginPage, adminLoginLimiter });"
  ],
  [
    "src/features/ask-ai/server/providerStatusRoutes.ts",
    "PROVIDER STATUS ROUTES",
    "  registerProviderStatusRoutes(app, { getConfigStatus, activeAIProviderCooldown, aiProviderCooldowns, persistAIProviderCooldowns, requireLocalMutation });"
  ],
  [
    "src/server/bootstrap/errorBoundary.ts",
    "SERVER ERROR BOUNDARY",
    "  registerServerErrorBoundary(app);"
  ],
  [
    "src/server/bootstrap/serveApplication.ts",
    "APPLICATION SERVING AND LIFECYCLE",
    "  await serveApplication(app, { isDevelopment, serverPort, serverHost, secureBrowserPool, gmailMessagesCache, googleNewsResolvedUrlCache, publisherArticleResolvedUrlCache, trafficCameraRuntime, stockDeskRuntime, shutdownMissionControlRuntime, workflowRuntime, researchService, researchAutomations, connectorStore, worldViewUsageDb });"
  ],
  [
    "src/features/article-reader/server/browserRuntime.ts",
    "READER BROWSER OWNER",
    "const secureBrowserPool = createReaderBrowserPool(getEnv);"
  ],
  [
    "src/features/article-reader/server/htmlHelpers.ts",
    "READER HTML HELPERS",
    "  const { escapeArticleHtml, textFromHtml } = createReaderHtmlHelpers();"
  ],
  [
    "src/features/external-apps/server/gmail/attachmentRoutes.ts",
    "GMAIL ATTACHMENT AND APPROVAL RESPONSE",
    "  const { sendGmailApprovalError } = registerGmailAttachmentRoutes(app, { trustOperator, requireSensitiveRead, connectorGateway, assertLegacyGmailReadEnabled, gmailConnector, gmailRouteStatus, gmailScopeErrorMessage });"
  ]
]) {
  const source = reviewedSource(file);
  let body = source.split('  // BEGIN PRESERVED ' + marker + '\n')[1].split('  // END PRESERVED ' + marker)[0].trimEnd();
  if(marker==='APPLICATION SERVING AND LIFECYCLE')body=body.replace('evidenceWatches.dispose(); analyticsIntakeService.dispose();','').replace('analyticsIntakeService.dispose();','');
  if(marker==='APPLICATION SERVING AND LIFECYCLE'){
    // Reviewed lifecycle edits, each with its own tests: bounded article-record clean-up and place
    // upkeep started after listen (8aa4b269, 7d8810f8), a desktop-only start-time diagnostic
    // (010b5aa4), and Sentinel mission control retirement (139939f2). Reverse only these exact edits.
    for(const added of ["  let articleConsolidation: ReturnType<typeof scheduleArticleRecordConsolidation> | undefined;\n  let articlePlaces: ReturnType<typeof scheduleArticlePlaceMaintenance> | undefined;\n","    // Durations only, for the desktop's local diagnostics log: where a slow start went.\n    if (process.env.GODS_EYE_DESKTOP_TOKEN) {\n      const stages = Object.entries({ ...getIntelRuntimeStore().readOpenTimings(), uptimeMs: process.uptime() * 1000 }).map(([stage, ms]) => [stage, Math.round(ms)]);\n      console.error('[GodsEyeDiagnostic]' + JSON.stringify({ kind: 'backend-boot', ...Object.fromEntries(stages) }));\n    }\n    articleConsolidation = scheduleArticleRecordConsolidation(getIntelRuntimeStore());\n    articlePlaces = scheduleArticlePlaceMaintenance(getIntelRuntimeStore());\n","    articleConsolidation?.stop();\n    articlePlaces?.stop();\n"]){assert.equal(body.split(added).length,2,added);body=body.replace(added,'');}
    const shutdown='    workflowRuntime.shutdown();\n';assert.equal(body.split(shutdown).length,3,'both shutdown paths');
    body=body.replaceAll(shutdown,'    shutdownMissionControlRuntime();\n'+shutdown);
  }
  assert.equal(root.split(seam).length, 2, seam);
  root = root.replace(seam, body);
}
// Vite 6 injects its client even with hmr:false. Own its socket on the app
// listener and disable file watching instead; no standalone 24678 listener.
const watchOff = '        watch: disableHmr ? null : undefined,\n';
assert.equal(root.split(watchOff).length, 2); root = root.replace(watchOff, '')
  .replace('        hmr: { server: httpServer },', '        hmr: disableHmr ? false : { server: httpServer },');
// 4 Dec 2026 (Claude): with HMR disabled the single-port channel drops reloads and updates by the rule hmr:false used.
const reloadFilter = "    if (disableHmr) {\n      // hmr: false made Vite drop reloads and updates, but it also opened that second port. Keep one port and drop\n      // them here with the same rule (connected, ping, custom and error pass): otherwise the dependency optimizer's\n      // first-use reload reset test pages mid-spec (node-export lost its construct, 4 Dec 2026).\n      for (const environment of Object.values(vite.environments)) {\n        const hot = environment.hot as unknown as { send: (...args: unknown[]) => void };\n        const send = hot.send.bind(hot);\n        hot.send = (...args: unknown[]) => {\n          const type = typeof args[0] === 'string' ? 'custom' : (args[0] as { type?: string } | undefined)?.type;\n          if (type === 'connected' || type === 'ping' || type === 'custom' || type === 'error') send(...args);\n        };\n      }\n    }\n";
assert.equal(root.split(reloadFilter).length, 2, 'Only the reviewed HMR reload filter is reversed'); root = root.replace(reloadFilter, '');
for (const [file, marker, seam] of [
  ['src/features/stock-desk/server/openSecretsRoutes.ts', 'OPEN SECRETS ROUTES', '  registerOpenSecretsRoutes(app, { openSecrets, expensiveApiLimiter, requireSensitiveRead });'],
  ['src/features/world-map/server/lookupRoutes.ts', 'PUBLIC MAP LOOKUP ROUTES', '  registerPublicMapLookupRoutes(app, { expensiveApiLimiter, requireSensitiveRead, safeExternalFetch, readLimitedText });'],
]) { const source = reviewedSource(file); root = root.replace(seam, source.split('  // BEGIN PRESERVED ' + marker + '\n')[1].split('  // END PRESERVED ' + marker)[0].trimEnd()); }
const braveSource = reviewedSource('src/features/intel-search/server/braveUsageRuntime.ts');
root = root.replace('const { braveUsageStatus, reserveBraveRequest, normalizeInvestigationId, getBraveInvestigationUsage, reserveBraveInvestigationRequest } = createBraveUsageRuntime(getEnv);', braveSource.split('  // BEGIN PRESERVED BRAVE USAGE STATE\n')[1].split('  // END PRESERVED BRAVE USAGE STATE')[0].trimEnd());
const reviewedQuiverKey='  { key: "QUIVER_QUANT_API_KEY", aliases: [], group: "market", label: "Quiver Quantitative" },\n';
const liveConfigKeys=reviewedSource('src/features/settings/contracts/configKeys.ts');
assert.equal(liveConfigKeys.split(reviewedQuiverKey).length,2,'Only the reviewed Quiver credential definition is reversed; provider route tests exercise its use.');
// Reviewed 24 Nov 2026: the YouTube Data API key for Global Feed videos (video plan batch 3); its route tests exercise it.
const reviewedYoutubeKey='  { key: "YOUTUBE_API_KEY", aliases: [], group: "integrations", label: "YouTube Data API key (free; public video data)" },\n';
assert.equal(liveConfigKeys.split(reviewedYoutubeKey).length,2,'Only the reviewed YouTube credential definition is added.');
// Reviewed 24 Nov 2026: the operator's own Bluesky handle and app password, used only for post search;
// blueskyAccountSearch exercises them (never returned to the page; sign-in only when both are saved).
const reviewedBlueskyKeys='  { key: "BLUESKY_HANDLE", aliases: [], group: "integrations", label: "Bluesky handle (for post search)" },\n  { key: "BLUESKY_APP_PASSWORD", aliases: [], group: "integrations", label: "Bluesky app password (free; never your main password; also used when you publish a report to Bluesky)" },\n';
// Relabelled 4 Dec (f394c1fc): the same app password also publishes a Report Studio report to Bluesky; reportStudioPublish covers it.
assert.equal(liveConfigKeys.split(reviewedBlueskyKeys).length,2,'Only the reviewed Bluesky account definitions are added.');
// Reviewed 28 and 30 Nov 2026 (recorded 2 Dec, Claude): the Cloudflare Radar token for World Map internet outages
// (c4b1be28) and the Google Vision key for Lens picture search (568cd221); their route tests exercise them.
const reviewedRadarKey="  { key: \"CLOUDFLARE_RADAR_TOKEN\", aliases: [], group: \"traffic\", label: \"Cloudflare Radar API token (free; World Map internet outage reports)\" },\n";
const reviewedVisionKey="  { key: \"GOOGLE_VISION_API_KEY\", aliases: [], group: \"search\", label: \"Google Vision (Lens web search by picture)\" },\n";
assert.equal(liveConfigKeys.split(reviewedRadarKey).length,2,'Only the reviewed Cloudflare Radar definition is added.');
assert.equal(liveConfigKeys.split(reviewedVisionKey).length,2,'Only the reviewed Google Vision definition is added.');
// Reviewed 4 Dec 2026 (f394c1fc, recorded 6 Dec, Claude self-review): the operator's own website webhook for a published
// Report Studio report, sent only on Send; reportStudioPublish covers it.
const reviewedReportWebhookKey='  { key: "REPORT_WEBHOOK_URL", aliases: [], group: "integrations", label: "Report Studio website webhook (HTTPS; a published report is sent there only when you press Send)" },\n';
assert.equal(liveConfigKeys.split(reviewedReportWebhookKey).length,2,'Only the reviewed report webhook definition is added.');
const configKeysSource=liveConfigKeys.replace(reviewedQuiverKey,'').replace(reviewedYoutubeKey,'').replace(reviewedBlueskyKeys,'').replace(reviewedRadarKey,'').replace(reviewedVisionKey,'').replace(reviewedReportWebhookKey,'');
root = root.replace('// Configuration key definitions are owned by Settings.', configKeysSource.split('// BEGIN PRESERVED CONFIG KEYS\n')[1].split('// END PRESERVED CONFIG KEYS')[0].trimEnd());
const settingsStatusSource = reviewedSource('src/features/settings/server/statusRuntime.ts');
root = root.replace('const { getConfigStatus, writeLocalEnvValues, runtimeEnvPayload } = createSettingsStatusRuntime({ getEnv, braveUsageStatus, runtimeEnvironmentDirectory });', settingsStatusSource.split('  // BEGIN PRESERVED CONFIG STATUS\n')[1].split('  // END PRESERVED CONFIG STATUS')[0].trimEnd());
const readerNetworkSource = reviewedSource('src/features/article-reader/server/networkHelpers.ts');
root = root.replace('// Reader network helpers are owned by Article Reader.', readerNetworkSource.split('// BEGIN PRESERVED READER NETWORK HELPERS\n')[1].split('// END PRESERVED READER NETWORK HELPERS')[0].trimEnd());
const proxyInputSource = reviewedSource('src/features/world-map/server/proxyInput.ts');
for (const [seam, marker] of [['// CSV normalization is owned by World Map.', 'MAP CSV HELPERS'], ['// Fixed-proxy path validation is owned by World Map.', 'MAP PROXY PATH']]) root = root.replace(seam, proxyInputSource.split('// BEGIN PRESERVED ' + marker + '\n')[1].split('// END PRESERVED ' + marker)[0].trimEnd());
const providerSource = reviewedSource('src/features/ask-ai/server/providerStateRuntime.ts');
const providerType = providerSource.split('// BEGIN PRESERVED AI PROVIDER TYPE\n')[1].split('// END PRESERVED AI PROVIDER TYPE')[0];
const providerBody = providerSource.split('  // BEGIN PRESERVED AI PROVIDER STATE\n')[1].split('  // END PRESERVED AI PROVIDER STATE')[0].trimEnd();
root = root.replace('const aiProviderRuntime = createProviderStateRuntime({ getEnv, INTEL_SEARCH_TO_AI_PROVIDER, intelSearchProviderCooldowns });\nconst { activeAIProviderCooldown, bridgeIntelSearchCooldownToAI, aiProviderCooldowns, persistAIProviderCooldowns, clearAIProviderCooldown, sendAIProviderCooldown, sendAIProviderError, getOpenAICompatibleProvider, geminiPromptCacheKey, readGeminiPromptCache, writeGeminiPromptCache } = aiProviderRuntime;', providerType + providerBody);
// d644516e reviewed change (recorded 6 Dec, Claude self-review): No cut-off text. X post headlines and Gmail titles and
// summaries keep whole sentences instead of a cut string plus "..."; tests/noCutOffText and tests/completeLineClamp cover it.
// Reversed exactly here so the Oct 7 token proof still holds for everything else.
const oauthCutOffReversals: Array<[string, string]> = [
  ['  // The post\'s first whole sentences as its headline; a long single sentence is kept whole up to 600 characters.\n  if (!cleaned) return "New X post";\n  return cleaned.length <= 280 ? cleaned : sentencesWithin(cleaned, 280) || (cleaned.length <= 600 ? cleaned : "X post");',
   '  return cleaned.length > 96 ? `${cleaned.slice(0, 93)}...` : cleaned || "New X post";'],
  ['    // Whole subject; whole sentences of the body (no ellipsis).\n    title: subject,\n    summary: body.length <= 500 ? body : sentencesWithin(body, 500) || (body.length <= 1000 ? body : ""),',
   '    title: subject.substring(0, 80) + (subject.length > 80 ? "..." : ""),\n    summary: body.substring(0, 500) + (body.length > 500 ? "..." : ""),'],
  // 20 Dec (Claude): a Google request goes through gmailFetch, which also serves a mail account with an app password (hubMail).
  ['const profileResponse = await gmailFetch("https://gmail', 'const profileResponse = await fetch("https://gmail'],
];
const oauthRuntimeSource = oauthCutOffReversals.reduce((source, [now, before]) => {
  assert.equal(source.split(now).length, 2, 'Only the reviewed no-cut-off OAuth change is reversed.');
  return source.replace(now, before);
}, reviewedSource('src/features/external-apps/server/oauth/runtime.ts'));
const oauthPreserved = (marker: string) => oauthRuntimeSource.split('  // BEGIN PRESERVED ' + marker + '\n')[1].split('  // END PRESERVED ' + marker)[0].trimEnd();
root = root.replace('// OAuth constants and caches are owned by the feature runtime.', oauthPreserved('OAUTH CONSTANTS'))
  .replace('// OAuth implementation is owned by the feature runtime.', oauthPreserved('OAUTH RUNTIME'));
const deployment = reviewedSource('src/server/bootstrap/deploymentHttpRuntime.ts');
const deploymentBody = deployment.split('  // BEGIN PRESERVED DEPLOYMENT HTTP RUNTIME\n')[1].split('  // END PRESERVED DEPLOYMENT HTTP RUNTIME')[0].trimEnd();
root = root.replace('const { isLoopbackRequest, requireLocalMutation, requireSensitiveRead, expensiveApiLimiter, newsApiLimiter, readerApiLimiter, searchApiLimiter, aiApiLimiter, adminLoginLimiter, applyProductionHeaders, deploymentLoginPage, requireDeploymentAuthentication } = createDeploymentHttpRuntime(deploymentAuthPolicy, isDevelopment);', deploymentBody);
const cameras = reviewedSource('src/features/world-map/server/cameras/runtime.ts');
const preserved = (marker: string) => cameras.split('  // BEGIN PRESERVED ' + marker + '\n')[1].split('  // END PRESERVED ' + marker)[0].trimEnd();
const reviewedDriveStop='    driveBackup.stop();\n';
assert.equal(root.split(reviewedDriveStop).length,2,'Only the reviewed Drive backup stop is reversed');
// Reconstitute only the reviewed composition seams. Camera executable tokens
// remain covered by the original root fingerprint, not a freshly accepted hash.
root = root.replace('const trafficCameraRuntime = createTrafficCameraRuntime({ getEnv, readLimitedJson, readLimitedArrayBuffer });', preserved('TRAFFIC CAMERA PROVIDERS'))
  .replace('  trafficCameraRuntime.register(app, { expensiveApiLimiter, requireSensitiveRead });', preserved('TRAFFIC CAMERA ROUTES'))
  .replace('    trafficCameraRuntime.clearCaches();\n', '')
  // 11 Nov reviewed lifecycle line: server close stops the Drive backup scheduler and aborts its job
  // (driveBackup.test.ts covers stop/abort and the abandoned-snapshot sweep). Reverse only this line.
  .replace(reviewedDriveStop, '')
  .replace('[gmailMessagesCache, googleNewsResolvedUrlCache, publisherArticleResolvedUrlCache]', '[gmailMessagesCache, googleNewsResolvedUrlCache, publisherArticleResolvedUrlCache, publicTrafficCameraCache, rawTrafficCameraSourceCache]');
// Gate C (a21d851d, 6921a56e): research turns are retained only under a live saved original or
// operator-saved private evidence of the current connection; researchPrivateConnectorRetention
// and researchPrivateAttachmentRetention qualify it. Reverse this exact seam only.
const retainedResearch="    memoryRetention: new ResearchMemoryRetention(getIntelRuntimeStore(), { savedOriginal: sha256 => getIntelRuntimeStore().liveSavedOriginalSourceId(sha256), savedPrivateEvidence: read => {\n      // Only evidence the operator saved under the current account and connection generation.\n      const current = read.provider === 'gmail' ? gmailConnector.connection() : xReadConnector.resolveConnection('x');\n      if (!current || evidenceIdentityKey.length < 32) return null;\n      const identity = { connectorId: read.provider, accountId: current.accountId, connectionGeneration: String(current.generation), remoteId: read.remoteId };\n      const sourceId = connectorEvidenceSourceIdFor(evidenceIdentityKey, identity);\n      const source = sourceId ? getIntelRuntimeStore().getWorldMemorySourceById(sourceId) : null;\n      return source && connectorEvidenceIdentityMatches(evidenceIdentityKey, source, identity) ? source.id : null;\n    } }),\n";
assert.equal(root.split(retainedResearch).length,2,'Only the qualified source-to-Memory retention seam is reversed');
root=root.replace(retainedResearch,'');
// 0ee40e44 reviewed seam: bounded background Reader analysis shares the research service and
// is passed to the research routes. backgroundReaderAnalysis covers its budget, off switch,
// cache and cancellation. Reverse only these exact lines.
const readerAnalysisWiring="  const readerAnalysis = new BackgroundReaderAnalysis({ service: researchService, memory: getIntelRuntimeStore(), cache: new ReaderAnalysisStore(), publisherText: (source, signal) => backgroundPublisherText(serverPort, source, signal) });\n  researchService.registerBackgroundSourceWork(readerAnalysis);\n  readerAnalysis.start();\n";
assert.equal(root.split(readerAnalysisWiring).length,2,'Only the reviewed background Reader analysis seam is reversed');
root=root.replace(readerAnalysisWiring,'');
const readerAnalysisRoute='registerResearchRoutes(app, { service: researchService, readerAnalysis, plugins:';
assert.equal(root.split(readerAnalysisRoute).length,2);root=root.replace(readerAnalysisRoute,'registerResearchRoutes(app, { service: researchService, plugins:');
// b2c7994f and fe3a999e reviewed seam (Claude, 23-24 Nov), replaced by dc96912c (26 Nov) and extended by the storage
// merge 92c248c7 (27 Nov): after an install, the first Memory WAL checkpoint runs at the first quiet moment in the archive
// worker (startupCheckpoint.ts; memoryCheckpointWarmup and startupCheckpoint tests), then bounded storage maintenance at
// quiet moments (quietMaintenance.ts; memoryVectorCompactionAuto, memoryPayloadCodec, memoryStorageRetention,
// memoryColdTier). Both stop on close. Reverse only these exact lines.
// 30 Nov-1 Dec reviewed additions (recorded 2 Dec, Claude), each with its own tests: later WAL checkpoints in the
// archive worker (walCheckpointLane; 8ff3f33b), maintenance only on normal background energy (backgroundEnergy; 69f1b459),
// vector-table upgrade and earlier-record fill in the same quiet run (vectorTableUpgrade, fillEarlierRecords; a169887b,
// 34cd7933), and read warm-up plus idle memory release (readWarmup, idleMemory; 28a3ff31, c48876e2). Reverse only these.
// 2 Dec reviewed addition (Claude), with its own test (operatorPresence): while the desktop shell reports nobody at the
// computer, an open view's polling no longer holds off quiet-time work, and every idle memory trim is logged. Reverse only these.
// 3 Dec (Claude, workflowSchedulerSleep and awayPausesPolling tests): the presence declaration moved above this region so
// the loop-stall check can slow down while away; only its use stays here.
for (const [after, before] of [
  ["  const quietSince = () => presence.quietSince(lastRequestAt);\n", ""],
  ["    // Every trim is logged (at most one in ten minutes): what is still held after it shows what the backend keeps.\n    onTrim: ({ ms, freedMB, heldMB }) => { if (process.env.GODS_EYE_DESKTOP_TOKEN) console.error('[GodsEyeDiagnostic]' + JSON.stringify({ kind: 'idle-memory', ms, freedMB, heldMB, rssMB: Math.round(process.memoryUsage.rss() / 2 ** 20), reason: presence.isAway() ? 'away' : 'quiet' })); },\n", "    onTrim: ({ ms, freedMB }) => { if (process.env.GODS_EYE_DESKTOP_TOKEN && (ms > 500 || freedMB >= 50)) console.error('[GodsEyeDiagnostic]' + JSON.stringify({ kind: 'idle-memory', ms, freedMB })); },\n"],
  ["  const stopPresence = followShellPresence(presence, process as NodeJS.EventEmitter, () => setImmediate(idleMemory.poll));\n", ""],
  ["    stopPresence();\n", ""],
] as const) { assert.equal(root.split(after).length, 2, 'reviewed presence edit: ' + after.slice(0, 60)); root = root.replace(after, before); }
assert.equal(root.split('lastActivityAt: quietSince,').length, 5, 'the four quiet-time schedulers read presence');
root = root.replaceAll('lastActivityAt: quietSince,', 'lastActivityAt: () => lastRequestAt,');
// 7d70b2fd + 498839cd reviewed edits (17 Dec 2026, Claude self-review; recorded 18 Dec after this check failed), with their
// own tests (walCheckpointLane, desktopDiagnostics): later checkpoints also wait for a moment without view activity, and a
// slow checkpoint's diagnostic line says which step took the time. Reverse only these.
for (const [after, before] of [
  ["      // Which step took the time (17 Dec 2026): a restart holds the write lock, so the app thread's commits wait for it.\n      onSettled: ({ frames, restart, ranMs, result, error }) => {\n        if (!process.env.GODS_EYE_DESKTOP_TOKEN || !(error || ranMs > 2_000)) return;\n        const ran = (result || {}) as { checkpointMs?: number; restartMs?: number; restarted?: boolean; log?: number; checkpointed?: number; busy?: number };\n        console.error('[GodsEyeDiagnostic]' + JSON.stringify({ kind: 'wal-checkpoint', frames, restart, ms: ranMs, ...(error ? { failed: true } : {\n          checkpointMs: ran.checkpointMs, restartMs: ran.restartMs, restarted: ran.restarted, log: ran.log, checkpointed: ran.checkpointed, busy: ran.busy }) }));\n      },\n", "      onSettled: ({ frames, ranMs, error }) => { if (process.env.GODS_EYE_DESKTOP_TOKEN && (error || ranMs > 2_000)) console.error('[GodsEyeDiagnostic]' + JSON.stringify({ kind: 'wal-checkpoint', frames, ms: ranMs, ...(error ? { failed: true } : {}) })); },\n"],
  ["      viewActivityAt: lastForegroundActivityAt,\n", ""],
] as const) { assert.equal(root.split(after).length, 2, 'reviewed checkpoint edit: ' + after.slice(0, 60)); root = root.replace(after, before); }
// bd48cad36 reviewed edit (20 Dec 2026, Claude self-review; tests: operatorPresence, feedIndexReader): the idle trim keeps
// the read caches while the person is at the computer, so the next click does not read a cold disk. Reverse only this.
{
  const keep = "    // The caches serve the next click: they go when the person has left, or has not used the app for a quarter of an hour.\n    mayRelease: quietForMs => presence.isAway() || quietForMs >= 15 * 60_000,\n";
  assert.equal(root.split(keep).length, 2, 'reviewed idle cache rule'); root = root.replace(keep, '');
}
for (const [line, label] of [
  ["  let startupCheckpoint: ReturnType<typeof scheduleStartupCheckpoint> | undefined;\n  let walCheckpoints: ReturnType<typeof scheduleWalCheckpoints> | undefined;\n  let storageMaintenance: ReturnType<typeof scheduleQuietMaintenance> | undefined;\n  let lastRequestAt = Date.now();\n  server.on('request', () => { lastRequestAt = Date.now(); });\n", 'quiet-moment state'],
  ["    // The first checkpoint after an install copies the blocks the APFS-clone backup shares with this database (22 ms to\n    // 126 s, measured on installs). It runs once in the archive worker, after the first quiet moment (bounded by time and\n    // WAL growth), and request commits do not take it on the main thread meanwhile. See startupCheckpoint.ts.\n    const memoryStore = getIntelRuntimeStore();\n    startupCheckpoint = scheduleStartupCheckpoint({\n      connection: memoryStore,\n      lastActivityAt: () => lastRequestAt,\n      run: (signal) => runArchiveWorker('checkpoint', { databasePath: memoryStore.path }, signal, { timeoutMs: 180_000 }),\n      // A failed checkpoint changes nothing (commits checkpoint as before); it is logged so an install does not wait for it.\n      onSettled: ({ reason, waitedMs, ranMs, result, error }) => { if (process.env.GODS_EYE_DESKTOP_TOKEN) console.error('[GodsEyeDiagnostic]' + JSON.stringify({ kind: 'wal-checkpoint', ms: ranMs, waitedMs, reason, ...(error ? { failed: true } : result as object) })); },\n    });\n    // Every later checkpoint too runs in the worker, once enough has gathered (walCheckpointLane.ts).\n    walCheckpoints = scheduleWalCheckpoints({\n      connection: memoryStore,\n      after: startupCheckpoint.settled,\n      lastActivityAt: () => lastRequestAt,\n      run: (signal, { restart }) => runArchiveWorker('checkpoint', { databasePath: memoryStore.path, restart }, signal, { timeoutMs: 180_000 }),\n      onSettled: ({ frames, ranMs, error }) => { if (process.env.GODS_EYE_DESKTOP_TOKEN && (error || ranMs > 2_000)) console.error('[GodsEyeDiagnostic]' + JSON.stringify({ kind: 'wal-checkpoint', frames, ms: ranMs, ...(error ? { failed: true } : {}) })); },\n    });\n    // Storage maintenance at quiet moments after the start-up checkpoint, on the app's own connections (the app is\n    // single-writer): vector-table compaction (vectorChunkCompaction.ts), then the codec migration of older promotion\n    // receipts and, only when the owner turned each on, projection-event retention and one Google Drive cold-tier\n    // segment (storage/storageMaintenance.ts, coldTier/coldTier.ts).\n    // Short transactions with pauses, bounded per run, rechecked hourly. GODS_EYE_STORAGE_MAINTENANCE=off turns it off.\n    if (process.env.GODS_EYE_STORAGE_MAINTENANCE !== 'off') storageMaintenance = scheduleQuietMaintenance({\n      after: startupCheckpoint.settled,\n      allowed: () => backgroundEnergy() === 'normal',\n      lastActivityAt: () => lastRequestAt,\n      run: async (signal) => {\n        const upgrade = await upgradeVectorTables(getWorkspaceDb(), { signal });\n        const vectors = { ...await compactVectorSpaces(getWorkspaceDb(), { signal }), ...(upgrade.moved || !upgrade.complete ? { upgrade } : {}) };\n        let storage: Awaited<ReturnType<typeof memoryStore.runStorageMaintenance>> | undefined, storageError: unknown;\n        // Converting per-source graphs writes ~240 KB of WAL per source: during the run request commits skip their\n        // automatic checkpoint and the archive worker checkpoints off the main thread every few hundred sources, as at\n        // start-up (storage/sourceGraphs.ts). Commit checkpoints come back when the run ends, whatever happened.\n        memoryStore.setAutomaticCheckpoint(false);\n        try { storage = signal.aborted ? undefined : await memoryStore.runStorageMaintenance({ signal, coldTier: () => memoryColdTierContext(memoryStore),\n          checkpoint: () => runArchiveWorker('checkpoint', { databasePath: memoryStore.path, truncate: true }, signal, { timeoutMs: 180_000 }) }); }\n        catch (error) { storageError = error; }\n        finally { memoryStore.setAutomaticCheckpoint(true); }\n        // Earlier records get their links and text (fillEarlierRecords), ten at a time with a pause; a person who comes back stops it.\n        try { for (let batch = 0; batch < 200 && !signal.aborted; batch++) { if (memoryStore.fillEarlierRecords(10).complete) break; await new Promise((resolve) => setTimeout(resolve, 120)); } }\n        catch (error) { storageError ??= error; }\n        return { vectors, storage, storageError };\n      },\n      moreWork: ({ vectors, storage }) => vectors.upgrade?.complete === false || vectors.spaces.some((space) => space.action === 'compacted' && space.complete === false)\n        || Boolean(storage && (!storage.indexes.complete || !storage.staging.complete || storage.sourceGraphs === 'skipped' || !storage.sourceGraphs.complete || storage.receipts === 'skipped' || !storage.receipts.complete || storage.sourceCopies === 'skipped' || !storage.sourceCopies.complete || storage.coldJson === 'skipped' || !storage.coldJson.complete || (storage.projectionEvents !== 'off' && !storage.projectionEvents.complete))),\n      onSettled: (outcome) => {\n        if (!process.env.GODS_EYE_DESKTOP_TOKEN) return;\n        const vectorLine = vectorCompactionDiagnostic({ ...outcome, result: outcome.result?.vectors });\n        const storageLine = outcome.result ? storageMaintenanceDiagnostic(outcome.result.storage, outcome.result.storageError) : null;\n        for (const line of [vectorLine, storageLine]) if (line) console.error('[GodsEyeDiagnostic]' + JSON.stringify(line));\n      },\n    });\n", 'start-up checkpoint, later checkpoints and storage maintenance'],
  ["  // The screens opened lately are read once ahead: after start-up, and when the operator comes back (readWarmup.ts).\n  const warmReadsTimer = process.env.GODS_EYE_DESKTOP_TOKEN ? setTimeout(warmWorldMemoryReads, 2_500) : undefined;\n  warmReadsTimer?.unref?.();\n  (process as NodeJS.EventEmitter).on('gods-eye-returned', warmWorldMemoryReads);\n  const idleMemory = scheduleIdleMemory({\n    lastActivityAt: () => lastRequestAt,\n    release: [() => { getWorkspaceDb().pragma('shrink_memory'); }, trimWorldMemoryReads, releaseNewsCache],\n    onTrim: ({ ms, freedMB }) => { if (process.env.GODS_EYE_DESKTOP_TOKEN && (ms > 500 || freedMB >= 50)) console.error('[GodsEyeDiagnostic]' + JSON.stringify({ kind: 'idle-memory', ms, freedMB })); },\n  });\n", 'read warm-up and idle memory release'],
  ["    idleMemory.stop();\n", 'idle memory stop on close'],
  ["    startupCheckpoint?.stop();\n    walCheckpoints?.stop();\n    storageMaintenance?.stop();\n", 'stop on close'],
] as const) {
  assert.equal(root.split(line).length, 2, 'Only the reviewed Memory checkpoint warm-up is reversed: ' + label);
  root = root.replace(line, '');
}
// 25-30 Nov reviewed World Map edits (recorded 2 Dec, Claude), each with its own tests: NASA EONET served as JSON
// (f758dd7b; mapLayerPayloads, serverFeatureRoutesHttp), and camera look-back pictures, the Transport for London picture
// bucket narrowed to its own path, and the publisher's picture date (7078e29b; cameraCard and camera runtime tests).
// Reverse only these exact edits; every other token still matches the verified root.
for (const [after, before] of [
  ["/** `json`: the upstream is a JSON API whatever content type it sends (NASA EONET labels its JSON application/rss+xml since\n * Nov 2026, and the map rejected it as non-JSON): the body must parse as JSON and is served as application/json. */\n", ""],
  ["headers?: Record<string,string>; json?: boolean } = {})", "headers?: Record<string,string> } = {})"],
  ["    if (options.json) {\n      try { JSON.parse(text); } catch { return res.status(502).json({ error: `${label} returned a response that is not JSON.` }); }\n      res.setHeader(\"Content-Type\", \"application/json; charset=utf-8\");\n    }\n", ""],
  ["  /** Earlier pictures the provider still publishes, newest first, with roughly how long ago each was taken. */\n  history?: Array<{ url: string; minutesAgo: number }>;\n", ""],
  ["  \"cwwp2.dot.ca.gov\",\n]);", "  \"cwwp2.dot.ca.gov\",\n  \"s3-eu-west-1.amazonaws.com\",\n]);"],
  ["    const host = parsed.hostname.toLowerCase();\n    return parsed.protocol === \"https:\" && (PUBLIC_TRAFFIC_CAMERA_MEDIA_HOSTS.has(host)\n      // Transport for London keeps its JamCam pictures in this one bucket.\n      || (host === \"s3-eu-west-1.amazonaws.com\" && parsed.pathname.startsWith(\"/jamcams.tfl.gov.uk/\")));\n", "    return parsed.protocol === \"https:\" && PUBLIC_TRAFFIC_CAMERA_MEDIA_HOSTS.has(parsed.hostname.toLowerCase());\n"],
  ["    ...(camera.history ? { history: camera.history.map((item) => ({ ...item, url: publicTrafficCameraMediaProxyUrl(item.url) || item.url })) } : {}),\n", ""],
  ["      // Caltrans keeps twelve earlier pictures of each camera (referenceImage1UpdateAgoURL ... 12UpdatesAgoURL).\n      const every = numberFrom(imageData.static?.referenceImageUpdateFrequency) || 60;\n      const history = Array.from({ length: 12 }, (_, index) => {\n        const url = firstString(imageData.static?.[`referenceImage${index + 1}Update${index ? \"s\" : \"\"}AgoURL`]);\n        return url ? { url, minutesAgo: (index + 1) * every } : null;\n      }).filter((item): item is { url: string; minutesAgo: number } => Boolean(item));\n", ""],
  ["        ...(history.length ? { history } : {}),\n", ""],
  ["      // When the publisher last changed the picture, where it says so; the card dates its recorded frames with it.\n      const modified = Date.parse(response.headers.get(\"last-modified\") || \"\");\n      if (Number.isFinite(modified) && modified > Date.UTC(2020, 0, 1)) res.setHeader(\"Last-Modified\", new Date(modified).toUTCString());\n", ""],
] as const) { assert.equal(root.split(after).length, 2, 'reviewed World Map edit: ' + after.slice(0, 60)); root = root.replace(after, before); }
const ast=ts.createSourceFile('root.ts',root,ts.ScriptTarget.ES2022,true),tokens:Array<[ts.SyntaxKind,string]>=[];
const cuts=new Set(['registerOAuthStatusRoutes','registerGmailLegacyRoutes','registerXLegacyRoutes','registerConfigRoutes','registerLegacySearchRoutes','registerReaderMediaRoutes','registerScrapeRoute','registerDocumentRoutes','legacySearchRuntime.bindNativeXRead']);
const readerResolverCuts=new Set(['readLocalEnvFile','writeLocalEnvValues','isGoogleNewsArticleUrl','getGoogleNewsArticleId','normalizePublisherSearchTitle','hostWithoutWww','inferPublisherSourceUrl','isSearchOrAggregatorHost','candidateMatchesPublisher','readerSearchTokens','scorePublisherSearchResult','resolveGoogleNewsViaPublisherSearch','resolveGoogleNewsArticleUrl','resolveReaderFetchUrl']);
function walk(node:ts.Node){
 if(ts.isImportDeclaration(node))return;
 if(ts.isVariableStatement(node)&&node.declarationList.declarations.some(declaration=>declaration.name.getText(ast)==='oauthRuntime'||declaration.initializer?.getText(ast)==='oauthRuntime'))return;
 if(ts.isVariableStatement(node)&&node.declarationList.declarations.some(declaration=>declaration.name.getText(ast)==='quoteEnvValue'||declaration.initializer&&ts.isCallExpression(declaration.initializer)&&declaration.initializer.expression.getText(ast)==='createEnvironmentFileStore'))return;
 if(ts.isFunctionDeclaration(node)&&node.name&&readerResolverCuts.has(node.name.text))return;
 if(ts.isTypeAliasDeclaration(node)&&['ReaderResolveHints','ReaderResolvedUrl'].includes(node.name.text))return;
 if(ts.isVariableStatement(node)&&node.declarationList.declarations.some(declaration=>declaration.initializer&&ts.isCallExpression(declaration.initializer)&&declaration.initializer.expression.getText(ast)==='createGoogleNewsResolver'))return;
 if(ts.isVariableStatement(node)&&node.declarationList.declarations.some(declaration=>declaration.name.getText(ast)==='legacySearchRuntime'||declaration.initializer?.getText(ast)==='legacySearchRuntime'))return;
 if(ts.isExpressionStatement(node)&&ts.isCallExpression(node.expression)&&cuts.has(node.expression.expression.getText(ast)))return;
 const children=node.getChildren(ast);
 if(children.length)children.forEach(walk);
 else if(node.kind!==ts.SyntaxKind.EndOfFileToken)tokens.push([node.kind,node.getText(ast)]);
}
walk(ast);
// One reviewed Oct 8 behavior change, independently covered by Maps policy
// and compiled Electron execution tests. Keep the original root fingerprint
// for every other token instead of blindly rebaselining the whole server.
const approvedMapsCsp = JSON.stringify("script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://maps.googleapis.com https://maps.gstatic.com");
const originalMapsCsp = JSON.stringify("script-src 'self' 'unsafe-inline' https://maps.googleapis.com https://maps.gstatic.com");
assert.equal(tokens.filter(([, text]) => text === approvedMapsCsp).length, 1);
for (const token of tokens) if (token[1] === approvedMapsCsp) token[1] = originalMapsCsp;
// One reviewed Dec 12 packaging change: the Reader's browser comes from the browser library's core package (the
// same chromium launcher, without the wrapper and its viewer pages). browserAccountKeychain and the Reader routes cover it.
const approvedReaderBrowser = JSON.stringify('playwright-core'), originalReaderBrowser = JSON.stringify('playwright');
assert.equal(tokens.filter(([, text]) => text === approvedReaderBrowser).length, 1);
assert.equal(tokens.filter(([, text]) => text === originalReaderBrowser).length, 0);
for (const token of tokens) if (token[1] === approvedReaderBrowser) token[1] = originalReaderBrowser;
assert.equal(crypto.createHash('sha256').update(JSON.stringify(tokens)).digest('hex'),"56484e0aaa190fcf238c4a9ec051cb49d639290bf8fe6c5aa062b0ddc91463f5",
 'Non-extracted server tokens match the verified Oct 7 root, excluding only the separately tested reader resolver and composition/import seams');
console.log('Residual server/auth/state/bootstrap implementation preserves the verified pre-resolver token fingerprint.');
