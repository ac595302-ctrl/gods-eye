import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

if (process.env.GODS_EYE_X_OAUTH_TEST_FIXTURE !== '1') throw new Error('X OAuth fixture is test-only');

const exchanges = [];
const refreshes = [];
const timelinePayload = {
  data: [{
    id: '2000001',
    author_id: '2000002',
    conversation_id: '2000001',
    text: 'Gateway-backed X post https://t.co/story',
    created_at: '2026-09-24T12:00:00.000Z',
    lang: 'en',
    entities: { urls: [{ url: 'https://t.co/story', expanded_url: 'https://example.test/x-story' }] },
    public_metrics: { like_count: 7, reply_count: 2, retweet_count: 3, quote_count: 1 },
  }],
  includes: {
    users: [{ id: '2000002', username: 'fixture_author', name: 'Fixture Author', verified: true,
      profile_image_url: 'https://example.test/private-profile-image' }],
  },
  meta: { result_count: 1 },
};

globalThis.fetch = async (input, init) => {
  const url = new URL(String(input));
  if (url.origin === 'https://api.x.com' && url.pathname === '/2/oauth2/token') {
    const params = new URLSearchParams(init?.body);
    assert.equal(params.get('client_id'), 'fixture-x-client');
    if (params.get('grant_type') === 'refresh_token') {
      assert.equal(params.get('refresh_token'), 'fixture-x-refresh-token');
      refreshes.push(Object.fromEntries(params));
      fs.writeFileSync(path.resolve('.data/x-oauth-test-refreshes.json'), JSON.stringify(refreshes));
      await new Promise((resolve) => setTimeout(resolve, 50));
      return Response.json({ access_token: 'fixture-x-refreshed-access-token', refresh_token: 'fixture-x-rotated-refresh-token',
        expires_in: 3600, token_type: 'bearer', scope: 'tweet.read users.read follows.read offline.access' });
    }
    assert.equal(params.get('grant_type'), 'authorization_code');
    assert.equal(params.get('redirect_uri'), process.env.X_REDIRECT_URI);
    assert.equal(params.get('code'), 'fixture-success');
    assert.match(params.get('code_verifier') || '', /^[A-Za-z0-9_-]{64}$/);
    assert.equal(init?.headers?.Authorization, `Basic ${Buffer.from('fixture-x-client:fixture-x-secret').toString('base64')}`);
    exchanges.push(Object.fromEntries(params));
    fs.mkdirSync('.data', { recursive: true });
    fs.writeFileSync(path.resolve('.data/x-oauth-test-exchanges.json'), JSON.stringify(exchanges));
    return Response.json({
      access_token: 'fixture-x-access-token',
      refresh_token: 'fixture-x-refresh-token',
      expires_in: 3600,
      token_type: 'bearer',
      scope: 'tweet.read users.read follows.read offline.access',
    });
  }
  if (url.origin === 'https://api.x.com' && url.pathname === '/2/users/me') {
    assert.equal(init?.headers?.Authorization, 'Bearer fixture-x-access-token');
    return Response.json({ data: { id: '123456789012345678', username: 'fixture_x', name: 'Fixture X' } });
  }
  if (url.origin === 'https://api.x.com' && url.pathname === '/2/users/123456789012345678/timelines/reverse_chronological') {
    assert.equal(init?.headers?.Authorization, 'Bearer fixture-x-refreshed-access-token');
    return Response.json(timelinePayload, { headers: {
      'x-rate-limit-limit': '900', 'x-rate-limit-remaining': '899', 'x-rate-limit-reset': '1800000300',
    } });
  }
  if (url.origin === 'https://api.x.com' && url.pathname === '/2/tweets/search/recent') {
    assert.ok(url.searchParams.get('query')?.includes('-is:retweet lang:en'));
    return Response.json(timelinePayload);
  }
  if (url.origin === 'https://api.x.com' && url.pathname === '/2/users/123456789012345678/following') {
    return Response.json({
      data: [{ id: '3000001', username: 'fixture_follow', name: 'Fixture Followee', verified: false,
        public_metrics: { followers_count: 42, following_count: 21, tweet_count: 88 } }],
      meta: { result_count: 1, next_token: 'following_cursor' },
    }, { headers: { 'x-rate-limit-limit': '1500', 'x-rate-limit-remaining': '1499', 'x-rate-limit-reset': '1800000300' } });
  }
  throw new Error(`External network disabled in isolated X OAuth fixture: ${url.origin}${url.pathname}`);
};
