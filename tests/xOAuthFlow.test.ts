import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import express from 'express';
import { XOAuthFlowStore } from '../src/features/external-apps/server/oauth/xOAuthFlow';

let now = 1_000;
let store = new XOAuthFlowStore(() => now, 2);
let origin = '';
let redirectUriOverride: string | undefined;
let exchangeCount = 0;
let holdExchange: Promise<void> | undefined;
const clientId = 'fixture-x-client';
const redirectUri = '/auth/x/callback';
const app = express();

app.get('/auth/x/start', (req, res) => {
  try {
    store.begin(req, res, {
      clientId,
      redirectUri: redirectUriOverride || `${origin}${redirectUri}`,
      targetOrigin: origin,
      requestOrigin: `${req.protocol}://${req.get('host')}`,
      scope: 'tweet.read users.read follows.read offline.access',
    });
  } catch {
    res.status(503).send('Unable to start');
  }
});

app.get('/auth/x/callback', async (req, res) => {
  const proof = store.consume(req, res, clientId);
  if (!proof) return res.status(400).json({ ok: false });
  if (req.query.error) return res.status(400).json({ ok: false, denied: true });
  if (typeof req.query.code !== 'string' || !req.query.code) return res.status(400).json({ ok: false });
  exchangeCount += 1;
  await holdExchange;
  return res.json(proof);
});

