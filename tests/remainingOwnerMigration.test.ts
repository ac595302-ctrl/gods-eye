import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {REMAINING_OWNER_ENTRIES,SERVICE_OWNER_ENTRIES,RETIRED_SOURCE_ARCHIVES,remainingOwnerPath,restoreRemainingOwnerLiterals,restoreServiceOwnerLiterals,readRemainingOwnerSource} from './remainingOwnerMigration';
import {restoreReviewedGitSource} from './reviewedHistoricalSource';
import {reviewedOwnerHistory} from './remainingOwnerHistory';
import {requireGitHistory} from './gitHistory';
requireGitHistory('remainingOwnerMigration', ["f53880e7", "a5ac5a3b"]);
const moved=REMAINING_OWNER_ENTRIES.filter(entry=>entry.from!==entry.to);
// The packet delivery and scoped Memory SQL regressions qualify these exact
// active revisions. The older literal replay and frozen hashes still run.
const approvedRevisions:Record<string,[string,string]>={
  'src/features/global-feed/runtime/canonical-news/canonicalArticleTopics.ts':['ea923ccb1','a23fb869'],
  'src/platform/navigation/routePreloader.ts':['eddb0e9b3','5e3d66bc'],
  'src/platform/browser/server/browserAccountBroker.ts':['eddb0e9b3','5e3d66bc'],
  'src/features/external-apps/server/oauth/oauthTokenStore.ts':['eddb0e9b3','7a7e971b'],
  'src/features/article-reader/runtime/readerKnowledgePacket.ts':['0dc3c42c','b2c1b660'],
  'src/platform/notifications/notificationActions.ts':['eddb0e9b3','5e3d66bc'],
  'src/features/global-feed/runtime/sources-review/provisionalNewsKnowledge.ts':['d644516e','5e3d66bc'],
  'src/features/external-apps/runtime/flashWireService.ts':['92faf43c4','1fcafc68'],
  'src/features/global-feed/runtime/for-you/completeLineClamp.ts':['eddb0e9b3','553426ab'],
  'src/features/recycle-bin/runtime/geminiRecycleBinService.ts':['72dbda6b','7d266808'],
  'src/platform/workflows/server/workflowScheduler.ts':['2c589db4','5e3d66bc'],
  // Retired 22 Dec 2026: its last text gave the old schedules to the one runner (133014e0d, qualified by flowOldSchedules).
  'src/platform/workflows/server/workflowRuntimeRoutes.ts':['a50ab188d','5b227066c'],
  'src/features/automation/runtime/automationEngine.ts':['6c80239e8','bfb5eb87'],
  'src/platform/workflows/server/workflowRuntimeStore.ts':['544c992d7','7925f39c'],
  'src/features/article-reader/runtime/readerIntelService.ts':['eddb0e9b3','7925f39c'],
  'src/features/intel-search/runtime/execution/intelSearchBridge.ts':['66d883ff','7925f39c'],
  'src/features/global-feed/runtime/for-you/forYouFeed.ts':['4752a15a','7925f39c'],
  'src/features/global-feed/server/canonical/canonicalNewsBridge.ts':['eddb0e9b3','690775a2'],
  'src/features/ask-ai/server/research/neuralSources.ts':['e374ad2d3','8f350d57'],
  'src/features/intel-search/ui/intelHandoff.ts':['914f15463','8f350d57'],
  'src/features/report-studio/ui/ReportSession.tsx':['e374ad2d3','8f350d57'],
  'src/platform/memory/server/intelRuntimeStore.ts':['a188ebc74','028e3a00'],
  'src/features/stock-desk/ui/components/AssetView.tsx':['c266a823c','028e3a00'],
  'src/platform/data-plane/server/dataPacketStore.ts':['eddb0e9b3','cb4019c9'],
  'src/platform/memory/server/worldMemoryReadPolicySql.ts':['c266a823c','4827b0d5'],
  'src/features/unified-memory/runtime/worldMemoryWritePolicy.ts':['f57bb57e0','78ce43b0'],
  'src/platform/memory/server/worldMemoryRead.worker.ts':['c266a823c','99168c05'],
  'src/platform/memory/server/worldMemoryReadService.ts':['c266a823c','160a71e2'],
  'src/features/world-map/runtime/geographic-data/eonet.ts':['9252c34d','7925f39c'],
  'src/features/unified-memory/runtime/worldMemoryEngine.ts':['eddb0e9b3','ca4d08d0'],
  'src/features/global-feed/runtime/canonical-news/canonicalNewsProjectionBlueprint.ts':['4fd0072d','c3a64878'],
  'src/features/global-feed/runtime/sources-review/newsPublisher.ts':['eddb0e9b3','9917fb1a'],
  'src/features/world-map/runtime/geographic-data/newsGeoExtraction.ts':['b2f26fa79','c37db08b'],
  'src/features/global-feed/runtime/sports/sportsApi.ts':['eddb0e9b3','7925f39c'],
  // HTTP status on camera failures only. See trafficCameraClientStatus and worldMapCameraSnapshot.
  'src/features/world-map/runtime/geographic-data/publicTrafficCameraApi.ts':['42836d6bd','143a23c5'],
  'src/features/settings/runtime/environment/runtimeEnv.ts':['0e3aeddb','7925f39c'],
  'src/application/adapters/packets/intelligencePackets.ts':['568cd221','5e3d66bc'],
  // The former workflow runtime is gone (22 Dec 2026): its runs and artifacts have no route any more; flowOldSchedules.
  'src/platform/workspace/server/workspaceRoutes.ts':['e374ad2d3','96e248325'],
  'src/features/unified-memory/runtime/worldMemoryClient.ts':['c266a823c','96e248325'],
  'src/features/unified-memory/runtime/worldMemoryConfidence.ts':['eddb0e9b3','96e248325'],
  'src/platform/ai/runtime/serverAIClient.ts':['eddb0e9b3','96e248325'],
  'src/features/intel-search/runtime/execution/intelPendingContext.ts':['914f15463','96e248325'],
  'src/features/notepad/runtime/notepadPackets.ts':['914f15463','96e248325'],
  'src/platform/workspace/server/workspaceStore.ts':['eddb0e9b3','f97dea88'],
  'src/features/intel-search/server/runtime/intelRuntimeRoutes.ts':['c266a823c','72d971a2'],
  'src/features/unified-memory/runtime/worldMemoryIngestBridge.ts':['c266a823c','d855e719'],
  'src/application/clients/intelRuntimeClient.ts':['c266a823c','d0a5c9c8'],
  'src/features/global-feed/runtime/canonical-news/canonicalNewsIdentity.ts':['e9ed19ee','0e64a3fa'],
  'src/platform/memory/server/intelRuntimeMigrations.ts':['c266a823c','0e64a3fa'],
  'src/platform/memory/server/worldMemoryGraphV2.ts':['c266a823c','f9b91216'],
  // Storage retention (27 Nov 2026): the sequence check accepts a compacted prefix; qualified by memoryStorageRetention.
  'src/platform/memory/server/unifiedIntelligenceReleaseAudit.ts':['54aedbce','5e3d66bc'],
  'src/features/unified-memory/runtime/unifiedMemoryEngine.ts':['48c0712e','33b364ec'],
  // Global Feed refresh and Social fixes (26 Nov 2026), qualified by their own regressions.
  'src/features/global-feed/server/ingestion/network/feedExternalFetch.ts':['27f473fb','6fcb807b'],
  'src/features/global-feed/server/ingestion/unifiedNewsService.ts':['eddb0e9b3','6fcb807b'],
  'src/features/global-feed/ui/index.tsx':['c266a823c','6fcb807b'],
  'src/features/global-feed/runtime/sources-review/newsCoverageLens.ts':['eddb0e9b3','9d978cd9'],
  // Attributed publisher ratings (17 Dec 2026), qualified by newsSourceCatalog and publisherAssessmentEvidence.
  'src/features/global-feed/runtime/sources-review/newsSourceCatalog.ts':['eddb0e9b3','774353c1b'],
  'src/platform/cache/server/boundedJsonTtlCache.ts':['27f473fb','6fcb807b'],
  'tests/boundedJsonTtlCache.test.ts':['27f473fb','6fcb807b'],
  // Memory hierarchy (27 Nov 2026), qualified by tests/memoryHierarchy*.test.ts. The base is the last commit whose
  // text the post-edit ledger records.
  'src/features/unified-memory/runtime/worldMemoryRelationOntology.ts':['f53880e7','a5ac5a3b'],
};
const outstandingReviews = new Set(Object.keys(reviewedOwnerHistory));
function readReviewedSource(file:string){
  // Validate HEAD, index and working bytes before reversing any literal or
  // implementation edit. The original revision pairs remain authoritative.
  const source = restoreReviewedGitSource(file, readRemainingOwnerSource(file), reviewedOwnerHistory[file]);
  outstandingReviews.delete(file);
  const revisions = approvedRevisions[file];
  if(!revisions)return source;
  const read=(revision:string)=>execFileSync('git',['show',revision+':'+file],{encoding:'utf8'});
  assert.equal(source,read(revisions[0]),'Implementation changed outside its reviewed Git version: '+file);
  return read(revisions[1]);
}
const implementationEdits=JSON.parse(fs.readFileSync('tests/ledgers/remaining-owner-post-edits.json','utf8')) as Record<string,[string,string]>;
function restoreImplementation(file:string,source:string){
  const pair=implementationEdits[file];if(!pair)return source;
  assert.equal(source,pair[0],'Implementation changed outside its independently tested exact record: '+file);
  return pair[1];
}
assert.equal(moved.length,77);
for(const entry of moved){
  assert.equal(fs.existsSync(entry.from),false,'Old owner must not remain as a shadow wrapper: '+entry.from);
  const source=readReviewedSource(entry.to);
  // Missing old imports are allowed only with an exact full-source pair;
  // restoreImplementation rejects any byte outside that reviewed record.
  const restored=restoreImplementation(entry.to,restoreRemainingOwnerLiterals(entry.to,source,Boolean(implementationEdits[entry.to])));
  if(implementationEdits[entry.to])assert.throws(()=>restoreImplementation(entry.to,restoreRemainingOwnerLiterals(entry.to,source+'\n',true)),/Implementation changed outside/,'A missing relocated import never permits unrecorded source drift');
  assert.equal(crypto.createHash('sha256').update(restored).digest('hex'),entry.sha256,'All executable bytes survive undoing only recorded paths: '+entry.to);
}
const services=SERVICE_OWNER_ENTRIES.filter(entry=>entry.from!==entry.to);assert.equal(services.length,156);
for(const entry of services){assert.equal(fs.existsSync(entry.from),false);const source=readReviewedSource(entry.to);assert.equal(crypto.createHash('sha256').update(restoreImplementation(entry.to,restoreServiceOwnerLiterals(entry.from,source,Boolean(implementationEdits[entry.to])))).digest('hex'),entry.sha256,entry.to);}
assert.deepEqual([...outstandingReviews], [], 'Every history review must belong to a moved module');
console.log('77 server modules and 156 services have explicit feature/platform/application owners; all pre-move bytes reverse exactly, no shadow copies.');

for(const entry of RETIRED_SOURCE_ARCHIVES){
 assert.equal(fs.existsSync(entry.source),false,'Retired source must not remain in runtime');
 assert.equal(crypto.createHash('sha256').update(readRemainingOwnerSource(entry.source)).digest('hex'),entry.sha256,'Retired implementation is an exact byte archive (Git proof)');
}

const retiredGit=JSON.parse(fs.readFileSync('tests/ledgers/retired-flow-git-proofs.json','utf8'));
for(const entry of retiredGit){assert.equal(fs.existsSync(entry.source),false);assert.equal(crypto.createHash('sha256').update(readRemainingOwnerSource(entry.source)).digest('hex'),entry.sha256,'Retired flow proof remains recoverable in Git without retaining runtime code');}
