// Drawings that a model writes follow the app's own look (owner, 22 Dec 2026).
import assert from 'node:assert/strict';
import { houseCss, houseHues } from '../src/features/ask-ai/runtime/sceneHouseCss';

const css = houseCss('.a{font:15px/1.5 system-ui;color:#dbe7f2;padding:18px;background:linear-gradient(125deg,rgba(1,2,3,.5),#0a1421);border-radius:15px}.k{font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#8eb4cc}.d{box-shadow:0 0 10px #51c5dc;height:8px}.n{border-left:3px solid #f80;font-weight:800}');
assert.equal(css, '.a{font:15px/1.5 ui-sans-serif,system-ui,sans-serif;color:#dbe7f2;padding:18px;background:none;border-radius:15px}.k{font-size:12px;color:#8eb4cc}.d{height:8px}.n{font-weight:600}');
for (const kept of ['.scale{background:linear-gradient(90deg,#fde0b0,#d64545)}', '.bar{width:42%;background:#4fae7a}', 'border-left:1px solid #26364a', 'display:grid;gap:12px'])
  assert.equal(houseCss(kept), kept, `kept: ${kept}`);
assert.equal(houseCss('background:linear-gradient(to right,#101827,#0a1421)'), 'background:none', 'a dark left-to-right panel is decoration');
assert.equal(houseCss('font:650 10px Georgia, serif'), 'font:650 12px ui-sans-serif,system-ui,sans-serif');
// The app has no green or teal (owner, 22 Dec 2026): a green mark becomes the app's blue, or the second colour beside a blue.
import { toOklch, findColours } from '../src/platform/theme/themeColour';
const hues = (markup: string) => findColours(markup).map(colour => Math.round(toOklch(colour.rgb)[2]));
const one = houseHues('<style>#add{color:#dbe8f4}</style><rect fill="#2fb58f"/><i style="background:#1f8a6b;width:62%"></i>');
assert.deepEqual(hues(one.replace('#add', '')).slice(1).every(hue => hue > 240 && hue < 262), true, one);
assert.match(one, /width:62%/); assert.notEqual(findColours(one)[2].text, findColours(one)[3].text, 'two steps of a scale stay two steps');
const two = houseHues('<rect fill="#3f8cff"/><rect fill="#2fb58f"/>');
assert.match(two, /#3f8cff/); assert.ok(hues(two)[1] > 60 && hues(two)[1] < 90, two);
const kept = '<rect fill="#e89298"/><rect fill="var(--accent)"/><p style="color:#8fd3f5">a</p>'; assert.equal(houseHues(kept), kept);
console.log('Drawing styles: our type, readable sizes, no glow, no side lines; layout and data colours stay.');
