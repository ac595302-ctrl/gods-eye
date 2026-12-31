import assert from 'node:assert/strict';
import { evidencePackTitle } from '../src/platform/memory/server/evidence/asOfEvidencePack';
import { memberOrigin, memberPublication } from '../src/features/predictions/server/predictionEngine';
import { countedForecasts } from '../src/features/predictions/ui/words';
import { modelLabel, modelName } from '../src/shared/modelName';

/** What a real run showed on the result page (20 Dec 2026): a model's stored form, "global-feed" in place of the
 * publisher, and a record title cut inside a word. Literal expectations; no store, no model. */
assert.equal(modelLabel('codex:gpt-6.1-terra:medium'), 'GPT-6.1 Terra · medium');
assert.equal(modelLabel('opencode:vendor/some-model:'), 'Some Model');
assert.equal(modelLabel('gpt-6-luna'), 'GPT-6 Luna');
assert.equal(modelName('gpt-6.1-terra'), 'GPT-6.1 Terra');
assert.equal(modelLabel(''), '');

assert.deepEqual(memberPublication({ metadata: { publisher: ' The Example Post ', normalizedUrl: 'https://example.test/a' } }), { publisher: 'The Example Post', link: 'https://example.test/a' });
assert.deepEqual(memberPublication({ metadata: { url: 'file:///private/note' } }), {}, 'only a web address is a link');
assert.deepEqual(memberPublication({ metadata: { publisher: 'the-example-post', publisherDisplayName: 'The Example Post' } }), { publisher: 'The Example Post' }, 'the readable name, never the key');
assert.equal(memberOrigin({ metadata: { publisher: 'the-example-post', publisherDisplayName: 'The Example Post' } }, 'global-feed'), 'publisher:the-example-post');
assert.deepEqual(memberPublication(null), {});
assert.deepEqual([memberOrigin({ metadata: { publisher: 'The Example Post' } }, 'global-feed'), memberOrigin({ metadata: { normalizedUrl: 'https://www.example.test/a' } }, 'global-feed'), memberOrigin({}, 'notepad')],
  ['publisher:the example post', 'domain:example.test', 'app:notepad'], 'the origins that the evidence band counts are as before');

const title = (labels: string[]) => evidencePackTitle({ cutoff: '2026-12-20T19:19:42.151Z', subjects: labels.map(displayLabel => ({ displayLabel })) });
assert.equal(title(['Harbour strike']), 'Evidence as of 2026-12-20: Harbour strike');
const long = title(['a'.repeat(90), 'b'.repeat(90), 'c'.repeat(90), 'd'.repeat(90)]);
assert.equal(long, `Evidence as of 2026-12-20: ${'a'.repeat(90)}, ${'b'.repeat(90)} and 2 more`);
assert.equal(title(['x'.repeat(300)]), 'Evidence as of 2026-12-20: 1 record');
assert.equal(title([]), 'Evidence as of 2026-12-20');
// One forecast is corrected before the average is made. The page shows the numbers that the average counts, so the saved
// number is always between them (a real forecast said "average of 72% to 76%" beside 78%, 26 Dec 2026).
const real = { ensemble: { lead: 1, samples: [{ frame: 'outside_view', probabilities: { no: .76, yes: .24 } }, { frame: 'inside_view', probabilities: { no: .74, yes: .26 } }, { frame: 'red_team', probabilities: { no: .72, yes: .28 } }] }, revision: { probabilities: { no: .87, yes: .13 } } };
const counted = countedForecasts(real);
assert.deepEqual(counted.map(item => item.probabilities!.no), [.76, .87, .72]); assert.deepEqual(counted.map(item => item.before?.no), [undefined, .74, undefined]);
assert.equal(Math.round(counted.reduce((sum, item) => sum + item.probabilities!.no, 0) / 3 * 100), 78);
for (const probabilities of [undefined, { no: .87 }, { no: .9, yes: .9 }, { no: .74, yes: .26 }]) assert.deepEqual(countedForecasts({ ...real, revision: { probabilities } }), real.ensemble.samples, 'a correction that the server did not count changes nothing');
assert.deepEqual(countedForecasts({}), []);
console.log('Prediction words: readable model names, publishers and links of sources, and evidence titles that are never cut.');
