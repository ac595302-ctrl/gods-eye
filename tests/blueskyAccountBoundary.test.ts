import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { createBlueskyAccount } from '../src/features/global-feed/server/social/blueskyAccount';
import { registerBlueskyRoutes } from '../src/features/global-feed/server/social/blueskyFeed';

// All requests stay on a synthetic, ephemeral loopback server. No provider, real
// password, session token, Memory store or model is used.
const url = (key: string) => 'at://did:plc:author/app.bsky.feed.post/' + key;
const post = (name: string, cid: string, text: string) => ({
  uri: url(name), cid, author: { handle: 'author.test', did: 'did:plc:author' },
  record: { text, createdAt: '2026-12-28T00:00:00Z' },
});
let generation = 1, writes = 0, reads = 0, publicReads = 0;
let rotateDuringRead = false;
const account = createBlueskyAccount(() => generation ? { identifier: 'same.test', password: 'placeholder-' + generation } : null, {
  postJson: async address => {
    if (address.endsWith('createSession')) return { accessJwt: 'synthetic', did: 'did:plc:one', handle: 'same.test' };
    writes++; return { uri: url('synthetic') };
  },
  getJson: async () => {
    reads++;
    const stamp = generation;
    if (rotateDuringRead) generation++;
    return { cursor: 'page-' + stamp, feed: ['confirmed', 'missing', 'changed'].map(id => ({
      post: { ...post(id, 'v1', 'personal ' + stamp), viewer: { like: 'private mark' } },
      reply: { parent: { author: { handle: 'other.test' }, record: { text: 'personal context' } } },
    })) };
  },
  postBytes: async () => { generation++; return { blob: { ref: 'fake' } }; },
});
const liveVersion = account.version();
await account.checkCandidate({ identifier: 'trial.test', password: 'synthetic' });
assert.equal(account.version(), liveVersion, 'checking a candidate did not change the active generation');
assert.equal(account.handle(), 'same.test');
let resolvePublic: (() => void) | undefined;
const retained: any[] = [];
const app = express();
app.use(express.json());
registerBlueskyRoutes(app, (_req, _res, next) => next(), async address => {
  assert.ok(address.startsWith('https://public.api.bsky.app/xrpc/app.bsky.feed.getPosts?'));
  publicReads++;
  if (publicReads === 2) await new Promise<void>(resolve => { resolvePublic = resolve; });
  return { posts: [post('confirmed', 'v1', 'anonymous copy'), post('changed', 'v2', 'wrong revision'), post('unrequested', 'v1', 'extra')] };
}, { account, retain: posts => { retained.push(...posts); return new Map(); } });
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(resolve => server.once('listening', resolve));
const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api/social/bluesky';
const seen = () => fetch(base + '/seen', { method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ ids: ['confirmed', 'missing', 'changed'].map(url) }) });
const settle = () => new Promise(resolve => setTimeout(resolve, 80));
try {
  const revision = (await fetch(base + '/account')).headers.get('x-account-revision')!;
  assert.ok(revision && !revision.includes('placeholder'));
  const page = await fetch(base + '/following');
  const first = await page.json();
  assert.equal(first.posts[0].liked, 'private mark');
  const cached = await fetch(base + '/following');
  assert.deepEqual([reads, publicReads, retained.length], [1, 0, 0]);
  await seen();
  await settle();
  assert.deepEqual(retained.map(row => [row.text, row.liked, row.replyingTo]), [['anonymous copy', undefined, undefined]]);
  await seen();
  assert.ok(resolvePublic);
  generation++;
  resolvePublic!();
  await settle();
  assert.equal(retained.length, 1);
  const late = await fetch(base + '/post', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Account-Revision': revision },
    body: JSON.stringify({ confirmed: true, text: 'old draft' }) });
  assert.equal(late.status, 409);
  await seen();
  assert.equal(publicReads, 2, 'a stale seen batch never looks up posts from an old account');
  const more = (cursor: string, expected?: string) => fetch(base + '/following?' + new URLSearchParams({ cursor }), {
    headers: expected ? { 'X-Account-Revision': expected } : {},
  });
  assert.equal((await more(first.cursor)).status, 409, 'an unbound continuation cannot read the replacement account');
  assert.equal(page.headers.get('x-account-revision'), revision);
  assert.equal(cached.headers.get('x-account-revision'), revision);
  assert.equal((await more(first.cursor, revision)).status, 409);
  assert.equal(reads, 1, 'neither stale nor unbound continuations reach the provider');
  const replacement = await fetch(base + '/following');
  const current = await replacement.json();
  assert.equal(current.posts[0].text, 'personal 2');
  assert.equal(reads, 2);
  const nextRevision = replacement.headers.get('x-account-revision')!;
  assert.ok(nextRevision && nextRevision !== revision);
  assert.equal((await more(current.cursor, nextRevision)).status, 200);
  assert.equal((await more(current.cursor)).status, 409, 'a cached continuation still needs its account revision');
  assert.equal(reads, 3);
  rotateDuringRead = true;
  assert.equal((await fetch(base + '/following?refresh=1')).status, 409);
  await assert.rejects(account.publish({ text: 'picture', pictures: [{ alt: 'test', mimeType: 'image/jpeg', bytes: Buffer.from('fake') }] }), /account changed/);
  assert.equal(writes, 0);
  generation = 0;
  assert.equal(account.handle(), null);
} finally { server.close(); }
console.log('Bluesky account-only annotations stay local, public revisions require anonymous verification, late reads and writes fail closed.');
