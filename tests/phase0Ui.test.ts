import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { createStore } from 'zustand/vanilla';
import WindowAppErrorBoundary from '../src/components/errors/WindowAppErrorBoundary';
import {
  isValidLaunchAppId,
  isValidModalAppId,
  isValidRenderedWindowAppId,
} from '../src/constants/windowAppIds';
import { useAppStore, type AppData, type WindowState } from '../src/store/useAppStore';
import { selectNeuralAppDataStorage, selectNeuralInbox } from '../src/features/neural-map/ui/neuralStorageSelectors';
import { neuralRendererMode } from '../src/features/neural-map/ui/neuralCanvasTypes';
import { MAX_ATTACHMENT_DATA_URL_CHARS, useNotepadStore } from '../src/store/useNotepadStore';
import { isDestructiveConfirmMatch } from '../src/utils/destructiveConfirm';

function source(relativePath: string) {
  return fs.readFileSync(path.resolve(relativePath), 'utf8');
}

function testWindow(id: string, zIndex: number): WindowState {
  return {
    id,
    type: 'notepad',
    title: `Notepad ${id}`,
    isMinimized: false,
    isMaximized: false,
    position: { x: 0, y: 0 },
    size: { width: 640, height: 480 },
    zIndex,
  };
}

// A module boundary must close the exact crashed instance, even when another
// window of the same app type is active.
const originalWindows = useAppStore.getState().windows;
const originalActiveWindowId = useAppStore.getState().activeWindowId;
useAppStore.setState({
  windows: [testWindow('notepad-a', 1), testWindow('notepad-b', 2)],
  activeWindowId: 'notepad-a',
});
const instanceBoundary = new WindowAppErrorBoundary({
  appId: 'notepad',
  windowId: 'notepad-b',
  children: null,
});
instanceBoundary.handleClose();
assert.deepEqual(useAppStore.getState().windows.map((window) => window.id), ['notepad-a']);
useAppStore.setState({ windows: originalWindows, activeWindowId: originalActiveWindowId });

const managerSource = source('src/components/windows/WindowManager.tsx');
const rendererSource = source('src/components/windows/WindowRenderer.tsx');
const boundarySource = source('src/components/errors/WindowAppErrorBoundary.tsx');
assert.match(managerSource, /<WindowRenderer windowId=\{windowId\} type=\{type\} data=\{data\} \/>/);
assert.match(managerSource, /shouldRestWindowContent/);
assert.match(managerSource, /data-window-rested/);
assert.match(rendererSource, /<WindowAppErrorBoundary appId=\{type\} windowId=\{windowId\} onRetry=/);
assert.match(boundarySource, /target = windowId\s*\? windows\.find\(\(w\) => w\.id === windowId\)/);

// Every special modal is guarded, and its crash fallback recreates the normal
// window shell instead of taking over the full viewport.
const globalModalsSource = source('src/components/modals/GlobalModals.tsx');
for (const appId of ['settings', 'reader', 'gmail-reader']) {
  assert.match(globalModalsSource, new RegExp(`appId="${appId}"[\\s\\S]{0,180}renderWindowShellOnError`));
}
assert.match(boundarySource, /<WindowBase windowId=\{this\.props\.windowId\}>\{fallback\}<\/WindowBase>/);
assert.doesNotMatch(boundarySource, /fixed inset-0 z-50/);

// Launcher validation includes the Gmail reader while still retaining the
// distinction between normal renderer apps and GlobalModals apps.
assert.equal(isValidLaunchAppId('gmail-reader'), true);
assert.equal(isValidModalAppId('gmail-reader'), true);
assert.equal(isValidRenderedWindowAppId('gmail-reader'), false);
assert.equal(isValidRenderedWindowAppId('notepad'), true);
assert.equal(isValidLaunchAppId('made-up-module'), false);

