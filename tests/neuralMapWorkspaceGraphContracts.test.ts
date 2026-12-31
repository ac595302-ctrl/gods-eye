import assert from 'node:assert/strict';
import fs from 'node:fs';

const neuralMap = fs.readFileSync('src/features/neural-map/ui/index.tsx', 'utf8');
const rendererLifecycle = fs.readFileSync('src/features/neural-map/ui/neuralRendererLifecycle.ts', 'utf8');

// Entity-store changes publish to the layout on the next frame without a fixed
// half-second floor. Generation checks prevent a superseded frame from winning.
assert.doesNotMatch(neuralMap, /useEntityStore\(\)/);
const entityLayoutBlock = neuralMap.slice(
  neuralMap.indexOf('const [layoutEntities, setLayoutEntities]'),
  neuralMap.indexOf('const [showClusters, setShowClusters]'),
);
assert.match(entityLayoutBlock, /layoutUpdateGenerationRef/);
assert.match(entityLayoutBlock, /window\.requestAnimationFrame/);
assert.match(entityLayoutBlock, /generation !== layoutUpdateGenerationRef\.current/);
assert.match(entityLayoutBlock, /React\.startTransition/);
assert.match(entityLayoutBlock, /generation !== layoutUpdateGenerationRef\.current \|\| current === entities/);
assert.match(entityLayoutBlock, /window\.cancelAnimationFrame/);
assert.doesNotMatch(entityLayoutBlock, /setTimeout/);
assert.doesNotMatch(entityLayoutBlock, /500/);

