import assert from 'node:assert/strict';
import {COHESIVE_SCENE_INSTRUCTIONS} from '../src/features/ask-ai/runtime/cohesiveSceneInstructions';
assert.match(COHESIVE_SCENE_INSTRUCTIONS,/ONE reading flow/);
assert.match(COHESIVE_SCENE_INSTRUCTIONS,/complete prose conversation/);
assert.match(COHESIVE_SCENE_INSTRUCTIONS,/full available width at every size/);
assert.match(COHESIVE_SCENE_INSTRUCTIONS,/Conversation returns to the retained prose without running the model again/);
assert.match(COHESIVE_SCENE_INSTRUCTIONS,/never generated quotes/);
assert.match(COHESIVE_SCENE_INSTRUCTIONS,/ge-story-row/);
assert.match(COHESIVE_SCENE_INSTRUCTIONS,/not necessarily one dominant diagram/);
assert.match(COHESIVE_SCENE_INSTRUCTIONS,/Checkbox inputs emit/);
assert.match(COHESIVE_SCENE_INSTRUCTIONS,/data\.width/);
assert.match(COHESIVE_SCENE_INSTRUCTIONS,/Only show geography\/routes\/quantities actually supported/);
assert.match(COHESIVE_SCENE_INSTRUCTIONS,/No large title repeated/);
// 25 Dec 2026: the models choose the form; the kit gives them colours, areas and labels, and nothing asks for small plain drawings.
assert.match(COHESIVE_SCENE_INSTRUCTIONS,/YOU ARE THE DESIGNER/);
assert.match(COHESIVE_SCENE_INSTRUCTIONS,/var\(--third\), var\(--fourth\) and var\(--fifth\)/);
assert.match(COHESIVE_SCENE_INSTRUCTIONS,/url\(#ge-fade\)/);
assert.match(COHESIVE_SCENE_INSTRUCTIONS,/data-tip=/);
assert.doesNotMatch(COHESIVE_SCENE_INSTRUCTIONS,/Small forms are good|at most two colours|not an SVG;/);
// 26 Dec 2026: the first real run drew zones of a pitch as a list of bars.
assert.match(COHESIVE_SCENE_INSTRUCTIONS,/draw that thing in clean outline and put each value in its place/);
console.log('Cohesive answer contract: one reading flow, composed responsive primitives, meaningful controls and unchanged evidence authority passed.');
