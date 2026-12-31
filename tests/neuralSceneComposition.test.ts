import assert from 'node:assert/strict';
import {
  addConstructToScene,
  canRedoScene,
  canUndoScene,
  composeBuiltConstructScenes,
  composedSceneParentRecordIds,
  composedSceneStateSchema,
  computeEffectiveCanonicalPositions,
  constructDeclaredNodeCount,
  createEmptySceneHistory,
  groupCanonicalRecordsIntoConstruct,
  moveCanonicalNodePresentation,
  redoSceneEdit,
  refineConstructInScene,
  resetCanonicalNodePresentation,
  summarizeSceneForAnalysis,
  transformConstructInScene,
  undoSceneEdit,
  ungroupConstructInScene,
} from '../src/shared/neuralSceneComposition';
import { readNodeConstruct, nodeConstructSearchText } from '../src/shared/nodeConstruct';
import { rubberDuckSpec, softCanopyTreeSpec } from '../src/components/nodeEngine/translators/goldenObjects';
import { turbofanSpec } from '../src/components/nodeEngine/translators/turbofanSpec';
import { buildSceneFromSpec as buildSpec } from '../src/components/nodeEngine/buildSceneFromSpec';
import { sceneCount } from '../src/components/nodeEngine/nodeScene';

// 1. Multi-construct composition (Ring + Shield style independent constructs).
let history = createEmptySceneHistory('Ring and shield test');
const duck = rubberDuckSpec();
const engine = turbofanSpec();

history = addConstructToScene(history, { constructId: 'c-duck', label: 'Rubber duck', spec: duck, offset: [-2, 0, 0] });
history = addConstructToScene(history, { constructId: 'c-engine', label: 'Turbofan', spec: engine, offset: [3, 0, 0] });

assert.equal(history.present.constructs.length, 2);
assert.equal(canUndoScene(history), true);
assert.equal(canRedoScene(history), false);

// 2. Transform only c-engine -> c-duck stays untouched.
history = transformConstructInScene(history, 'c-engine', { offset: [5, 1.5, 0], scale: 1.2 });
assert.deepEqual(history.present.constructs[0].offset, [-2, 0, 0]);
assert.deepEqual(history.present.constructs[1].offset, [5, 1.5, 0]);
assert.equal(history.present.constructs[1].scale, 1.2);

// 3. Independent construct refinement: refine c-duck -> c-engine spec and transform stay identical.
const beforeEngineJson = JSON.stringify(history.present.constructs[1]);
const refinedDuck = { ...duck, title: 'Refined emerald duck', summary: 'Updated silhouette with intact sibling construct.' };
history = refineConstructInScene(history, 'c-duck', refinedDuck, 'Refined emerald duck');
assert.equal(history.present.constructs[0].spec?.title, 'Refined emerald duck');
assert.equal(JSON.stringify(history.present.constructs[1]), beforeEngineJson, 'sibling construct is untouched by isolated refinement');

// 4. Undo / Redo across refinement and transform.
const undone = undoSceneEdit(history);
assert.equal(undone.present.constructs[0].spec?.title, duck.title, 'undo restores prior construct spec');
assert.equal(canRedoScene(undone), true);
const redone = redoSceneEdit(undone);
assert.equal(redone.present.constructs[0].spec?.title, 'Refined emerald duck', 'redo reapplies refinement');

// 5. Locked construct ignores transform and refinement edits.
history = transformConstructInScene(redone, 'c-duck', { locked: true });
const attemptedTransform = transformConstructInScene(history, 'c-duck', { offset: [99, 99, 99] });
assert.deepEqual(attemptedTransform.present.constructs[0].offset, [-2, 0, 0], 'locked construct ignores move');
history = transformConstructInScene(history, 'c-duck', { locked: false });

// 6. Reversible canonical record grouping & ungrouping (never merges entity IDs).
const basePositions = new Map<string, [number, number, number]>([
  ['wmobj_person_1', [10, 20, 0]],
  ['wmobj_org_2', [30, 40, 0]],
]);
history = groupCanonicalRecordsIntoConstruct(history, {
  constructId: 'g-team',
  label: 'Harbor actors',
  memberRecordIds: ['wmobj_person_1', 'wmobj_org_2'],
});
history = transformConstructInScene(history, 'g-team', { offset: [15, -5, 0] });

const effectiveGrouped = computeEffectiveCanonicalPositions(history.present, basePositions);
assert.deepEqual(effectiveGrouped.get('wmobj_person_1'), [25, 15, 0]);
assert.deepEqual(effectiveGrouped.get('wmobj_org_2'), [45, 35, 0]);

