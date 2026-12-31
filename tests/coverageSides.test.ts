import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {articlesToRead, documentsIn, namedIn, placeMarks, sideSentence, sideShort, sideWords, titleCased} from '../src/features/global-feed/ui/coverageSides';

// What each side of a story names and leaves out: counted per publisher, and silent only when nothing like it is there.
assert.equal(titleCased('Senate Passes The Border Bill After Long Night'), true);
assert.equal(titleCased('Senate passes the border bill after a long night with Mexico'), false);
assert.deepEqual(namedIn('Judge Maria Hale of the Bank of England said no. Talks with FEMA start on Monday.'), ['Judge Maria Hale', 'Bank of England', 'FEMA']);
assert.deepEqual(namedIn('Officials said on Tuesday that rain is coming.'), [], 'the first word of a sentence and a day are not names');

const source = (publisher: string, bucket: string, title: string, contentSnippet = '') => ({publisher, bucket, records: [{title, contentSnippet}]});
const story = [
  source('Left One', 'left', 'Dam fails after warnings from the inspector', 'An inspector told Northgate twice in the spring. The dam held 40 million litres.'),
  source('Left Two', 'left', 'Company knew of cracks before the dam failed', 'Letters show that Northgate knew. Governor Ada Quill visited the valley.'),
  source('Center One', 'center', 'Dam fails above the valley town of Ferris', 'Governor Ada Quill declared an emergency. The Army Corps of Engineers is on site.'),
  source('Center Two', 'center', 'Thousands leave Ferris after the dam fails', 'Quill said that 3,000 people left. The Army Corps of Engineers sent boats.'),
  source('Right One', 'right', 'Governor under fire after dam fails above Ferris', 'Ada Quill cut the repair budget, records show. Corps of Engineers boats arrived.'),
  source('Right Two', 'right', 'Dam Fails After State Cuts Repair Money In Ferris', 'The state cut 12 percent of the money. ACE teams arrived at the dam. Quill did not answer.'),
];
// A headline or a summary never shows that something is missing: before the articles are read, no side is called silent.
assert.deepEqual(sideWords(story).left, {only: [], silent: [], read: 0});
assert.deepEqual(sideWords(story).right, {only: [], silent: [], read: 0});
const inFull = (list: any[]) => list.map(item => ({...item, text: item.records[0].contentSnippet + ' The article goes on.'}));
const words = sideWords(inFull(story));
assert.deepEqual(Object.values(words).map(side => side.read), [2, 2, 2]);
assert.deepEqual(words.left.only, ['Northgate'], 'both left publishers name it and nobody else does');
assert.ok(words.left.silent.includes('Ferris'), 'all four others name the town');
assert.ok(!words.left.silent.some(name => /Quill/.test(name)), 'one publisher of the side is enough to have it');
assert.ok(!words.right.silent.some(name => /Corps/.test(name)), 'a shorter form of the name counts');
assert.deepEqual(words.center.only, []);
// An unrated publisher that has the name takes "only" away; one publisher is no side.
assert.deepEqual(sideWords([...inFull(story), source('Local', 'unknown', 'What Northgate said in May', '')]).left.only, []);
assert.deepEqual(sideWords(inFull(story.filter(item => item.publisher !== 'Left Two'))).left, {only: [], silent: [], read: 1});
// One read article of a side is not the side; and what the body names is not left out, though the headline does not have it.
const read = inFull(story);
assert.deepEqual(sideWords([read[0], story[1], ...read.slice(2)]).left.silent, [], 'one of two left articles was read');
assert.ok(!sideWords([{...read[0], text: read[0].text + ' The town of Ferris lies below.'}, ...read.slice(1)]).left.silent.includes('Ferris'));
assert.ok(!sideWords([...read, source('Left Three', 'left', 'Ferris counts the cost', '')]).left.silent.includes('Ferris'), 'an article that was not read can still show that the side has the name');
// Not every article is read at once: the sides take turns.
assert.deepEqual(articlesToRead([...'aaaab'].map((_, index) => ({bucket: index < 4 ? 'center' : 'left', id: index})).concat([{bucket: 'unknown', id: 9}]), 4).map(item => item.id), [4, 0, 9, 1]);
// Publishers are not subjects of the story.
assert.ok(!JSON.stringify(sideWords([source('Harbour Gazette', 'left', 'The pier', 'The Gazette saw it. The Harbour Gazette saw it.'), source('B', 'left', 'The pier', 'It told the Harbour Gazette.'), ...inFull(story).slice(2)])).includes('Gazette'));

assert.equal(sideSentence({left: 4, center: 6, right: 0, unknown: 3}), '4 on the left, 6 in the center, none on the right so far; 3 not rated.');
assert.equal(sideSentence({left: 0, center: 1, right: 2, unknown: 0}), '1 in the center, 2 on the right, none on the left so far.');
assert.equal(sideSentence({left: 0, center: 0, right: 0, unknown: 5}), '5 publishers. None of them is rated for its side.');
assert.equal(sideSentence({left: 0, center: 1, right: 0, unknown: 0}), 'One publisher, in the center.');

// Marks stand on the ground line, centred in their column; a full row starts the next one above it.
const columns = [{left: 0, width: 100}, {left: 100, width: 100}], {places, height} = placeMarks([0, 0, 0, 1].map(column => ({column, width: 40})), columns, 40, 10);
assert.equal(height, 90);
assert.deepEqual(places, [{x: 5, y: 50}, {x: 55, y: 50}, {x: 30, y: 0}, {x: 130, y: 50}]);
assert.deepEqual(placeMarks([{column: 0, width: 160}], columns, 40, 10).places, [{x: -30, y: 0}], 'a mark wider than its column still has a place');

(globalThis as any).DOMParser = new JSDOM('').window.DOMParser;
const html = '<p><a href="https://www.sec.gov/filing/12">The filing</a> <a href="/more">More from us</a> <a href="https://paper.example/scan.pdf#page=2">Letter to the owner</a> <a href="https://blog.example/post">A post</a> <a href="https://www.sec.gov/filing/12">again</a> <a href="https://www.sec.gov/">SEC</a></p>';
assert.deepEqual(documentsIn(html, 'https://paper.example/story').map(item => [item.title, item.host]), [['The filing', 'sec.gov'], ['Letter to the owner', 'paper.example']]);
assert.deepEqual(documentsIn('', 'https://paper.example/story'), []);
console.log('coverage sides ok');
assert.equal(sideShort({left: 5, center: 8, right: 0, unknown: 2}), '5 left, 8 center, 2 not rated, none right so far');
assert.equal(sideShort({left: 0, center: 0, right: 0, unknown: 3}), 'none rated');
assert.equal(sideSentence({left: 0, center: 6, right: 0, unknown: 0}), '6 in the center, none on the left or right so far.');
assert.equal(sideShort({left: 0, center: 6, right: 0, unknown: 0}), '6 center, none left or right so far');
