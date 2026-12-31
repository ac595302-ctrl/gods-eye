import { expect, test } from '@playwright/test';
import express from 'express';
import { createServer, type Server } from 'node:https';
import { once } from 'node:events';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { GoogleOAuthFlowStore } from '../../src/features/external-apps/server/oauth/googleOAuthFlow';

let fixtureDir: string;
let server: Server;
let origin: string;
let flows: GoogleOAuthFlowStore;
let exchanges = 0;
let callback = '';

test.beforeAll(async () => {
  fixtureDir = mkdtempSync(path.join(tmpdir(), 'gods-eye-oauth-https-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(fixtureDir, 'key.pem'), '-out', path.join(fixtureDir, 'cert.pem'), '-days', '1', '-subj', '/CN=localhost'], { stdio: 'ignore' });
  const app = express();
  app.get('/fixture-launch', (_req, res) => res.send('<a href="/auth/google/start">Start fixture connection</a><button onclick="const popup=window.open(\'about:blank\',\'fixture-oauth\');setTimeout(()=>{popup.location.href=\'/auth/google/start\'},10)">Start async popup</button>'));
  app.get('/auth/google/start', (req, res) => {
    const redirect = res.redirect.bind(res);
    res.redirect = ((location: string) => {
      const url = new URL(location);
      if (url.origin === 'https://accounts.google.com') {
        expect(url.searchParams.get('code_challenge_method')).toBe('S256');
        // Replace only the provider destination in the test response. A second
        // loopback hostname exercises cross-site SameSite=Lax cookie behavior
        // without relying on browser interception of a redirect chain.
        const localConsent = new URL('/fixture-consent', origin);
        localConsent.hostname = 'localhost';
        localConsent.search = url.search;
        return redirect(localConsent.toString());
      }
      return redirect(location);
    }) as typeof res.redirect;
    flows.begin(req, res, {
      clientId: 'fixture-client', scope: 'fixture-scope', targetOrigin: origin,
      redirectUri: `${origin}/auth/google/callback`,
      requestOrigin: 'http://upstream.internal:3000',
    });
  });
  app.get('/fixture-consent', (req, res) => {
    const url = new URL('/auth/google/callback', origin);
    url.searchParams.set('state', String(req.query.state));
    url.searchParams.set('code', 'fixture-code');
    callback = url.toString();
    res.send(`<a href="${callback}">Finish fixture consent</a>`);
  });
  app.get('/auth/google/callback', (req, res) => {
    const proof = flows.consume(req, res, 'fixture-client');
    if (!proof) { res.status(400).send('<h1>Unverified browser</h1>'); return; }
    exchanges++;
    res.send('<h1>Fixture connected</h1>');
  });
  server = createServer({ key: readFileSync(path.join(fixtureDir, 'key.pem')), cert: readFileSync(path.join(fixtureDir, 'cert.pem')) }, app);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('HTTPS fixture did not bind');
  origin = `https://127.0.0.1:${address.port}`;
});

test.afterAll(async () => {
  if (server) { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
  if (fixtureDir) rmSync(fixtureDir, { recursive: true, force: true });
});

test('Google flow accepts and clears a browser-enforced Host cookie through proxy normalization', async ({ browser }) => {
  flows = new GoogleOAuthFlowStore();
  exchanges = 0;
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  const otherContext = await browser.newContext({ ignoreHTTPSErrors: true });
  try {
    await context.route('**/*', route => ['127.0.0.1', 'localhost'].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
    const page = await context.newPage();
    await page.goto(`${origin.replace('127.0.0.1', 'localhost')}/fixture-launch`);
    await page.getByRole('link', { name: 'Start fixture connection' }).click();
    await expect(page.getByRole('link', { name: 'Finish fixture consent' })).toBeVisible();
    const cookies = (await context.cookies(origin)).filter(cookie => cookie.name.startsWith('__Host-gods-eye-google-oauth-'));
    expect(cookies).toHaveLength(1);
    expect(cookies[0]).toMatchObject({ secure: true, httpOnly: true, sameSite: 'Lax', path: '/' });
    expect(exchanges).toBe(0);
    const otherPage = await otherContext.newPage();
    expect((await otherPage.goto(callback))?.status()).toBe(400);
    expect(exchanges).toBe(0);
    await page.getByRole('link', { name: 'Finish fixture consent' }).click();
    await expect(page.getByRole('heading', { name: 'Fixture connected' })).toBeVisible();
    expect(exchanges).toBe(1);
    expect(flows.pendingCount()).toBe(0);
    expect((await context.cookies(origin)).filter(cookie => cookie.name.startsWith('__Host-gods-eye-google-oauth-'))).toHaveLength(0);
    expect((await page.goto(callback))?.status()).toBe(400);
    expect(exchanges).toBe(1);
  } finally { await context.close(); await otherContext.close(); }
});

test('app-style async popup completes the cross-origin start handoff', async ({ browser }) => {
  flows = new GoogleOAuthFlowStore();
  exchanges = 0;
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  try {
    const page = await context.newPage();
    await page.goto(`${origin.replace('127.0.0.1', 'localhost')}/fixture-launch`);
    const [popup] = await Promise.all([page.waitForEvent('popup'), page.getByRole('button', { name: 'Start async popup' }).click()]);
    await expect(popup.getByRole('link', { name: 'Finish fixture consent' })).toBeVisible();
    await popup.getByRole('link', { name: 'Finish fixture consent' }).click();
    await expect(popup.getByRole('heading', { name: 'Fixture connected' })).toBeVisible();
    expect(exchanges).toBe(1);
    expect(flows.pendingCount()).toBe(0);
  } finally { await context.close(); }
});
