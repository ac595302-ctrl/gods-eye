import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import { MEMORY_PERF_MARKS } from '../src/utils/memoryPerfMarks';

assert.equal(MEMORY_PERF_MARKS.click, 'memory:click');
assert.equal(MEMORY_PERF_MARKS.shellMounted, 'memory:shell-mounted');
assert.equal(MEMORY_PERF_MARKS.routeRequest, 'memory:route-request');
assert.equal(MEMORY_PERF_MARKS.catalogObjectsReady, 'memory:catalog-objects-ready');
assert.equal(MEMORY_PERF_MARKS.firstRows, 'memory:first-rows');
assert.equal(MEMORY_PERF_MARKS.hydrationComplete, 'memory:hydration-complete');
assert.equal(MEMORY_PERF_MARKS.graphRequest, 'memory:graph-request');
assert.equal(MEMORY_PERF_MARKS.graphResponseComplete, 'memory:graph-response-complete');
assert.equal(MEMORY_PERF_MARKS.graphStateCommitted, 'memory:graph-state-committed');
assert.equal(MEMORY_PERF_MARKS.neuralRouteInteractive, 'memory:neural-route-interactive');
assert.equal(MEMORY_PERF_MARKS.firstRenderedFrame, 'memory:first-rendered-frame');
assert.equal(MEMORY_PERF_MARKS.engineReady, 'memory:engine-ready');

const store = fs.readFileSync('src/store/useEntityStore.ts', 'utf8');
assert.match(store, /MEMORY_PERF_MARKS\.catalogObjectsRequest/);
assert.match(store, /MEMORY_PERF_MARKS\.catalogObjectsReady/);
assert.match(store, /MEMORY_PERF_MARKS\.firstRows/);
assert.match(store, /MEMORY_PERF_MARKS\.catalogRelationsReady/);
assert.match(store, /MEMORY_PERF_MARKS\.hydrationComplete/);
assert.match(store, /CATALOG_HYDRATION_TIMEOUT_MS = 45_000/);
assert.match(store, /TimeoutError/);

