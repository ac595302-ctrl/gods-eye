import assert from 'node:assert/strict';
import { ConnectorError, type OperationContext } from '../src/features/external-apps/server/connectors/types';
import {
  RedditProvider,
  type RedditAuthorizedConnection,
} from '../src/features/external-apps/server/connectors/redditProvider';

const ACCESS_FIXTURE = 'fixture-only-never-a-real-token';
let currentGeneration = 'reddit-generation-1';
const context: OperationContext = {
  connection: { accountId: 'reddit-account-7', generation: 'reddit-generation-1' },
  assertCurrentConnection() {
    if (currentGeneration !== this.connection.generation) throw new Error('fixture connection changed');
  },
};

type CapturedCall = { url: URL; init: RequestInit };
type FakeHandler = (url: URL, init: RequestInit) => Response | Promise<Response>;

function fixtureProvider(handler: FakeHandler, scopes = ['identity', 'read', 'mysubreddits', 'history']) {
  const calls: CapturedCall[] = [];
  const provider = new RedditProvider({
    authorization: {
      resolve: async (): Promise<RedditAuthorizedConnection> => ({
        accessToken: ACCESS_FIXTURE,
        accountId: context.connection.accountId,
        generation: currentGeneration,
        scopes,
      }),
    },
    userAgent: 'web:gods-eye:test (by /u/fixture)',
    fetchImpl: (async (input: string | URL | Request, init?: RequestInit) => {
      const url = input instanceof URL ? input : new URL(String(input));
      const requestInit = init || {};
      calls.push({ url, init: requestInit });
      return handler(url, requestInit);
    }) as typeof fetch,
    timeoutMs: 1_000,
  });
  return { provider, calls };
}

function jsonResponse(payload: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function thing(kind: string, data: unknown) { return { kind, data }; }
function listing(children: unknown[], after?: string) { return { data: { children, after: after || null } }; }
function postFixture(id: string, extras: Record<string, unknown> = {}) {
  return thing('t3', {
    id,
    title: `Post ${id}`,
    selftext: 'fixture post body',
    author: 'fixture_author',
    subreddit: 'technology',
    permalink: `/r/technology/comments/${id}/fixture/`,
    url: 'https://example.com/article',
    created_utc: 1_700_000_000,
    score: 9,
    num_comments: 3,
    thumbnail: 'https://b.thumbs.redditmedia.com/fixture.jpg',
    ...extras,
  });
}
function commentFixture(id: string, replies: unknown[] = [], extras: Record<string, unknown> = {}) {
  return thing('t1', {
    id,
    body: `Comment ${id}`,
    author: `author_${id}`,
    subreddit: 'technology',
    permalink: `/r/technology/comments/post/title/${id}/`,
    link_id: 't3_post',
    created_utc: 1_700_000_100,
    score: 2,
    replies: replies.length ? listing(replies) : '',
    ...extras,
  });
}

currentGeneration = 'reddit-generation-1';

// Profile uses only injected auth/fetch and returns selected, bounded fields.
{
  const { provider, calls } = fixtureProvider(() => jsonResponse({
    id: 'opaque-user-id', name: 'fixture_user', created_utc: 1_600_000_000,
    icon_img: 'https://styles.redditmedia.com/t5_fixture/profile.png', link_karma: 12, comment_karma: 34,
    access_token: 'must-not-cross-the-adapter',
  }, 200, { 'x-ratelimit-remaining': '17', 'x-ratelimit-reset': '42' }));
  const profile = await provider.profile(context);
  assert.equal(profile.username, 'fixture_user');
  assert.equal(profile.avatarUrl, 'https://styles.redditmedia.com/t5_fixture/profile.png');
  assert.equal(profile.createdAt, new Date(1_600_000_000_000).toISOString());
  assert.equal(profile.rateLimit.remaining, 17);
  assert.equal(JSON.stringify(profile).includes(ACCESS_FIXTURE), false);
  assert.equal(JSON.stringify(profile).includes('must-not-cross-the-adapter'), false);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url.href, 'https://oauth.reddit.com/api/v1/me');
  assert.equal(calls[0].init.method, 'GET');
  assert.equal(calls[0].init.redirect, 'error');
  assert.equal(calls[0].init.cache, 'no-store');
  const headers = new Headers(calls[0].init.headers);
  assert.equal(headers.get('authorization'), `Bearer ${ACCESS_FIXTURE}`);
  assert.equal(headers.get('user-agent'), 'web:gods-eye:test (by /u/fixture)');
  assert.equal(headers.get('accept'), 'application/json');
}

