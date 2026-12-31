import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { BLUESKY_ACCOUNTS, postFromView, readBlueskyThread, registerBlueskyRoutes, textPieces, type BlueskyPost } from '../src/features/global-feed/server/social/blueskyFeed';

// Bluesky as a social feed (owner, 24 Nov 2026). SYNTHETIC views in the public API's shapes; no network.
// Links come from Bluesky's own byte-range markup, so the shortened text links to the full address.
const text = 'Read more: reut.rs/abc and ask @ap.org #Tariffs ✓';
const bytes = (part: string) => Buffer.byteLength(text.slice(0, text.indexOf(part)), 'utf8');
const facets = [
  { index: { byteStart: bytes('reut.rs'), byteEnd: bytes('reut.rs') + Buffer.byteLength('reut.rs/abc') }, features: [{ $type: 'app.bsky.richtext.facet#link', uri: 'https://www.reuters.com/world/full-story' }] },
  { index: { byteStart: bytes('@ap.org'), byteEnd: bytes('@ap.org') + 7 }, features: [{ $type: 'app.bsky.richtext.facet#mention', did: 'did:plc:ap' }] },
  { index: { byteStart: bytes('#Tariffs'), byteEnd: bytes('#Tariffs') + 8 }, features: [{ $type: 'app.bsky.richtext.facet#tag', tag: 'Tariffs' }] },
];
assert.deepEqual(textPieces(text, facets), [{ text: 'Read more: ' }, { text: 'reut.rs/abc', link: 'https://www.reuters.com/world/full-story' }, { text: ' and ask ' },
  { text: '@ap.org', mention: 'did:plc:ap' }, { text: ' ' }, { text: '#Tariffs', tag: 'Tariffs' }, { text: ' ✓' }], 'byte ranges with a multi-byte character after them');

const author = { did: 'did:plc:reuters', handle: 'reuters.com', displayName: 'Reuters', avatar: 'https://cdn.bsky.app/img/avatar/r.jpg' };
const view = (rkey: string, embed?: unknown, extra: Record<string, unknown> = {}) => ({ uri: `at://did:plc:reuters/app.bsky.feed.post/${rkey}`, cid: 'cid' + rkey, author, likeCount: 5, repostCount: 2, replyCount: 1, quoteCount: 1,
  record: { text: `Post ${rkey}`, createdAt: '2026-11-24T18:00:00Z' }, embed, ...extra });
const images = postFromView(view('img', { $type: 'app.bsky.embed.images#view', images: [{ thumb: 'https://cdn.bsky.app/t1.jpg', fullsize: 'https://cdn.bsky.app/f1.jpg', alt: 'A port', aspectRatio: { width: 4, height: 3 } }, { thumb: 'javascript:alert(1)', fullsize: 'x', alt: '' }] }))!;
assert.deepEqual(images.images, [{ thumb: 'https://cdn.bsky.app/t1.jpg', fullsize: 'https://cdn.bsky.app/f1.jpg', alt: 'A port', aspect: 4 / 3 }], 'only https images are kept');
assert.equal(images.author?.avatar, author.avatar);
const video = postFromView(view('vid', { $type: 'app.bsky.embed.video#view', playlist: 'https://video.bsky.app/watch/x/playlist.m3u8', thumbnail: 'https://video.bsky.app/x/thumb.jpg', aspectRatio: { width: 16, height: 9 } }))!;
assert.equal(video.video?.playlist, 'https://video.bsky.app/watch/x/playlist.m3u8'); assert.equal(video.image, 'https://video.bsky.app/x/thumb.jpg');
const quoted = postFromView(view('quote', { $type: 'app.bsky.embed.recordWithMedia#view', media: { $type: 'app.bsky.embed.images#view', images: [{ thumb: 'https://cdn.bsky.app/t2.jpg', fullsize: 'https://cdn.bsky.app/f2.jpg', alt: '' }] },
  record: { record: { uri: 'at://did:plc:ap/app.bsky.feed.post/q1', author: { did: 'did:plc:ap', handle: 'apnews.com', displayName: 'AP' }, value: { text: 'Original report', createdAt: '2026-11-24T17:00:00Z' } } } }))!;
