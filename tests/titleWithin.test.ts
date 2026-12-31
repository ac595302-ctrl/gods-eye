import assert from 'node:assert/strict';
import { titleWithin, wholeWebTitle } from '../src/shared/wordLines';

// A chat title comes from its first question. It is never cut inside a word or given an ellipsis (owner, 4 Dec 2026).
assert.equal(titleWithin('  What did the port   strike change? ', 120), 'What did the port strike change?', 'a short question is the title, spaces folded');

const long = 'New question. Use only the lookup_synthetic_chart tool for ticker ZZQX. Describe each part it returned (the text, and what any image shows, including how many bars you see), and say plainly if any part of the result was not passed to you.';
assert.equal(titleWithin(long, 120), 'New question. Use only the lookup_synthetic_chart tool for ticker ZZQX.', 'whole sentences within the bound');

const oneSentence = 'Compare how the three largest container lines changed their Red Sea routing after the January attacks, including insurance costs, transit times and port calls in the Mediterranean';
const title = titleWithin(oneSentence, 120);
assert.equal(title, 'Compare how the three largest container lines changed their Red Sea routing after the January attacks', 'a long first sentence gives its whole first clause');
assert.ok(title.length <= 120 && !/[…]|\.\.\.$/.test(title));

const noClause = 'Explain '.concat(Array.from({ length: 40 }, (_, index) => 'word' + index).join(' '));
const words = titleWithin(noClause, 120);
assert.ok(words.length <= 120 && noClause.startsWith(words) && noClause[words.length] === ' ', 'a long clause gives whole words only');

assert.equal(titleWithin('https://example.test/' + 'a'.repeat(200), 120).length, 120, 'one word longer than the bound keeps the bound');
assert.equal(titleWithin('', 120), '');
// Web-result titles stored before 12 Dec 2026 were cut at 240 characters, often inside a word: they show whole sentences.
const page = 'Care needs to be taken to clearly distinguish MON from GEM and NOO. Visual observers should choose their field of view such that the radiants do not line up. (Field centres north of Taurus in the evening or near Leo in the morning are possible here and more words';
assert.equal(wholeWebTitle(page.slice(0, 240)), 'Care needs to be taken to clearly distinguish MON from GEM and NOO. Visual observers should choose their field of view such that the radiants do not line up.', 'an old cut title loses its cut fragment');
assert.equal(wholeWebTitle(titleWithin(page, 240)), titleWithin(page, 240), 'a new title is already whole');
assert.equal(wholeWebTitle('Geminid meteor shower 2025 thrills skywatchers'), 'Geminid meteor shower 2025 thrills skywatchers', 'a short title is unchanged');
const fullSentence = 'A '.concat('b'.repeat(236), '.');
assert.equal(wholeWebTitle(fullSentence), fullSentence, 'a 240-character title that ends a sentence is unchanged');
console.log('titleWithin: ok');