// Ungroup preserves accumulated presentation offsets on each distinct canonical ID.
history = ungroupConstructInScene(history, 'g-team', basePositions);
assert.equal(history.present.constructs.some((c) => c.constructId === 'g-team'), false);
assert.deepEqual(history.present.nodeOverrides['wmobj_person_1']?.position, [25, 15, 0]);
assert.deepEqual(history.present.nodeOverrides['wmobj_org_2']?.position, [45, 35, 0]);

// 7. Individual data-positioned canonical node presentation move & reset.
history = moveCanonicalNodePresentation(history, {
  objectId: 'wmobj_geo_port',
  position: [120, 80, 0],
  originalPosition: [100, 50, 0],
  isDataPositioned: true,
});
assert.equal(history.present.nodeOverrides['wmobj_geo_port']?.isDataPositioned, true);
const summary = summarizeSceneForAnalysis(history.present);
assert.match(summary, /data-positioned record; presentation-only offset/);

const resetResult = resetCanonicalNodePresentation(history, 'wmobj_geo_port');
assert.deepEqual(resetResult.restoredPosition, [100, 50, 0]);
assert.equal(resetResult.history.present.nodeOverrides['wmobj_geo_port'], undefined);
history = resetResult.history;

// 8. Combined Three.js scene buffer assembly and constructVersion:3 canonical contract.
const duckBuilt = buildSpec(refinedDuck);
const engineBuilt = buildSpec(engine);
const combined = composeBuiltConstructScenes(
  [
    { construct: history.present.constructs[0], scene: duckBuilt },
    { construct: history.present.constructs[1], scene: engineBuilt },
  ],
  history.present.title,
)!;
assert.ok(combined);
assert.equal(
  sceneCount(combined),
  constructDeclaredNodeCount(history.present.constructs[0]) + constructDeclaredNodeCount(history.present.constructs[1]),
);

const parsedState = composedSceneStateSchema.parse(history.present);
const savedPayload = {
  content: {
    constructVersion: 3,
    composedScene: parsedState,
    layoutRecordIds: ['wmobj_person_1', 'wmobj_org_2'],
    request: 'Compose duck and engine',
    evidenceIds: [],
    memoryRecordIds: [],
  },
};
const decoded = readNodeConstruct(savedPayload)!;
assert.ok(decoded?.composedScene);
assert.equal(decoded.composedScene.constructs.length, 2);
const searchText = nodeConstructSearchText(savedPayload)!;
assert.match(searchText, /Refined emerald duck/);
assert.match(searchText, /Turbofan/);

console.log('Neural Map multi-construct scene composition, isolated construct refinement, undo/redo, reversible record grouping, data-positioned node overrides, and v3 canonical contract passed.');

// Saved private geometry is a canonical parent even when its child spec is inline.
const privateComposition = structuredClone(history.present);
privateComposition.constructs[0].sharedAssetRef = {recordId:'wmobj_private_construct',sourceId:'wm_private_source',namespace:'private-original'};
assert.ok(composedSceneParentRecordIds(privateComposition).includes('wmobj_private_construct'));
assert.equal(composedSceneParentRecordIds(privateComposition,['wmobj_private_construct']).filter(id=>id==='wmobj_private_construct').length,1);
assert.throws(()=>composedSceneParentRecordIds(privateComposition,Array.from({length:201},(_,i)=>'parent-'+i)),/more than 200 canonical parents/);


// Transforming a construct must keep its render materials and scale its trim
// into the same fitted coordinate system as the positions in the merged buffer.
const treeSpec = softCanopyTreeSpec();
treeSpec.parts.push({ id: 'base-box', label: 'Rounded base', group: 'bark', shape: 'box', size: [1, .4, 1], fillet: .12, at: [0, -.5, 0], count: 400, details: [] });
const tree = buildSpec(treeSpec);
const transform = { ...history.present.constructs[0], offset: [1, 0, 0] as [number,number,number], scale: 1.5 };
const transformedTree = composeBuiltConstructScenes([{ construct: transform, scene: tree }])!;
const soft = tree.groups!.find(group => group.material === 'soft' && group.softAspect !== undefined)!;
const transformedSoft = transformedTree.groups!.find(group => group.id === transform.constructId + ':' + soft.id)!;
assert.equal(transformedSoft.material, 'soft');
assert.equal(transformedSoft.softAspect, soft.softAspect);
const box = tree.cloud!.parts.findIndex(part => part.round !== undefined);
assert.ok(box >= 0);
const worldScale = tree.formations[0].fit!.scale * transform.scale;
assert.equal(transformedTree.cloud!.parts[box].round, tree.cloud!.parts[box].round! * worldScale);
const loft = tree.cloud!.parts.findIndex(part => part.roundEdges !== undefined);
assert.ok(loft >= 0);
assert.deepEqual(transformedTree.cloud!.parts[loft].roundEdges, tree.cloud!.parts[loft].roundEdges!.map(radius => radius * worldScale));