// Home, subreddit, search, subscription and saved reads stay on the OAuth API origin.
{
  const { provider, calls } = fixtureProvider((url) => {
    if (url.pathname === '/best.json') return jsonResponse(listing([postFixture('home1')], 't3_home2'));
    if (url.pathname === '/r/technology/top.json') return jsonResponse(listing([postFixture('sub1')]));
    if (url.pathname === '/r/technology/search.json') return jsonResponse(listing([postFixture('search1')]));
    if (url.pathname === '/subreddits/mine/subscriber.json') return jsonResponse(listing([thing('t5', {
      id: 'community-id', display_name: 'technology', title: 'Technology', public_description: 'A community',
      created_utc: 1_600_000_000, subscribers: 100, icon_img: 'https://styles.redditmedia.com/community.png',
    })]));
    if (url.pathname === '/user/me/saved.json') return jsonResponse(listing([
      postFixture('saved1'), commentFixture('savedcomment'), thing('more', { count: 4 }),
    ], 't1_next'));
    return jsonResponse({ unexpected: true }, 404);
  });

  const home = await provider.home(context, { limit: 1, after: 't3_anchor' });
  assert.equal(home.items[0]?.sourceUrl, 'https://www.reddit.com/r/technology/comments/home1/fixture/');
  assert.equal(home.items[0]?.authorName, 'fixture_author');
  assert.equal(home.items[0]?.createdAt, new Date(1_700_000_000_000).toISOString());
  assert.equal(home.items[0]?.thumbnailUrl, 'https://b.thumbs.redditmedia.com/fixture.jpg');
  assert.equal(home.pagination.nextCursor, 't3_home2');
  assert.equal(calls[0].url.searchParams.get('limit'), '1');
  assert.equal(calls[0].url.searchParams.get('after'), 't3_anchor');

  const subreddit = await provider.subreddit(context, { subreddit: 'technology', sort: 'top', time: 'week', limit: 4 });
  assert.equal(subreddit.items[0]?.id, 'sub1');
  assert.equal(calls[1].url.pathname, '/r/technology/top.json');
  assert.equal(calls[1].url.searchParams.get('t'), 'week');

  const search = await provider.search(context, { query: 'bounded fixture', subreddit: 'technology', sort: 'new' });
  assert.equal(search.items[0]?.id, 'search1');
  assert.equal(calls[2].url.searchParams.get('q'), 'bounded fixture');
  assert.equal(calls[2].url.searchParams.get('restrict_sr'), '1');
  assert.equal(calls[2].url.searchParams.get('type'), 'link');

  const subscriptions = await provider.subscriptions(context, { limit: 10 });
  assert.equal(subscriptions.items[0]?.name, 'technology');
  assert.equal(subscriptions.items[0]?.iconUrl, 'https://styles.redditmedia.com/community.png');

  const saved = await provider.saved(context, { limit: 10 });
  assert.deepEqual(saved.items.map((item) => item.kind), ['post', 'comment']);
  assert.equal(saved.pagination.nextCursor, 't1_next');
  assert.equal(calls.length, 5);
  assert.ok(calls.every(({ url, init }) => url.origin === 'https://oauth.reddit.com' && init.method === 'GET'));
}

// Comment descendants are represented as a tree but depth and total nodes are capped.
{
  const payload = [
    listing([postFixture('post')]),
    listing([
      commentFixture('root', [commentFixture('reply', [commentFixture('deep')]), thing('more', { count: 8 })]),
      commentFixture('second'),
    ]),
  ];
  const { provider, calls } = fixtureProvider(() => jsonResponse(payload));
  const result = await provider.comments(context, { postId: 't3_post', subreddit: 'technology', maxDepth: 3, maxComments: 2 });
  assert.equal(result.post?.id, 'post');
  assert.equal(result.comments.length, 1);
  assert.equal(result.comments[0]?.id, 'root');
  assert.equal(result.comments[0]?.replies[0]?.id, 'reply');
  assert.equal(result.comments[0]?.repliesTruncated, true);
  assert.equal(result.truncated, true);
  assert.equal(calls[0].url.pathname, '/r/technology/comments/post.json');
  assert.equal(calls[0].url.searchParams.get('depth'), '3');
  assert.equal(calls[0].url.searchParams.get('limit'), '100');
}

