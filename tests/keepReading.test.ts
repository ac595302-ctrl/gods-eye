import assert from 'node:assert/strict';
import { batchDays, checkedLabel, feedBatches, holdFeed, newStoriesLabel } from '../src/features/global-feed/runtime/heldFeed';
import { createPull } from '../src/platform/pull';
import { readingPlace, startReadingList } from '../src/platform/readingList';

const story = (id: string, more: Record<string, unknown> = {}) => ({ id, link: `https://example.test/${id}`, title: `Story ${id}`, ...more });
const ids = (batches: readonly { articles: readonly { id: string }[] }[]) => batches.map(batch => batch.articles.map(article => article.id).join(''));

// Pages put one after another show each story once, where it came first; an empty later page leaves no heading.
assert.deepEqual(ids(feedBatches([{ page: 0, articles: [story('a'), story('b')] }, { page: 1, articles: [story('b'), story('c')] }, { page: 2, articles: [story('a')] }])), ['ab', 'c']);

// The first answer is the list. A later check does not move it: the new stories wait, and a story that left the answer stays.
const first = holdFeed(null, 'tech', [{ page: 0, articles: [story('a'), story('b'), story('c')] }], 'hold').held;
assert.deepEqual(ids(first.batches), ['abc']);
const picture = story('b', { image: 'https://example.test/b.jpg' });
const checked = holdFeed(first, 'tech', [{ page: 0, articles: [story('n'), first.batches[0].articles[0], picture] }], 'hold');
assert.deepEqual(ids(checked.held.batches), ['abc'], 'the order on screen is kept');
assert.deepEqual(checked.waiting.map(article => article.id), ['n']);
assert.equal(checked.held.batches[0].articles[1], picture, 'a story already shown takes its picture in place');
assert.equal(checked.held.batches[0].articles[0], first.batches[0].articles[0], 'an unchanged story keeps its identity, so its card is not drawn again');
assert.equal(holdFeed(first, 'tech', [{ page: 0, articles: first.batches[0].articles }], 'hold').held, first, 'no change: the same list');

// The next pages come in below, and stay apart from the stories that wait.
const longer = holdFeed(checked.held, 'tech', [{ page: 0, articles: [story('n'), story('a'), story('b')] }, { page: 1, articles: [story('c'), story('d'), story('e')] }], 'hold');
assert.deepEqual(ids(longer.held.batches), ['abc', 'de']);
assert.equal(longer.held.page, 1);
assert.deepEqual(longer.waiting.map(article => article.id), ['n']);
const grown = holdFeed(longer.held, 'tech', [{ page: 0, articles: [story('a')] }, { page: 1, articles: [story('d'), story('f')] }], 'hold');
assert.deepEqual(ids(grown.held.batches), ['abc', 'def'], 'the last page grew: its extra story goes below it');
assert.deepEqual(ids(holdFeed(holdFeed(longer.held, 'tech', [{ page: 0, articles: [] }, { page: 1, articles: [] }, { page: 2, articles: [story('g')] }], 'hold').held, 'tech', [{ page: 0, articles: [] }, { page: 1, articles: [story('x')] }, { page: 2, articles: [] }], 'hold').held.batches), ['abc', 'de', 'g'], 'nothing is put between stories already read');

// Asking for the waiting stories starts the list again from the top; with none waiting the list keeps what was read.
const taken = holdFeed(longer.held, 'tech', [{ page: 0, articles: [story('n'), story('a')] }, { page: 1, articles: [story('d')] }], 'adopt');
assert.deepEqual(ids(taken.held.batches), ['na']);
assert.equal(taken.held.page, 0);
assert.equal(taken.renewed, true);
const nothing = holdFeed(longer.held, 'tech', [{ page: 0, articles: [story('a')] }, { page: 1, articles: [story('d')] }], 'adopt');
assert.deepEqual(ids(nothing.held.batches), ['abc', 'de']);
assert.equal(nothing.renewed, undefined);

// Another topic or filter is another list; a wider Published window adds its stories below the list.
assert.deepEqual(ids(holdFeed(longer.held, 'world', [{ page: 0, articles: [story('w')] }], 'hold').held.batches), ['w']);
const wider = holdFeed(longer.held, 'tech|3', [{ page: 0, articles: [story('a'), story('o')] }, { page: 1, articles: [story('d'), story('p')] }], 'extend');
assert.deepEqual(ids(wider.held.batches), ['abc', 'de', 'op']);
assert.deepEqual([wider.held.key, wider.held.page, wider.waiting.length], ['tech|3', 1, 0]);

