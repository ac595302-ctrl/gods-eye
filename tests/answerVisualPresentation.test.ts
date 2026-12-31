import assert from 'node:assert/strict';
import { splitAnswerVisuals, scenePresentationText } from '../src/features/ask-ai/runtime/answerVisuals';
const original = 'A source-backed conclusion [C1].\n\n![An actual source photo](https://publisher.test/photo.jpg)\n\nDetails follow.\n\n```godseye-ui\n{"version":1,"kind":"graph","title":"Connections","items":[{"id":"a","label":"A"}]}\n```\n\nStill free-form prose.';
const separated = splitAnswerVisuals(original);
assert.equal(separated.visuals.length, 2); assert.equal(separated.visuals[0].kind, 'image'); assert.equal(separated.visuals[0].quote, 'A source-backed conclusion [C1].'); assert.equal(separated.visuals[1].language, 'godseye-ui');
assert.match(separated.text, /Still free-form prose/); assert.doesNotMatch(separated.text, /publisher.test\/photo|godseye-ui/); assert.match(original, /publisher.test\/photo/, 'original model receipt is untouched');
assert.equal(splitAnswerVisuals('No visual needed.').visuals.length, 0);
assert.equal(splitAnswerVisuals('```godseye-ui\npartial streaming data').visuals.length, 0, 'incomplete streaming fence is not fabricated into an artifact');
console.log('Split visual presentation preserves full receipts, prose, citations and exact adjacent-answer anchors.');

const body='const html = `<button data-scene-event="pick">Select</button>`; return {html,state:state};';
const mislabeled='Lead.\n\n```javascript\n'+body+'\n```\nMore detail.';
assert.equal(splitAnswerVisuals(mislabeled).visuals[0].language,'javascript','generic artifact extraction never upgrades code');
assert.equal(splitAnswerVisuals(scenePresentationText(mislabeled)).visuals[0].content,body,'scene presentation retains exact body bytes');
assert.equal(splitAnswerVisuals(scenePresentationText(mislabeled)).visuals[0].language,'godseye-scene');
for(const code of ['console.log(1);', 'return {html:"<p>Static</p>",state};',body.slice(0,-9),body+'x'.repeat(17000)]){const input='```js\n'+code+'\n```';assert.equal(scenePresentationText(input),input);}
assert.equal(scenePresentationText('```godseye-scene\nreturn {html:"",state:{}};\n```\n'+mislabeled),'```godseye-scene\nreturn {html:"",state:{}};\n```\n'+mislabeled,'explicit scene contract takes precedence');

const functionBody='function(data,state,event){ const html=`<button data-scene-event="pick">Select</button>`; return {html,state:{selected:"one"}}; }';
assert.equal(splitAnswerVisuals(scenePresentationText('```javascript\n'+functionBody+'\n```')).visuals[0].language,'godseye-scene','A complete authored function can carry nested scene state');
assert.equal(splitAnswerVisuals(scenePresentationText('```javascript\n'+functionBody+'\n```')).visuals[0].content,functionBody);
