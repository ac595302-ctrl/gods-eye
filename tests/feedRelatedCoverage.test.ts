import assert from 'node:assert/strict';
import { coversQuestion, mentions } from '../src/features/global-feed/server/search/feedSearch';
import { relatedByWords } from '../src/shared/questionCoverage';

// A question finds reports that say the same in other words, and not reports that share one word.
const reports = {
  nyt: 'Canada Warns It Could Suspend Some Online Services After Possible A.I. Attack', npr: 'Canadian government detects suspected AI-assisted cyberattack',
  bus: 'Canada Post workers return after strike', net: 'International internet firms report earnings', ukraine: 'Ukrainian drones strike a Russian bridge', iran: 'Iranian elections draw low turnout',
};
for (const [query, hits] of [['Canada cyberattack', ['nyt', 'npr']], ['Ukraine drone strikes', ['ukraine']], ['Iran election', ['iran']], ['Russia bridge attack', ['ukraine']], ['international court', []]] as const)
  assert.deepEqual(Object.entries(reports).filter(([, text]) => coversQuestion(text, query)).map(([id]) => id), [...hits], query);
assert.equal(mentions(reports.npr, 'Canada cyberattack'), false, 'the exact list still needs every word');
assert.equal(coversQuestion('Anything', 'of the'), false);
// A record beside a text: the same names, not the same common words.
const note = 'Meridian Harbour inspection. The Meridian Harbour inspection on 14 December 2026 will be led by Ines Okafor. Crane 4 will fail the load test because its brake was replaced with a part from Kestrel Hydraulics.';
for (const [label, related] of [['Medical tests with more questions than answers', false], ['December list of NYC inspectors', false], ['Interior design: Newboro Manor stands the test of time', false],
  ['Kestrel Hydraulics', true], ['Kestrel Hydraulics Limited', true], ['Ines Okafor', true], ['Meridian Harbour crane report', true]] as const) assert.equal(relatedByWords(note, label), related, label);
assert.equal(relatedByWords('Nvidia CEO Jensen Huang denies it', 'Jensen Huang'), true);
assert.equal(relatedByWords('Will chief Nvidia sell chips to China', 'NVIDIA Corporation'), true);
assert.equal(relatedByWords('ukraine ceasefire', 'Ukraine and Russia sign a ceasefire'), true, 'a short search needs no capitals');
console.log('Related coverage tests passed.');
const { sameEvent } = await import('../src/features/global-feed/ui/useMoreCoverage');
const david = "Italian court fines Netflix over Michelangelo's David statue joke";
for (const [title, same] of [['Netflix fined over a joke about Michelangelo’s David in Italy', true], ['Italy court orders Netflix to pay for David statue gag', true], ['Supreme Court hears arguments about excessive fines', false], ['Netflix raises prices again', false]] as const)
  assert.equal(sameEvent(david, { title, contentSnippet: '' }), same, title);
console.log('More coverage: the same event by name and words.');
