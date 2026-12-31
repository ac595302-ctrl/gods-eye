import assert from 'node:assert/strict';
import fs from 'node:fs';

const neuralMap = fs.readFileSync('src/features/neural-map/ui/index.tsx', 'utf8');
assert.equal(fs.existsSync('src/features/neural-map/ui/data-flows'),false,'obsolete App Data Flows runtime is retired');
assert.doesNotMatch(neuralMap,/AppDataFlows|data-flows\/|Runtime live/);
assert.match(neuralMap,/MemorySourceFilter/);

// Staging is described as "Review draft entities before committing them", so an
// empty staging area has to say that before offering import as the way to fill it.
assert.match(neuralMap, /data-testid="staging-empty-state"/);
assert.match(neuralMap, /No drafts staged/);
assert.match(neuralMap, /activeScopeTabs\.entity === 'staging'\s*\?\s*'Staging Area'/);
assert.match(neuralMap, /const rendererGraphIdentity = `\$\{activeWorkspaceId\}:\$\{graphSource\}`/);
assert.doesNotMatch(neuralMap, /rendererGraphIdentity = `[^`]*activeNeuralTab/);
// The renderer still needs a live lifecycle and a paintable presentation; ba5ab87e lets the one
// canonical canvas also paint an active Build scene (no second Build canvas).
assert.match(neuralMap, /rendererLifecycle\.canRender && \(canPaintPresentation\|\|buildSceneActive\) && \(/);
assert.doesNotMatch(neuralMap, /rendererLifecycle\.canRender && filteredGraphData\.nodes\.length > 0/);
const closeImportModal = neuralMap.match(/const closeImportModal = \(\) => \{([\s\S]*?)\n  \};/)?.[1] || '';
assert.match(closeImportModal, /setShowImportModal\(false\)/);
assert.match(closeImportModal, /setActiveScopeTabs\(\(current\)/);
assert.doesNotMatch(closeImportModal, /clearDrafts\(/, 'closing Staging must not destroy uncommitted drafts');
const copy = fs.readFileSync('src/features/neural-map/ui/neuralScopeCopy.ts', 'utf8');
assert.match(copy, /Review draft entities before committing them\./);

// Data arrival and renderer readiness are separate milestones; a bare
// "initializing" beside a populated node count reads as a stall.
assert.match(neuralMap, /'building layout'/);
assert.match(neuralMap, /rendererLifecycle\.health\.status === 'initializing'/);

// The existing bounded-load and renderer-recovery guarantees must survive.
assert.match(neuralMap, /LOAD UP TO|graphNodeLimit/);
const lifecycle = fs.readFileSync('src/features/neural-map/ui/neuralRendererLifecycle.ts', 'utf8');
assert.match(lifecycle, /setStatus\('ready'\)/);
assert.match(lifecycle, /'waiting-for-data'/);

// Occasional states stay out of the way: no row for a cleared graph, Filter closes the record panel it would cover,
// Whole Memory hides Build and leaves it as it was, and a count of one is singular.
assert.match(neuralMap, /graphUpdate==='Graph cleared'\|\|graphUpdate\.startsWith\('Updated '\)\?'sr-only'/);
// The shared selection owner clears the relation even on a null selection.
assert.match(neuralMap, /const setSelectedNode\s*=\s*useCallback\(\(node:[^)]*\)\s*=>\s*\{\s*cancelSelectionPan\(\);\s*setSelectedConnection\(null\);\s*setCurrentNode\(node\);/);
assert.match(neuralMap, /aria-label="Filter records"[^>]*onClick=\{\(\)\s*=>\s*\{[^}]*setSelectedNode\(null\);\s*setShowSourceFilter\(true\)/);
assert.match(neuralMap, /visible=\{buildVisible&&!wholeMemory\}/);
assert.match(neuralMap, /===1\?'Node':'Nodes'/);
assert.match(neuralMap, /===1\?'Link':'Links'/);
// The open map says its name in the map menu, and each map there can be renamed and deleted.
assert.match(neuralMap, /<MapPicker maps=\{neuralWorkspaces\.map\(workspace=>\(\{id:workspace\.id,name:workspace\.name,/);
assert.match(neuralMap, /onRename=\{renameWorkspace\}/);
const mapPicker = fs.readFileSync('src/features/neural-map/ui/MapPicker.tsx', 'utf8');
assert.match(mapPicker, /aria-label=\{`Delete \$\{map\.shown\}`\}/);
// A retained market view with nothing to show draws no card, and a saved map tab has one open button.
assert.match(fs.readFileSync('src/features/unified-memory/ui/MarketRecordContext.tsx', 'utf8'), /!view\.sourceRows\?\.length\) return null;/);
assert.match(fs.readFileSync('src/features/unified-files/ui/index.tsx', 'utf8'), /startsWith\('wm_app_data_neural-map-tabs_'\)/);

console.log('Neural Map state semantics contracts passed.');