// The days an addition covers, the time of the last check, the count.
const now = new Date(2026, 11, 18, 12);
const on = (day: number) => ({ pubDate: new Date(2026, 11, day, 9).toISOString() });
assert.equal(batchDays([on(17)], now), 'Yesterday');
assert.equal(batchDays([on(17), on(18), on(17)], now), 'Today and yesterday');
assert.equal(batchDays([on(17), on(10), on(12)], now), `Yesterday to ${new Date(2026, 11, 10).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}`);
assert.equal(batchDays([{}], now), 'Date not recorded');
const at = now.getTime();
assert.deepEqual([at - 20_000, at - 130_000, at - 3 * 3600_000, at - 50 * 3600_000, undefined, 0].map(time => checkedLabel(time, at)), ['Checked just now', 'Checked 2 min ago', 'Checked 3 hours ago', 'Checked 2 days ago', '', '']);
assert.deepEqual([newStoriesLabel(1), newStoriesLabel(12)], ['1 new story', '12 new stories']);

// A pull counts only from the end itself, fires once for each gesture, and ends when the reader turns back.
const pull = createPull(100);
assert.equal(pull.move(80, false, 0), 0);
assert.equal(pull.move(80, true, 30), 0, 'the tail of a scroll that reached the end is not a pull');
assert.equal(pull.move(60, true, 400), 0.6);
assert.equal(pull.move(60, true, 430), 1);
assert.equal(pull.move(60, true, 460), 0, 'once for each gesture');
assert.equal(pull.move(60, true, 900), 0.6);
assert.equal(pull.move(-60, true, 930), 0);
// A trackpad's tail reaches the end and gets smaller: not a pull. A new push during that tail is one (owner, 20 Dec 2026).
const tail = createPull(100);
tail.move(80, false, 0);
for (const [step, at] of [[40, 16], [30, 32], [22, 48], [15, 64], [9, 80], [5, 96]]) assert.equal(tail.move(step, true, at), 0);
assert.equal(tail.move(30, true, 112), 0.3, 'larger steps again are a new push');
assert.equal(tail.move(70, true, 128), 1);
// A wheel that is still turned by hand keeps its step size: after a moment at the end it counts too.
const wheel = createPull(200);
wheel.move(100, false, 0);
for (const at of [60, 160, 260]) assert.equal(wheel.move(100, true, at), 0);
assert.equal(wheel.move(100, true, 340), 0.5);
assert.equal(wheel.move(100, true, 420), 1);

// The reader's place in the list it was opened from.
const list = [story('a'), story('b'), story('c')], opened: string[] = [];
const id = startReadingList('Tech', list, list[1], item => opened.push(item.id));
const place = readingPlace(id, { link: 'https://example.test/b' })!;
assert.deepEqual([place.label, place.index, place.count, place.previous?.id, place.next?.id], ['Tech', 1, 3, 'a', 'c']);
place.onOpen?.(place.next!);
assert.deepEqual(opened, ['c']);
assert.equal(readingPlace(id, list[2])!.next, undefined, 'the last story has none after it');
assert.equal(startReadingList('Tech', [list[0]], list[0]), undefined, 'one story is not a list');
assert.equal(startReadingList('Tech', list, story('z')), undefined, 'a story from elsewhere has no place in it');
assert.equal(readingPlace(undefined, list[0]), null);
console.log('keep reading: held list, additions, pull and reader place passed');

const published = [{ ...story('a'), pubDate: '2027-01-01T12:00:00Z' }, { ...story('b'), pubDate: '2027-01-01T10:00:00Z' }];
const reading = holdFeed(null,'news',[{page:0,articles:published}],'hold').held;
const revised = [{ ...published[1], pubDate:'2027-01-01T13:00:00Z' }, published[0]];
assert.deepEqual(ids(holdFeed(reading,'news',[{page:0,articles:revised}],'adopt').held.batches), ['ba']);
assert.deepEqual(ids(holdFeed(reading,'news',[{page:0,articles:revised}],'hold').held.batches), ['ab']);
