import assert from 'node:assert/strict';
import { BLUESKY_ACCOUNTS, balance, parseAuthorFeed, readBlueskyFeed, type BlueskyPost, type Lean } from '../src/features/global-feed/server/social/blueskyFeed';

// Bluesky kept impartial (owner, 24 Nov 2026). SYNTHETIC posts in the public author-feed shape; no network.
const sides = (lean: Lean) => BLUESKY_ACCOUNTS.filter((account) => account.lean === lean).length;
// Wider coverage (24 Nov 2026): every account is catalogue-rated; more left publishers post on Bluesky.
assert.deepEqual([sides('left'), sides('center'), sides('right')], [15, 4, 3], 'every side follows the catalogue\'s current rating (17 Dec 2026 ratings)');

const account = { handle: 'example.com', name: 'Example', lean: 'center' as const };
const entry = (rkey: string, createdAt: string, extra: Record<string, unknown> = {}) => ({ post: { uri: `at://did:plc:x/app.bsky.feed.post/${rkey}`, likeCount: 3, repostCount: 1, replyCount: 0,
  record: { text: `Post ${rkey}`, createdAt }, embed: { external: { uri: 'https://example.com/story', title: 'Story', thumb: 'https://cdn.example/thumb.jpg' } } }, ...extra });
const posts = parseAuthorFeed({ feed: [entry('a', '2026-11-24T18:00:00Z'), entry('b', '2026-11-24T17:00:00Z', { reason: { $type: 'repost' } }),
  { post: { uri: 'at://x/app.bsky.feed.post/c', record: { text: 'reply', createdAt: '2026-11-24T16:00:00Z', reply: {} } } }] }, account, 'center');
assert.deepEqual(posts.map((post) => [post.url, post.likes, post.link?.title, post.image]), [['https://bsky.app/profile/example.com/post/a', 3, 'Story', 'https://cdn.example/thumb.jpg']],
  'own posts only: reposts and replies are left out');
assert.throws(() => parseAuthorFeed({ error: 'x' }, account, 'center'), /no feed/);

// Equal posts per side, in turn; within a side, accounts take turns even when one posts far more.
const post = (handle: string, lean: Lean, minute: number): BlueskyPost => ({ id: `${handle}${minute}`, url: '', handle, publisher: handle, lean, bias: lean, text: '', createdAt: new Date(Date.UTC(2026, 10, 24, 12, minute)).toISOString(), likes: 0, reposts: 0, replies: 0 });
const mixed = [...[50, 49, 48, 47].map((minute) => post('busy', 'right', minute)), post('quiet', 'right', 10), post('l1', 'left', 30), post('l2', 'left', 29), post('l3', 'left', 28), post('c1', 'center', 20), post('c2', 'center', 19)];
assert.deepEqual(balance(mixed, 5).map((row) => row.handle), ['l1', 'c1', 'busy', 'l2', 'c2', 'quiet'], 'as many from each side as the smallest side has; the busy account does not fill its side');

// Through the reader: one failing account is reported; the rest still answer; the ratings come from the app's catalogue.
const feed = await readBlueskyFeed(async (url) => { if (url.includes('actor=apnews.com')) throw Error('HTTP 502'); return { feed: [entry(url.split('actor=')[1].split('&')[0].replace(/\W/g, ''), '2026-11-24T18:00:00Z')] }; });
assert.equal(feed.accounts.find((row) => row.handle === 'apnews.com')?.error, 'HTTP 502');
assert.equal(feed.accounts.find((row) => row.handle === 'reuters.com')?.bias, 'center');
assert.equal(feed.accounts.find((row) => row.handle === 'nypost.com')?.bias, 'right');
assert.deepEqual(feed.balance, { left: 3, center: 3, right: 3 }, 'the smallest side (here right) sets the count for all three');
assert.equal(feed.pool?.length, 21, 'everything read stays available to side and publisher views');
console.log('Bluesky: catalogue-rated publisher accounts on each side, own posts only, sides and accounts in turn, ratings from the app catalogue.');
