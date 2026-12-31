import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SCENE_CODE_BYTES, validateSceneResult } from '../src/shared/researchScene';
import { splitAnswerVisuals } from '../src/features/ask-ai/runtime/answerVisuals';
import { DEFAULT_OVERVIEW_WIDGETS, parseWidgetLayout } from '../src/features/command-center/widgets/widgetLayout';
import { isSituationCard } from '../src/features/report-studio/runtime/reportCard';
import { situationWatchSchema } from '../src/features/world-map/ui/situation';
import { SituationCard, situationMap } from '../src/features/world-map/widgets/SituationCard';
import { situationCardScene } from '../src/features/world-map/widgets/situationCardScene';

// Synthetic records only. A static render checks both surfaces without a browser, provider or app profile.
const stamp = '2026-12-27T09:41:00Z', at = Date.parse(stamp);
const area = { west: 177, east: -179, south: -20, north: -16 };
const watch = situationWatchSchema.parse({
  area, words: ['private-query'], createdAt: stamp, question: 'Is the ferry running?', answer: 'unclear', checkedAt: stamp,
  verified: [
    { id: 'private-id', title: 'Service interrupted', at: '2026-12-25T07:00:00Z' },
    { id: 'internal-key', title: 'Ferry under repair', at: stamp, note: 'Personal note', canonicalRevisionId: 'article-version',
      url: 'https://example.org/not-in-card' },
  ],
});
assert.deepEqual(situationMap(area), {
  viewBox: '0 0 720 360',
  boxes: [{ x: 0, y: 212, width: 2, height: 8 }, { x: 714, y: 212, width: 6, height: 8 }],
});
for (const box of [
  { west: -180, east: 180, south: 87, north: 90 },
  { west: -179, east: -175, south: -90, north: -89.99 },
  { west: 67.32, east: 67.33, south: -4, north: -3 },
  { west: 180, east: -178, south: 0, north: 10 },
]) {
  const { viewBox, boxes } = situationMap(box);
  const [left, top, width, height] = viewBox.split(' ').map(Number);
  assert.equal(width, 2 * height);
  assert.ok(left >= 0 && top >= 0 && left + width <= 720 && top + height <= 360);
  for (const part of boxes) assert.ok(part.width > 0 && part.height > 0 && part.x >= left && part.y >= top &&
    part.x + part.width <= left + width && part.y + part.height <= top + height);
}
const props = { name: 'Harbour watch', changedAt: at, watch };
const report = { at, savedCitation: 'C5', checkedCitations: ['C2', 'C3'],
  reported: [{ citation: 'C4', title: 'Replacement due tomorrow', date: '2026-12-26' }], totalReported: 19 };
const summary = renderToStaticMarkup(createElement(SituationCard, props));
const detail = renderToStaticMarkup(createElement(SituationCard, { ...props, expanded: true }));
assert.match(summary, /Ferry under repair/);
assert.doesNotMatch(summary, /Updated 27 Dec/, 'avoid repeating an identical operator check time');
assert.match(renderToStaticMarkup(createElement(SituationCard, { ...props, changedAt: at + 60_000 })), /Updated 27 Dec/);
assert.doesNotMatch(summary, /Service interrupted|Replacement due tomorrow/);
assert.ok(detail.indexOf('Ferry under repair') < detail.indexOf('Service interrupted'));
assert.match(detail, /Service interrupted/);
assert.doesNotMatch(detail, /data-scene-source|other reports/);
assert.ok(!DEFAULT_OVERVIEW_WIDGETS.some(item => item.id === 'situation'), 'existing layouts remain unchanged');
for (const size of ['small', 'column', 'wide', 'large', 'full']) {
  const saved = [{ id: 'situation', size, variant: 'detail' }];
  assert.deepEqual(parseWidgetLayout(saved), saved);
}

// No dynamic execution: this scene always returns a JSON literal, with no reads or host authority.
function drawing(block: string) {
  const { visuals, text } = splitAnswerVisuals(block);
  assert.equal(text, '');
  assert.equal(visuals.length, 1);
  assert.equal(visuals[0].language, 'godseye-scene');
  const code = visuals[0].content;
  assert.ok(isSituationCard(code));
  assert.ok(new TextEncoder().encode(code).length <= SCENE_CODE_BYTES);
  const data = validateSceneResult(JSON.parse(code.slice(code.indexOf('return ') + 7)));
  assert.ok(data);
  assert.deepEqual(data.state, {});
  return data.html;
}
const picture = drawing(situationCardScene({ ...props, report }));
for (const output of [summary, detail, picture]) {
  assert.match(output, /Is the ferry running\?/);
  assert.match(output, /Not clear/);
  assert.match(output, /Operator checked 27 Dec 2026(?:,| at)? 09:41 UTC/);
  assert.match(output, /data-scene-world-land="true"/);
  assert.doesNotMatch(output, /private-query|private-id|internal-key|Personal note|article-version|example\.org/);
}
assert.match(picture, /data-scene-source="C3">Ferry under repair/);
assert.match(picture, /data-scene-source="C4">Replacement due tomorrow/);
assert.match(picture, /data-scene-source="C5">God’s Eye/);
assert.match(picture, /Watch location · crosses date line/);
assert.equal(picture.match(/<circle class="sit-location"/g)?.length, 2);
assert.match(picture, /Dated 2026-12-26/);
assert.match(picture, /Cited by report/);
assert.match(picture, /1<\/strong> other citation/);
assert.match(picture, /2<\/strong> checks cited/);
assert.match(picture, /Saved 27 Dec/);
assert.doesNotMatch(picture, /19<\/strong>|Feed snapshot/);
assert.doesNotMatch(picture, /data-scene-source="C2"/);
assert.match(picture, /aspect-ratio:16\/9/);

const hostile = situationCardScene({
  name: 'A ```\n [C999] <img src="x">', changedAt: at,
  watch: { area, words: [], createdAt: stamp, question: 'Open? </style><script>throw 0</script>', verified: [] },
  report: { ...report, checkedCitations: [], reported: [{ title: 'Update https://example.org/a?api_key=sensitive', citation: 'C1' }] },
});
assert.doesNotMatch(hostile, /\[C999\]|api_key|sensitive|<script>|<img/);
const unanswered = drawing(hostile);
assert.match(unanswered, /Not answered yet/);
assert.doesNotMatch(unanswered, /Operator checked|Dated |Verified by operator/);
assert.match(unanswered, /&lt;script&gt;/);
const regularQuestion = drawing(situationCardScene({ ...props, name: 'West African ports and the coastal supply route through Lagos',
  watch: { ...watch, question: 'Has access to the terminal reopened to cargo traffic?' }, report }));
assert.match(regularQuestion, /class="sit-card sit-picture sit-regular"/);
const long = '地'.repeat(200);
const wideQuestion = drawing(situationCardScene({ ...props, watch: { ...watch, question: long }, report }));
assert.ok(wideQuestion.includes(long));
assert.match(wideQuestion, /class="sit-card sit-picture sit-long"/);
console.log('World situation card geometry, widget layout, canonical citations, privacy and isolated drawing bounds passed.');
