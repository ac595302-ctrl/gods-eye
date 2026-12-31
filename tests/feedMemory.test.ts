import assert from 'node:assert/strict';
import { FeedMemory } from '../src/features/global-feed/server/ingestion/feedMemory';

// A report of a feed is worked out once: the next answer of the same feed works out its new items only, an answer with the
// same text is not even parsed, and what is kept has a limit in bytes.
type Report = { title: string; detail: string };
let worked = 0, parsed = 0;
const memory = new FeedMemory<Report>();
const answer = (key: string, body: string, title: string, items: string[], validators = {}) => memory.answer(key, body, validators, async () => { parsed++; return { title, items: items.map(text => ({ text })) }; },
  (item: { text: string }, feed) => { worked++; return item.text === 'skip' ? null : { title: item.text, detail: `${feed}: ${item.text}` }; });
const names = (reports?: Report[]) => reports?.map(({ detail }) => detail);

assert.equal(memory.last('a'), undefined);
assert.deepEqual(names(await answer('a', 'body 1', 'Paper', ['one', 'skip', 'two'], { etag: '"1"' })), ['Paper: one', 'Paper: two']);
assert.deepEqual([worked, parsed], [3, 1]);
assert.equal(memory.last('a')!.etag, '"1"');
assert.deepEqual(names(memory.last('a')!.reports()), ['Paper: one', 'Paper: two'], 'the reports for "nothing changed"');

assert.deepEqual(names(await answer('a', 'body 2', 'Paper', ['three', 'one', 'skip'])), ['Paper: three', 'Paper: one'], 'the order of the new answer');
assert.deepEqual([worked, parsed], [4, 2], 'only the new item was worked out; a left-out item stays left out');
assert.equal(memory.last('a')!.etag, undefined, 'a validator that the publisher no longer sends is not used');
const same = await answer('a', 'body 2', 'Paper', ['three', 'one', 'skip'], { lastModified: 'today' });
assert.deepEqual([names(same), worked, parsed, memory.last('a')!.lastModified], [['Paper: three', 'Paper: one'], 4, 2, 'today'], 'the same text is not parsed again');
same[0].title = 'changed by a reader';
assert.equal(memory.last('a')!.reports()[0].title, 'three', 'a reader has its own copy');
assert.deepEqual(names(await answer('a', 'body 3', 'New name', ['one'])), ['New name: one'], 'a feed with a new name is read again');
assert.deepEqual(names(await answer('b', 'body 3', 'Other', ['one'])), ['Other: one'], 'feeds do not share reports');

const small = new FeedMemory<Report>(4_000);
for (let feed = 0; feed < 60; feed++) {
  const text = Array.from({ length: 12 }, (_, at) => Math.sin(feed * 100 + at).toString()).join(' ');
  assert.deepEqual((await small.answer(`feed ${feed}`, text, {}, async () => ({ items: [text] }), (item: string) => ({ title: item, detail: '' }))).map(({ title }) => title), [text]);
  assert.ok(small.bytes <= 4_000);
}
assert.ok(small.bytes > 2_000, 'the room is used');
const huge = Array.from({ length: 4_000 }, (_, at) => Math.sin(at).toString()).join(' ');
assert.equal((await small.answer('huge', huge, {}, async () => ({ items: [huge] }), (item: string) => ({ title: item, detail: '' }))).length, 1, 'a feed without room is read all the same');
assert.equal(small.last('huge'), undefined);
console.log('feed memory: each report is worked out once, within its limit');
