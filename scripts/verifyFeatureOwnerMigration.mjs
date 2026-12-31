import { openOwnerReviews } from './featureOwnerReviews.mjs';
import fs from 'node:fs';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
import { FEATURE_OWNER_MOVES, restoreMovedFeatureLiterals } from '../tests/featureOwnerMigration.ts';
import {remainingOwnerPath,restoreRemainingOwnerLiterals,readRemainingOwnerSource} from '../tests/remainingOwnerMigration.ts';
const approvedChanges = JSON.parse(fs.readFileSync('tests/ledgers/feature-owner-post-edits.json','utf8'));
// These changes already have independent World Map and Reader regression
// coverage. Use the immutable Git versions rather than duplicate whole files.
// Replaced by a new screen and deleted (20 Dec 2026). The file must stay gone; its version at the second
// commit of its pair below is still checked against the move.
const retiredOwners = new Set([
  'src/features/tactical-tools/ui/creators/AutomationCreator.tsx', // one Workflows tab: src/features/automation (22 Dec 2026)
  'src/features/tactical-tools/ui/creators/TacticalSceneCreator.tsx', // the same
  'src/features/stock-desk/ui/components/AISummary.tsx', // the news brief of an asset: NewsBrief.tsx
  'src/features/stock-desk/ui/components/NewsFeed.tsx', // the news brief of an asset: NewsBrief.tsx
  'src/features/external-apps/ui/connections.css', // Connections page: hub/
  'src/features/stock-desk/ui/components/ui/badge.tsx', // only the old news feed used it
  'src/features/stock-desk/ui/components/SettingsModal.tsx', // a window with one button: the model is chosen in Settings (22 Dec 2026)
]);
const reviewedCommits = {
  'src/features/ask-ai/server/research/automationStore.ts': ['4637c9462', '9b2708f2'],
  'src/features/neural-map/ui/neuralResearch.css': ['eddb0e9b3', '94c7e34e'],
  'src/features/external-apps/ui/useWorkspacePane.ts': ['abbb83c3', '2534ad09'],
  'src/features/external-apps/ui/WorkspaceHeaderControls.tsx': ['abbb83c3', '2534ad09'],
  'src/features/ask-ai/ui/research/ResearchAddMenu.tsx': ['eddb0e9b3', '4863338a'],
  'src/features/ask-ai/ui/research/PluginPanel.tsx': ['4594dcd41', '2534ad09'],
  'src/features/ask-ai/ui/research/InstructionEditor.tsx': ['25c5bb777', '2534ad09'],
  'src/features/echo-memos/ui/index.tsx': ['914f15463', '25582b09'],
  'src/features/external-apps/server/connectors/routes.ts': ['9ca4004a', '2534ad09'],
  'src/features/world-map/ui/components/worldSearchResults.css': ['e68393d61', 'f03fa9dd'],
  'src/features/neural-map/ui/neuralCommunityDetection.ts': ['c266a823c', 'c953dc9e'],
  'src/features/global-feed/ui/GlobalFeedNewsletters.tsx': ['8fcf0d20f', '292c2048'],
  'src/features/ask-ai/ui/research/InteractiveResearchVisual.tsx': ['c0551e76c', 'a4fdcec5'],
  'src/features/ask-ai/ui/research/automation.css': ['eddb0e9b3', 'fac2f89f'],
  'src/features/ask-ai/ui/research/AutomationPanel.tsx': ['914f15463', 'a1000241'],
  'src/features/ask-ai/ui/research/ConversationPanel.tsx': ['eddb0e9b3', '54f2539d'],
  'src/features/recycle-bin/ui/index.tsx': ['914f15463', 'c92bd885'],
  'src/features/unified-files/ui/RemovedRecords.tsx': ['914f15463', '292c2048'],
  'src/features/ask-ai/ui/research/ResearchMessageList.tsx': ['eddb0e9b3', 'f5f59d34'],
  'src/features/world-map/ui/normalizeMapArticle.ts': ['e374ad2d3', '7d8810f8'],
  'src/features/stock-desk/ui/lib/newsReader.ts': ['4752a15a', '2534ad09'],
  'src/features/world-map/ui/components/worldMapNewsDetail.css':['25c5bb777','b4b18c8c'],
  'src/features/stock-desk/ui/components/MarketOverviewCards.tsx': ['292c2048', '26330cd6'],
  'src/features/stock-desk/ui/components/ScreenerView.tsx': ['914f15463', 'e6766cb5'],
  'src/features/stock-desk/ui/components/TerminalView.tsx': ['c266a823c', '89afed8a'],
  'src/features/stock-desk/ui/components/WatchlistView.tsx': ['eddb0e9b3', 'e6766cb5'],
  'src/features/stock-desk/ui/lib/api.ts': ['c266a823c', '7925f39c'],
  'src/features/stock-desk/ui/lib/financeDesk.ts': ['517598b3', '2534ad09'],
  'src/features/stock-desk/ui/lib/marketDataSources.ts': ['c266a823c', 'aaad138b'],
  'src/features/stock-desk/ui/lib/marketIntelligence.ts': ['c266a823c', '89afed8a'],
  'src/features/stock-desk/server/quotes/service.ts': ['82826247', '5e3d66bc'],
  'src/features/stock-desk/ui/components/NewsFeed.tsx': ['7e50d634f', 'e854e051'],
  'src/features/stock-desk/server/market/migrations.ts': ['30752e5c9', '0c61c447'],
  'src/features/stock-desk/ui/index.tsx': ['eddb0e9b3', '66f097bb'],
  'src/features/stock-desk/ui/components/Search.tsx': ['eddb0e9b3', '530f3331'],
  'src/features/global-feed/ui/index.tsx': ['c266a823c', 'e125ca39'],
  'src/features/external-apps/ui/WorkspacePrimitives.tsx': ['eddb0e9b3', '7a7e971b'],
  'src/features/external-apps/ui/index.tsx': ['eddb0e9b3', '66f097bb'],
  'src/features/external-apps/compat/index.tsx': ['027483806', '10c7dbc3'],
  'src/features/external-apps/ui/ConnectionsPanel.tsx': ['eddb0e9b3', '2534ad09'],
  'src/features/external-apps/ui/XWorkspace.tsx': ['eddb0e9b3', '2534ad09'],
  'src/features/external-apps/ui/client.ts': ['eddb0e9b3', '2534ad09'],
  'src/features/external-apps/ui/connections.css': ['13e5d36c9', '2534ad09'],
  'src/features/global-feed/ui/GlobalFeedSocial.tsx': ['c266a823c', '813ecf79'],
  'src/features/external-apps/server/connectors/drivers/x/xConnectorDriver.ts': ['29d04847', '2534ad09'],
  'src/features/external-apps/server/connectors/xReadHost.test.ts': ['29d04847', '5e3d66bc'],
  'src/features/external-apps/ui/RedditWorkspace.tsx': ['eddb0e9b3', '2534ad09'],
  'src/features/external-apps/ui/reddit.css': ['8fcf0d20f', '2534ad09'],
  'src/features/external-apps/ui/redditClient.ts': ['eddb0e9b3', '2534ad09'],
  'src/features/external-apps/server/connectors/drivers/reddit/redditConnectorDriver.ts': ['40d66270', '2534ad09'],
  'src/features/external-apps/server/connectors/redditProvider.ts': ['40d66270', '2534ad09'],
  'src/features/stock-desk/ui/components/MarketAnalysisPanel.tsx': ['eddb0e9b3', '18a1d43d'],
  'src/features/stock-desk/ui/lib/marketAnalysis.ts': ['ea120183', '1fe91a83'],
  'src/features/stock-desk/ui/components/AISummary.tsx': ['13e5d36c9', 'ac2feb79'],
  'src/features/external-apps/server/connectors/connectorEvidenceService.ts': ['eddb0e9b3', 'a21d851d'],
  'src/features/world-map/ui/layerRegistry.ts': ['e374ad2d3', '69dd1236'],
  'src/features/ask-ai/server/research/mediaReader.ts': ['eddb0e9b3', '2534ad09'],
  'src/features/stock-desk/ui/components/SettingsModal.tsx': ['abbb83c3', 'bd2e0276'],
  'src/features/stock-desk/ui/components/StrategyModal.tsx': ['abbb83c3', '530f3331'],
  'src/features/global-feed/ui/AskFeedPane.css': ['eddb0e9b3', '19fad984'],
  'src/features/global-feed/server/ingestion/unifiedNewsService.ts': ['eddb0e9b3', '6fcb807b'],
  'src/features/global-feed/ui/CanonicalNewsReviewPanel.tsx': ['eddb0e9b3', '2827b20b'],
  'src/features/global-feed/ui/GlobalFeedPolish.css': ['eddb0e9b3', '27fe9d94'],
  'src/features/global-feed/ui/GlobalFeedTimeline.tsx': ['c266a823c', 'f03fa9dd'],
  'src/features/external-apps/ui/externalApps.css': ['027483806', '5b7f64b1'],
  'src/features/stock-desk/ui/components/Calendars.tsx': ['eddb0e9b3', '26330cd6'],
  'src/features/global-feed/ui/GlobalFeedLiveWire.tsx': ['eddb0e9b3', 'd41bd4d7'],
  'src/features/global-feed/ui/AskFeedPane.tsx': ['eddb0e9b3', '23d9dc2a'],
  'src/features/world-map/ui/components/WorldConditionsPanel.tsx': ['eddb0e9b3', 'c8ec2f31'],
  'src/features/stock-desk/ui/components/IntelBridgeStatus.tsx': ['eddb0e9b3', '4fb81706'],
  'src/features/stock-desk/ui/components/OrderFlowMicrostructurePanel.tsx': ['c266a823c', '18a1d43d'],
  'src/features/stock-desk/ui/components/ui/badge.tsx': ['7e50d634f', '2534ad09'],
  'src/features/external-apps/ui/AgentAccessPanel.tsx': ['eddb0e9b3', '4fb81706'],
  'src/features/external-apps/ui/GmailWorkspace.tsx': ['eddb0e9b3', '6921a56e'],
  'src/features/global-feed/ui/sports/index.tsx': ['bbc360cd4', '4fb81706'],
  'src/features/intel-search/ui/IntelContextSearch.tsx': ['eddb0e9b3', '4b3e759f'],
  'src/features/world-map/ui/components/WorldViewDock.tsx': ['e374ad2d3', '2534ad09'],
  'src/features/intel-search/ui/IntelWorkspaceMenu.tsx': ['914f15463', '54f2539d'],
  'src/features/neural-map/ui/NeuralForceCanvas.tsx': ['eddb0e9b3', '9b806a80'],
  'src/features/neural-map/ui/NeuralOverviewCanvas.tsx': ['c266a823c', '78449f4d'],
  'src/features/neural-map/ui/neuralGraphEngine.ts': ['e780e79b7', '9b806a80'],
  'src/features/world-map/ui/components/worldMapPanels.css': ['c266a823c', 'c18d8e9f'],
  'src/features/world-map/ui/components/worldView.css': ['351424771', '9947b1f5'],
  'src/features/global-feed/server/sports/service.ts': ['c266a823c', 'aa4cb553'],
  'src/features/global-feed/ui/sports/sportsDialogs.css': ['e68393d61', '2534ad09'],
  'src/features/world-map/ui/AskMapPane.tsx': ['002f6282d', 'a1000241'],
  'src/features/world-map/ui/components/CameraTray.tsx': ['3b6019e771914ac325c7628be2d80084d1d5bf71', '2534ad09'],
  'src/features/world-map/ui/components/LiveGeoFeed.tsx': ['304e5ab6c', '6af5d097'],
  'src/features/world-map/ui/components/MemoryCoveragePanel.tsx': ['eddb0e9b3', '292c2048'],
  'src/features/world-map/ui/components/WorldScenesPanel.tsx': ['351424771', '2534ad09'],
  'src/features/world-map/ui/components/WorldSearchRecord.tsx': ['4def8d3b', '25582b09'],
  'src/features/world-map/ui/components/WorldSearchResults.tsx': ['b5c1b5ad', 'c772aae8'],
  'src/features/ask-ai/ui/research/DeferredResearchPanel.tsx': ['bca3c106', '2534ad09'],
  'src/features/world-map/ui/askMap.css': ['c266a823c', 'c18d8e9f'],
  'src/features/world-map/ui/useMapLayerRequest.ts': ['c266a823c', 'f529645d'],
  'src/features/world-map/ui/askMapLayout.ts': ['9ce12784', '2534ad09'],
  'src/features/world-map/ui/mapCameraDefaults.ts': ['e374ad2d3', 'b21f8641'],
  'src/features/world-map/ui/components/WorldMapNewsDetail.tsx': ['c266a823c', '9f0221d0'],
  'src/features/ask-ai/server/research/feedSources.ts': ['c266a823c', '9775fcd5'],
  'src/features/world-map/server/memory.ts': ['9ce12784', '10bc6c20'],
  'src/features/world-map/ui/worldScenes.ts': ['473666a81', '2534ad09'],
  'src/features/ask-ai/server/research/codexInstructions.ts': ['4594dcd41', '3c4696f1'],
  'src/features/ask-ai/ui/research/ResearchAnswer.tsx': ['e374ad2d3', '8f29df9e'],
  'src/features/ask-ai/ui/research/ResearchInlineImage.tsx': ['483d1355', 'ccf30fb3'],
  'src/features/ask-ai/ui/research/DeferredResearchFeature.tsx': ['176bd7a5', 'e9be6434'],
  'src/features/intel-search/ui/IntelInvestigationPanel.tsx': ['4637c9462', '6ebc5532'],
  'src/features/neural-map/ui/NeuralAnalysisPane.tsx': ['eddb0e9b3', '292c2048'],
  'src/features/neural-map/ui/NeuralGraphCanvas.tsx': ['c266a823c', 'b7618553'],
  'src/features/stock-desk/ui/lib/quoteStatus.ts':['b2c7994f','0420b0e7'],
  'src/features/stock-desk/ui/components/LiquidMarketWidgets.tsx': ['92faf43c4', '0420b0e7'],
  'src/features/stock-desk/ui/components/Dashboard.tsx': ['92faf43c4', '0420b0e7'],
  'src/features/world-map/ui/components/OverlayPanels.tsx': ['c266a823c', '8997867f'],
  'src/features/world-map/ui/components/GlobeView.tsx': ['b2f26fa79', '8997867f'],
  'src/features/intel-search/ui/index.tsx': ['535d8e5db', '8f350d57'],
  'src/features/intel-search/ui/intelHandoff.ts': ['914f15463', '8f350d57'],
  'src/features/ask-ai/server/research/neuralSources.ts': ['e374ad2d3', '8f350d57'],
  'src/features/analytics/ui/index.tsx': ['c266a823c', '71ce12b8'],
  'src/features/ask-ai/server/research/researchService.ts': ['473666a81', '028e3a00'],
  'src/features/stock-desk/ui/components/AssetIntelSidebar.tsx': ['c266a823c', '028e3a00'],
  'src/features/stock-desk/ui/components/AssetView.tsx': ['c266a823c', '028e3a00'],
  'src/features/stock-desk/ui/components/MarketChart.tsx': ['eddb0e9b3', '028e3a00'],
  'src/features/stock-desk/ui/stockDesk.css': ['eddb0e9b3', '028e3a00'],
  'src/features/ask-ai/ui/research/ResearchPanel.tsx': ['4594dcd41', '028e3a00'],
  'src/features/ask-ai/ui/research/research.css': ['92faf43c4', '028e3a00'],
  'src/features/ask-ai/ui/research/researchClient.ts': ['535d8e5db', '028e3a00'],
  'src/features/ask-ai/server/research/pluginGateway.ts': ['2281e5e6', '72d971a2'],
  'src/features/world-map/ui/components/DataLayersPanel.tsx': ['c266a823c', '17b91742'],
  'src/features/world-map/ui/index.tsx': ['473666a81', '17b91742'],
  'src/features/unified-files/ui/index.tsx': ['b2f26fa79', '530ab2bb'],
  'src/features/neural-map/ui/index.tsx': ['c266a823c', 'acb2ce3e'],
  'src/features/world-map/ui/worldMapMaterial.css': ['eddb0e9b3', 'c18d8e9f'],
  'src/features/world-map/ui/layerAdapters.ts': ['eddb0e9b3', 'f2e2b4c9'],
  'src/features/world-map/ui/detailFocus.ts': ['e374ad2d3', '2534ad09'],
  'src/features/tactical-tools/ui/index.tsx': ['eddb0e9b3', 'f853c72e'],
  'src/features/intel-search/ui/intelSearch.css': ['535d8e5db', '6ebc5532'],
  'src/features/notepad/ui/index.tsx': ['914f15463', '530ab2bb'],
  'src/features/article-reader/server/publisherIdentity.ts': ['67a25350', '2534ad09'],
  'src/features/article-reader/server/parse/readability.ts': ['535d8e5db', '61507b03'],
  'src/features/tactical-tools/ui/creators/AutomationCreator.tsx': ['544c992d7', 'bfb5eb87'],
  'src/features/tactical-tools/ui/creators/TacticalSceneCreator.tsx': ['544c992d7', 'bfb5eb87'],
  'src/features/ask-ai/server/research/attachments.ts': ['eddb0e9b3', '72d971a2'],
  'src/features/ask-ai/server/research/opencodeEngine.ts': ['eddb0e9b3', '8bf046ff'],
  'src/features/world-map/server/providers.ts': ['eddb0e9b3', '8bf046ff'],
  'src/features/ask-ai/server/research/codexEngine.ts': ['4594dcd41', '3c4696f1'],
  'src/features/ask-ai/server/research/intelPromptCompiler.ts': ['4637c9462', '8f29df9e'],
  'src/features/ask-ai/server/research/routes.ts': ['4594dcd41', '0594b535'],
  'src/features/ask-ai/ui/research/conversationClient.ts': ['92faf43c4', '7f2d882e'],
  'src/features/ask-ai/server/research/conversationAdapter.ts': ['e374ad2d3', 'd86f8731'],
  'src/features/ask-ai/server/research/conversationRoutes.ts': ['e374ad2d3', 'd86f8731'],
  'src/features/ask-ai/server/research/conversationStore.ts': ['535d8e5db', 'd86f8731'],
  'src/features/ask-ai/ui/research/agentActivity.css': ['eddb0e9b3', '2ffa9428'],
  'src/features/ask-ai/ui/research/instructionEditor.css': ['ad52e9cdf', '2ffa9428'],
  'src/features/ask-ai/ui/research/researchVisual.css': ['535d8e5db', '2ffa9428'],
  'src/features/unified-memory/ui/add-entity/index.tsx': ['eddb0e9b3', 'a23fb869'],
  'src/features/analytics/ui/components/ReportViewer.tsx': ['49b211bf0', 'a23fb869'],
  'src/features/ask-ai/ui/research/artifacts.css': ['eddb0e9b3', 'a23fb869'],
  'src/features/global-feed/ui/ProgressiveNewsBrief.tsx': ['eddb0e9b3', 'a23fb869'],
  'src/features/intel-search/ui/IntelWorkflowEditor.tsx': ['92faf43c4', 'a23fb869'],
  'src/features/terminal/ui/index.tsx': ['ba2b7378f', 'a23fb869'],
  'src/features/stock-desk/ui/components/ui/card.tsx': ['7e50d634f', 'a23fb869'],
  'src/features/external-apps/ui/GmailMapGrant.tsx': ['8fcf0d20f', 'a23fb869'],
  'src/features/neural-map/ui/neuralCanvasTypes.ts': ['c266a823c', 'a23fb869'],
  'src/features/notepad/ui/launchContext.ts': ['e68393d61', 'a23fb869'],
  'src/features/ask-ai/ui/research/researchDiscoveryCache.ts': ['eddb0e9b3', 'a23fb869'],
  'src/features/ask-ai/ui/research/DeferredResearchAutomation.tsx': ['59b2548d1', 'a23fb869'],
  'src/features/external-apps/server/connectors/connectorStore.ts': ['eddb0e9b3', 'a23fb869'],
};
const readRevision = (revision, file) => execFileSync('git',['show',revision+':'+file],{encoding:'utf8',maxBuffer:8*1024*1024});
const reverseOwnerReview = openOwnerReviews(FEATURE_OWNER_MOVES, reviewedCommits, retiredOwners, remainingOwnerPath);
for (const move of FEATURE_OWNER_MOVES) {
  if (fs.existsSync(move.from)) throw Error('Old feature source still exists: ' + move.from);
  const review = reviewedCommits[move.to], retired = retiredOwners.has(move.to);
  if (retired && fs.existsSync(move.to)) throw Error('A retired source is back: ' + move.to);
  let body = retired ? readRevision(review[1], move.to) : readRemainingOwnerSource(move.to);
  body = reverseOwnerReview(move.to, body);
  if (review && !retired) {
    if (body !== readRevision(review[0], move.to)) throw Error('Source changed outside its reviewed Git version: ' + move.to);
    body = readRevision(review[1], move.to);
  }
  // A complete, exact implementation replacement may remove a migrated import.
  // Permit that only when its entire normalized body matches a recorded pair;
  // the pair reversal and original immutable hash still reject any other byte.
  const normalized = restoreRemainingOwnerLiterals(move.to,body,true);
  const completeReplacement = (approvedChanges[move.to] || []).some(([after])=>after===normalized);
  let current = restoreRemainingOwnerLiterals(move.to,body,completeReplacement);
  for (const [after,before] of approvedChanges[move.to] || []) {
    if(current.split(after).length!==2)throw Error('Expected exactly one independently tested post-migration edit in '+move.to);
    current=current.replace(after,()=>before);
  }
  // Post-migration implementation edits are independently qualified, not a
  // reason to replace the frozen byte baseline or accept arbitrary drift.
  if (move.to === 'src/features/ask-ai/server/research/researchService.ts') {
    const catalog = "      if (deepThinkEnabled && !status.models.some(model => model.id === request.intelWorkflow!.deepThink!.model && model.efforts.includes(request.intelWorkflow!.deepThink!.effort)))\n        throw new ResearchError('deep_think_catalog', 'The signed-in Codex catalog does not qualify this Luna expert setting. Refresh model status or disable Deep Think; no model substitution or API-key fallback was attempted.');\n";
    if (current.split(catalog).length !== 2) throw Error('Expected one independently tested catalog gate.');
    current = current.replace(catalog,'').replace("      if (experts && !experts.observedBatchComplete) throw new ResearchError('deep_think_incomplete', 'Deep Think did not finish its host-observed expert batch. Retry or disable Deep Think for a normal research turn.');",'      experts?.assertObservedBatch();');
  }
  for (const [owner,after,before] of [
    ['src/features/tactical-tools/ui/creators/AutomationCreator.tsx', "{ id: 'dossier', label: 'Report Studio', type: 'synthesis' }", "{ id: 'dossier', label: 'Dossier Builder', type: 'synthesis' }"],
    ['src/features/tactical-tools/ui/creators/TacticalSceneCreator.tsx', "{ id: 'dossier', label: 'Report Studio', type: 'synthesis' }", "{ id: 'dossier', label: 'Dossier Builder', type: 'synthesis' }"],
    ['src/features/stock-desk/ui/lib/marketIntelligence.ts', 'Send ticker profile, headlines, and assumptions into Report Studio for deeper case files.', 'Send ticker profile, headlines, and assumptions into Dossier Builder for deeper case files.'],
  ]) if (move.to === owner) { if(current.split(after).length!==2)throw Error('Expected one reviewed display-name change.');current=current.replace(after,before); }
  const source = restoreMovedFeatureLiterals(move.to, current,false);
  if (crypto.createHash('sha256').update(source).digest('hex') !== move.sha256) throw Error('Non-mechanical change during migration: '+move.to);
}
console.log('All '+FEATURE_OWNER_MOVES.length+' feature-owner moves are byte-exact after reversing recorded paths and independently tested post-move implementation edits.');
