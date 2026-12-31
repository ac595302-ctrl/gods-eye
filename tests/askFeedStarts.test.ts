import assert from 'node:assert/strict';
import { askFeedStarts, storyQuestions } from '../src/features/global-feed/ui/askFeedStarts';
import type { Article } from '../src/store/useNewsStore';

const now = new Date(2026, 11, 22, 14).getTime();
const story = (id: string, title: string, over: Partial<Article> = {}): Article =>
  ({ id, title, source: 'Fixture News', link: 'https://example.test/' + id, pubDate: new Date(now - 3_600_000).toISOString(), image: '', contentSnippet: '', ...over });

const first = (title: string, over: Partial<Article> = {}) => storyQuestions(story('a', title, over), now)[0];
assert.equal(first('Attackers exploit zero-day in office suite'), 'Who is exposed, and is there a fix?');
assert.equal(first('Magnitude 6.1 earthquake shakes the coast'), 'Which places are hit?');
assert.equal(first('United beat City 3-1 at home'), 'How was it decided?');
assert.equal(first('Chip maker beats earnings estimates, shares rise'), 'What moved the price?', 'a company that beats estimates is not a match');
assert.equal(first('New flooding outlook predicts six months ahead'), 'What does it predict, and for where?', 'a forecast has not hit anywhere yet');
assert.equal(first('Agency blames criminals for cyberattacks'), 'Who is exposed, and is there a fix?');
assert.equal(first('City set up final after last-gasp win', { category: 'sports' }), 'How was it decided?');
assert.deepEqual(storyQuestions(story('a', 'Rovers sharpen their attack for spring', { category: 'sports' }), now), [], 'an attack in the sports pages is no war');
assert.equal(first('Two charged with fraud over harbor contracts'), 'What is alleged, and what is proven?');
assert.equal(first('Traders look to the new year', { category: 'finance' }), 'What moved the price?', 'the section helps where the headline names no kind');
for (const [title, over] of [['Mayor opens a new bridge', {}], ['Coach names squad for Sunday', { category: 'Sports' }], ['The 2026 Space Telescope Advent Calendar', { category: 'finance' }], ['How to spot a phishing mail', {}]] as const)
  assert.deepEqual(storyQuestions(story('a', title, over), now), [], title + ': no question fits, none shows');
const CHANGED = 'What changed since yesterday?', older = new Date(now - 40 * 3_600_000).toISOString(), asks = (title: string, pubDate?: string) => storyQuestions(story('a', title, pubDate ? { pubDate } : {}), now);
assert.ok(!asks('Floods cut off villages').includes(CHANGED), 'a story of today has no yesterday');
assert.ok(asks('Floods cut off villages', older).includes(CHANGED), 'a flood goes on');
assert.ok(!asks('United beat City 3-1 at home', older).includes(CHANGED), 'a finished game does not');
assert.ok(!asks('Floods cut off villages', 'unknown').includes(CHANGED), 'an unknown date promises nothing');

const page = [story('1', 'Talks continue'), story('2', 'Harbor reopens', { image: 'https://example.test/2.jpg' }), story('3', 'Harbor reopens', { image: 'https://example.test/3.jpg' }),
  story('4', 'Storm floods the old town', { image: 'https://example.test/4.jpg' }), story('5', 'Flooding spreads north'), story('6', 'Museum returns painting'), story('7', 'Market square closes')];
const starts = askFeedStarts(page, { now });
assert.equal(starts[0].story.id, '4', 'the first story with a photo and questions of its own leads');
assert.equal(starts[0].questions.length, 3);
assert.deepEqual(starts.slice(1).map(item => item.story.id), ['1', '2', '5', '6'], 'the others keep the order of the screen; a repeated headline shows once');
assert.deepEqual(starts.slice(1).map(item => item.questions.length), [0, 0, 0, 0], 'no question where none fits, and none twice');
const two = askFeedStarts([page[1], page[4]], { now });
assert.deepEqual(two.map(item => [item.story.id, item.questions.length]), [['2', 0], ['5', 1]], 'a photo leads also without questions');
assert.equal(askFeedStarts(page.map(item => ({ ...item, image: '' })), { now })[0].story.id, '1', 'without photos the first story leads');
assert.deepEqual(askFeedStarts([], { now }), []);
console.log("Ask Feed starts: questions of the story's own kind or none, once each, the photo story first.");
