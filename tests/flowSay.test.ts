import assert from 'node:assert/strict';
import { draftFromSentence } from '../src/features/automation/runtime/flowDraft';
import { asksSubject, nearestWords, reword, stillMissing, unusedWords, withSubject } from '../src/features/automation/ui/say';

// What the sentence field of the Workflows screen says back. The rules that read a sentence have their own test
// (flowDraft.test.ts); here is what the screen makes of their answer: when "Make it" can go on, and what it asks.
const ready = [
  'every morning a short report about Panama ports', 'find news about lithium', 'evry morning find nws abuot panama ports and wirte a report', 'every evening tell me which stocks moved the most, like nvidia and tesla',
  'evry evening tell me wich stokcs moved the most, like nvidia and tesla', 'when a new story about Taiwan chips comes in, tell me', 'tell me at once when a story about Taiwan chips comes in and keep them in order of time', 'check my watchlist every weekday at 9',
  'chek my watchlist evry 30 mins and tell me', 'tel me if nvda drops 5%', 'find unusual trading in AMD every 2 hours and save it as a csv', 'read my emails every hour and tell me the important ones', 'who owns the panama ports?', 'why did oil prices fall yesterday',
  'show me where the earthquakes happened this week', 'make a map of the wildfires in chile', 'news about japan as a timeline', 'translate the news about japan to spanish', 'serch memmory for cosco and write a brief', 'read https://example.com/story and summarize it',
  'every friday at 17:00 a summary of electric cars news', 'mondays and fridays at 8 grain news', 'monitor panama ports', 'keep an eye on red sea shipping and tell me', 'tell me about the election every day', 'save news about nickel in a spreadsheet',
  'panama or suez news daily at 6.30', 'whats happening in sudan', 'taiwan chip report every morning', '5 newest stories about opec this week',
];
for (const say of ready) { const draft = draftFromSentence(say, 1_000); assert.equal(stillMissing(draft.flow), null, `“${say}” can become a workflow.`); }
// Without a subject or without a step nothing is made: the field asks, and the words stay.
const asks: [string, boolean][] = [
  ['every morning write me a report', true], ['a timeline', true], ['find news', true], ['when a new story comes in, tell me', true], ['write a report and save it to Memory', true], ['tell me every day', true], ['news every evening', true],
  ['make my life easier', false], ['help', false], ['every day at 9', true], ['research it', false], ['', false],
];
for (const [say, subject] of asks) { const missing = stillMissing(draftFromSentence(say, 1_000).flow); assert.ok(missing, `“${say}” must not become an empty workflow.`); assert.equal(asksSubject(missing), subject, `“${say}”: ${missing}`); }
assert.ok(ready.length + asks.length >= 40);
// A subject from the feed, pressed: the sentence is complete.
for (const [say, subject] of asks) if (subject) assert.equal(stillMissing(draftFromSentence(withSubject(say, 'Panama ports'), 1_000).flow), null, withSubject(say, 'Panama ports'));
assert.equal(withSubject('a report about', 'Panama ports'), 'a report about Panama ports');

// "Did you mean stocks?": the nearest thing that a workflow can do, and nothing for a word that is like none of them.
for (const [word, near] of [['stokcs', 'stocks'], ['stonks', 'stocks'], ['reprot', 'report'], ['raport', 'report'], ['timline', 'timeline'], ['tabel', 'table'], ['memmory', 'Memory'], ['watchlst', 'watchlist'], ['mornign', 'every morning'], ['wendesday', 'Wednesday'], ['spreadshet', 'spreadsheet'], ['storys', 'stories'], ['alrt', 'alert']]) assert.equal(nearestWords(word)[0], near, word);
for (const word of ['rheinmetall', 'announces', 'boss', 'lithium', 'as', 'milk']) assert.deepEqual(nearestWords(word), [], word);
assert.deepEqual(unusedWords({ unused: 'print fax it to my boss' }), ['print', 'fax', 'it', 'to', 'my', 'boss']);
assert.deepEqual(unusedWords(null), []);
assert.equal(reword('tell me which stokcs moved, like stokcsy', 'stokcs', 'stocks'), 'tell me which stocks moved, like stokcsy');
assert.equal(reword('print the news about cocoa', 'print', ''), 'the news about cocoa');
assert.equal(reword('pay $1 now', 'now', '$&'), 'pay $1 $&');
console.log(`flowSay: ${ready.length + asks.length} sentences`);