// Privacy mode must leave the dock operable without leaking window titles.
const dockSource = source('src/components/ui/WindowDock.tsx');
assert.doesNotMatch(dockSource, /privacyBlur \? 'opacity-35 pointer-events-none'/);
assert.match(dockSource, /aria-label=\{privacyBlur \? 'Restore hidden window'/);
assert.match(dockSource, /privacyBlur \? 'Hidden Window' : w\.title/);

// The Neural Map subscribes to inbox changes rather than draining only once at
// mount. This protects packets delivered after the window is already open.
const neuralMapSource = source('src/features/neural-map/ui/index.tsx');
const neuralGraphCanvasSource = source('src/features/neural-map/ui/NeuralGraphCanvas.tsx');
const neuralForceCanvasSource = source('src/features/neural-map/ui/NeuralForceCanvas.tsx');
const neuralOverviewCanvasSource = source('src/features/neural-map/ui/NeuralOverviewCanvas.tsx');
const neuralMapSurface = `${neuralMapSource}\n${neuralGraphCanvasSource}\n${neuralForceCanvasSource}\n${neuralOverviewCanvasSource}`;
assert.doesNotMatch(neuralMapSource, /appDataBundles|shouldHydrateAppData|selectNeuralAppDataStorage/);
assert.match(neuralMapSource, /const neuralMapInbox = useAppStore\(selectNeuralInbox\)/);
assert.doesNotMatch(neuralMapSource, /const storage = useAppStore\(\(state\) => state\.storage\)/);
assert.match(neuralMapSource, /\}, \[neuralMapInbox\]\);/);

// Execute the actual inbox effect against a disposable store. This tests late
// delivery and removal, not a separate hand-written simulation of the drain.
const neuralAst = ts.createSourceFile('neural-map.tsx', neuralMapSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const inboxEffects: ts.CallExpression[] = [];
function findInboxEffect(node: ts.Node) {
  if (ts.isCallExpression(node) && node.expression.getText(neuralAst) === 'useEffect'
    && node.arguments[0]?.getText(neuralAst).includes('neuralMapInbox.filter')) inboxEffects.push(node);
  ts.forEachChild(node, findInboxEffect);
}
findInboxEffect(neuralAst);
assert.equal(inboxEffects.length, 1, 'one real owner drains Neural import packets');
assert.equal(inboxEffects[0].arguments[1]?.getText(neuralAst), '[neuralMapInbox]', 'late inbox changes must rerun the drain');
const drainBody = ts.transpileModule(`const drain = ${inboxEffects[0].arguments[0].getText(neuralAst)};`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
}).outputText;
const fixtureStore = createStore<{ storage: Record<string, AppData[]> }>(() => ({ storage: {} }));
const staged: unknown[][] = [], removed: string[] = [];
const fixtureAppStore = { getState: () => ({ removeAppData(feature: string, id: string) {
  removed.push(id);
  fixtureStore.setState((state) => ({ storage: { ...state.storage, [feature]: state.storage[feature].filter((item) => item.id !== id) } }));
} }) };
let inbox = selectNeuralInbox(fixtureStore.getState()), drainRuns = 0;
const closedStorage = selectNeuralAppDataStorage(fixtureStore.getState(), false);
const drain = (items: AppData[]) => {
  drainRuns += 1;
  new Function('neuralMapInbox', 'useAppStore', 'useEntityStore', 'console',
    `${drainBody}; drain();`)(items, fixtureAppStore, { getState: () => ({ stageDrafts: (entities: unknown[], connections: unknown[]) => staged.push([entities, connections]) }) },
    { info() {} });
};
drain(inbox);
const unsubscribeInbox = fixtureStore.subscribe((state) => {
  const next = selectNeuralInbox(state);
  if (next !== inbox) { inbox = next; drain(next); }
});
try {
  fixtureStore.setState({ storage: { unrelated: [{ id: 'other', type: 'fixture', timestamp: 0, content: {} }] } });
  assert.equal(drainRuns, 1, 'unrelated storage writes must not rerun the inbox effect');
  assert.equal(selectNeuralAppDataStorage(fixtureStore.getState(), false), closedStorage);
  for (const id of ['late-a', 'late-b']) {
    const content = { entities: [{ id: `entity-${id}` }], connections: [{ id: `edge-${id}` }] };
    fixtureStore.setState((state) => ({ storage: { ...state.storage, 'neural-map': [{ id, type: 'graph_import_candidates', timestamp: 0, content }] } }));
    assert.deepEqual(staged.at(-1), [content.entities, content.connections]);
    assert.deepEqual(selectNeuralInbox(fixtureStore.getState()), [], 'each late packet is actually drained');
  }
  assert.deepEqual(removed, ['late-a', 'late-b']);
  assert.equal(staged.length, 2, 'each late packet stages exactly once');
  assert.equal(selectNeuralAppDataStorage(fixtureStore.getState(), true), fixtureStore.getState().storage, 'opening app data exposes the complete current collection');
  assert.equal(selectNeuralInbox({ storage: {} }), selectNeuralInbox({ storage: {} }), 'empty inbox selector identity is stable');
} finally { unsubscribeInbox(); }

