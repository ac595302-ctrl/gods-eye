import assert from 'node:assert/strict';
import {
  GPU_SINGLETON_WINDOW_APP_IDS,
  HEAVY_WINDOW_APP_IDS,
  LIGHT_WINDOW_APP_IDS,
  isSingletonWindowAppId,
  shouldRestWindowContent,
  hasVisibleWindowTile,
  exposedWindowIds,
} from '../src/constants/windowLifecycle';
import { useAppStore } from '../src/store/useAppStore';

assert.equal(LIGHT_WINDOW_APP_IDS.has('notepad'), true);
assert.equal(HEAVY_WINDOW_APP_IDS.has('notepad'), false);
assert.equal(isSingletonWindowAppId('notepad'), false);
assert.equal(shouldRestWindowContent('notepad', 'note-a', 'neural-1'), false);

assert.equal(HEAVY_WINDOW_APP_IDS.has('neural-map'), true);
assert.equal(GPU_SINGLETON_WINDOW_APP_IDS.has('neural-map'), true);
assert.equal(isSingletonWindowAppId('neural-map'), true);
assert.equal(shouldRestWindowContent('neural-map', 'neural-1', 'neural-1'), false);
assert.equal(shouldRestWindowContent('neural-map', 'neural-1', 'note-a'), true);

assert.equal(HEAVY_WINDOW_APP_IDS.has('files'), true);
assert.equal(isSingletonWindowAppId('files'), false);
assert.equal(shouldRestWindowContent('files', 'files-1', 'note-a'), true);

assert.equal(isSingletonWindowAppId('settings'), true);
for(const type of ['dossier','report-studio'])assert.equal(isSingletonWindowAppId(type),false,'Studio never merges another window’s launch data');

// A window a person can see keeps its content; a covered one rests; the number at once is bounded.
const placed = (id: string, type: string, zIndex: number, x: number, y: number, width: number | string = 800, height: number | string = 600, extra = {}) => ({ id, type, zIndex, position: { x, y }, size: { width, height }, ...extra });
const screen = { width: 1440, height: 900 }, exposedIds = (...list: ReturnType<typeof placed>[]) => [...exposedWindowIds(list, screen)].sort();
assert.deepEqual(exposedIds(placed('a', 'intel-search', 1, 100, 60, 1260, 800), placed('b', 'report-studio', 2, 360, 190)), ['a', 'b'], 'a large window behind a small one stays');
assert.deepEqual(exposedIds(placed('a', 'files', 1, 400, 200, 500, 400), placed('b', 'report-studio', 2, 360, 190)), ['b'], 'a covered one rests');
assert.deepEqual(exposedIds(placed('a', 'files', 1, 100, 60), placed('b', 'report-studio', 2, 0, 0, 800, 600, { isMaximized: true })), ['b']);
assert.deepEqual(exposedIds(placed('a', 'files', 1, 0, 0, '50%', '50%'), placed('b', 'intel-search', 2, 720, 0), placed('c', 'report-studio', 3, 0, 450), placed('d', 'predictions', 4, 720, 450, 600, 300)), ['b', 'c', 'd'], 'three at once, the front ones');
assert.deepEqual(exposedIds(placed('a', 'neural-map', 1, 0, 0, 400, 300), placed('b', 'world-map', 2, 500, 0, 400, 300), placed('c', 'lens', 3, 0, 400, 400, 300)), ['b', 'c'], 'two that draw with the graphics card');
assert.deepEqual(exposedIds(placed('a', 'files', 1, 0, 0, 800, 600, { isMinimized: true })), []);

// A job may keep a host mounted beyond the ordinary GPU budget. It must
// still draw while visible, then pause under a complete cover or on minimize.
const graph = placed('job', 'neural-map', 1, 0, 0, 400, 300);
const jobShown = (...others: typeof graph[]) => exposedWindowIds([graph, ...others], screen, new Set(['job'])).has('job');
assert.equal(jobShown(placed('map','world-map',2,500,0,400,300), placed('photo','lens',3,0,400,400,300)),true);
assert.equal(jobShown(placed('notes','notepad',2,0,0,390,300)),true);
assert.equal(jobShown(placed('notes','notepad',2,0,0,400,300)),false);
assert.equal(exposedWindowIds([{...graph,isMinimized:true}],screen,new Set(['job'])).has('job'),false);