// Missing scope, bad inputs, and a changed connection are rejected before provider I/O.
{
  const missingScope = fixtureProvider(() => jsonResponse(listing([])), ['read']);
  await assert.rejects(missingScope.provider.profile(context), (error: unknown) => error instanceof ConnectorError && error.code === 'scope_missing');
  assert.equal(missingScope.calls.length, 0);

  const invalid = fixtureProvider(() => jsonResponse(listing([])));
  await assert.rejects(invalid.provider.subreddit(context, { subreddit: 'technology/../../me' }),
    (error: unknown) => error instanceof ConnectorError && error.code === 'invalid_input');
  assert.equal(invalid.calls.length, 0);

  const mismatched = fixtureProvider(() => jsonResponse(listing([])));
  mismatched.provider = new RedditProvider({
    authorization: { resolve: async () => ({ accessToken: ACCESS_FIXTURE, accountId: 'another-account', generation: 'reddit-generation-1', scopes: ['read'] }) },
    userAgent: 'web:gods-eye:test (by /u/fixture)',
    fetchImpl: (async () => { throw new Error('must not fetch'); }) as typeof fetch,
  });
  await assert.rejects(mismatched.provider.home(context), (error: unknown) => error instanceof ConnectorError && error.code === 'connection_changed');
  assert.equal(mismatched.calls.length, 0);
}

// Status and network errors are safe, typed, and never echo provider bodies or tokens.
{
  const limited = fixtureProvider(() => jsonResponse({ access_token: ACCESS_FIXTURE }, 429, { 'retry-after': '3' }));
  await assert.rejects(limited.provider.home(context), (error: unknown) => error instanceof ConnectorError
    && error.code === 'rate_limited' && error.detail.retryAfterMs === 3_000
    && !error.message.includes(ACCESS_FIXTURE));

  const network = fixtureProvider(() => { throw new Error(`network failure carried ${ACCESS_FIXTURE}`); });
  await assert.rejects(network.provider.home(context), (error: unknown) => error instanceof ConnectorError
    && error.code === 'provider_error' && !error.message.includes(ACCESS_FIXTURE));

  const tooLarge = fixtureProvider(() => new Response('ignored', { status: 200, headers: { 'content-length': String(3 * 1024 * 1024) } }));
  await assert.rejects(tooLarge.provider.home(context), (error: unknown) => error instanceof ConnectorError && error.code === 'provider_error');

  const malformed = fixtureProvider(() => new Response('not-json', { status: 200 }));
  await assert.rejects(malformed.provider.home(context), (error: unknown) => error instanceof ConnectorError && error.code === 'invalid_output');
}

// Reddit-hosted video (video plan batch 5): HLS and its MP4 fallback only from v.redd.it, length, sound and the larger
// preview; a crosspost carries its parent's video; other hosts are dropped. SYNTHETIC listing.
{
  const video = { reddit_video: { hls_url: 'https://v.redd.it/abc123/HLSPlaylist.m3u8?a=1&amp;v=1', fallback_url: 'https://v.redd.it/abc123/DASH_720.mp4?source=fallback', duration: 37, has_audio: true } };
  const { provider } = fixtureProvider((url) => url.pathname === '/r/worldnews/hot.json' ? jsonResponse(listing([
    postFixture('vid1', { is_video: true, secure_media: video, preview: { images: [{ source: { url: 'https://preview.redd.it/abc123.jpg?width=1280&amp;s=x' } }] } }),
    postFixture('vid2', { crosspost_parent_list: [{ secure_media: { reddit_video: { hls_url: 'https://v.redd.it/def456/HLSPlaylist.m3u8', duration: 12, has_audio: false } } }] }),
    postFixture('vid3', { secure_media: { reddit_video: { hls_url: 'https://evil.example/HLSPlaylist.m3u8', fallback_url: 'http://v.redd.it/insecure.mp4' } } }),
  ])) : jsonResponse({ unexpected: true }, 404));
  const page = await provider.subreddit(context, { subreddit: 'worldnews', sort: 'hot', limit: 10 });
  const [first, second, third] = page.items;
  assert.deepEqual([first.videoHlsUrl, first.videoMp4Url, first.videoDurationSeconds, first.videoHasAudio, first.previewUrl],
    ['https://v.redd.it/abc123/HLSPlaylist.m3u8?a=1&v=1', 'https://v.redd.it/abc123/DASH_720.mp4?source=fallback', 37, true, 'https://preview.redd.it/abc123.jpg?width=1280&s=x']);
  assert.deepEqual([second.videoHlsUrl, second.videoDurationSeconds, second.videoHasAudio], ['https://v.redd.it/def456/HLSPlaylist.m3u8', 12, false], 'a crosspost plays its parent video');
  assert.deepEqual([third.videoHlsUrl, third.videoMp4Url], [undefined, undefined], 'other hosts and http are dropped');
}

currentGeneration = 'reddit-generation-1';
console.log('externalAppsRedditProvider: injected OAuth reads, bounded projections, scopes and safe failures passed');