// Loaded graph pages are session-cached per workspace. Switching workspaces must
// not unconditionally destroy a healthy graph and force another canonical read.
assert.match(neuralMap, /rememberNeuralGraphWorkspace/);
assert.match(neuralMap, /restoreNeuralGraphWorkspace/);
assert.match(neuralMap, /forgetNeuralGraphWorkspace/);
assert.match(neuralMap, /getWorldMemoryRevision/);
assert.doesNotMatch(neuralMap, /graphWorkspaceCacheRef/);
assert.match(neuralMap, /const rememberActiveWorkspaceGraph = useCallback/);
assert.match(neuralMap, /const sessionRestoreAllowedRef = useRef\(true\)/);
assert.match(neuralMap, /sessionRestoreAllowedRef\.current = false/);
assert.match(neuralMap, /shouldApplyNeuralGraphSessionRestore\(true, restored\)/);
assert.match(neuralMap, /&& sessionRestoreAllowedRef\.current/);
const loadGraphBlock = neuralMap.slice(
  neuralMap.indexOf('const loadWorldMemoryGraph = useCallback'),
  neuralMap.indexOf('if (!graphScopeEffectMountedRef.current)'),
);
assert.match(loadGraphBlock, /sessionRestoreAllowedRef\.current = false/);
assert.match(loadGraphBlock, /rememberNeuralGraphWorkspace\(loadWorkspaceId, \{/);
assert.match(loadGraphBlock, /activeWorkspaceIdRef\.current !== loadWorkspaceId/);
assert.match(loadGraphBlock, /workspaceRestoreGenerationRef\.current \+= 1/);
assert.match(loadGraphBlock, /hasLoaded: true/);
assert.doesNotMatch(
  neuralMap.slice(
    neuralMap.indexOf('void intelRuntimeClient.getWorldMemoryRevision()'),
    neuralMap.indexOf('One restore per Neural Map mount'),
  ),
  /if \(!restored\) return/,
);
const switchWorkspaceBlock = neuralMap.slice(
  neuralMap.indexOf('const switchNeuralWorkspace ='),
  neuralMap.indexOf('const createWorkspace ='),
);
assert.match(switchWorkspaceBlock, /rememberActiveWorkspaceGraph\(\)/);
assert.match(switchWorkspaceBlock, /invalidateNeuralGraphAsyncWork/);
// Ordinary switches can paint a cached map. An editor handoff must wait for the exact edition.
assert.match(switchWorkspaceBlock, /const fromEditor\s*=\s*pendingEdit\s*&&\s*workspace\.rootObjectIds\?\.length\s*===\s*1\s*&&\s*workspace\.rootObjectIds\[0\]\s*===\s*initialEntityId/);
assert.match(switchWorkspaceBlock, /paintWorkspaceGraph\(workspace,\s*fromEditor\)/);
assert.match(neuralMap, /const cached\s*=\s*!skipSnapshot\s*&&\s*restoreNeuralGraphWorkspace\(workspaceId,/);
assert.match(switchWorkspaceBlock, /if\s*\(!fromEditor\)\s*probeWorkspaceGraphRevision\(workspace\)/);
assert.doesNotMatch(switchWorkspaceBlock, /worldMemoryGraphMeta\.graphRevision/);
assert.doesNotMatch(switchWorkspaceBlock, /restoreWorkspaceGraph/);
assert.doesNotMatch(switchWorkspaceBlock, /setWorldMemoryGraph\(\{ nodes: \[\], edges: \[\] \}\)/);
assert.match(neuralMap, /restoreNeuralGraphSnapshot\(workspaceId, \{ requestKey \}\)/);
const probeBlock = neuralMap.slice(
  neuralMap.indexOf('const probeWorkspaceGraphRevision ='),
  neuralMap.indexOf('useEffect(() => {\n    if (!hasLoadedWorldMemory)'),
);
assert.match(probeBlock, /getWorldMemoryRevision/);
assert.match(probeBlock, /activeWorkspaceIdRef\.current === workspaceId/);
assert.match(probeBlock, /saved\.meta\.graphRevision === graphRevision \? 'fresh' : 'stale-revision'/);
assert.match(neuralMap, /worldMemoryGraphFreshness !== 'fresh'/);
assert.match(neuralMap, /worldMemoryGraphFreshness === 'stale-revision'\s*\?\s*\(refreshCorpus\s*\?\s*'Refresh map'\s*:\s*worldMemoryGraph\.nodes\.length\s*>\s*1200\s*\?\s*'Refresh first page'\s*:\s*'Refresh'\)\s*:\s*'Freshness unverified'/);
assert.match(neuralMap, /if\s*\(refreshCorpus\)\s*beginLoadAll\(graphNodeLimit,\s*null\)/);
assert.match(probeBlock, /new AbortController\(\)/);
assert.match(probeBlock, /Freshness could not be verified in time/);
assert.doesNotMatch(probeBlock, /loadWorldMemoryGraph/);
assert.doesNotMatch(probeBlock, /worldMemoryGraphMeta\.graphRevision/);
assert.match(neuralMap, /MEMORY_PERF_MARKS\.neuralRouteMounted/);
assert.match(neuralMap, /MEMORY_PERF_MARKS\.neuralCachePainted/);
assert.match(neuralMap, /MEMORY_PERF_MARKS\.neuralDataReady/);
assert.match(neuralMap, /MEMORY_PERF_MARKS\.neuralLayoutReady/);
assert.match(neuralMap, /MEMORY_PERF_MARKS\.neuralRouteInteractive/);

// Clear is the sole deliberate graph-removal control. It cancels the owner,
// invalidates the cache and persists emptiness without deleting canonical data.
const clearBlock = neuralMap.slice(neuralMap.indexOf('const clearGraph ='),neuralMap.indexOf('const updateRecordExclusions='));
assert.match(clearBlock, /invalidateNeuralGraphAsyncWork/);
assert.match(clearBlock, /forgetNeuralGraphWorkspace\(activeWorkspaceId\)/);
assert.match(clearBlock, /setWorldMemoryGraph\(\{nodes:\[\],edges:\[\]\}\)/);
assert.match(clearBlock, /cleared:true/);
assert.doesNotMatch(neuralMap,/resetWorkspaceScope|stageWorldMemoryGraph|setIsStagingWorldMemory/,'retired duplicate reset and unreachable staging requests must stay removed');
// The reachable loader retains V2 revision/fingerprint semantics. Choosing an
// existing library record is navigation to that canonical ID (2a1f5166), not a
// second import: the retired app-data packet builder must not return.
assert.match(neuralMap,/intelRuntimeClient\.getWorldMemoryGraphV2\(/);
assert.doesNotMatch(neuralMap,/buildNeuralAppDataPacket\(/);
assert.match(neuralMap,/const openLibraryRecord = \(record:[^\n]*WorldMemoryObject\) => \{[\s\S]{0,120}createEntityWorkspace\(\{id:record\.id,name:record\.displayLabel\}/);

// Renderer recovery is reset by canonical graph identity, not only by the
// workspace/tab name. Node/link counts additionally separate recovery budgets.
assert.match(neuralMap, /const rendererDataRevision = `\$\{worldMemoryGraphMeta\.graphRevision \?\? 0\}:\$\{worldMemoryGraphMeta\.queryFingerprint \?\? 'none'\}:\$\{worldMemoryGraphMeta\.policyFingerprint \?\? 'none'\}`/);
assert.match(neuralMap, /dataRevision: rendererDataRevision/);
assert.match(rendererLifecycle, /dataRevision\?: string \| number/);
assert.match(rendererLifecycle, /const lifecycleIdentity = `\$\{graphIdentity\}:\$\{String\(dataRevision \?\? 'unversioned'\)\}`/);
assert.match(rendererLifecycle, /const recoveryIdentity = `\$\{lifecycleIdentity\}:\$\{dataNodeCount\}:\$\{dataLinkCount\}`/);
assert.match(rendererLifecycle, /const RENDERER_STARTUP_GRACE_MS = 4_000/);
assert.doesNotMatch(rendererLifecycle, /1_100/);

console.log('Neural Map workspace and graph contracts passed.');
