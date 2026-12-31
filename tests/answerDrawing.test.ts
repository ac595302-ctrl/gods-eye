// "Draw me how …" gives a drawing, not its code (owner, 22 Dec 2026).
import assert from 'node:assert/strict';
import { requestsNewsVisual } from '../src/shared/newsResearchIntent';
import { scenePresentationText, splitAnswerVisuals } from '../src/features/ask-ai/runtime/answerVisuals';

for (const asked of ['Draw me how UK government borrowing in November compares with last year.', 'Can you plot the vote by state?', 'Show me a graph of the oil price', 'How did it develop? Show it as a timeline', 'Please sketch how the canal closure moves ships'])
  assert.ok(requestsNewsVisual(asked), asked);
for (const plain of ['Did the match end in a draw?', 'Could this draw the US into a war?', 'What lessons can they draw from the vote?', 'Draw a conclusion from these stories', 'What changed since yesterday?', 'No chart please, just tell me'])
  assert.ok(!requestsNewsVisual(plain), plain);

const picture = '<svg viewBox="0 0 10 10">\n  <text x="1" y="2">£8.7bn "net"</text>\n</svg>';
const shown = scenePresentationText('Less than last year.\n\n```svg\n' + picture + '\n```\n\nThe catch follows.');
const scenes = splitAnswerVisuals(shown).visuals.filter(item => item.language === 'godseye-scene');
assert.equal(scenes.length, 1);
assert.deepEqual(new Function(scenes[0].content)(), { state: {}, html: picture }, 'the picture reaches the drawing unchanged');
assert.match(shown, /Less than last year\.[\s\S]*The catch follows\.$/);
const both = 'A.\n\n```godseye-scene\nreturn {state:{},html:"<p>1</p>"}\n```\n\n```svg\n' + picture + '\n```';
assert.equal(splitAnswerVisuals(scenePresentationText(both)).visuals.filter(item => item.language === 'godseye-scene').length, 2, 'an answer can have more than one drawing');
const large = 'A.\n\n```svg\n<svg>' + 'x'.repeat(33 * 1024) + '</svg>\n```';
assert.equal(scenePresentationText(large), large, 'over the limit it stays code');
console.log('A drawing that was asked for is drawn.');
