import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { blueskyCredentials, createBlueskyAccount } from '../src/features/global-feed/server/social/blueskyAccount';
import { registerBlueskyRoutes } from '../src/features/global-feed/server/social/blueskyFeed';

// Bluesky post search with the operator's own account (owner, 24 Nov 2026). SYNTHETIC network: a session server, a
// search answer and the public API. The password below is a placeholder, never a credential.
const env: Record<string, string | undefined> = {};
const calls: Array<{ kind: 'get' | 'post'; url: string; auth?: string; body?: any }> = [];
let sessionStatus = 200, searchStatus = 200, sessions = 0;
const view = (uri: string, handle: string, text: string) => ({ uri, cid: 'c', author: { did: 'did:plc:' + handle.split('.')[0], handle, displayName: handle }, record: { text, createdAt: '2026-11-24T10:00:00Z' }, likeCount: 3, repostCount: 1, replyCount: 0 });
const account = createBlueskyAccount(() => blueskyCredentials((name) => env[name]), {
  postJson: async (url, body) => {
    calls.push({ kind: 'post', url, body });
    if (sessionStatus !== 200) throw Object.assign(Error('HTTP ' + sessionStatus), { status: sessionStatus });
    sessions += 1;
    return { accessJwt: 'jwt-' + sessions, handle: 'tester.bsky.social', didDoc: { service: [{ id: '#atproto_pds', serviceEndpoint: 'https://pds.example.host.bsky.network' }] } };
  },
  getJson: async (url, headers) => {
    calls.push({ kind: 'get', url, auth: headers.Authorization });
    if (searchStatus !== 200) { const status = searchStatus; searchStatus = 200; throw Object.assign(Error('HTTP ' + status), { status }); }
    return { posts: [view('at://did:plc:fan/app.bsky.feed.post/a1', 'fan.bsky.social', 'Giants defense looked sharp'), view('at://did:plc:reuters/app.bsky.feed.post/a2', 'reuters.com', 'Giants sign a kicker')] };
  },
});
const publicApi = async (url: string) => {
  if (url.includes('getPosts')) {
    const ids = new URL(url).searchParams.getAll('uris');
    return { posts: ids.filter(id => id.endsWith('/a1')).map(id => view(id, 'fan.bsky.social', 'Giants defense looked sharp')) };
  }
  if (url.includes('searchActors')) return { actors: [{ did: 'did:plc:nyg', handle: 'giants.bsky.social', displayName: 'New York Giants', description: 'Official account' }] };
  // Every followed publisher answers, so the balanced shelf keeps each side (it shows sides evenly).
  const actor = new URL(url).searchParams.get('actor')!;
  if (url.includes('getAuthorFeed')) return { feed: [{ post: view(`at://did:plc:${actor.split('.')[0]}/app.bsky.feed.post/r1`, actor, actor === 'reuters.com' ? 'Giants sign a new kicker' : `Morning briefing from ${actor}`) }] };
  throw Error('unexpected ' + url);
};
const retained: string[][] = [];
const app = express();
app.use(express.json());
const allow: express.RequestHandler = (_req, _res, next) => next();
registerBlueskyRoutes(app, allow, publicApi, { account, mutate: allow, retain: (posts) => { retained.push(posts.map((post) => post.id)); return new Map(posts.map((post) => [post.id, 'obj:' + post.id])); } });
const server = app.listen(0);
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const call = (route: string, init?: RequestInit) => fetch(base + route, init).then(async (response) => ({ status: response.status, body: await response.json() as any }));
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));
try {
  assert.deepEqual((await call('/api/social/bluesky/account')).body, { connected: false, handle: null });
  await call('/api/social/bluesky');
  const collected = await call('/api/social/bluesky/search?q=giants%20kicker');
  assert.deepEqual([collected.body.scope, collected.body.posts.map((post: any) => post.id), collected.body.accounts[0].handle], ['collected', ['at://did:plc:reuters/app.bsky.feed.post/r1'], 'giants.bsky.social'],
    'without an account: the posts already read, and people from the public API');
  assert.ok(!calls.length, 'no sign-in is attempted without saved credentials');
  assert.equal((await call('/api/social/bluesky/search?q=g')).status, 400);

  env.BLUESKY_HANDLE = '@tester.bsky.social'; env.BLUESKY_APP_PASSWORD = 'placeholder-app-password';
  assert.deepEqual((await call('/api/social/bluesky/account')).body, { connected: true, handle: 'tester.bsky.social' });
  assert.ok(!JSON.stringify((await call('/api/social/bluesky/account')).body).includes('placeholder-app-password'), 'the password never reaches the page');
  const checked = await call('/api/social/bluesky/account/check', { method: 'POST' });
  assert.deepEqual([checked.status, checked.body.handle, calls[0].body], [200, 'tester.bsky.social', { identifier: 'tester.bsky.social', password: 'placeholder-app-password' }]);
  const found = await call('/api/social/bluesky/search?q=giants');
  assert.equal(found.body.scope, 'bluesky');
  assert.deepEqual(found.body.posts.map((post: any) => [post.handle, post.bias]), [['fan.bsky.social', 'not rated'], ['reuters.com', found.body.posts[1].bias]]);
  assert.notEqual(found.body.posts[1].bias, 'not rated', 'a followed publisher keeps its catalogue rating; anyone else is not rated');
  const searchCall = calls.find((entry) => entry.url.includes('searchPosts'))!;
  assert.ok(searchCall.url.startsWith('https://pds.example.host.bsky.network/xrpc/app.bsky.feed.searchPosts?q=giants') && searchCall.auth === 'Bearer jwt-1', 'search goes through the account\'s own server with its session');
  await settle();
  assert.ok(!retained.some((ids) => ids.includes('at://did:plc:fan/app.bsky.feed.post/a1')), 'search results alone are not kept');
  await call('/api/social/bluesky/seen', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: ['at://did:plc:fan/app.bsky.feed.post/a1'] }) });
  await settle();
  assert.ok(retained.some((ids) => ids.includes('at://did:plc:fan/app.bsky.feed.post/a1')), 'a search result the operator saw is kept in Unified Memory');
  await call('/api/social/bluesky/search?q=giants');
  assert.equal(sessions, 1, 'the session is reused');

  searchStatus = 401;
  const renewed = await call('/api/social/bluesky/search?q=giants');
  assert.deepEqual([renewed.status, sessions], [200, 2], 'an ended session is renewed once');
  env.BLUESKY_APP_PASSWORD = 'changed-placeholder';
  await call('/api/social/bluesky/search?q=giants');
  assert.equal(sessions, 3, 'a changed password opens a new session');
  sessionStatus = 401;
  env.BLUESKY_APP_PASSWORD = 'wrong-placeholder';
  const rejected = await call('/api/social/bluesky/account/check', { method: 'POST' });
  assert.deepEqual([rejected.status, rejected.body.problem, rejected.body.error], [400, 'rejected', 'Bluesky did not accept that handle and app password.']);
  sessionStatus = 503;
  assert.deepEqual([(await call('/api/social/bluesky/search?q=giants')).status], [502]);
  console.log('Bluesky account search: no sign-in without credentials, password never returned, search through the account server, session reused and renewed, refusals named.');
} finally { server.close(); }
