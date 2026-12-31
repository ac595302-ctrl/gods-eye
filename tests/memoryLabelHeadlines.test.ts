import assert from 'node:assert/strict';
import { sanitizeWorldMemoryLabel } from '../src/features/unified-memory/runtime/worldMemoryEngine';

// Native check on nov24z (25 Nov 2026): NASA's "APOD: 2026 November 25 – SPHEREx Seeing Through Dust" failed automatic
// delivery on every pass ("A readable object label is required"): a "Key: value" headline whose value starts with a year
// was taken for a serialized field. A lone literal or number is still a machine fragment; a sentence is a headline.
for (const headline of ['APOD: 2026 November 25 – SPHEREx Seeing Through Dust', 'Update: 3 dead in storm', 'NASA: 2 astronauts return', 'Opinion: 10 lessons from the vote'])
  assert.equal(sanitizeWorldMemoryLabel(headline, 220), headline, headline);
for (const fragment of ['count: 5', 'score: 5,', 'status: true', 'name: null', 'Year: 2026', 'value: "x"', 'data: {"a":1}', 'id: 12345'])
  assert.equal(sanitizeWorldMemoryLabel(fragment, 220), '', fragment);
console.log('Memory labels: headlines that start with a number after "Key:" are readable; lone literals and numbers are not.');

// Since the no-cut-off rule (4 Dec 2026) a label over its bound keeps only whole sentences that fit. A one-sentence
// headline longer than a caption bound then lost its title: the map drew "evidence · o1", a story group lost its shared
// wording, and a title over 140 characters was not drawn at all. A record title is kept whole up to a headline's length;
// an entity name found in text keeps the strict rule.
{
  const { isRenderableWorldMemoryNode, WHOLE_HEADLINE_MAX } = await import('../src/features/unified-memory/runtime/worldMemoryEngine');
  const { projectWorldMemoryGraph } = await import('../src/features/neural-map/runtime/canonicalGraphProjection');
  const headline = 'Recorded astronomy publication 1: Webb reveals infrared Carina nebula';
  assert.ok(headline.length > 68);
  assert.equal(sanitizeWorldMemoryLabel(headline, 68), '', 'without the option, nothing (entity names)');
  assert.equal(sanitizeWorldMemoryLabel(headline, 68, { wholeHeadline: true }), headline, 'a title stays whole');
  assert.equal(sanitizeWorldMemoryLabel('First whole sentence. A second sentence that is far too long to fit the bound here.', 30, { wholeHeadline: true }), 'First whole sentence.', 'whole sentences that fit still win');
  const body = 'word '.repeat(70).trim();
  assert.ok(body.length > WHOLE_HEADLINE_MAX);
  assert.equal(sanitizeWorldMemoryLabel(body, 68, { wholeHeadline: true }), '', 'body copy is not a title');
  const long = 'A one-sentence report title that runs on well past one hundred and forty characters because the publisher writes very long headlines for search';
  assert.ok(long.length > 140);
  assert.equal(isRenderableWorldMemoryNode({ kind: 'evidence', label: long }), true, 'a long title is still drawn');
  const graph = projectWorldMemoryGraph({ nodes: [
    { id: 'a', nodeKey: 'object:a', sourceId: 's', label: headline, kind: 'evidence', weight: 1, metadata: { objectType: 'document', graphSeed: true } },
    { id: 'b', nodeKey: 'object:b', sourceId: 's', label: 'Infrared astronomy', kind: 'entity', weight: 1, metadata: { objectType: 'concept' } },
  ], edges: [] } as never);
  assert.equal(graph.nodes.find(node => node.id === 'object:a')?.name, headline, 'the map names the article by its whole title');
  console.log('Memory labels: a long one-sentence title stays whole on the map and in Memory; entity names keep the strict bound.');
}

// A quotation inside a title keeps both its marks; marks around the whole label, or without a partner, are noise.
for (const [given, kept] of [
  ["WATCH: Radio City Rockettes bring Christmas magic to 'GMA'", "WATCH: Radio City Rockettes bring Christmas magic to 'GMA'"],
  ['"First" and "Last"', '"First" and "Last"'], ['"Quiet Harbor"', 'Quiet Harbor'], ["'Quiet Harbor", 'Quiet Harbor'], ['Quiet Harbor"', 'Quiet Harbor'],
  ['`"Quiet Harbor"`', 'Quiet Harbor'], ["Nation's 'Quiet Harbor'", "Nation's 'Quiet Harbor'"], ["'Quiet Harbor' opens", "'Quiet Harbor' opens"], ["the teachers'", 'the teachers'], ['"', ''],
]) assert.equal(sanitizeWorldMemoryLabel(given, 220), kept, given);
console.log('Memory labels: quotation marks that belong to words in a title stay.');
