import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ConnectorStore } from '../src/features/external-apps/server/connectors/connectorStore';
import { ConnectorGateway } from '../src/features/external-apps/server/connectors/gateway';
import { XConnectorDriver, type XAuthorizedConnection, type XAuthorizationResolver } from '../src/features/external-apps/server/connectors/drivers/x/xConnectorDriver';
import { xConnectionSnapshot } from '../src/features/external-apps/server/connectors/drivers/x/xConnection';
import { XConnectorHost } from '../src/features/external-apps/server/connectors/drivers/x/xHost';
import { FetchXReadTransport, XTransportError, type XReadTransport, type XTransportResponse } from '../src/features/external-apps/server/connectors/drivers/x/xTransport';
import { ConnectorError, type OperationContext, type Principal, type ProviderConnectionSnapshot } from '../src/features/external-apps/server/connectors/types';
import type { StoredOAuthToken } from '../src/features/external-apps/server/oauth/oauthTokenStore';

process.env.GODS_EYE_VAULT_KEY ||= 'x-connector-driver-test-key-only';

interface RecordedRequest { path: string; params: URLSearchParams; accessToken: string }

class FakeXTransport implements XReadTransport {
  readonly calls: RecordedRequest[] = [];
  response: XTransportResponse = { status: 200, payload: { data: [], meta: { result_count: 0 } } };
  async get(path: string, params: URLSearchParams, accessToken: string) {
    this.calls.push({ path, params: new URLSearchParams(params), accessToken });
    return this.response;
  }
}

function post(id: string, text: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    text,
    author_id: '9001',
    conversation_id: id,
    created_at: '2026-09-23T14:15:16.000Z',
    lang: 'en',
    entities: { hashtags: [{ tag: 'News' }, { tag: 'World' }], urls: [{ expanded_url: 'https://example.test/story?sig=opaque-signature&edition=full#details' }] },
    public_metrics: { like_count: 7, reply_count: 2, retweet_count: 3, quote_count: 1, impression_count: 900 },
    attachments: { media_keys: ['media-1'] },
    referenced_tweets: [{ type: 'quoted', id: '9002' }],
    provider_private_field: 'provider-raw-secret',
    ...extra,
  };
}

const normalPayload = {
  data: [post('10001', 'A public post about current events.')],
  includes: {
    users: [{ id: '9001', username: 'fixture_user', name: 'Fixture User', verified: true,
      profile_image_url: 'https://pbs.twimg.com/profile.jpg?signature=private-profile-data', public_metrics: { followers_count: 999 } }],
    tweets: [{ id: '9002', author_id: '9003', text: 'Quoted public post.' }],
    usersExtra: [{ id: '9003', username: 'quoted_user' }],
    media: [{ media_key: 'media-1', type: 'photo', url: 'https://pbs.twimg.com/media/photo.jpg?sig=discard',
      preview_image_url: 'https://pbs.twimg.com/media/preview.jpg', alt_text: 'A public photo.' }],
  },
  meta: { result_count: 1, next_token: 'cursor_2-abc=' },
  rawProviderPayload: 'must-not-cross-output-boundary',
};

function generatedPostsPayload(count: number) {
  const tags = Array.from({ length: 8 }, (_, index) => ({ tag: `${String(index)}${'h'.repeat(98)}` }));
  return {
    data: Array.from({ length: count }, (_, index) => post(String(20000 + index), 'x'.repeat(2700), { entities: { hashtags: tags, urls: [] } })),
    includes: { users: [{ id: '9001', username: 'fixture_user', name: 'Fixture User' }] },
    meta: { result_count: count },
  };
}

const tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-x-connector-driver-'));
const store = new ConnectorStore(path.join(tempDirectory, 'connectors.sqlite'));
const operatorActor = Object.freeze({ subject: 'x-driver-operator' });
const agentActor = Object.freeze({ subject: 'x-driver-agent' });
const agent: Principal = { kind: 'agent', grantScope: 'agent:x-driver', agentLabel: 'fixture-agent' };
let connection: ProviderConnectionSnapshot = {
  accountId: '123456789', generation: '1700000000000',
  scopes: ['tweet.read', 'users.read', 'follows.read'],
};
let resolveCount = 0;
const transport = new FakeXTransport();
const auth: XAuthorizationResolver = {
  async resolve(context: OperationContext): Promise<XAuthorizedConnection> {
    resolveCount += 1;
    context.assertCurrentConnection();
    return {
      accessToken: 'x-driver-secret-access-token',
      accountId: connection.accountId,
      generation: connection.generation,
      scopes: [...connection.scopes],
    };
  },
};
const driver = new XConnectorDriver(auth, transport);
const gateway = new ConnectorGateway({
  store,
  drivers: [driver],
  connection: (connectorId) => connectorId === 'x' ? connection : null,
  authenticate: (actor) => actor === operatorActor ? { kind: 'operator' } : actor === agentActor ? agent : null,
});

function completedResult(value: unknown, label: string) {
  assert.ok(value && typeof value === 'object' && (value as { status?: string }).status === 'completed', `${label} should complete`);
  return (value as { result: unknown }).result;
}

async function expectConnectorError(promise: Promise<unknown>, code: ConnectorError['code'], fragment?: string) {
  await assert.rejects(promise, (error: unknown) => {
    if (!(error instanceof ConnectorError) || error.code !== code) return false;
    if (fragment) assert.ok(error.message.includes(fragment), `Expected ${error.message} to include ${fragment}`);
    return true;
  });
}