const shell = fs.readFileSync('src/features/unified-memory/ui/UnifiedMemoryShell.tsx', 'utf8');
assert.match(shell, /MEMORY_PERF_MARKS\.shellMounted/);
assert.match(shell, /MEMORY_PERF_MARKS\.routeRequest/);
// Every declared mark must have an emitter; an unemitted constant is a gap in
// the click-to-content chain that reads as instrumentation but measures nothing.
const marksSource = fs.readFileSync('src/utils/memoryPerfMarks.ts', 'utf8');
const declaredMarks = [...marksSource.matchAll(/^\s{2}(\w+): 'memory:[a-z-]+',$/gm)].map((match) => match[1]);
function emittedMarks(source: string) {
  const ast = ts.createSourceFile('emitter.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const emitted = new Set<string>();
  function visit(node: ts.Node) {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'markMemory') {
      const mark = node.arguments[0];
      if (mark && ts.isPropertyAccessExpression(mark) && ts.isIdentifier(mark.expression) && mark.expression.text === 'MEMORY_PERF_MARKS') emitted.add(mark.name.text);
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
  return emitted;
}
const emitterSources = [
  'src/components/layout/Sidebar.tsx',
  'src/features/unified-memory/ui/UnifiedMemoryShell.tsx',
  'src/platform/navigation/routePreloader.ts',
  'src/store/useEntityStore.ts',
  'src/features/neural-map/ui/index.tsx',
  'src/features/neural-map/ui/NeuralGraphCanvas.tsx',
  'src/features/neural-map/ui/NeuralForceCanvas.tsx',
  'src/features/neural-map/ui/NeuralOverviewCanvas.tsx',
].map((file) => fs.readFileSync(file, 'utf8')).join('\n');
const actualEmissions = emittedMarks(emitterSources);
const unemitted = declaredMarks.filter((mark) => !actualEmissions.has(mark));
assert.deepEqual(unemitted, [], `declared marks without an emitter: ${unemitted.join(', ')}`);
assert.doesNotMatch(marksSource, /routeReady/);
assert.match(marksSource, /const MAX_RETAINED_ENTRIES_PER_MARK = 64/);
assert.match(marksSource, /performance\.clearMarks\(name\)/);
assert.match(marksSource, /Older engines may reject the detail option/);
assert.match(shell, /useEffect\(\(\) => \{[\s\S]*shellMounted[\s\S]*\}, \[\]\)/);

const sidebar = fs.readFileSync('src/components/layout/Sidebar.tsx', 'utf8');
assert.match(sidebar, /MEMORY_PERF_MARKS\.click/);
assert.match(sidebar, /rememberMemoryRequestId/);

const neuralMap = fs.readFileSync('src/features/neural-map/ui/index.tsx', 'utf8');
assert.match(neuralMap, /MEMORY_PERF_MARKS\.graphRequest/);
assert.match(neuralMap, /MEMORY_PERF_MARKS\.graphResponseComplete/);
assert.match(neuralMap, /MEMORY_PERF_MARKS\.graphStateCommitted/);
assert.match(neuralMap, /MEMORY_PERF_MARKS\.neuralDataReady/);
assert.match(neuralMap, /MEMORY_PERF_MARKS\.neuralRouteInteractive/);

const canvas = fs.readFileSync('src/features/neural-map/ui/NeuralGraphCanvas.tsx', 'utf8');
assert.match(canvas, /from '\.\/neuralCanvasTypes'/);
assert.match(canvas, /neuralRendererMode\(props.graphData.nodes.length\)/);
assert.match(canvas, /force: \(\) => import\('\.\/NeuralForceCanvas'\)/);
assert.match(canvas, /overview: \(\) => import\('\.\/NeuralOverviewCanvas'\)/);
assert.doesNotMatch(canvas, /\.dispose\(|\.traverse\(/, 'adaptive wrapper does not retire renderer-owned resources');
const forceCanvas = fs.readFileSync('src/features/neural-map/ui/NeuralForceCanvas.tsx', 'utf8');
const overviewCanvas = fs.readFileSync('src/features/neural-map/ui/NeuralOverviewCanvas.tsx', 'utf8');
for (const [owner, text] of [['force', forceCanvas], ['overview', overviewCanvas]]) {
  const emissions = emittedMarks(text);
  for (const mark of ['rendererInit', 'canvasAttached', 'controlsInteractive', 'engineReady', 'firstRenderedFrame']) {
    assert.ok(emissions.has(mark), `${owner} must actually emit ${mark}`);
  }
  assert.match(text, /requestAnimationFrame\(/);
  assert.match(text, /cancelAnimationFrame\(frame\)/, `${owner} must retire its frame callbacks`);
  assert.match(text, /useLayoutEffect\(\(\) =>/, `${owner} retires controls before canvas detachment`);
}
assert.ok(emittedMarks(forceCanvas).has('engineStop'), 'ForceGraph stop telemetry remains emitted');
assert.match(forceCanvas, /retireDetachedCanvas\(\(\) => \{[\s\S]{0,160}disposeSceneObjects\(\);/);
// Records and connections are one token layer, released with its canvas (30 Nov 2026).
assert.match(forceCanvas, /const disposeSceneObjects = useCallback\(\(\) => \{ tokens\.current\?\.dispose\(\); \}/);
// F-006 replaced owned sprite geometry with a shared DOM label renderer.
assert.match(forceCanvas, /<NeuralFocusLabels/);
assert.match(overviewCanvas, /<NeuralFocusLabels/);
assert.doesNotMatch(forceCanvas, /three-spritetext|new SpriteText|label\.geometry/);
const focusLabels = fs.readFileSync('src/features/neural-map/ui/NeuralFocusLabels.tsx', 'utf8');
assert.match(focusLabels, /return\(\)=>observer\.disconnect\(\)/);
assert.doesNotMatch(focusLabels, /requestAnimationFrame\(/, 'the DOM label overlay has no recurring frame of its own');
// Execute the actual current resource owners. Each retired worker is nulled
// before another job can be scheduled; replacing geometry retires GPU buffers.
function initializer(name:string){
 const ast=ts.createSourceFile('overview.tsx',overviewCanvas,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let expression:ts.Expression|undefined;
 function visit(node:ts.Node){if(ts.isVariableDeclaration(node)&&ts.isIdentifier(node.name)&&node.name.text===name)expression=node.initializer;ts.forEachChild(node,visit);}visit(ast);
 assert.ok(expression, name+' owner exists');return ts.transpileModule('const owned = '+expression!.getText(ast)+';', {compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
}
const cancelled: number[] = [], updates: boolean[] = [];
const hostWin = { clearTimeout(timer: number) { cancelled.push(timer); } };
function mockWorker() {
  return { onmessage: () => {}, onerror: () => {}, terminated: 0, terminate() { this.terminated++; } };
}
const owner = new Function('hostWin', 'setUpdating', `
  let worker, updatingTimer, disposed = false;
  ${initializer('retireWorker')}
  return {
    retire: owned,
    install(next, timer) { worker = next; updatingTimer = timer; },
    dispose() { disposed = true; owned(); },
  };
`)(hostWin, (value: boolean) => updates.push(value));
const firstWorker = mockWorker(), finalWorker = mockWorker();
owner.install(firstWorker, 17);
owner.retire();
owner.retire();
assert.equal(firstWorker.terminated, 1);
assert.equal(firstWorker.onmessage, null);
assert.equal(firstWorker.onerror, null);
assert.deepEqual(cancelled, [17], 'cancel the delay on the canvas owner exactly once');
assert.deepEqual(updates, [false], 'a live canvas retires its Updating message');
owner.install(finalWorker, 23);
owner.dispose();
owner.retire();
assert.equal(firstWorker.terminated, 1);
assert.equal(finalWorker.terminated, 1);
assert.equal(finalWorker.onmessage, null);
assert.equal(finalWorker.onerror, null);
assert.deepEqual(cancelled, [17, 23], 'disposal cancels the replacement worker timer');
assert.deepEqual(updates, [false], 'disposal cannot set state on a retired canvas');
let geometries=0,materials=0,instances=0,removals=0;
class Instance{geometry={dispose(){geometries++;}};material=[{dispose(){materials++;}},{dispose(){materials++;}}];dispose(){instances++;}}
const retireGeometry=new Function('scene','THREE',initializer('retireObject')+'return owned;')({remove(){removals++;}},{InstancedMesh:Instance});
// Records are one geometry with per-record attributes (neuralNodeTokens.ts): releasing it releases everything they hold.
retireGeometry(new Instance());assert.deepEqual([geometries,materials,removals],[1,2,1]);void instances;
assert.match(overviewCanvas, /const dispose = \(\) => \{\s*if \(disposed\)[\s\S]*cancelAnimationFrame\(frame\);\s*retireWorker\(\);[\s\S]*controls.dispose\(\);/);
// The visibility listener leaves the same document it was added to (the window the map is drawn in, since abbb83c3).
const visibilityTarget = overviewCanvas.match(/(\w+)\.addEventListener\(['"]visibilitychange['"], visibilityChanged\)/)?.[1];
assert.ok(visibilityTarget, 'the overview canvas listens for visibility changes');
assert.ok(overviewCanvas.includes(`${visibilityTarget}.removeEventListener('visibilitychange', visibilityChanged)`), 'and stops listening on the same document');
assert.match(overviewCanvas, /controls.removeEventListener\(['"]change['"], invalidate\)/);
assert.match(overviewCanvas, /retireObject\(nodeObject\)/);assert.match(overviewCanvas,/retireObject\(lineObject\)/);
assert.match(overviewCanvas, /renderer.domElement.remove\(\);/);
assert.match(overviewCanvas, /retireDetachedCanvas\(\(\) => \{/);
assert.match(overviewCanvas, /renderer.forceContextLoss\(\);/);
assert.match(overviewCanvas, /return \(\) => \{\s*dispose\(\);\s*runtime.current = null;/);

const client = fs.readFileSync('src/application/clients/intelRuntimeClient.ts', 'utf8');
assert.match(client, /logMemoryPerf\('memory:api-end'/);
assert.match(client, /if \(init\.signal\?\.aborted\) throw error;/);

const routes = fs.readFileSync('src/features/intel-search/server/runtime/intelRuntimeRoutes.ts', 'utf8');
assert.match(routes, /X-World-Memory-Timing/);
assert.match(routes, /constructorMs/);
assert.match(routes, /consumeOpenTimings/);

const runtime = fs.readFileSync('src/platform/memory/server/intelRuntimeStore.ts', 'utf8');
assert.match(runtime, /lastOpenTimings/);
assert.match(runtime, /consumeOpenTimings\(\)/);
// Identity is resolved on anchored writes or reviewed decisions, never by a startup name scan.
// The historical timing field stays readable for diagnostics readers.
assert.doesNotMatch(runtime, /stage\('reconcileMs'/, 'no startup identity scan');
assert.match(runtime, /reconcileMs: timings\.reconcileMs \|\| 0/);

console.log('Memory performance mark contracts passed.');
