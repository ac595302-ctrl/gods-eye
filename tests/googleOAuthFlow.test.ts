import {readBootstrapComposition} from './bootstrapComposition';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import express from 'express';
import { GoogleOAuthFlowStore } from '../src/features/external-apps/server/oauth/googleOAuthFlow';

let now = 1_000;
let store = new GoogleOAuthFlowStore(() => now, 3);
let origin = '';
let callbackOverride = '';
let clientId = 'fixture-client';
let exchanges = 0;
let lastVerifier = '';
let holdExchange: Promise<void> | undefined;
const app = express();
app.get('/auth/google/start', (req, res) => {
  try {
    store.begin(req, res, {
      clientId, scope: 'fixture-scope', requestOrigin: origin,
      redirectUri: callbackOverride || `${origin}/auth/google/callback`,
      targetOrigin: 'https://workspace.example.test',
    });
  } catch { res.status(503).send('Unable to start'); }
});
// Simulate distinct transport peers without trusting a forwarding header in the
// production implementation. This endpoint exists only in this test server.
app.get('/fixture-peer/:peer', (req, res) => {
  const peer = req.params.peer === 'second' ? '192.0.2.2' : '192.0.2.1';
  const socket = new Proxy(req.socket, { get: (target, key) => key === 'remoteAddress' ? peer : Reflect.get(target, key) });
  const request = new Proxy(req, { get: (target, key) => key === 'socket' ? socket : Reflect.get(target, key) });
  store.begin(request, res, { clientId, scope: 'fixture', requestOrigin: origin, redirectUri: `${origin}/auth/google/callback`, targetOrigin: origin });
});
app.get('/auth/google/callback', async (req, res) => {
  const proof = store.consume(req, res, clientId);
  if (!proof || req.query.error || typeof req.query.code !== 'string' || !req.query.code) {
    res.status(400).send('Unverified or denied'); return;
  }
  exchanges++;
  lastVerifier = proof.verifier;
  assert.equal(proof.targetOrigin, 'https://workspace.example.test');
  assert.equal(proof.redirectUri, `${origin}/auth/google/callback`);
  await holdExchange;
  res.json({ ok: true });
});
const server = app.listen(0, '127.0.0.1');
try {
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  origin = `http://127.0.0.1:${address.port}`;
  const start = async () => {
    const response = await fetch(`${origin}/auth/google/start`, { redirect: 'manual' });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
    const authorization = new URL(response.headers.get('location')!);
    assert.equal(authorization.origin, 'https://accounts.google.com');
    const state = authorization.searchParams.get('state')!;
    assert.match(state, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(authorization.searchParams.get('scope'), 'fixture-scope');
    assert.equal(authorization.searchParams.get('access_type'), 'offline');
    assert.equal(authorization.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(authorization.searchParams.has('code_verifier'), false);
    assert.equal(authorization.searchParams.has('targetOrigin'), false);
    const setCookie = response.headers.getSetCookie()[0];
    assert.match(setCookie, /HttpOnly/);
    assert.match(setCookie, /SameSite=Lax/);
    assert.match(setCookie, /Max-Age=600/);
    assert.match(setCookie, /Path=\/auth\/google\/callback/);
    assert.doesNotMatch(setCookie, /Domain=/);
    assert.doesNotMatch(setCookie, /Secure/); // Actual loopback HTTP fixture.
    return { state, cookie: setCookie.split(';')[0], challenge: authorization.searchParams.get('code_challenge')! };
  };
  const callback = (state: string, cookie = '', extra = 'code=fixture-code') => fetch(`${origin}/auth/google/callback?state=${encodeURIComponent(state)}&${extra}`, { headers: cookie ? { Cookie: cookie } : {} });

  const first = await start();
  const second = await start();
  assert.notEqual(first.state, second.state);
  assert.notEqual(first.cookie, second.cookie);
  assert.notEqual(first.challenge, second.challenge);
  assert.equal((await callback(first.state)).status, 400, 'stolen state alone must fail');
  assert.equal((await callback(first.state, second.cookie)).status, 400, 'another browser/flow proof must fail');
  const wrong = first.cookie.split('=')[0] + '=' + 'A'.repeat(43);
  assert.equal((await callback(first.state, wrong)).status, 400);
  assert.equal((await callback(first.state, `${first.cookie}; ${first.cookie}`)).status, 400, 'ambiguous duplicate cookie must fail');
  assert.equal(store.pendingCount(), 2, 'wrong proof cannot consume the rightful browser transaction');
  assert.equal(exchanges, 0);

  const valid = await callback(first.state, `${first.cookie}; ${second.cookie}`);
  assert.equal(valid.status, 200);
  assert.match(valid.headers.getSetCookie()[0], /Expires=Thu, 01 Jan 1970/);
  assert.equal(createHash('sha256').update(lastVerifier).digest('base64url'), first.challenge);
  assert.match(lastVerifier, /^[A-Za-z0-9_-]{64}$/);
  assert.equal((await callback(first.state, first.cookie)).status, 400, 'successful callback cannot replay');
  assert.equal((await callback(second.state, second.cookie, 'error=access_denied')).status, 400);
  assert.equal(store.pendingCount(), 0, 'denied callback consumes the transaction');
  assert.equal((await callback(second.state, second.cookie)).status, 400);
  assert.equal(exchanges, 1);

  const forged = Buffer.from(JSON.stringify({ targetOrigin: 'https://attacker.example' })).toString('base64url');
  assert.equal((await callback(forged, first.cookie)).status, 400);
  const missingCode = await start();
  assert.equal((await callback(missingCode.state, missingCode.cookie, '')).status, 400);
  assert.equal((await callback(missingCode.state, missingCode.cookie)).status, 400);

  const expired = await start();
  now += 600_000;
  assert.equal((await callback(expired.state, expired.cookie)).status, 400, 'expiry checked at consumption, not only on next start');
  assert.equal(store.pendingCount(), 0);
  const restarted = await start();
  store = new GoogleOAuthFlowStore(() => now, 3);
  assert.equal((await callback(restarted.state, restarted.cookie)).status, 400, 'restart fails closed');

  const wrongIssuer = await start();
  assert.equal((await callback(wrongIssuer.state, wrongIssuer.cookie, 'code=fixture&iss=https://attacker.example')).status, 400);
  const changedClient = await start();
  clientId = 'different-client';
  assert.equal((await callback(changedClient.state, changedClient.cookie)).status, 400);
  clientId = 'fixture-client';
  assert.equal(exchanges, 1);

  // A second callback fails while the first provider exchange is still pending.
  const concurrent = await start();
  let release!: () => void;
  holdExchange = new Promise(resolve => { release = resolve; });
  const inProgress = callback(concurrent.state, concurrent.cookie, 'code=fixture&iss=https://accounts.google.com');
  while (exchanges === 1) await new Promise(resolve => setImmediate(resolve));
  assert.equal((await callback(concurrent.state, concurrent.cookie)).status, 400);
  release();
  assert.equal((await inProgress).status, 200);
  holdExchange = undefined;
  assert.equal(exchanges, 2);

  await start(); await start(); await start();
  assert.equal((await fetch(`${origin}/auth/google/start`, { redirect: 'manual' })).status, 503);
  assert.equal(store.pendingCount(), 3, 'capacity is bounded without evicting an active transaction');
  now += 600_000;
  assert.equal(store.pendingCount(), 0);
  store = new GoogleOAuthFlowStore(() => now);
  for (let index = 0; index < 8; index++) assert.equal((await fetch(`${origin}/fixture-peer/first`, { redirect: 'manual' })).status, 302);
  assert.equal((await fetch(`${origin}/fixture-peer/first`, { redirect: 'manual' })).status, 429);
  assert.equal((await fetch(`${origin}/fixture-peer/second`, { redirect: 'manual' })).status, 302, 'one transport peer cannot consume another peer\'s admission allowance');
  assert.equal(store.pendingCount(), 9);
  now += 600_000;
  assert.equal(store.pendingCount(), 0);

  callbackOverride = 'https://callback.example.test/auth/google/callback';
  const normalized = await fetch(`${origin}/auth/google/start`, { redirect: 'manual' });
  assert.equal(new URL(normalized.headers.get('location')!).origin, 'https://callback.example.test');
  assert.equal(new URL(normalized.headers.get('location')!).searchParams.get('origin'), 'https://workspace.example.test');
  assert.equal(normalized.headers.getSetCookie().length, 0, 'no binding cookie is set on the wrong host');
  assert.equal(store.pendingCount(), 0);
  const normalizedUrl = new URL(normalized.headers.get('location')!);
  const secondHop = await fetch(`${origin}/auth/google/start${normalizedUrl.search}`, { redirect: 'manual', headers: { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document' } });
  assert.equal(secondHop.status, 302);
  assert.equal(new URL(secondHop.headers.get('location')!).origin, 'https://accounts.google.com', 'Host-rewriting proxy completes normalization instead of looping or failing');
  assert.equal(store.pendingCount(), 1);
  assert.equal((await fetch(`${origin}/auth/google/start${normalizedUrl.search}`, { redirect: 'manual' })).status, 403, 'handoff is one-use');
  assert.equal((await fetch(`${origin}/auth/google/start?callback_origin=1`, { redirect: 'manual' })).status, 403, 'the marker alone cannot authorize a start');

  callbackOverride = '';
  store = new GoogleOAuthFlowStore(() => now);
  assert.equal((await fetch(`${origin}/auth/google/start`, { redirect: 'manual', headers: { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Dest': 'image' } })).status, 403);
  assert.equal(store.pendingCount(), 0, 'drive-by requests allocate no flow');
  const active = await start();
  for (let index = 0; index < 7; index++) await start();
  const flooded = await fetch(`${origin}/auth/google/start`, { redirect: 'manual', headers: { 'X-Forwarded-For': '203.0.113.99' } });
  assert.equal(flooded.status, 429);
  assert.equal(flooded.headers.get('retry-after'), '600');
  assert.equal(store.pendingCount(), 8, 'spoofed forwarding header cannot exhaust the global map');
  assert.equal((await callback(active.state, active.cookie)).status, 200, 'admission rejection never invalidates existing flows');
  await start();
  now += 600_000;
  assert.equal(store.pendingCount(), 0);

  // Cookie Secure flag is based on the configured callback, not user input.
  const httpsApp = express();
  callbackOverride = 'https://callback.example.test/auth/google/callback';
  let secureCookie = '';
  httpsApp.get('/', (req, res) => {
    store.begin(req, res, { clientId, scope: 'fixture', requestOrigin: 'https://callback.example.test', redirectUri: callbackOverride, targetOrigin: 'https://workspace.example.test' });
    secureCookie = String(res.getHeader('set-cookie'));
  });
  const httpsFixture = httpsApp.listen(0, '127.0.0.1');
  try {
    await once(httpsFixture, 'listening');
    const a = httpsFixture.address(); assert.ok(a && typeof a !== 'string');
    await fetch(`http://127.0.0.1:${a.port}/`, { redirect: 'manual' });
    assert.match(secureCookie, /; Secure/);
    assert.match(secureCookie, /^__Host-gods-eye-google-oauth-/);
    assert.match(secureCookie, /; Path=\//);
    assert.doesNotMatch(secureCookie, /Domain=/);
  } finally { httpsFixture.closeAllConnections(); await new Promise<void>(resolve => httpsFixture.close(() => resolve())); }
} finally {
  server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve()));
}

const source = readBootstrapComposition() + '\n' + readFileSync('src/features/external-apps/server/oauth/runtime.ts', 'utf8');
const gmailRoutes = readFileSync('src/features/external-apps/server/gmailLegacyRoutes.ts', 'utf8');
assert.match(source, /registerGmailLegacyRoutes\(app,/);
const callbackSource = gmailRoutes.slice(gmailRoutes.indexOf('app.get("/auth/google/callback"'), gmailRoutes.indexOf('app.get("/api/integrations/gmail/status"'));
assert.match(callbackSource, /googleOAuthFlows\.consume\(/);
assert.ok(callbackSource.indexOf('if (!proof)') < callbackSource.indexOf('await exchangeGoogleCode'));
assert.match(callbackSource, /exchangeGoogleCode\(code, proof\.redirectUri, proof\.verifier\)/);
assert.doesNotMatch(callbackSource, /decodeOAuthState/);
assert.match(source.slice(source.indexOf('async function exchangeGoogleCode'), source.indexOf('async function refreshGoogleToken')), /code_verifier: codeVerifier/);
console.log('Google OAuth browser binding, single consumption, PKCE, expiry, concurrency and bounded flow contracts passed.');
