import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { createBlueskyAccount, textFacets } from '../src/features/global-feed/server/social/blueskyAccount';
import { BLUESKY_ACCOUNTS, registerBlueskyRoutes, type BlueskyPost, type Lean } from '../src/features/global-feed/server/social/blueskyFeed';
import { arrange, discussedStories, searchLoaded, topicsOf } from '../src/features/global-feed/server/social/blueskyViews';

// The arranged views, the search of the posts in hand and the operator's own side of Bluesky (owner, 20 Dec 2026).
// SYNTHETIC publishers' posts, people and account answers; no network. The password is a placeholder, not a credential.
const now = Date.UTC(2026, 11, 19, 12);
const at = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
const post = (id: string, publisher: string, lean: Lean, text: string, minutes: number, replies = 0, extra: Partial<BlueskyPost> = {}): BlueskyPost => ({ id, url: '', handle: publisher.toLowerCase().replace(/\W/g, '') + '.test', publisher, lean, bias: lean, text, pieces: [{ text }], createdAt: at(minutes), likes: replies * 4, reposts: replies, replies, ...extra });
const harbor = 'Harbor county opens study of data center power lines';
const pool = [
  post('a', 'City Ledger', 'left', `${harbor}, and families may pay first`, 20, 40, { link: { url: 'https://ledger.test/power', title: harbor, thumb: 'https://ledger.test/p.jpg' } }),
  post('b', 'Daily Union', 'right', 'Harbor county study: data center power lines bring 1,400 jobs', 30, 22),
  post('c', 'North River', 'center', 'Harbor county power study opens: who pays for data center lines', 45, 12),
  post('d', 'City Ledger', 'left', 'Ferry timetable changes on Monday morning', 5, 1), post('e', 'Daily Union', 'right', 'Two more ships wait outside the port', 8, 3),
  post('f', 'North River', 'center', 'River falls to its lowest level since 2012', 12, 90), post('old', 'North River', 'center', harbor, 60 * 60, 900),
];
const stories = discussedStories(pool, now);
assert.equal(stories.length, 1, 'one story is told by several publishers; a subject with one publisher is not a story');
assert.deepEqual([stories[0].title, stories[0].publishers, stories[0].sides, stories[0].posts.map((item) => item.id), stories[0].replies, stories[0].image],
  [harbor, 3, ['left', 'center', 'right'], ['a', 'c', 'b'], 74, 'https://ledger.test/p.jpg'], 'the headline is the shared article\'s own; one post of each side; only the last two days are counted');
assert.equal(discussedStories(pool.filter((item) => item.publisher === 'City Ledger'), now).length, 0);

assert.deepEqual(arrange(pool, 'balanced', now).map((item) => item.lean).slice(0, 3), ['left', 'center', 'right']);
assert.equal(arrange(pool, 'talked', now)[1].id, 'f', 'each side leads with the post that people answered most for its age');
const newest = arrange(pool, 'newest', now);
assert.deepEqual([newest.map((item) => item.id).slice(0, 3), newest.length], [['d', 'e', 'f'], 6], 'newest first, with the same number from each side');
// Publishers are left out by name, so the choice holds on every network (23 Dec 2026).
const ledger = pool.find((item) => item.handle === 'cityledger.test')!.publisher;
assert.ok(arrange(pool, 'balanced', now, new Set([ledger])).every((item) => item.handle !== 'cityledger.test'));
assert.deepEqual(searchLoaded(pool, 'data cent #power').map((item) => item.id), ['a', 'b', 'c', 'old'], 'every word must be there; a word may be the start of a longer one');
assert.deepEqual(topicsOf([post('t1', 'X', 'left', '', 0, 0, { pieces: [{ text: '#Ports', tag: 'Ports' }] }), post('t2', 'Y', 'left', '', 0, 0, { pieces: [{ text: '#ports', tag: 'ports' }, { text: '#Sea', tag: 'Sea' }] })]), [{ tag: 'Ports', count: 2 }, { tag: 'Sea', count: 1 }]);

// Links and hashtags work in a sent post only when their byte ranges are marked.
const words = 'Ünder review: https://example.test/a. See #Ports and #1';
assert.deepEqual(textFacets(words).map((facet) => [Buffer.from(words).subarray(facet.index.byteStart, facet.index.byteEnd).toString(), facet.features[0].$type.split('#')[1]]), [['https://example.test/a', 'link'], ['#Ports', 'tag']]);

