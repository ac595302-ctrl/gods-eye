import assert from 'node:assert/strict';
import {countKinds, missingSide, ownershipKind, ownWording, factualityKind, OWNERSHIP_KINDS} from '../src/features/global-feed/ui/coverageBreakdown';

assert.equal(missingSide({left: 0, center: 2, right: 3, unknown: 4}), 'left', 'three right-leaning publishers and no left-leaning one');
assert.equal(missingSide({left: 4, center: 0, right: 0, unknown: 0}), 'right');
assert.equal(missingSide({left: 0, center: 5, right: 2, unknown: 9}), null, 'two on one side is too few to call a gap');
assert.equal(missingSide({left: 1, center: 0, right: 6, unknown: 0}), null, 'both sides carried it');

assert.equal(ownershipKind({source: 'x', ownership: 'public company / Murdoch family control'} as never), 'public-company');
assert.equal(ownershipKind({source: 'x', ownership: 'private media company'} as never), 'private');
assert.equal(ownershipKind({source: 'x', ownership: 'trust-owned media'} as never), 'nonprofit');
assert.equal(ownershipKind({source: 'x', ownership: 'state-funded media network'} as never), 'state-funded');
assert.equal(ownershipKind({source: 'x', ownership: 'public broadcaster'} as never), 'public-broadcaster');
assert.equal(ownershipKind({source: 'x'} as never), 'unknown', 'no record is not recorded, never a guess');
assert.equal(factualityKind({source: 'x', factualityRating: 'mostly-factual'} as never), 'mostly-factual');
assert.equal(factualityKind({source: 'x', factualityRating: 'excellent'} as never), 'unknown');
const counts = countKinds([{source: 'a', ownership: 'private ownership'}, {source: 'b'}, {source: 'c', ownership: 'private media company'}] as never[], OWNERSHIP_KINDS, ownershipKind);
assert.equal(counts.private, 2); assert.equal(counts.unknown, 1); assert.equal(counts['public-company'], 0);

const others = ['Abdul El-Sayed clashes with Sky News presenter ahead of historic Senate win', 'Piers Morgan calls Abdul El-Sayed pathetic after Sky News clash'];
const parts = ownWording('Democratic Star Abdul El-Sayed Grabs British Journalist', others);
assert.deepEqual(parts.filter(part => part.own).map(part => part.text), ['Democratic Star', 'Grabs British Journalist'], 'the words no other headline uses');
assert.equal(parts.map(part => part.text).join(''), 'Democratic Star Abdul El-Sayed Grabs British Journalist', 'the headline is kept whole');
assert.deepEqual(ownWording('A pattern of hostile exchanges with reporters draws scrutiny', ['x y z', 'Reporters draws scrutiny']).filter(part => part.own).map(part => part.text),
  ['pattern of hostile exchanges'], 'one short common word joins two own words; two runs at most');
assert.deepEqual(ownWording('Only one other headline', ['Something else']), [{text: 'Only one other headline', own: false}], 'one other headline compares nothing');
console.log('Coverage breakdown: one-sided coverage, factuality, ownership kinds and own wording.');
assert.deepEqual(ownWording('Shot 10 times in five seconds: border agent charged with murder', ['Border agent charged with murder in killing', 'Agent charged with murder over shooting']).filter(part => part.own),
  [], 'a plain detail ("times in five seconds") is another angle, not framing (owner, 17 Dec 2026)');
const skydive = ['OpenAI launches Skydive, a much faster way for ChatGPT to use your Mac', 'What is OpenAI\'s Skydive, and how does it let ChatGPT run your computer?', 'OpenAI Launches Skydive for Real-Time Mac Control in ChatGPT'];
assert.deepEqual(ownWording('OpenAI claims ChatGPT will use your computer faster than you can with Skydive', skydive).filter(part => part.own).map(part => part.text), ['claims'],
  'a loaded word is framing on its own: "claims" doubts the company\'s own account');
assert.deepEqual(ownWording('OpenAI launches Skydive in ChatGPT: How the new AI feature can control your computer, send emails and edit files', skydive).filter(part => part.own), [],
  'features the others do not list are another angle, not framing');
assert.deepEqual(ownWording('Explainer-What is OpenAI\'s Skydive, and how does it let ChatGPT run your computer?', skydive).filter(part => part.own), [],
  'a label joined by a hyphen is not a compound modifier');
assert.deepEqual(ownWording('Attorney explains what the charges against the agent mean', ['Border agent charged with murder in killing', 'Agent charged with murder over shooting']).filter(part => part.own), [],
  'who explains the story is another angle');
assert.deepEqual(ownWording('Watch: officials take questions, share details', ['Border agent charged with murder', 'Agent charged over shooting']).filter(part => part.own), [],
  'a headline that shares almost nothing is another angle: nothing is marked');
assert.deepEqual(ownWording('Agent faces second-degree murder charge', ['Agent faces murder charge', 'Agent charged with murder']).filter(part => part.own).map(part => part.text), ['second-degree'],
  'one hyphenated word is enough');
console.log('Own wording: only loaded words and compound modifiers; other angles unmarked.');

{
  const {coverageTimeline} = await import('../src/features/global-feed/ui/coverageBreakdown');
  const line = coverageTimeline([
    {publisher: 'B', bucket: 'left', records: [{pubDate: '2026-12-15T12:00:00Z'}, {pubDate: '2026-12-15T09:00:00Z'}]},
    {publisher: 'A', bucket: 'center', records: [{pubDate: '2026-12-15T10:30:00Z'}]},
    {publisher: 'C', bucket: 'right', records: [{pubDate: ''}, {}]},
    {publisher: 'D', bucket: 'unknown', records: [{pubDate: 'not a date'}]},
  ]);
  assert.deepEqual(line.entries.map(entry => entry.publisher), ['B', 'A'], 'oldest first, at each publisher\'s earliest article');
  assert.equal(line.undated, 2, 'publishers without a readable date are counted, never dated');
  assert.equal(line.spanMs, 90 * 60_000);
  assert.deepEqual(line.entries.map(entry => entry.dayOnly), [false, false]);
  const day = coverageTimeline([{publisher: 'E', bucket: 'left', records: [{pubDate: '2026-12-15'}]}]);
  assert.equal(day.entries[0].dayOnly, true, 'a date without a time keeps day precision');
  console.log('Coverage timeline: publishers once, earliest article first, undated counted apart.');
}