const server = app.listen(0, '127.0.0.1');
try {
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  origin = `http://127.0.0.1:${address.port}`;

  const start = async () => {
    const response = await fetch(`${origin}/auth/x/start`, { redirect: 'manual' });
    return { response, authorization: new URL(response.headers.get('location') || 'https://x.com/') };
  };
  const callback = (state: string, cookie = '', query = 'code=fixture-code') => fetch(
    `${origin}/auth/x/callback?${new URLSearchParams({ state, ...Object.fromEntries(new URLSearchParams(query)) })}`,
    { headers: cookie ? { Cookie: cookie } : {} },
  );

  const first = await start();
  assert.equal(first.response.status, 302);
  assert.equal(first.response.headers.get('cache-control'), 'no-store');
  assert.equal(first.response.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(first.authorization.origin, 'https://x.com');
  assert.equal(first.authorization.searchParams.get('scope'), 'tweet.read users.read follows.read offline.access');
  assert.equal(first.authorization.searchParams.get('redirect_uri'), `${origin}${redirectUri}`);
  assert.equal(first.authorization.searchParams.get('code_challenge_method'), 'S256');
  const state = first.authorization.searchParams.get('state') || '';
  assert.match(state, /^[A-Za-z0-9_-]{43}$/);
  const challenge = first.authorization.searchParams.get('code_challenge') || '';
  const setCookie = first.response.headers.getSetCookie()[0];
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Lax/);
  assert.match(setCookie, /Max-Age=600/);
  assert.match(setCookie, /Path=\/auth\/x\/callback/);
  assert.doesNotMatch(setCookie, /Domain=/);
  assert.doesNotMatch(setCookie, /Secure/); // Loopback HTTP fixture.
  const cookie = setCookie.split(';')[0];

  const second = await start();
  assert.equal(second.response.status, 302);
  const secondState = second.authorization.searchParams.get('state') || '';
  const secondCookie = second.response.headers.getSetCookie()[0].split(';')[0];
  assert.notEqual(state, secondState);
  assert.equal(store.pendingCount(), 2);
  const atCapacity = await start();
  assert.equal(atCapacity.response.status, 503, 'pending flow count is bounded without evicting active flows');
  assert.equal(store.pendingCount(), 2);

  const missingCookie = await callback(state);
  assert.equal(missingCookie.status, 400);
  const wrongCookie = await callback(state, `${cookie.split('=')[0]}=${'A'.repeat(43)}`);
  assert.equal(wrongCookie.status, 400);
  const otherFlowCookie = await callback(state, secondCookie);
  assert.equal(otherFlowCookie.status, 400);
  assert.equal(store.pendingCount(), 2, 'missing or wrong browser proof cannot consume the rightful flow');

  const success = await callback(state, cookie);
  assert.equal(success.status, 200);
  const proof = await success.json() as { verifier: string; redirectUri: string; targetOrigin: string };
  assert.equal(proof.redirectUri, `${origin}${redirectUri}`);
  assert.equal(proof.targetOrigin, origin);
  assert.equal(Buffer.from(proof.verifier, 'base64url').length, 48);
  assert.equal(Buffer.from(proof.verifier, 'base64url').toString('base64url'), proof.verifier);
  assert.equal(createHash('sha256').update(proof.verifier).digest('base64url'), challenge);
  assert.equal(success.headers.getSetCookie()[0]?.split(';')[0], `${cookie.split('=')[0]}=`);
  assert.equal((await callback(state, cookie)).status, 400, 'consumed state cannot be replayed');
  assert.equal(exchangeCount, 1);

  const concurrentFlow = await start();
  let releaseExchange!: () => void;
  holdExchange = new Promise<void>((resolve) => { releaseExchange = resolve; });
  const countBeforeConcurrent = exchangeCount;
  const inProgress = callback(concurrentFlow.authorization.searchParams.get('state') || '',
    concurrentFlow.response.headers.getSetCookie()[0].split(';')[0]);
  while (exchangeCount === countBeforeConcurrent) await new Promise<void>((resolve) => setImmediate(resolve));
  const concurrentCookie = concurrentFlow.response.headers.getSetCookie()[0].split(';')[0];
  const concurrentState = concurrentFlow.authorization.searchParams.get('state') || '';
  const duplicateCallback = await callback(concurrentState, concurrentCookie);
  assert.equal(duplicateCallback.status, 400, 'only one concurrent callback may consume a flow');
  releaseExchange();
  assert.equal((await inProgress).status, 200);
  holdExchange = undefined;
  assert.equal(exchangeCount, countBeforeConcurrent + 1, 'only one callback reaches the simulated code exchange');
  assert.equal((await callback(concurrentState, concurrentCookie)).status, 400, 'concurrent winner cannot replay');

  const denied = await callback(secondState, secondCookie, 'error=access_denied');
  assert.equal(denied.status, 400);
  assert.equal((await denied.json() as { denied?: boolean }).denied, true);
  assert.equal((await callback(secondState, secondCookie)).status, 400, 'denial consumes the state');

  const expiring = await start();
  const expiringState = expiring.authorization.searchParams.get('state') || '';
  const expiringCookie = expiring.response.headers.getSetCookie()[0].split(';')[0];
  now += 10 * 60_000;
  const expired = await callback(expiringState, expiringCookie);
  assert.equal(expired.status, 400);
  assert.equal(store.pendingCount(), 0, 'expired flows are removed during consumption');

  const afterRestart = await start();
  const restartState = afterRestart.authorization.searchParams.get('state') || '';
  const restartCookie = afterRestart.response.headers.getSetCookie()[0].split(';')[0];
  store = new XOAuthFlowStore(() => now, 2);
  assert.equal((await callback(restartState, restartCookie)).status, 400, 'a process restart fails closed');

  const crossSite = await fetch(`${origin}/auth/x/start`, {
    redirect: 'manual',
    headers: { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Dest': 'image' },
  });
  assert.equal(crossSite.status, 403, 'drive-by cross-site requests cannot allocate flows');
  assert.equal(store.pendingCount(), 0);

  for (const invalidRedirect of [
    'javascript:alert(1)',
    'https://user:password@callback.example.test/auth/x/callback',
    'https://callback.example.test/auth/x/callback#fragment',
  ]) {
    redirectUriOverride = invalidRedirect;
    const rejectedRedirect = await fetch(`${origin}/auth/x/start`, { redirect: 'manual' });
    assert.equal(rejectedRedirect.status, 503, `unsafe configured redirect must fail closed: ${invalidRedirect}`);
    assert.equal(store.pendingCount(), 0, 'invalid redirect configuration allocates no state');
  }

  redirectUriOverride = 'https://callback.example.test/auth/x/callback';
  const callbackHostHop = await fetch(`${origin}/auth/x/start`, { redirect: 'manual' });
  assert.equal(callbackHostHop.status, 302, 'valid callback host is normalized before setting a browser cookie');
  const normalizedStart = new URL(callbackHostHop.headers.get('location') || 'https://invalid.test');
  assert.equal(normalizedStart.origin, 'https://callback.example.test');
  assert.equal(normalizedStart.pathname, '/auth/x/start');
  assert.equal(normalizedStart.searchParams.get('origin'), origin);
  assert.equal(normalizedStart.searchParams.get('callback_origin'), '1');
  assert.equal(callbackHostHop.headers.getSetCookie().length, 0, 'the app does not set a browser proof on the wrong callback host');
  assert.equal(store.pendingCount(), 0);
  const validHandoff = await fetch(`${origin}/auth/x/start${normalizedStart.search}`, { redirect: 'manual', headers: { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document' } });
  assert.equal(validHandoff.status, 302, 'the one-time callback-host handoff survives redirected navigation without activation metadata');
  assert.equal(new URL(validHandoff.headers.get('location')!).origin, 'https://x.com');
  assert.equal((await fetch(`${origin}/auth/x/start${normalizedStart.search}`, { redirect: 'manual' })).status, 403, 'handoff cannot replay');
  assert.equal((await fetch(`${origin}/auth/x/start?callback_origin=1`, { redirect: 'manual' })).status, 403, 'marker alone cannot bypass admission');
} finally {
  server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve()));
}

console.log('X OAuth flow browser binding, bounds, expiry, replay, denial, restart and PKCE contracts passed.');
