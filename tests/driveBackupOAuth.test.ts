import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import { GoogleOAuthFlowStore } from '../src/features/external-apps/server/oauth/googleOAuthFlow';
import { registerGmailLegacyRoutes, type GmailRouteDependencies } from '../src/features/external-apps/server/gmailLegacyRoutes';
import { DRIVE_BACKUP_SCOPE } from '../src/features/external-apps/server/drive/driveApi';
import { driveBackupAuthorization } from '../src/features/external-apps/server/drive/driveBackupRoutes';

// Drive backup shares the registered Google start and callback routes (the real
// registerGmailLegacyRoutes, not a copy) but is its own connection: drive.file only,
// no inherited Gmail scopes, and the callback completes only the connection it began.
const store = new GoogleOAuthFlowStore(() => 1_000, 8);
let origin = '';
const exchanges: Array<{ code: string; redirectUri: string }> = [];
const gmailSaves: unknown[] = [];
const driveSaves: Array<{ scope?: string; refreshToken?: string }> = [];
const exchangeGoogleCode = async (code: string, redirectUri: string) => {
  exchanges.push({ code, redirectUri });
  return code === 'drive-code'
    ? { access_token: 'drive-access', refresh_token: 'drive-refresh', expires_in: 3600, scope: DRIVE_BACKUP_SCOPE, token_type: 'Bearer' }
    : { access_token: 'gmail-access', refresh_token: 'gmail-refresh', expires_in: 3600, scope: 'gmail-scope', token_type: 'Bearer' };
};

// No network: Google account/profile reads fail closed and the routes must still complete.
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: any, init?: any) => {
  const url = String(input instanceof Request ? input.url : input);
  if (/googleapis\.com/.test(url)) return new Response('{}', { status: 401 });
  return realFetch(input, init);
}) as typeof fetch;

const named: Partial<GmailRouteDependencies> = {
  getEnv: (name: string) => ({ VITE_GOOGLE_CLIENT_ID: 'fixture-client', GOOGLE_CLIENT_SECRET: 'fixture-secret' } as Record<string, string>)[name],
  getAppBaseUrl: () => origin,
  getGoogleRedirectUri: () => `${origin}/auth/google/callback`,
  getOAuthTargetOrigin: () => origin,
  getRequestOrigin: () => origin,
  isSafeOAuthTargetOrigin: (target: string) => target === origin,
  googleOAuthFlows: store,
  GMAIL_OAUTH_SCOPE: 'gmail-scope',
  exchangeGoogleCode,
  oauthExpiry: (seconds: number) => Date.now() + seconds * 1000,
  saveOAuthToken: ((...args: unknown[]) => { gmailSaves.push(args); }) as any,
  driveBackupAuthorization: driveBackupAuthorization({
    tokens: { save: (token: any) => { driveSaves.push(token); } } as any,
    service: { refreshRemote: async () => undefined } as any,
    exchangeGoogleCode,
  }),
};
// Every other dependency is unused by these two routes; a no-op keeps registration honest.
const deps = new Proxy(named, { get: (target, key) => key in target ? (target as any)[key] : (..._args: unknown[]) => undefined }) as GmailRouteDependencies;

const app = express();
registerGmailLegacyRoutes(app, deps);
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
origin = `http://127.0.0.1:${(server.address() as any).port}`;
try {
  for (const [query, purpose, scope, inherit, code] of [
    ['?purpose=drive-backup', 'drive-backup', DRIVE_BACKUP_SCOPE, 'false', 'drive-code'],
    ['', 'gmail', 'gmail-scope', 'true', 'gmail-code'],
  ] as const) {
    const start = await fetch(`${origin}/auth/google/start${query}`, { redirect: 'manual', headers: { 'sec-fetch-site': 'same-origin' } });
    assert.equal(start.status, 302, `${purpose} start redirects to Google`);
    const google = new URL(start.headers.get('location')!);
    assert.equal(google.origin, 'https://accounts.google.com');
    assert.equal(google.searchParams.get('scope'), scope, `${purpose} asks only for its own scope`);
    assert.equal(google.searchParams.get('include_granted_scopes'), inherit, `${purpose} scope inheritance`);
    const cookie = start.headers.get('set-cookie')!.split(';')[0];
    const callback = await fetch(`${origin}/auth/google/callback?state=${google.searchParams.get('state')}&code=${code}`, { headers: { cookie } });
    const page = await callback.text();
    if (purpose === 'drive-backup') {
      assert.equal(callback.status, 200, 'Drive sign-in completes on the shared callback');
      assert.match(page, /DRIVE_BACKUP_AUTH_SUCCESS/);
      assert.doesNotMatch(page, /GMAIL_AUTH_/, 'a Drive sign-in never reports as Gmail');
      assert.equal(gmailSaves.length, 0, 'a Drive sign-in never stores a Gmail token');
      assert.deepEqual(driveSaves.map(token => [token.scope, token.refreshToken]), [[DRIVE_BACKUP_SCOPE, 'drive-refresh']]);
    } else {
      assert.doesNotMatch(page, /DRIVE_BACKUP_AUTH_/, 'a Gmail sign-in never completes Drive');
      assert.equal(driveSaves.length, 1, 'a Gmail sign-in never stores a Drive token');
    }
  }
  assert.deepEqual(exchanges.map(entry => entry.code), ['drive-code', 'gmail-code'], 'each callback exchanges its own code once');

  // A replayed Drive state is refused: the flow store consumes it once.
  const start = await fetch(`${origin}/auth/google/start?purpose=drive-backup`, { redirect: 'manual', headers: { 'sec-fetch-site': 'same-origin' } });
  const state = new URL(start.headers.get('location')!).searchParams.get('state');
  const cookie = start.headers.get('set-cookie')!.split(';')[0];
  await (await fetch(`${origin}/auth/google/callback?state=${state}&code=drive-code`, { headers: { cookie } })).text();
  const replay = await fetch(`${origin}/auth/google/callback?state=${state}&code=drive-code`, { headers: { cookie } });
  assert.equal(replay.status, 400, 'a consumed state cannot complete a second sign-in');
  assert.equal(driveSaves.length, 2);
  console.log('driveBackupOAuth ok (registered Google routes)');
} finally { server.close(); globalThis.fetch = realFetch; }