const env: Record<string, string> = { BLUESKY_HANDLE: 'tester.bsky.social', BLUESKY_APP_PASSWORD: 'placeholder-app-password' };
let signedIn = false, refuse = 0; const writes: Array<{ url: string; body: any }> = [];
const view = (handle: string, rkey: string, text: string, extra: object = {}) => ({ uri: `at://did:plc:${handle.split('.')[0]}/app.bsky.feed.post/${rkey}`, cid: 'cid-' + rkey, author: { did: 'did:plc:' + handle.split('.')[0], handle, displayName: handle.split('.')[0] }, record: { text, createdAt: at(10) }, likeCount: 1, repostCount: 0, replyCount: 0, ...extra });
const account = createBlueskyAccount(() => signedIn ? { identifier: env.BLUESKY_HANDLE, password: env.BLUESKY_APP_PASSWORD } : null, {
  postJson: async (url, body: any) => {
    if (url.endsWith('createSession')) return { accessJwt: 'jwt', handle: 'tester.bsky.social', did: 'did:plc:tester' };
    if (refuse) { const status = refuse; refuse = 0; throw Object.assign(Error('HTTP ' + status), status > 1 ? { status } : {}); }
    writes.push({ url, body }); return { uri: `at://did:plc:tester/${body.collection}/${body.rkey || 'rec' + writes.length}`, cid: 'cid-new' };
  },
  postBytes: async (url, bytes, mimeType) => { writes.push({ url, body: { size: bytes.length, mimeType } }); return { blob: { $type: 'blob', ref: 'r' } }; },
  getJson: async (url) => { assert.ok(url.includes('getTimeline'), url); return { cursor: 'next', feed: [
    { post: view('lena.bsky.social', 'p1', 'Good thread. Do you have the source?', { viewer: { like: 'at://did:plc:tester/app.bsky.feed.like/l1' } }), reply: { root: { uri: 'at://did:plc:tester/app.bsky.feed.post/root', cid: 'cid-root' }, parent: { author: { handle: 'tester.bsky.social', displayName: 'Tester' }, record: { text: 'The north side is new.' } } } },
    { post: view('mara.bsky.social', 'p2', 'Ferry times'), reason: { $type: 'app.bsky.feed.defs#reasonRepost', by: { did: 'did:plc:x', handle: 'x.test', displayName: 'Xavier' } } } ] }; },
});
const app = express(), allow: express.RequestHandler = (_req, _res, next) => next();
const article = 'https://wire.test/story';
// One invented model without reasoning levels; no real engine runs.
const asked: any[] = [], models = { status: async () => ({ engines: [{ id: 'opencode', name: 'Open', installed: true, authenticated: true, models: [{ id: 'free/one', name: 'One', efforts: [] }] }] }),
  engine: () => ({ id: 'opencode', run: async (input: any) => { asked.push(input); return '“The table on page 31 shows who pays.”'; } }) } as any;