try {
  store.setCapabilityEnabled('x', 'x.read', true);
  store.setCapabilityEnabled('x', 'x.following', true);
  store.setGrant(agent.grantScope, 'x', 'x.read', {});
  store.setGrant(agent.grantScope, 'x', 'x.following', {});

  transport.response = { status: 200, payload: normalPayload };
  const timeline = completedResult(await gateway.invoke(operatorActor, 'x.timeline', { limit: 10, paginationToken: 'cursor_1=' }), 'timeline') as {
    posts: Array<Record<string, unknown>>; pagination: { nextCursor?: string }; warnings: string[];
  };
  assert.equal(transport.calls.at(-1)?.path, '/2/users/123456789/timelines/reverse_chronological');
  assert.equal(transport.calls.at(-1)?.params.get('max_results'), '10');
  assert.equal(transport.calls.at(-1)?.params.get('pagination_token'), 'cursor_1=');
  assert.equal(transport.calls.at(-1)?.params.get('tweet.fields'), 'attachments,author_id,conversation_id,created_at,entities,lang,public_metrics,referenced_tweets');
  assert.equal(transport.calls.at(-1)?.params.get('user.fields'), 'username,name,verified');
  assert.equal((timeline.posts[0] as Record<string, unknown>).authorId, '9001');
  assert.equal((timeline.posts[0] as Record<string, unknown>).conversationId, '10001');
  assert.equal(transport.calls.at(-1)?.accessToken, 'x-driver-secret-access-token', 'only the injected transport receives the bearer');
  assert.equal(timeline.posts[0].url, 'https://x.com/fixture_user/status/10001');
  assert.deepEqual(timeline.posts[0].hashtags, ['News', 'World']);
  assert.deepEqual(timeline.posts[0].links, ['https://example.test/story?sig=opaque-signature&edition=full#details'], 'safe operator links preserve signed/query and fragment data');
  assert.deepEqual((timeline.posts[0].media as Array<{ url?: string }>)[0].url, 'https://pbs.twimg.com/media/photo.jpg?sig=discard', 'signed media URLs remain usable for operator UI');
  assert.deepEqual(timeline.posts[0].publicMetrics, { likeCount: 7, replyCount: 2, repostCount: 3, quoteCount: 1 });
  assert.deepEqual(timeline.warnings, []);
  assert.equal(timeline.pagination.nextCursor, 'cursor_2-abc=');
  assert.equal(JSON.stringify(timeline).includes('x-driver-secret-access-token'), false);
  assert.equal(JSON.stringify(timeline).includes('provider-raw-secret'), false);
  assert.equal(JSON.stringify(timeline).includes('must-not-cross-output-boundary'), false);
  assert.equal(JSON.stringify(timeline).includes('private-profile-data'), false, 'unrequested profile image data is excluded');

  const agentPosts = completedResult(await gateway.invoke(agentActor, 'x.timeline', { limit: 10 }), 'agent timeline') as {
    posts: Array<Record<string, unknown>>; pagination: unknown;
  };
  assert.equal(agentPosts.posts.length, 1);
  assert.deepEqual(Object.keys(agentPosts.posts[0]).sort(), ['createdAt', 'hashtags', 'id', 'text', 'textTruncated', 'url']);
  assert.equal(JSON.stringify(agentPosts).includes('x-driver-secret-access-token'), false);
  assert.equal(JSON.stringify(agentPosts).includes('publicMetrics'), false);
  assert.equal(JSON.stringify(agentPosts).includes('provider_private_field'), false);

  transport.response = { status: 200, payload: { ...normalPayload, data: [post('10002', 'Mention post.')] } };
  completedResult(await gateway.invoke(operatorActor, 'x.mentions', { limit: 5 }), 'mentions');
  assert.equal(transport.calls.at(-1)?.path, '/2/users/123456789/mentions');

  transport.response = { status: 200, payload: normalPayload };
  const search = completedResult(await gateway.invoke(agentActor, 'x.search', { query: '  café OR 東京 lang:es -is:retweet  ' }), 'search') as { posts: unknown[] };
  assert.equal(transport.calls.at(-1)?.path, '/2/tweets/search/recent');
  assert.equal(transport.calls.at(-1)?.params.get('max_results'), '10');
  assert.equal(transport.calls.at(-1)?.params.get('query'), 'café OR 東京 lang:es -is:retweet', 'caller language, boolean operators, and filters are preserved after whitespace trimming');
  assert.equal(search.posts.length, 1);

  transport.response = { status: 200, payload: normalPayload,
    rateLimit: { limit: '900', remaining: '899', reset: '1800000300' } };
  const legacySizedSearch = completedResult(await gateway.invoke(operatorActor, 'x.search', {
    query: 'legacy sized search', limit: 25,
  }), 'bounded legacy-sized search') as { posts: unknown[]; rateLimit: Record<string, string> };
  assert.equal(transport.calls.at(-1)?.params.get('max_results'), '25');
  assert.deepEqual(legacySizedSearch.rateLimit, { limit: '900', remaining: '899', reset: '1800000300' });

  transport.response = { status: 200, payload: normalPayload };
  completedResult(await gateway.invoke(operatorActor, 'x.timeline', { limit: 100 }), 'legacy-sized timeline');
  assert.equal(transport.calls.at(-1)?.params.get('max_results'), '100', 'gateway timeline pages retain the legacy endpoint ceiling');

  transport.response = { status: 200, payload: { data: [post('10005', 'Public Spanish-language post.', { lang: 'es' })], meta: { result_count: 1 } } };
  const nonEnglish = completedResult(await gateway.invoke(operatorActor, 'x.search', { query: 'Noticias OR economía lang:es' }), 'non-English search') as { posts: Array<{ language?: string }> };
  assert.equal(transport.calls.at(-1)?.params.get('query'), 'Noticias OR economía lang:es');
  assert.equal(nonEnglish.posts[0].language, 'es', 'non-English posts are not filtered or rewritten');

  transport.response = { status: 200, payload: { data: post('10003', 'Single post.'), includes: normalPayload.includes } };
  const single = completedResult(await gateway.invoke(agentActor, 'x.post', { postId: '10003' }), 'single post') as { post: Record<string, unknown> };
  assert.equal(transport.calls.at(-1)?.path, '/2/tweets/10003');
  assert.equal(transport.calls.at(-1)?.params.has('max_results'), false, 'single-post lookup uses the lookup endpoint contract');
  assert.equal(single.post.id, '10003');
  assert.equal(JSON.stringify(single).includes('profile_image_url'), false);

  let currentOAuthToken: StoredOAuthToken = {
    accessToken: 'x-token-before-refresh', refreshToken: 'x-refresh-token', connectedAt: 1_700_000_000_000,
    scope: 'tweet.read users.read follows.read offline.access', accountId: '123456789', username: 'fixture_user',
  };
  const host = new XConnectorHost({
    currentToken: () => currentOAuthToken,
    validToken: async () => currentOAuthToken,
    ensureAccountMetadata: async (token) => token,
    transport,
  });
  assert.deepEqual(host.connection(), {
    accountId: '123456789', generation: '1700000000000',
    scopes: ['tweet.read', 'users.read', 'follows.read', 'offline.access'],
  });
  currentOAuthToken = { ...currentOAuthToken, accessToken: 'x-token-after-refresh', refreshToken: 'x-refresh-token-rotated' };
  assert.equal(host.connection()?.generation, '1700000000000', 'refresh changes credentials, not the OAuth connection generation');
  assert.equal((await host.ensureConnection())?.accountId, '123456789');
  const hostTimeline = host.driver.operations.find((operation) => operation.id === 'x.timeline');
  assert.ok(hostTimeline);
  transport.response = { status: 200, payload: { data: [], meta: { result_count: 0 } } };
  const hostRead = await hostTimeline.run({ limit: 5, paginationToken: undefined }, {
    connection: { accountId: '123456789', generation: '1700000000000' },
    assertCurrentConnection() { assert.equal(host.connection()?.generation, '1700000000000'); },
  });
  assert.deepEqual(hostRead, { posts: [], pagination: { nextCursor: undefined, resultCount: 0 }, warnings: [],
    rateLimit: { limit: null, remaining: null, reset: null } });
  assert.equal(transport.calls.at(-1)?.accessToken, 'x-token-after-refresh', 'host uses the refreshed current token without changing connection identity');
  assert.equal(xConnectionSnapshot({ ...currentOAuthToken, accountId: undefined }), null, 'X reads require verified account metadata in the current OAuth record');

  transport.response = { status: 200, payload: {
    data: [{ id: '9001', username: 'fixture_user', name: 'Fixture User', verified: true,
      public_metrics: { followers_count: 40, following_count: 25, tweet_count: 80 } }],
    meta: { result_count: 1, next_token: 'following_cursor' },
    provider_private_field: 'discarded',
  } };
  const following = completedResult(await gateway.invoke(agentActor, 'x.following', { limit: 20 }), 'following') as {
    users: Array<Record<string, unknown>>; pagination: { nextCursor?: string };
  };
  assert.equal(transport.calls.at(-1)?.path, '/2/users/123456789/following');
  assert.equal(transport.calls.at(-1)?.params.get('max_results'), '20');
  assert.deepEqual(Object.keys(following.users[0]).sort(), ['id', 'name', 'username']);
  assert.equal(following.users[0].publicMetrics, undefined);
  assert.equal(following.pagination.nextCursor, 'following_cursor');

  completedResult(await gateway.invoke(operatorActor, 'x.following', { limit: 1_000 }), 'legacy-sized following page');
  assert.equal(transport.calls.at(-1)?.params.get('max_results'), '1000', 'following reads retain the bounded legacy ceiling');

  transport.response = { status: 200, payload: { errors: [{ title: 'Restricted endpoint' }], meta: { result_count: 0 } } };
  await expectConnectorError(gateway.invoke(operatorActor, 'x.timeline', { limit: 5 }), 'provider_error', 'without usable posts');
  transport.response = { status: 200, payload: { errors: [], meta: { result_count: 0 } } };
  await expectConnectorError(gateway.invoke(operatorActor, 'x.timeline', { limit: 5 }), 'provider_error', 'without usable posts');
  transport.response = { status: 200, payload: { errors: [{ title: 'Restricted endpoint' }], meta: { result_count: 0 } } };
  await expectConnectorError(gateway.invoke(operatorActor, 'x.following', { limit: 1 }), 'provider_error', 'without usable users');

  transport.response = { status: 200, payload: generatedPostsPayload(10) };
  const boundedAgent = completedResult(await gateway.invoke(agentActor, 'x.search', { query: 'bounded fixture' }), 'bounded agent output');
  assert.ok(Buffer.byteLength(JSON.stringify(boundedAgent), 'utf8') < 16 * 1024, 'agent projection stays inside gateway 16 KiB limit at maximum page size');
  const boundedPosts = (boundedAgent as { posts: Array<{ text: string; textTruncated: boolean; hashtags: string }> }).posts;
  assert.equal(boundedPosts.length, 10);
  assert.ok(boundedPosts.every((item) => item.text.length <= 500 && item.textTruncated && item.hashtags.split(' ').length === 5));

  const callsBeforeInvalidInput = transport.calls.length;
  await expectConnectorError(gateway.invoke(operatorActor, 'x.timeline', { limit: 101 }), 'invalid_input');
  await expectConnectorError(gateway.invoke(operatorActor, 'x.search', { query: '   ' }), 'invalid_input');
  await expectConnectorError(gateway.invoke(operatorActor, 'x.post', { postId: 'https://x.com/status/1' }), 'invalid_input');
  await expectConnectorError(gateway.invoke(operatorActor, 'x.timeline', { limit: 5, unknown: true }), 'invalid_input');
  await expectConnectorError(gateway.invoke(operatorActor, 'x.timeline', { limit: 5, paginationToken: 'line\nbreak' }), 'invalid_input');
  assert.equal(transport.calls.length, callsBeforeInvalidInput, 'invalid input never reaches X transport');

  transport.response = { status: 403, payload: { errors: [{ detail: 'secret response content must not be returned' }] } };
  await expectConnectorError(gateway.invoke(operatorActor, 'x.timeline', { limit: 5 }), 'provider_error', 'API tier or account permission');
  assert.equal(JSON.stringify(store.listAudit()).includes('secret response content'), false);

  transport.response = { status: 429, payload: { title: 'Rate limited' }, retryAfterMs: 30_000 };
  await assert.rejects(gateway.invoke(operatorActor, 'x.search', { query: 'rate limit' }), (error: unknown) => {
    assert.ok(error instanceof ConnectorError);
    assert.equal(error.code, 'rate_limited');
    assert.equal(error.detail.retryAfterMs, 30_000);
    return true;
  });

  transport.response = { status: 404, payload: {} };
  await expectConnectorError(gateway.invoke(operatorActor, 'x.post', { postId: '10004' }), 'not_found', 'not found or is not accessible');

  const requestsBeforeStaleAuth = transport.calls.length;
  const staleDriver = new XConnectorDriver({
    async resolve(): Promise<XAuthorizedConnection> {
      return { accessToken: 'stale-access-token', accountId: '123456789', generation: 'older-generation', scopes: [...connection.scopes] };
    },
  }, transport);
  const staleOperation = staleDriver.operations.find((operation) => operation.id === 'x.timeline');
  assert.ok(staleOperation);
  await assert.rejects(staleOperation.run({ limit: 5, paginationToken: undefined }, {
    connection: { accountId: '123456789', generation: '1700000000000' },
    assertCurrentConnection() {},
  }), (error: unknown) => error instanceof ConnectorError && error.code === 'connection_changed');
  assert.equal(transport.calls.length, requestsBeforeStaleAuth, 'stale generation is rejected before provider request');

  connection = { ...connection, scopes: ['tweet.read', 'users.read'] };
  const requestsBeforeMissingScope = transport.calls.length;
  await expectConnectorError(gateway.invoke(operatorActor, 'x.following', { limit: 1 }), 'scope_missing');
  assert.equal(transport.calls.length, requestsBeforeMissingScope, 'missing follows.read is denied before X request');
  assert.ok(resolveCount > 0);

  let capturedRequest: Request | undefined;
  const fetchTransport = new FetchXReadTransport(async (input, init) => {
    capturedRequest = new Request(input, init);
    return Response.json({ data: [], meta: { result_count: 0 } }, {
      status: 200, headers: { 'retry-after': '2' },
    });
  });
  const response = await fetchTransport.get('/2/tweets/search/recent', new URLSearchParams({ query: 'test' }), 'transport-secret');
  assert.equal(response.status, 200);
  assert.equal(response.retryAfterMs, 2_000);
  assert.ok(capturedRequest);
  assert.equal(capturedRequest.method, 'GET');
  assert.equal(capturedRequest.url, 'https://api.x.com/2/tweets/search/recent?query=test');
  assert.equal(capturedRequest.headers.get('authorization'), 'Bearer transport-secret');
  assert.equal(capturedRequest.redirect, 'error');
  await assert.rejects(fetchTransport.get('//evil.test/steal', new URLSearchParams(), 'transport-secret'), XTransportError);

  const oversizedTransport = new FetchXReadTransport(async () => new Response('x'.repeat(2 * 1024 * 1024 + 1), { status: 200 }));
  await assert.rejects(oversizedTransport.get('/2/tweets/search/recent', new URLSearchParams(), 'transport-secret'),
    (error: unknown) => error instanceof XTransportError && error.failure === 'response_too_large' && !error.message.includes('transport-secret'));
  const malformedTransport = new FetchXReadTransport(async () => new Response('{bad json', { status: 200 }));
  await assert.rejects(malformedTransport.get('/2/tweets/search/recent', new URLSearchParams(), 'transport-secret'),
    (error: unknown) => error instanceof XTransportError && error.failure === 'invalid_json');

  // Video posts (video plan batch 4): the highest-bitrate MP4 variant from X's video host, its length and views; HLS
  // playlists and other hosts are never offered to the player. SYNTHETIC payload shaped like X API v2 media.
  transport.response = { status: 200, payload: { data: [post('20001', 'Footage from the scene. #Breaking', { attachments: { media_keys: ['vid-1'] } })], includes: { users: normalPayload.includes.users,
    media: [{ media_key: 'vid-1', type: 'video', preview_image_url: 'https://pbs.twimg.com/ext_tw_video_thumb/1/pu/img/a.jpg', duration_ms: 42_500, public_metrics: { view_count: 12_345 },
      variants: [{ content_type: 'application/x-mpegURL', url: 'https://video.twimg.com/ext_tw_video/1/pu/pl/a.m3u8' },
        { content_type: 'video/mp4', bit_rate: 832000, url: 'https://video.twimg.com/ext_tw_video/1/pu/vid/640x360/a.mp4' },
        { content_type: 'video/mp4', bit_rate: 2176000, url: 'https://video.twimg.com/ext_tw_video/1/pu/vid/1280x720/a.mp4' },
        { content_type: 'video/mp4', bit_rate: 9000000, url: 'https://evil.example/huge.mp4' }] }] }, meta: { result_count: 1 } } };
  const videoSearch = completedResult(await gateway.invoke(operatorActor, 'x.search', { query: 'news has:videos' }), 'video search') as { posts: Array<{ media: Array<Record<string, unknown>> }> };
  assert.deepEqual(Object.fromEntries(Object.entries(videoSearch.posts[0].media[0]).filter(([, value]) => value !== undefined)), { type: 'video', previewImageUrl: 'https://pbs.twimg.com/ext_tw_video_thumb/1/pu/img/a.jpg',
    videoUrl: 'https://video.twimg.com/ext_tw_video/1/pu/vid/1280x720/a.mp4', durationMs: 42_500, viewCount: 12_345 });
  assert.match(transport.calls.at(-1)!.params.get('media.fields')!, /variants,duration_ms,public_metrics/);
  // Spaces: public metadata only, and only with the opt-in space.read permission.
  transport.response = { status: 200, payload: { data: [{ id: '1YqKDqWqkPLJV', title: 'Markets after the close', state: 'live', host_ids: ['9001'], participant_count: 840, started_at: '2026-11-24T21:00:00Z' },
    { id: 'bad id!', title: 'x', state: 'live' }], includes: { users: normalPayload.includes.users } } };
  await expectConnectorError(gateway.invoke(operatorActor, 'x.spaces.search', { query: 'markets' }), 'scope_missing');
  const withoutSpaces = connection; connection = { ...connection, scopes: [...connection.scopes, 'space.read'] };
  const spaces = completedResult(await gateway.invoke(operatorActor, 'x.spaces.search', { query: 'markets' }), 'spaces') as { spaces: unknown[] };
  assert.deepEqual(spaces.spaces, [{ id: '1YqKDqWqkPLJV', title: 'Markets after the close', state: 'live', url: 'https://x.com/i/spaces/1YqKDqWqkPLJV',
    hosts: [{ username: 'fixture_user', name: 'Fixture User' }], participantCount: 840, startedAt: '2026-11-24T21:00:00.000Z' }], 'an invalid Space ID is dropped');
  assert.equal(transport.calls.at(-1)!.path, '/2/spaces/search');
  assert.equal(transport.calls.at(-1)!.params.get('state'), 'live');
  connection = withoutSpaces;
  console.log('xConnectorDriver: bounded read operations, scope/generation binding, provider errors, and agent projections passed');
} finally {
  store.close();
  fs.rmSync(tempDirectory, { recursive: true, force: true });
}