assert.deepEqual([quoted.images?.length, quoted.quote?.author.handle, quoted.quote?.url], [1, 'apnews.com', 'https://bsky.app/profile/apnews.com/post/q1'], 'a quote with its own media keeps both');

// A thread: replies two levels deep, likes, reposts and quotes; a part that does not answer is named.
const reply = (rkey: string, replies: unknown[] = []) => ({ $type: 'app.bsky.feed.defs#threadViewPost', post: { ...view(rkey), author: { did: 'did:plc:someone', handle: 'someone.bsky.social', displayName: 'Someone' } }, replies });
const thread = await readBlueskyThread('at://did:plc:reuters/app.bsky.feed.post/root', async (url) => {
  if (url.includes('getPostThread')) return { thread: { post: view('root'), replies: [reply('r1', [reply('r1a', [reply('r1a1')])]), { $type: 'app.bsky.feed.defs#blockedPost' }] } };
  if (url.includes('getLikes')) return { likes: [{ actor: { did: 'did:plc:l', handle: 'liker.bsky.social' } }] };
  if (url.includes('getRepostedBy')) throw Error('HTTP 500');
  return { posts: [view('qp')] };
});
assert.deepEqual([thread.post.publisher, thread.replies[0].post.handle, thread.replies[0].replies[0].replies.length, thread.likes[0].handle, thread.quotes.length, thread.problems],
  ['Reuters', 'someone.bsky.social', 1, 'liker.bsky.social', 1, ['reposts']], 'three levels at most, blocked posts left out, failures named');

// Over HTTP: pages of 18, an instant answer from the last read, side and publisher views, and only posts reported as seen
// handed to Memory (owner, 24 Nov 2026: "whatever I see, save into unified memory").
const reads: string[] = [], retained: string[] = [];
const app = express(), allow: express.RequestHandler = (_req, _res, next) => next();
app.use(express.json());
registerBlueskyRoutes(app, allow, async (url) => { reads.push(url); const handle = new URL(url).searchParams.get('actor')!; return { feed: Array.from({ length: 30 }, (_, i) => ({ post: { ...view(`${handle.replace(/\W/g, '')}${i}`), author: { ...author, handle } } })) }; },
  { retain: (posts: BlueskyPost[]) => { retained.push(...posts.map((post) => post.id)); return new Map(posts.map((post) => [post.id, 'obj_' + post.id.split('/').pop()])); } });
const server = app.listen(0), base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
try {
  const first = await (await fetch(`${base}/api/social/bluesky`)).json() as any;
  assert.deepEqual([first.posts.length, first.pageSize, first.total, first.pages, first.read], [18, 18, 270, 15, 660], 'the smallest side (3 accounts x 30) sets 90 per side, in pages of 18');
  assert.equal(first.pool, undefined, 'the full pool stays on the server');
  assert.equal(reads.length, BLUESKY_ACCOUNTS.length);
  const second = await (await fetch(`${base}/api/social/bluesky?page=3`)).json() as any;
  assert.equal(reads.length, BLUESKY_ACCOUNTS.length, 'a page is answered from the last read');
  assert.equal(second.page, 3); assert.notEqual(second.posts[0].id, first.posts[0].id);
  const left = await (await fetch(`${base}/api/social/bluesky?side=left`)).json() as any;
  assert.deepEqual([left.total, left.posts.every((post: any) => post.lean === 'left')], [450, true], 'a side shows everything read for it, not only its balanced share');
  const one = await (await fetch(`${base}/api/social/bluesky?handle=reuters.com`)).json() as any;
  assert.deepEqual([one.total, new Set(one.posts.map((post: any) => post.handle)).size], [30, 1], 'one publisher');
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(retained.length, 0, 'reading a feed keeps nothing in Memory');
  const seen = first.posts.slice(0, 3).map((post: any) => post.id);
  const accepted = await (await fetch(`${base}/api/social/bluesky/seen`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: [...seen, 'at://did:plc:unknown/app.bsky.feed.post/zz'] }) })).json() as any;
  assert.equal(accepted.accepted, 3, 'only posts this server showed are accepted');
  for (let i = 0; i < 100 && retained.length < 3; i++) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual([...new Set(retained)].sort(), [...seen].sort(), 'exactly the posts seen are handed to Memory');
  assert.match((await (await fetch(`${base}/api/social/bluesky`)).json() as any).posts[0].objectId, /^obj_/, 'Memory IDs join the next answer');
  assert.equal((await fetch(`${base}/api/social/bluesky/thread?uri=${encodeURIComponent('https://evil.example')}`)).status, 400);
} finally { server.close(); }