const originalWindows = useAppStore.getState().windows;
const originalActiveWindowId = useAppStore.getState().activeWindowId;
const originalNextZIndex = useAppStore.getState().nextZIndex;
const previousWindow = globalThis.window;
(globalThis as { window: { innerWidth: number; innerHeight: number } }).window = {
  innerWidth: 1440,
  innerHeight: 900,
};
try {
  useAppStore.setState({ windows: [], activeWindowId: null, nextZIndex: 1 });

  const neuralId = useAppStore.getState().openWindow('neural-map', 'NEURAL MAP', undefined, { width: 800, height: 600 });
  const mapOnlyId = useAppStore.getState().openWindow(
    'neural-map',
    'NEURAL MAP / MAP ONLY',
    { tacticalLayout: 'map' },
    { width: 1400, height: 850 },
  );
  assert.equal(mapOnlyId, neuralId);
  assert.equal(useAppStore.getState().windows.filter((window) => window.type === 'neural-map').length, 1);
  assert.equal(useAppStore.getState().windows[0]?.data?.tacticalLayout, 'map');
  assert.equal(useAppStore.getState().windows[0]?.title, 'Neural Map');

  const restoredFullId = useAppStore.getState().openWindow('neural-map', 'NEURAL MAP');
  assert.equal(restoredFullId, neuralId);
  assert.equal(useAppStore.getState().windows[0]?.data?.tacticalLayout, undefined);

  const analyticsId=useAppStore.getState().openWindow('analytics','Chart',{artifactContext:{artifactId:'fixture'},evidenceNavigation:{context:{artifactId:'old-trail'}}});
  assert.equal(useAppStore.getState().openWindow('analytics','Input',{sourceId:'source',unitId:'unit'}),analyticsId);
  assert.equal(useAppStore.getState().windows.find(w=>w.id===analyticsId)?.data.artifactContext,undefined);
  assert.equal(useAppStore.getState().windows.find(w=>w.id===analyticsId)?.data.evidenceNavigation,undefined,'A different input must not retain the previous output breadcrumb.');
  useAppStore.getState().openWindow('analytics','Input',{sourceId:'source',evidenceNavigation:{context:{sourceId:'source'}}});
  useAppStore.getState().openWindow('analytics','Chart',{artifactContext:{artifactId:'fixture'}});
  assert.equal(useAppStore.getState().windows.find(w=>w.id===analyticsId)?.data.sourceId,undefined);
  assert.equal(useAppStore.getState().windows.find(w=>w.id===analyticsId)?.data.evidenceNavigation,undefined,'A new output must not retain the earlier input breadcrumb.');
  // A dataset's section belongs to the launch that names it (a Sheet's Use in opens Columns; Alerts later opens Rows).
  useAppStore.getState().openWindow('analytics','Analytics',{datasetId:'ds_1',datasetOpen:1,datasetTab:'columns'});
  assert.equal(useAppStore.getState().windows.find(w=>w.id===analyticsId)?.data.datasetTab,'columns');
  useAppStore.getState().openWindow('analytics','Analytics',{datasetId:'ds_1',datasetOpen:2});
  assert.equal(useAppStore.getState().windows.find(w=>w.id===analyticsId)?.data.datasetTab,undefined,'A later dataset launch without a section must not keep the earlier one.');
  useAppStore.getState().openWindow('analytics','Analytics',{datasetId:'ds_1',datasetOpen:3,datasetTab:'graph'});
  useAppStore.getState().openWindow('analytics','Input',{sourceId:'source'});
  assert.equal(useAppStore.getState().windows.find(w=>w.id===analyticsId)?.data.datasetTab,undefined,'A source launch drops the dataset section.');

  const selected=[{objectId:'source-a',revision:1},{objectId:'source-b',revision:2}];
  const handoffLayer={id:'handoff-memory-layer',from:{scope:'universal-handoff:files'}};
  const worldId=useAppStore.getState().openWindow('world-map','World Map',{memoryLayer:handoffLayer,returnTo:{canonicalSelection:selected},evidenceNavigation:{context:{objectId:'source-a'}}});
  useAppStore.getState().openWindow('world-map','World Map',{focus:{lat:3,lng:4}});
  const worldData=()=>useAppStore.getState().windows.find(w=>w.id===worldId)!.data;
  assert.equal(worldData().memoryLayer,handoffLayer,'a plain refocus keeps the selected handoff layer');
  assert.deepEqual(worldData().memoryLayerSelection,selected,'a refocus preserves all pinned selection revisions');
  useAppStore.getState().openWindow('world-map','World Map',{focus:{lat:5,lng:6},returnTo:{canonicalSelection:[...selected].reverse()},evidenceNavigation:{context:{objectId:'source-b'}}});
  assert.equal(worldData().memoryLayer,handoffLayer,'the same selection can be refocused through its evidence trail');
  useAppStore.getState().openWindow('world-map','World Map',{table:{name:'Different dataset'}});
  assert.equal(worldData().memoryLayer,undefined,'an unrelated dataset retires the transient handoff');
  assert.equal(worldData().memoryLayerSelection,undefined);
  assert.equal(worldData().evidenceNavigation,undefined,'an unrelated dataset does not inherit the old evidence trail');
  const savedLayer={id:'layer-saved',from:{scope:'workspace'}};
  useAppStore.getState().openWindow('world-map','World Map',{memoryLayer:savedLayer});
  useAppStore.getState().openWindow('world-map','World Map',{table:{name:'Another dataset'}});
  assert.equal(worldData().memoryLayer,savedLayer,'a separately retained layer is not retired as a transient handoff');

  const sendWorld=(data:Record<string,unknown>)=>useAppStore.getState().openWindow('world-map','World Map',data);
  assert.equal(sendWorld({buildingTicket:'footprint'}),worldId);
  assert.equal(worldData().buildingTicket,'footprint');
  assert.equal(worldData().table,undefined);
  assert.equal(worldData().memoryLayer,undefined);
  assert.equal(sendWorld({graphTicket:'graph'}),worldId);
  assert.equal(worldData().buildingTicket,undefined);
  assert.equal(worldData().graphTicket,'graph');
  assert.equal(sendWorld({buildingTicket:'next'}),worldId);
  assert.equal(worldData().graphTicket,undefined);
  assert.equal(worldData().buildingTicket,'next');
  assert.equal(sendWorld({focus:{lat:1,lng:2}}),worldId);
  assert.equal(worldData().buildingTicket,undefined);
  const noteA = useAppStore.getState().openWindow('notepad', 'NOTE A');
  const noteB = useAppStore.getState().openWindow('notepad', 'NOTE B');
  assert.notEqual(noteA, noteB);
  assert.equal(useAppStore.getState().windows.filter((window) => window.type === 'notepad').length, 2);

  const filesA = useAppStore.getState().openWindow('files', 'FILES A');
  const filesB = useAppStore.getState().openWindow('files', 'FILES B');
  assert.notEqual(filesA, filesB);
  const importer=useAppStore.getState().openWindow('files','Files',{buildingFiles:true});
  assert.notEqual(importer,filesB);
  assert.equal(useAppStore.getState().windows.find(w=>w.id===importer)?.data?.buildingFiles,true);
  assert.equal(useAppStore.getState().windows.find(w=>w.id===filesB)?.data?.buildingFiles,undefined);
} finally {
  useAppStore.setState({
    windows: originalWindows,
    activeWindowId: originalActiveWindowId,
    nextZIndex: originalNextZIndex,
  });
  if (previousWindow) {
    globalThis.window = previousWindow;
  } else {
    Reflect.deleteProperty(globalThis, 'window');
  }
}

console.log('Window lifecycle contracts passed.');

const left={id:'feed',snapPosition:'left',zIndex:1},right={id:'reader',snapPosition:'right',zIndex:2};
assert.equal(hasVisibleWindowTile(left,[left,right]),true);assert.equal(shouldRestWindowContent('global-feed',left.id,right.id,hasVisibleWindowTile(left,[left,right])),false);
assert.equal(hasVisibleWindowTile(left,[left,{...right,snapPosition:'left'}]),false);
assert.equal(hasVisibleWindowTile(left,[left,{...right,isMaximized:true}]),false);
assert.equal(hasVisibleWindowTile(left,[left,{...right,snapPosition:'left',isMinimized:true}]),true);
assert.equal(hasVisibleWindowTile({...left,isMinimized:true},[left,right]),false);
assert.equal(hasVisibleWindowTile({...left,snapPosition:null},[left,right]),false);