assert.match(neuralGraphCanvasSource, /forwardRef<NeuralGraphEngineHandle, NeuralGraphCanvasProps>/);
assert.match(neuralGraphCanvasSource, /from '\.\/neuralCanvasTypes'/);
assert.match(neuralGraphCanvasSource, /force: \(\) => import\('\.\/NeuralForceCanvas'\)/);
assert.match(neuralGraphCanvasSource, /overview: \(\) => import\('\.\/NeuralOverviewCanvas'\)/);
assert.match(neuralGraphCanvasSource, /<Renderer \{\.\.\.props\} graphData=\{story\|\|props.graphData\}[\s\S]*?initialCameraPose=\{story\?storyPose:pose.current\} key=\{rendererKey\} ref=\{bindEngine\}/);
assert.doesNotMatch(neuralGraphCanvasSource, /from ['"](?:three|react-force-graph-3d|three-spritetext|\.\/NeuralForceCanvas|\.\/NeuralOverviewCanvas)['"]/);
assert.doesNotMatch(neuralGraphCanvasSource, /\.traverse\(|\.dispose\(/, 'typed wrapper must not double-dispose child GPU owners');
// Exercise the real ref bridge: imperative camera/controls keep reaching the
// caller after a renderer transition and both owners clear on retirement.
const wrapperAst=ts.createSourceFile('wrapper.tsx',neuralGraphCanvasSource,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
let bindExpression:ts.Expression|undefined;
function findBinding(node:ts.Node){if(ts.isVariableDeclaration(node)&&node.name.getText(wrapperAst)==='bindEngine'&&node.initializer&&ts.isCallExpression(node.initializer))bindExpression=node.initializer.arguments[0];ts.forEachChild(node,findBinding);}findBinding(wrapperAst);
assert.ok(bindExpression);
const bridgeCode=ts.transpileModule('const bind = '+bindExpression!.getText(wrapperAst)+';', {compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
for(const functional of [false,true]){const engine={current:null as unknown},external={current:null as unknown},calls:unknown[]=[];const forwarded=functional?(value:unknown)=>calls.push(value):external;
 const bind=new Function('engine','ref',bridgeCode+'return bind;')(engine,forwarded),handle={cameraPosition(){return {x:0,y:0,z:400};}};
 bind(handle);assert.equal(engine.current,handle);if(functional)assert.equal(calls[0],handle);else assert.equal(external.current,handle);
 bind(null);assert.equal(engine.current,null);if(functional)assert.equal(calls[1],null);else assert.equal(external.current,null);
}
assert.equal(neuralRendererMode(2000), 'force');
assert.equal(neuralRendererMode(2001), 'overview');
assert.doesNotMatch(neuralMapSource,/streamGenerateContent|parseJsonFromModelText/,'arbitrary AI parsing belongs to retained Analytics intake');
assert.match(neuralMapSource,/External files and AI parsing now live in Analytics/);
assert.match(neuralMapSource, /const closeImportModal = \(\) => \{[\s\S]{0,180}importControllerRef\.current\?\.abort\(\)/);
assert.match(neuralMapSource, /onClick=\{closeImportModal\}/);
assert.match(neuralMapSource, /const importWasCancelled = \(\) => importController\.signal\.aborted \|\| importControllerRef\.current !== importController/);
assert.match(neuralMapSource, /if \(importWasCancelled\(\)\) return;\s*useEntityStore\.getState\(\)\.stageDrafts/, 'cancelled JSON imports cannot stage drafts');
assert.match(neuralMapSource, /then\(\(\{ queueWorldMemoryIngest \}\) => \{\s*if \(importWasCancelled\(\)\) return;/,
  'a cancelled JSON staging import must not emit a late World Memory packet');
assert.match(neuralMapSource, /lazy\(\(\) => import\('\.\/NeuralGraphCanvas'\)\)/,
  'ForceGraph3D must stay behind a graph-only lazy boundary');
assert.doesNotMatch(neuralMapSource, /from 'react-force-graph-3d'/);
assert.doesNotMatch(neuralMapSource, /from 'three'/);
assert.doesNotMatch(neuralMapSource, /from 'three-spritetext'/);
assert.match(neuralMapSource, /<CanonicalLibrary/);
assert.match(neuralMapSource, /Unified Memory/);
assert.match(neuralMapSource, /CanonicalLibrary/);
assert.match(neuralMapSource, /const \[cameraLocked, setCameraLocked\] = useState\(false\)/,
  'Neural Map navigation must start unlocked on every visit');
assert.match(neuralMapSource, /useState<NeuralGraphVisibilityMode>\(\(initialView.visibility as NeuralGraphVisibilityMode\) \|\| 'all'\)/,
  'Neural Map must mount a navigable canvas even when Unified Memory has no relationship links yet');
assert.match(neuralMapSource, /localStorage\.removeItem\(NEURAL_MAP_CAMERA_LOCK_KEY\)/,
  'legacy persisted camera locks must be cleared automatically');
assert.doesNotMatch(neuralMapSource, /localStorage\.setItem\(NEURAL_MAP_CAMERA_LOCK_KEY/,
  'camera locking must remain session-only so a reload cannot strand the map');
assert.match(neuralForceCanvasSource, /enableNavigationControls=\{!cameraLocked\}/);
assert.match(neuralForceCanvasSource, /controlType="orbit"/,
  'Neural Map should use pointer-reliable Orbit controls for drag navigation');
assert.match(neuralOverviewCanvasSource, /new OrbitControls\(camera, renderer.domElement\)/);
assert.match(neuralOverviewCanvasSource, /controls.enabled = !props.cameraLocked/);
assert.match(neuralMapSource, /controls\.enableRotate = !locked/);
assert.match(neuralMapSource, /controls\.enablePan = !locked/);
assert.match(neuralMapSource, /controls\.enableZoom = !locked/);
assert.match(neuralMapSource, /setTimeout\(\(\) => syncCameraControls\(cameraLocked\), 120\)/,
  'asynchronously created ForceGraph controls must receive a bounded unlock retry');
assert.match(neuralMapSource, /requestAnimationFrame\(\(\) => syncCameraControls\(next\)\)/,
  'the lock control must synchronize the active ForceGraph controls immediately');
assert.match(neuralMapSource, /onEngineStop=\{handleGraphEngineStop\}/,
  'the final ForceGraph control instance must inherit the visible navigation state');
assert.match(neuralMapSurface, /aria-label=\{cameraLocked \? 'Unlock Neural Map navigation' : 'Lock Neural Map navigation'\}/);
assert.doesNotMatch(neuralMapSource, /auto_entity_db_reconcile/);
assert.doesNotMatch(neuralMapSource, /syncEntityDatabaseToWorldMemory/);

const unifiedFilesSource = source('src/features/unified-files/ui/index.tsx');
// The canonical catalog read lives in the library's own hook; the page must use it.
const libraryCatalogSource = source('src/features/unified-files/ui/useLibraryCatalog.ts');
assert.match(unifiedFilesSource,/useLibraryCatalog\(/);
assert.match(libraryCatalogSource,/intelRuntimeClient.listWorldMemoryObjects\(/);
assert.doesNotMatch(libraryCatalogSource,/useBlackboardStore|useFileSystem/);
assert.match(unifiedFilesSource,/<CanonicalRecordDetails/);
assert.doesNotMatch(unifiedFilesSource,/Manage records|useBlackboardStore|useFileSystem/);

const neuralAnalysisSource = source('src/features/neural-map/ui/legacy-reports/AnalysisPanel.tsx');
assert.match(neuralAnalysisSource,/if\(!isOpen\)return/);
assert.match(neuralAnalysisSource,/listWorldMemoryAnalyses[\s\S]*?limit:20/);
assert.match(neuralAnalysisSource,/stale=true/);
assert.doesNotMatch(neuralAnalysisSource,/saveWorldMemoryAnalysis|generateAnalysis|generateContent/,'historical analyses remain read-only; new work uses native Neural Research');

// Reader translation has an explicit terminal error/retry state. Controller
// ownership prevents an old aborted request for the same article from clearing
// a newer retry's loading state, and closing the reader aborts all long work.
const readerSource = source('src/features/article-reader/ui/ArticleReader.tsx');
assert.doesNotMatch(readerSource, /Save to Unified Memory/,
  'Reader analysis auto-sync must not expose a duplicate-producing manual save action');
assert.doesNotMatch(readerSource, /Memory auto-synced/,
  'Reader auto-sync must stay unobtrusive and must not render a large status badge');
assert.match(readerSource, /timeoutMs: READER_AI_TIMEOUT_MS/);
assert.match(readerSource, /latencyMode: 'fast'/);
assert.match(
  readerSource,
  /import React, \{[^}]*\buseRef\b[^}]*\} from 'react';/,
  'Reader retry/lifecycle refs require an explicit React useRef runtime import',
);
assert.match(readerSource, /readerTranslationResolvedRef\.current === translationId/);
assert.match(readerSource, /readerTranslationControllerRef\.current === controller/);
assert.match(readerSource, /readerTranslationControllerRef\.current = null/);
assert.match(readerSource, /onClick=\{retryReaderTranslation\}/);
assert.match(readerSource, /lifecycleController\.abort\(\)/);
assert.match(readerSource, /generateRichAnalysis\([\s\S]{0,220}lifecycleController\.signal/);
assert.match(readerSource, /fetchSourceFrameSnapshot\(modalData, parsedData, lifecycleController\.signal\)/);
assert.match(readerSource, /READER_KNOWLEDGE_RESPONSE_SCHEMA/);
assert.match(readerSource, /normalizeKnowledgeExtractionPacket\(parsed\.knowledge/);
assert.match(readerSource, /buildReaderWorldMemoryPacket\(/);
assert.doesNotMatch(readerSource, /import\('\.\.\/\.\.\/store\/useEntityStore'\)/,
  'Reader save must not recreate the deprecated client-only entity graph beside canonical Unified Memory');
assert.doesNotMatch(readerSource, /\balert\(/, 'Reader save outcomes must not block the UI thread');

const gmailReaderUiSource = source('src/components/modals/GmailReaderModal.tsx');
assert.match(gmailReaderUiSource, /analysisControllerRef\.current\?\.abort\(\)/);
assert.match(gmailReaderUiSource, /analysisRunRef\.current !== runId/);
assert.match(gmailReaderUiSource, /READER_KNOWLEDGE_RESPONSE_SCHEMA/);
assert.match(gmailReaderUiSource, /await runAnalysisForArticle\(verifiedArticle\)/,
  'Gmail intelligence extraction remains available through its explicit Analyze button after a verified read');
assert.match(gmailReaderUiSource, /isServerGmailReaderIdentityCurrent\(identity\)/,
  'Gmail analysis checks the current account and read switch before and after model work');
assert.doesNotMatch(gmailReaderUiSource, /void runAnalysisForArticle\(/,
  'opening or refreshing a Gmail message must not start model work');
assert.doesNotMatch(gmailReaderUiSource, /queueWorldMemoryIngest|buildReaderWorldMemoryPacket/,
  'Gmail analysis alone must not silently admit private mail to World Memory');

// Launch actions are honest: Resume reflects saved work. The owner's Sessions
// card replaces the old Import shortcut; Analytics still owns working intake.
const launchSource = source('src/pages/LaunchScreen.tsx');
assert.match(launchSource, /const hasSessionData = Object\.values\(storage\)\.some/);
assert.match(launchSource, /RESUMABLE_WORKSPACE_KEYS\.some/);
assert.match(launchSource, /disabled=\{!hasSessionData\}/);
// One line per card (owner, 30 Nov 2026): with nothing saved, Resume is off and says so to a screen reader.
assert.match(launchSource, /aria-disabled=\{!hasSessionData\}/);
assert.match(launchSource, />SESSIONS</);
assert.match(launchSource, /<LaunchSessions onClose=/);
assert.match(source('src/platform/featureRuntimeRegistry.ts'), /analytics: \(\) => import\('\.\.\/features\/analytics\/ui'\)/);

// Emptying Trash is phrase-gated and the shared matcher remains
// strict about all non-DELETE values. The old all-Memory "nuke" and "archive all"
// buttons (they cleared only this window's copy) are gone from Settings (3 Dec 2026).
assert.equal(isDestructiveConfirmMatch('DELETE'), true);
assert.equal(isDestructiveConfirmMatch(' delete '), true);
assert.equal(isDestructiveConfirmMatch('DELETE ALL'), false);
assert.equal(isDestructiveConfirmMatch(''), false);
const settingsSource = source('src/components/modals/SettingsModal.tsx');
// Deleting moves chats to Trash; Empty Trash in the Recycle Bin is the typed, permanent step.
const recycleBinSource = source('src/features/recycle-bin/ui/index.tsx');
assert.match(settingsSource, /<ChatStorage\s*\/>/);
assert.doesNotMatch(settingsSource, /NUKE|clearEntities|handleClearEntities/);
assert.match(recycleBinSource, /if \(!isDestructiveConfirmMatch\(phrase\)\) return/);
assert.match(recycleBinSource, /disabled=\{working \|\| unconfirmed \|\| !isDestructiveConfirmMatch\(phrase\)\}/);

// Oversize and over-count attachments now return a failure signal rather than
// being silently compacted after the UI reports success.
useNotepadStore.getState().reset();
const noteId = useNotepadStore.getState().activeNoteId;
assert.ok(noteId);
const attachment = {
  name: 'capture.png',
  mimeType: 'image/png',
  size: 4,
  dataUrl: 'data:image/png;base64,eA==',
};
for (let index = 0; index < 10; index += 1) {
  assert.equal(useNotepadStore.getState().addAttachment(noteId, { ...attachment, name: `capture-${index}.png` }), true);
}
assert.equal(useNotepadStore.getState().addAttachment(noteId, attachment), false, 'the 11th attachment must be rejected');
assert.equal(
  useNotepadStore.getState().addAttachment(noteId, {
    ...attachment,
    dataUrl: `data:image/png;base64,${'x'.repeat(MAX_ATTACHMENT_DATA_URL_CHARS)}`,
  }),
  false,
  'an oversize attachment must be rejected explicitly',
);
assert.equal(useNotepadStore.getState().notes.find((note) => note.id === noteId)?.attachments.length, 10);
const notepadSource = source('src/features/notepad/ui/index.tsx');
assert.match(notepadSource, /attachment\.dataUrl\.length > MAX_ATTACHMENT_DATA_URL_CHARS \|\| !addAttachment/);
assert.match(notepadSource, /image\$\{rejected === 1 \? ' was' : 's were'\} too large, invalid, or over the 10-attachment limit/);

console.log('phase0Ui.test.ts passed');