// Real Memory: posts become canonical records with their accounts; a repeat read revises, never duplicates.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-bluesky-memory-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'memory') });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { retainBlueskyPosts } = await import('../src/features/global-feed/server/social/blueskyMemory');
const store = new IntelRuntimeStore(path.join(root, 'memory.sqlite'));
try {
  const posts = [images, video, quoted].map((post) => ({ ...post, handle: 'reuters.com', publisher: 'Reuters', lean: 'center' as const, bias: 'center' }));
  const ids = retainBlueskyPosts(store, posts);
  assert.equal(ids.size, 3);
  const again = retainBlueskyPosts(store, posts.map((post) => ({ ...post, likes: post.likes + 10 })));
  assert.deepEqual([...again.values()].sort(), [...ids.values()].sort(), 'the same posts keep their records');
  const db = (store as any).db;
  assert.equal(db.prepare("SELECT count(*) n FROM intel_world_memory_objects WHERE subtype='social_post' AND deleted_at IS NULL").get().n, 3);
  assert.equal(db.prepare("SELECT count(*) n FROM intel_world_memory_objects WHERE canonical_key='social-account:bluesky:did:plc:reuters'").get().n, 1, 'one account record');
  // A post sharing an article already in Memory joins that article's record (exact link only).
  const url = 'https://www.reuters.com/world/port-review-2026-11-24/';
  const observed = store.ingestCanonicalNewsObservation({ provider: 'rss', producerId: 'synthetic-bluesky-link', url, title: 'Port review announced', summary: 'Port review announced.', content: 'Port review announced.', publisher: 'Reuters', topic: 'WORLD' });
  store.reviewCanonicalNewsProjection(observed.projection.id, { decision: 'approve', reason: 'Synthetic link qualification.' });
  store.promoteCanonicalNewsProjection(observed.projection.id, { reason: 'Real source admission path.' });
  const articleId = store.resolveCanonicalFeedReferences([{ id: '', url }])[0] as any;
  const sharing = { ...posts[0], id: 'at://did:plc:reuters/app.bsky.feed.post/link1', link: { url, title: 'Port review announced' } };
  const linkedIds = retainBlueskyPosts(store, [sharing, { ...posts[1], id: 'at://did:plc:reuters/app.bsky.feed.post/link2', link: { url: 'https://example.com/not-in-memory', title: 'Elsewhere' } }]);
  const postIds = [...linkedIds.values()];
  const mentions = db.prepare(`SELECT source_object_id s, target_object_id t FROM intel_world_memory_relations WHERE relation_type='cites' AND deleted_at IS NULL AND source_object_id IN (${postIds.map(() => '?').join(',')})`).all(...postIds);
  assert.deepEqual(mentions, [{ s: linkedIds.get(sharing.id), t: articleId.objectId }], 'only the post sharing a known article is linked to it');
  console.log('Bluesky rich: link markup, images, video, quotes, threads, pages, instant answers and Memory records (revised, never duplicated).');
} finally { store.close?.(); fs.rmSync(root, { recursive: true, force: true }); }
