import { postBase, postSlot, PostDrafts, reviewedPostWords } from '../src/features/report-studio/runtime/postDrafts';
import assert from 'node:assert/strict';
import { studioReportSchema } from '../src/features/report-studio/contracts/report';
import {
  appendToThread, MAX_THREAD_DRAFTS, postPictures, removeFromThread, reportThread, threadProblems, updateThread,
} from '../src/features/report-studio/runtime/reportPost';

const notice = 'https://example.org/notices/12';
const mapUrl = '/api/workspace/originals/aabbccddee001122/content';
const report = studioReportSchema.parse({
  version: 1, id: crypto.randomUUID(), title: 'Harbour', question: 'Did it reopen?', createdAt: 0, updatedAt: 0,
  answer: ['# Harbour', 'The pier reopened. [C1]', '## Coverage', '- The western gate remains closed. [C1]',
    '| name | count |', '![local map](' + mapUrl + ')', '```godseye-scene', 'return {}', '```',
    '```godseye-scene', 'return {}', '```', '```js', 'never send this code', '```'].join('\n'),
  citations: [{ id: 'C1', provider: 'news', remoteId: 'n1', title: 'Notice', url: notice },
    { id: 'C2', provider: 'memory', remoteId: 'fake', title: 'Picture', image: mapUrl }],
});
const pictures = postPictures(report);
assert.deepEqual(pictures.map(row => row.kind), ['drawing'], 'never grant an original through prose, unbound IDs or repeated drawings');
const draft = reportThread(report, 35, pictures.length);
assert.deepEqual(draft.posts.map(row => row.text), ['Harbour\n\nThe pier reopened.', 'The western gate remains closed.']);
assert.deepEqual(draft.posts.map(row => row.links), [[notice], [notice]]);
assert.deepEqual(draft.posts.map(row => row.picture), [0, -1]);
assert.deepEqual(threadProblems(draft, 35), []);
assert.equal(draft.more, false);
const longer = appendToThread(draft);
assert.deepEqual(threadProblems(longer, 35), [3]);
const edited = updateThread(longer, draft.nextKey, { text: '公園 🌊\n' + notice, picture: 0 });
assert.deepEqual(threadProblems(edited, 35), []);
const trimmed = removeFromThread(edited, draft.posts[0].key);
assert.equal(trimmed.posts[1].picture, 0);
assert.equal(trimmed.posts[1].text, '公園 🌊\n' + notice);
assert.equal(appendToThread(trimmed).posts.at(-1)?.key, 3);
assert.equal(draft.posts.length, 2);
assert.equal(draft.posts[0].text, 'Harbour\n\nThe pier reopened.');
const marked = updateThread(draft, draft.posts[0].key, { text: '公園 🌊\n' + notice });
assert.deepEqual(threadProblems(marked, 30), [1, 2], 'X links count as 23, with existing X weighting for non-Latin text');
const whole = 'One oversized sentence with no places at which the words should be cut.';
const full = reportThread({ ...report, answer: whole }, 20, 0);
assert.equal(full.posts.at(-1)?.text, whole);
assert.deepEqual(threadProblems(full, 20), [2]);
const multiple = reportThread({ ...report, answer: 'Short sentence. Another short sentence.' }, 25, 0);
assert.deepEqual(multiple.posts.map(row => row.text), ['Harbour\n\nShort sentence.', 'Another short sentence.']);
const bounded = reportThread({ ...report, answer: Array.from({ length: 45 }, (_, i) => 'A single distinct note ' + i).join('\n') }, 25, 0);
assert.equal(bounded.more, true);
assert.equal(bounded.posts.length, MAX_THREAD_DRAFTS);
assert.equal(appendToThread(bounded).posts.length, MAX_THREAD_DRAFTS + 1);
const single = reportThread({ ...report, answer: 'One note.' }, 280, 0);
assert.equal(removeFromThread(single, 0), single);
console.log('reportPostThread: source links, whole text, picture choice, weighted limits, independent edits and bounded drafting');

const held = new PostDrafts(), anotherTab = new PostDrafts(), base = postBase(report);
const account = { id: 'first', app: 'x', name: '@example' };
const slot = postSlot(report.id, account, 'post'), stored = { showThread: true, thread: trimmed, text: 'Single', picture: 0 };
assert.ok(held.set(slot, base, stored));
assert.deepEqual(held.read(slot, postBase(structuredClone(report))).words, stored);
assert.equal(anotherTab.read(slot, base).words.thread, undefined);
assert.equal(held.read(postSlot(report.id, { ...account, name: '@different' }, 'post'), base).words.thread, undefined);
const changed = postBase({ ...report, answer: report.answer + '\nNew work', updatedAt: report.updatedAt });
const older = held.read(slot, changed);
assert.ok(older.previous && !older.words.thread, 'different content in the same millisecond must be reviewed');
const article = { citationId: 'C1', remoteId: 'news_article_a', canonicalArticleId: 'news_article_a', canonicalRevisionId: 'news_revision_a' };
const withArticle = postBase({ ...report, mapEvidence: { parents: [], articles: [article] } });
const withCorrection = postBase({ ...report, mapEvidence: { parents: [], articles: [{ ...article, canonicalRevisionId: 'news_revision_b' }] } });
assert.notEqual(withArticle.parents, withCorrection.parents, 'older wording cannot cross a replacement article with unchanged map pins');
const reviewed = reviewedPostWords(older.previous.words);
assert.equal(reviewed.picture, -1);
assert.deepEqual(reviewed.thread?.posts.map(post => post.text), trimmed.posts.map(post => post.text));
assert.ok(reviewed.thread?.posts.every(post => post.picture === -1 && !post.links.length));
assert.equal(held.set(slot, base, { text: 'x'.repeat(300_001) }), false);
assert.deepEqual(held.read(slot, base).words, stored, 'reject an over-limit change without destroying earlier work');
for (let i = 0; i < 8; i++) held.set(String(i), base, stored);
assert.equal(held.read(slot, base).words.thread, undefined, 'only eight recent drafts remain in this session');
