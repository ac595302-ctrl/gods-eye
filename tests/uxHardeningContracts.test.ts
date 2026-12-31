import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createProjectionCache, projectWorldMemoryGraph, projectWorldMemoryNodes } from '../src/features/neural-map/runtime/canonicalGraphProjection';
import type { WorldMemoryNode } from '../src/types/worldMemory';

function source(relativePath: string) {
  return fs.readFileSync(path.resolve(relativePath), 'utf8');
}

const neural = source('src/features/neural-map/ui/index.tsx');
assert.doesNotMatch(neural, /Showing the first 1200 Unified Memory nodes/);
assert.match(neural, /buildNeuralModeView\(/);
assert.match(neural, /deriveNeuralClusters\(/);
// 2a1f5166 retired the App Data staging import: selecting an existing record is navigation,
// not another import/staging/copy (owner rule). Guard against its return.
assert.doesNotMatch(neural, /Stage App Data|pendingAppDataBundles/);
assert.match(neural, /activeScopeTabs\.entity === 'staging'\s*\?\s*'Staging Area'/);
assert.doesNotMatch(neural, /buildNeuralAppDataPacket\(/);
assert.match(neural, /const createWorkspace = \(\) =>/);
assert.match(neural, /const deleteActiveWorkspace = \(\) =>/);
assert.match(neural, /const exportActiveWorkspace = \(\) =>/);
assert.match(neural, /importWorldMemoryBundle/);

const analysis = source('src/features/neural-map/ui/legacy-reports/AnalysisPanel.tsx');
assert.match(analysis, /analysisContext/);
assert.match(analysis, /Historical reports retain their original scope and revision/);
assert.doesNotMatch(analysis,/generateContent|analyzeNeural|intelligenceModel/);

const worldMap = source('src/features/world-map/ui/components/OverlayPanels.tsx');
const liveGeoFeed = source('src/features/world-map/ui/components/LiveGeoFeed.tsx');
const mapPanelsStyle = source('src/features/world-map/ui/components/worldMapPanels.css');
assert.match(worldMap, /<LiveGeoFeed/);
// The feed header is compact (owner, 29 Nov 2026): title, count and actions; no icon or subtitle.
assert.match(liveGeoFeed, /aria-label="Live Geo Feed"/);
assert.doesNotMatch(liveGeoFeed, /Reporting with location evidence/);
// The panel fills the rail that holds it and never grows past it (repaint, 19 Dec 2026); a phone-width map caps it.
assert.match(mapPanelsStyle, /\.map-layer-panel \{ flex: 1; max-height: 100%; \}/);
assert.match(mapPanelsStyle, /max-width:639px\) \{ \.map-layer-panel \{ max-height: 60vh; \} \}/);

const timeline = source('src/features/global-feed/ui/timeline/index.tsx');
const globalFeedForTimeline = source('src/features/global-feed/ui/index.tsx');
assert.match(globalFeedForTimeline, /\/api\/news\/translate/);
assert.match(globalFeedForTimeline, /targetLanguage: 'en'/);
assert.match(globalFeedForTimeline, /Global Feed sections/);
assert.match(globalFeedForTimeline, /\['timeline', 'Timeline'\]/);
assert.match(timeline, /<GlobalFeed initialView="timeline" \/>/);

const flashWire = source('src/features/external-apps/compat/index.tsx');
const externalWorkspace = source('src/features/external-apps/ui/index.tsx');
const flashService = source('src/features/external-apps/runtime/flashWireService.ts');
assert.match(flashWire, /<ExternalAppsWorkspace windowId=\{windowId\} modalView=\{modalView\} place=\{place\} agentDraft=\{agentDraft\} xReadGatewayMounted \/>/);
assert.match(externalWorkspace, /data-module-state="active"/);
assert.match(externalWorkspace, /GmailWorkspace/);
assert.doesNotMatch(flashWire, /useFlashWireStore|startFlashWirePoller|fetchFlashWireUpdates/);
assert.doesNotMatch(flashService, /fetch\('\/api\/news\/feed/);
assert.match(flashService, /Strategic impact[\s\S]{0,180}clear English/);

assert.match(worldMap, /Search places, events, entities, or Unified Memory/);
assert.match(worldMap, /Measure distance between two selected points/);
assert.match(worldMap, /createQuotaSafeStorage/);
assert.match(worldMap, /WORLD_MAP_HISTORY_LIMIT/);
// World Map's search is the shared Unified Memory search (2224f8cb); the combobox role lives in that component.
assert.match(worldMap, /<UnifiedSearch/);
assert.match(source('src/features/unified-memory/ui/search/UnifiedSearch.tsx'), /role: 'combobox'/);
assert.match(worldMap, /world-map-search-suggestions/);
assert.match(neural, /clusterInspectorOpen && !isMapOnly/);
{
  // The progressive drawing owns one canonical node array across connection pages.
  const compact = (code: string) => code.replace(/\s+/g, '').replace(/,(?=[)\]])/g, '');
  const host = compact(neural);
  const uses = (expression: string) => assert.ok(host.includes(compact(expression)), expression);
  uses('const drawing = useProgressiveGraph(worldMemoryGraph,');
  uses('const projectionCache = useMemo(createProjectionCache, [activeWorkspaceId, graphSource])');
  uses('const projectedWorldMemoryNodes = useMemo(() => projectWorldMemoryNodes(drawing.nodes, projectionCache), [drawing.nodes, projectionCache])');
  uses('return projectWorldMemoryGraph(drawing, projectedWorldMemoryNodes)');
  const projection = source('src/features/neural-map/runtime/canonicalGraphProjection.ts');
  assert.match(projection, /isRenderableWorldMemoryNode\(\s*node\s*,\s*\{\s*includeInfrastructure\s*\}\s*\)/);
  // An infrastructure-only result must never look empty. Its fallback must
  // still filter invalid labels and stay separate from analytical classification.
  const memo: WorldMemoryNode = { id: 'memo', nodeKey: 'object:memo', sourceId: 's', kind: 'source', label: 'Port inspection memo', weight: 1 };
  const topic: WorldMemoryNode = { ...memo, id: 'topic', nodeKey: 'object:topic', kind: 'entity', label: 'Harbor safety' };
  const records = [memo, { ...memo, id: 'blank', nodeKey: 'object:blank', label: ' ' }];
  const cache = createProjectionCache();
  const documents = projectWorldMemoryNodes(records, cache);
  assert.deepEqual(documents.map(node => node.id), ['object:memo']);
  assert.equal(projectWorldMemoryGraph({nodes: records, edges: []}, documents).nodes, documents);
  assert.deepEqual(projectWorldMemoryNodes([memo, topic], cache).map(node => node.id), ['object:topic']);
  assert.equal(projectWorldMemoryNodes([memo], cache)[0].entity, documents[0].entity);
  assert.equal(projectWorldMemoryNodes([{...memo, label:'Corrected inspection memo'}], cache)[0].name, 'Corrected inspection memo');
  assert.notEqual(projectWorldMemoryNodes([memo], createProjectionCache())[0].entity, documents[0].entity);
}

const globalFeed = source('src/features/global-feed/ui/index.tsx');
assert.doesNotMatch(globalFeed, /<span>Global Feed<\/span>/);

const settings = source('src/components/modals/SettingsModal.tsx');
assert.doesNotMatch(settings, /localSettings\.(cloudPower|uiDensity|autoSave|theme|animations|autoLock|dataEncryption)/);
assert.match(settings, /settings-workspace/);
// Every choice applies at once: the footer only closes, after saving changed analysis limits.
assert.doesNotMatch(settings, /Save & close|localSettings|localNotificationPreferences/);
assert.match(settings, /saveKeptAnalysisDraft\(\)/);
assert.match(settings, /guardWindowClose\(windowId/);

const files = source('src/features/unified-files/ui/index.tsx');
// d10b9487 replaced the file screen with one research library: one labelled search, paged
// reads without a full-count scan, and the shared canonical record view.
const libraryCatalog = source('src/features/unified-files/ui/useLibraryCatalog.ts');
assert.match(files, /ariaLabel="Search your library"/);
assert.match(files, /Search your library/);
assert.match(files, /hasMore/);
assert.match(libraryCatalog, /includeTotal:false/);
assert.match(files, /<CanonicalRecordDetails/);

const sports = source('src/features/global-feed/ui/sports/index.tsx');
const styles = source('src/index.css');
assert.match(sports, /My Sports/);
assert.match(sports, /return scored;/);
assert.doesNotMatch(sports, /return scored\.length \? scored : articlePool\.slice/);
assert.match(styles, /\.sports-hero-card[\s\S]{0,160}height: clamp\(20rem, 38vh, 24rem\)/);

const watchlist = source('src/features/stock-desk/ui/components/WatchlistView.tsx');
const terminal = source('src/features/stock-desk/ui/components/TerminalView.tsx');
assert.match(watchlist, /<MarketChart key=\{row\.symbol\} symbol=\{row\.symbol\}/);
assert.doesNotMatch(watchlist, /iframe|chartEnabled/);
// The Terminal (drawing of 20 Dec 2026): its context is in quiet tabs, and the quote board is one of them.
const terminalTools = source('src/features/stock-desk/ui/components/terminal/TerminalTools.tsx');
assert.match(terminal, /<TerminalTabs tab=\{tab\}/);
assert.match(terminalTools, /'quotes' \| 'flow' \| 'news' \| 'memory' \| 'market'/);
assert.match(terminal, /<QuoteBoard symbols=\{symbols\}/);
assert.match(terminalTools, /aria-label="Terminal quote board"/);
assert.equal(fs.existsSync(path.resolve('src/features/stock-desk/ui/components/MarketSentiment.tsx')), false);
assert.equal(fs.existsSync(path.resolve('src/features/stock-desk/ui/components/FlashWireView.tsx')), false);

// Every enabled button and tab answers a press; the zero-specificity rule never overrides a control's own.
assert.match(source('src/shared/ui/liquidGlass.css'), /@media \(prefers-reduced-motion:no-preference\)\{\s*:where\(:is\(button,\[role=tab\]\):active:not\(:disabled,\[aria-disabled=true\],\[role=switch\]\)\)\{filter:brightness\(\.82\)\}/);
// A title button that covers its whole card (::after, inset 0, no picture of its own) is on the list that takes no press
// filter: with a filter the cover shrinks to the title under the finger and the click is lost.
{
  const uncovered = /html body :is\(([^{]+)\):active\{filter:none\}/.exec(source('src/shared/ui/liquidGlass.css'))?.[1].split(',') || [];
  const styles = (fs.readdirSync(path.resolve('src'), { recursive: true }) as string[]).filter(file => file.endsWith('.css'));
  const covers = styles.flatMap(file => [...source('src/' + file).replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)::after\s*\{([^{}]*)\}/g)]
    .filter(([, , body]) => /inset:\s*0(;|$)/.test(body) && !/background|pointer-events|opacity/.test(body)).map(([, selector]) => selector.trim().replace(/^html body /, '').replace(/\s*>\s*/g, '>')));
  assert.ok(covers.length >= 6, 'the stretched title buttons were found');
  assert.deepEqual(covers.filter(selector => !uncovered.includes(selector)), []);
}

// Unified Memory: Open in Library never filters to an app with no records, and the Library starts on all of them.
const memoryAdapterUi = source('src/features/unified-memory/ui/adapter/MemoryAdapterUI.tsx');
assert.match(memoryAdapterUi, /return sources\[top\] \? top : undefined;/);
assert.match(memoryAdapterUi, /feature\.id !== 'files' && <button/);
// Direct record links, query and origin handoffs all search the full library.
assert.ok(files.replace(/\s+/g, '').includes("initialQuery||seed.query||seedOrigin||seed.objectId?'all':'sources'"));
// A switch that is locked on is words, not a control that ignores a press.
assert.equal(memoryAdapterUi.match(/feature\.alwaysReads \? <span className="memory-always">Always on<\/span>/g)?.length, 2);
// Hidden table labels stay inside the Settings scroller; outside it they let the whole window scroll blank.
assert.match(source('src/features/settings/ui/settingsWorkspace.css'), /\.settings-content \{ position:relative;/);

console.log('UX hardening contract tests passed');