registerBlueskyRoutes(app, allow, async (url) => {
  if (url.includes('getPosts')) return { posts: url.includes('nobody') ? [] : [view('jonas.bsky.social', 'n9', 'A reply that was never on screen')] };
  if (url.includes('getProfile')) return { did: 'did:plc:tester', handle: 'tester.bsky.social', displayName: 'Tester', banner: 'javascript:alert(1)', followsCount: 312, followersCount: 48, postsCount: 7 };
  const handle = new URL(url).searchParams.get('actor')!;
  return { feed: [{ post: { ...view(handle, 'n1', `Morning note from ${handle}`), record: { text: `Morning note from ${handle}`, createdAt: new Date().toISOString() }, embed: { external: { uri: article, title: 'A wire story' } } } }] };
}, { account, mutate: allow, articles: async (urls) => new Map(urls.map((url) => [url, 'obj_article'])), models });
const server = app.listen(0), base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/social/bluesky`;
const call = (route: string, init?: RequestInit) => fetch(base + route, init).then(async (response) => ({ status: response.status, body: await response.json() as any }));
const send = (route: string, body: unknown, headers = {}) => call(route, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
try {
  const talked = (await call('?view=talked')).body;
  assert.equal(talked.stories[0].publishers, BLUESKY_ACCOUNTS.length, 'every publisher shares the same article');
  assert.equal(talked.stories[0].posts[0].articleId, 'obj_article', 'a shared article that Memory holds carries its record');
  assert.equal((await call('?view=talked&side=left')).body.stories, undefined, 'a side shows its posts, not the mixed stories');
  const without = (await call('?without=reuters.com,bloomberg.com')).body;
  assert.deepEqual(without.balance, { left: 3, center: 3, right: 3 }, 'without two centre publishers, each side gives as many as the centre has left');
  assert.ok(without.posts.every((item: any) => item.handle !== 'reuters.com'));
  const loaded = (await call('/search/loaded?q=morning%20reut')).body;
  assert.deepEqual(loaded.posts.map((item: any) => item.handle), ['reuters.com']);

  assert.deepEqual((await call('/profile')).body, { connected: false, profile: null });
  assert.deepEqual([(await call('/following')).status, (await send('/post', { confirmed: true, text: 'Hi' })).status, writes.length], [409, 409, 0], 'without an account nothing is read or sent');
  signedIn = true;
  const profile = (await call('/profile')).body.profile;
  assert.deepEqual([profile.following, profile.followers, profile.banner], [312, 48, undefined], 'only a safe picture address is passed on');
  const following = (await call('/following')).body;
  assert.deepEqual(following.posts.map((item: any) => [item.publisher, item.bias, item.repostedBy, item.replyingTo?.text, item.liked]), [['lena', 'not rated', undefined, 'The north side is new.', 'at://did:plc:tester/app.bsky.feed.like/l1'], ['mara', 'not rated', 'Xavier', undefined, undefined]]);
  assert.equal(following.cursor, 'next');

  assert.equal((await send('/post', { text: 'No consent' })).status, 400, 'a post needs the confirmed press');
  assert.equal((await send('/post', { confirmed: true, text: 'x'.repeat(301) })).status, 400);
  assert.equal((await send('/post', { confirmed: true, text: 'Agent' }, { Authorization: 'Bearer gek_v1.abc' })).status, 403, 'an agent key cannot post');
  assert.equal(writes.length, 0);
  const picture = await (createRequire(import.meta.url)('sharp'))({ create: { width: 2600, height: 1300, channels: 3, background: '#335577' } }).png().toBuffer();
  const sent = await send('/post', { confirmed: true, text: 'Read https://example.test/a #Ports', audience: 'following', pictures: [{ data: picture.toString('base64'), alt: 'A drawn square' }] });
  assert.deepEqual([sent.status, sent.body.url, sent.body.limited], [200, 'https://bsky.app/profile/tester.bsky.social/post/rec2', true]);
  assert.deepEqual([writes[0].body.mimeType, writes[0].body.size < 950_000], ['image/jpeg', true], 'the picture is made small enough first');
  assert.deepEqual([writes[1].body.record.embed.images[0].alt, writes[1].body.record.embed.images[0].aspectRatio, writes[1].body.record.facets.length], ['A drawn square', { width: 2000, height: 1000 }, 2]);
  assert.deepEqual([writes[2].body.collection, writes[2].body.rkey, writes[2].body.record.allow.length], ['app.bsky.feed.threadgate', 'rec2', 2], 'the reply limit belongs to that post');
  await send('/post', { confirmed: true, text: 'Here it is', replyTo: 'at://did:plc:lena/app.bsky.feed.post/p1' });
  assert.deepEqual(writes[3].body.record.reply, { parent: { uri: 'at://did:plc:lena/app.bsky.feed.post/p1', cid: 'cid-p1' }, root: { uri: 'at://did:plc:tester/app.bsky.feed.post/root', cid: 'cid-root' } }, 'a reply stays in its conversation');
  assert.equal((await send('/post', { confirmed: true, text: 'Lost', replyTo: 'at://did:plc:nobody/app.bsky.feed.post/zz' })).status, 409, 'a reply needs a post that this app showed');
  const liked = await send('/like', { uri: 'at://did:plc:mara/app.bsky.feed.post/p2', on: true });
  assert.deepEqual([liked.status, writes[4].body.record.subject], [200, { uri: 'at://did:plc:mara/app.bsky.feed.post/p2', cid: 'cid-p2' }]);
  await send('/like', { uri: 'at://did:plc:mara/app.bsky.feed.post/p2', on: false, record: liked.body.record });
  assert.ok(writes[5].url.endsWith('deleteRecord') && writes[5].body.rkey === liked.body.record.split('/').pop());
  const before = writes.length, notified = await send('/like', { uri: 'at://did:plc:jonas/app.bsky.feed.post/n9', on: true });
  assert.deepEqual([notified.status, writes[before].body.record.subject.cid], [200, 'cid-n9'], 'a post from a notification is read once by its address');

  const choice = { engine: 'opencode', model: 'free/one', effort: '' }, sentBefore = writes.length;
  const draft = await send('/draft', { ...choice, text: 'table p 31 who pays' });
  assert.deepEqual([draft.status, draft.body.text, asked.length, writes.length], [200, 'The table on page 31 shows who pays.', 1, sentBefore], 'help with writing is one call and posts nothing');
  assert.deepEqual([asked[0].tools, 'effort' in asked[0], JSON.parse(asked[0].prompt)], [[], false, { notes: 'table p 31 who pays' }], 'no tools; a model without levels gets none');
  assert.equal((await send('/draft', { ...choice, model: 'other/model', text: 'Hi' })).status, 409, 'a model that is not offered is not replaced by another');
  assert.equal((await send('/draft', { ...choice, text: 'Hi' }, { Authorization: 'Bearer gek_v1.abc' })).status, 403);
  assert.equal(asked.length, 1);

  // Any other signed-in call, for the app's inbox.
  assert.equal(account.handle(), 'tester.bsky.social');
  refuse = 1;
  const lost = await send('/post', { confirmed: true, text: 'Maybe sent' });
  assert.deepEqual([lost.status, /Check your profile/.test(lost.body.error)], [502, true], 'no answer is not reported as "nothing was published"');
  console.log('Bluesky views: discussed stories, equal sides in each order, search of the posts in hand, own timeline and profile, and posts, replies and likes by one operator press.');
} finally { server.close(); }
