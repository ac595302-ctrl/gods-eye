// An interactive answer follows the app's look: its colours are written by the model while the app runs.
import assert from 'node:assert/strict';
import { lookCss, lookMarkup } from '../src/platform/theme/lookMarkup';
import { findColours, isBlueFamily } from '../src/platform/theme/themeColour';
import { RESEARCH_SCENE_THEME } from '../src/features/ask-ai/runtime/sceneTheme';

const answer = '<style>#add,.ex{color:#dbe8f4;background:#0b1725;border:1px solid #27394d}.up{color:#4fae7a}.a{--c:#56b6d4;background:linear-gradient(125deg,#101e31,#101827)}@media(max-width:650px){.ex{background:#163b50}}</style>'
  + '<p class="k" style="color:#84c9dc;width:34%">Rate #42 is <b>up</b></p><svg><rect fill="#2f8cff" stroke="#d64545"/></svg>';
const dark = lookMarkup(answer, 'dark');
// '#add' is a selector here, not a colour.
const blues = (text: string) => findColours(text.replaceAll('#add', '')).filter(colour => isBlueFamily(colour.rgb)).map(colour => colour.text);
assert.ok(blues(answer).length >= 8);
assert.deepEqual(blues(dark), [], 'Dark has no blue');
for (const kept of ['#add,.ex{', '#4fae7a', '#d64545', 'Rate #42 is <b>up</b>', 'width:34%', '@media(max-width:650px){']) assert.ok(dark.includes(kept), `kept: ${kept}`);
assert.equal(dark.replace(/#[0-9a-f]{6}/g, ''), answer.replace(/#[0-9a-f]{6}/g, ''), 'only colours change');
assert.equal(lookMarkup('<p style="color:#eee">a < b</p>', 'dark'), '<p style="color:#eee">a < b</p>');
assert.deepEqual(blues(lookCss(RESEARCH_SCENE_THEME, 'dark')), [], 'the frame has a dark style of its own');
// The house colours are a few named variables (22 Dec 2026): Blue shows every one of them as written.
assert.ok(blues(RESEARCH_SCENE_THEME).length >= 12);
assert.deepEqual(blues(lookCss(RESEARCH_SCENE_THEME, 'blue')), blues(RESEARCH_SCENE_THEME), 'Blue keeps every blue');
console.log('Answer look: written colours follow Blue and Dark, and nothing else changes.');
