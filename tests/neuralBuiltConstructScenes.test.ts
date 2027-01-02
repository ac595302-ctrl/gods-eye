import assert from 'node:assert/strict';
import { BuiltConstructScenes } from '../src/features/neural-map/ui/builtConstructScenes';
import { buildSceneFromSpec } from '../src/components/nodeEngine/buildSceneFromSpec';
import { nodeSceneSpecSchema } from '../src/shared/nodeSceneSpec';
import {
  addConstructToScene, canRedoScene, canUndoScene, composeBuiltConstructScenes, composedSceneStateSchema, createEmptySceneHistory,
  createSceneHistoryFromConstruct, redoSceneEdit, removeConstructFromScene, undoSceneEdit,
  groupCanonicalRecordsIntoConstruct, MAX_COMPOSED_CONSTRUCTS,
} from '../src/shared/neuralSceneComposition';

const spec = nodeSceneSpecSchema.parse({
  version: 1, title: 'Test solid', summary: 'Small deterministic local geometry.', space: 'object', units: 'mm',
  basis: {kind: 'illustration', note: 'Fixture'}, groups: [{id: 'body', label: 'Body', color: '#334455'}],
  parts: [{id: 'box', label: 'Box', group: 'body', shape: 'box', size: [4, 2, 1], at: [5, 6, 7], count: 100}],
  arrangements: [{id: 'built', label: 'Built', description: 'As built.', axes: [{label: 'Shape'}], layout: 'as-built'}],
});
const specKey = JSON.stringify(spec), geometry = buildSceneFromSpec(spec);
const construct = (constructId: string) => ({constructId, label: constructId, spec, visible: true, locked: false,
  offset: [0, 0, 0] as [number, number, number], scale: 1});
const replacement = new BuiltConstructScenes();
for (let i = 0; i < 100; i++) {
  const id = `replacement-${i}`;
  replacement.set(id, {specKey, scene: {...geometry}});
  replacement.retain(createSceneHistoryFromConstruct(construct(id)));
  assert.equal(replacement.size, 1, 'opening another stand-alone construct releases the retired geometry');
  if (i) assert.equal(replacement.get(`replacement-${i - 1}`), undefined);
}

const cache = new BuiltConstructScenes();
let history = createEmptySceneHistory();
for (let i = 0; i < 120; i++) {
  const id = `preset-${i}`;
  history = addConstructToScene(history, construct(id));
  cache.set(id, {specKey, scene: {...geometry}});
  cache.retain(history);
  history = removeConstructFromScene(history, id);
  cache.retain(history);
  assert.ok(cache.size <= 41, 'the reachable Undo history bounds repeated add/remove geometry');
}
assert.equal(cache.get('preset-0'), undefined, 'geometry beyond the Undo window is released');

const cached = cache.get('preset-119')!;
history = undoSceneEdit(history);
cache.retain(history);
const restored = history.present.constructs[0];
const work = cache.begin();
const rebuilt = await cache.getOrBuild(restored.constructId, specKey, work.signal, async () => {
  assert.fail('Undo should reuse its original generated geometry');
});
work.finish();
assert.equal(rebuilt, cached.scene);
assert.equal(composeBuiltConstructScenes([{construct: restored, scene: rebuilt}]), cached.scene);
assert.deepEqual(rebuilt.formations[0].fit, geometry.formations[0].fit, 'Undo and export keep the exact formation fit');
history = redoSceneEdit(history);
cache.retain(history);
assert.equal(history.present.constructs.length, 0);
assert.equal(canUndoScene(history), true, 'removal of the last construct leaves an available Undo action');
assert.equal(cache.get(restored.constructId)?.scene, rebuilt, 'Redo leaves the valid Undo geometry available');

// A worker may finish just as a different construct is selected. It cannot
// repopulate the retired cache or disarm the newer composition cancellation.
const stale = cache.begin();
let resolveStale!: (scene: typeof geometry) => void;
const unfinished = cache.getOrBuild('retired-worker', specKey, stale.signal, () => new Promise(resolve => {resolveStale = resolve;}));
const rejected = assert.rejects(unfinished, {name: 'AbortError'});
cache.updateHistory(history, createSceneHistoryFromConstruct(construct('new')));
const current = cache.begin();
resolveStale(geometry);
await rejected;
stale.finish();
assert.equal(cache.get('retired-worker'), undefined);
assert.equal(cache.size, 0, 'replacement releases even completed geometry from the old history');
assert.equal(current.signal.aborted, false);
cache.clear();
assert.equal(current.signal.aborted, true, 'closing the scene still cancels the current composition');

const external = new AbortController(), stopped = cache.begin(external.signal);
external.abort();
await assert.rejects(cache.getOrBuild('stopped', specKey, stopped.signal, async () => geometry), {name: 'AbortError'});
stopped.finish();
assert.equal(cache.get('stopped'), undefined);

// The UI's interactive preset and record-group actions must observe the same
// capacity as an exported or retained composed scene.
let full = createEmptySceneHistory();
for (let i = 0; i < MAX_COMPOSED_CONSTRUCTS; i++) full = addConstructToScene(full, construct(`full-${i}`));
assert.equal(full.present.constructs.length, 24);
assert.equal(composedSceneStateSchema.safeParse(full.present).success, true);
assert.equal(addConstructToScene(full, construct('over')).present, full.present);
assert.equal(groupCanonicalRecordsIntoConstruct(full, {constructId: 'over-group', label: 'Records', memberRecordIds: ['record-id']}).present, full.present);
const legacyOver = {...full.present, constructs: [...full.present.constructs, construct('over')]};
assert.equal(composedSceneStateSchema.safeParse(legacyOver).success, false);
const reduced = removeConstructFromScene({past: [], present: legacyOver, future: []}, 'over');
assert.equal(reduced.present.constructs.length, 24);
assert.equal(canUndoScene(reduced), false, 'an old over-capacity draft cannot return above the schema limit');
assert.equal(undoSceneEdit(reduced), reduced);
const invalidRedo = {...full, future: [legacyOver]};
assert.equal(canRedoScene(invalidRedo), false);
assert.equal(redoSceneEdit(invalidRedo), invalidRedo);
const validUndo = removeConstructFromScene(full, 'full-0');
assert.equal(undoSceneEdit(validUndo).present.constructs.length, 24, 'valid Undo remains available at the capacity limit');
console.log('Built geometry follows the reachable scene history, preserves Undo fit, and rejects obsolete workers.');
