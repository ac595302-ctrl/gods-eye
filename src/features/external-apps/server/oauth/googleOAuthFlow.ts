import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Request, Response } from 'express';
import { OAuthStartHandoff } from './oauthStartHandoff';

const FLOW_TTL_MS = 10 * 60_000;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const cookieName = (state: string, redirectUri: string) => `${new URL(redirectUri).protocol === 'https:' ? '__Host-' : ''}gods-eye-google-oauth-${state}`;
const digest = (value: string) => createHash('sha256').update(value).digest();

/** Which Google connection a flow completes. Drive backup is a separate, drive.file-only connection. */
export type GoogleOAuthPurpose = 'gmail' | 'drive-backup';
type Flow = {
  purpose: GoogleOAuthPurpose;
  targetOrigin: string;
  redirectUri: string;
  clientId: string;
  verifier: string;
  bindingHash: Buffer;
  expiresAt: number;
  peer: string;
};

function cookieOptions(redirectUri: string) {
  const callback = new URL(redirectUri);
  const secure = callback.protocol === 'https:';
  return { httpOnly: true, sameSite: 'lax' as const, secure, path: secure ? '/' : callback.pathname };
}

function readBinding(header: string | undefined, name: string) {
  const matches = (header || '').split(';').map(value => value.trim()).filter(value => value.startsWith(`${name}=`));
  if (matches.length !== 1) return '';
  const value = matches[0].slice(name.length + 1);
  return TOKEN_PATTERN.test(value) ? value : '';
}

/** One-time, browser-bound Google authorization transactions, never tokens.
 * Pending transactions deliberately fail closed after process restart.
 */
export class GoogleOAuthFlowStore {
  private readonly flows = new Map<string, Flow>();
  private readonly handoffs: OAuthStartHandoff;
  constructor(private readonly now = Date.now, private readonly maxEntries = 128) { this.handoffs = new OAuthStartHandoff(now, maxEntries); }

  private sweep() {
    for (const [state, flow] of this.flows) if (flow.expiresAt <= this.now()) this.flows.delete(state);
  }

  begin(req: Request, res: Response, input: {
    clientId: string; redirectUri: string; targetOrigin: string; requestOrigin: string; scope: string; purpose?: GoogleOAuthPurpose;
  }) {
    const purpose: GoogleOAuthPurpose = input.purpose === 'drive-backup' ? 'drive-backup' : 'gmail';
    this.sweep();
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    const callback = new URL(input.redirectUri);
    const targetOrigin = new URL(input.targetOrigin).origin;
    const handedOff = req.query.callback_origin === '1';
    const handoffValid = handedOff && this.handoffs.consume(req.query.handoff, callback.origin, targetOrigin);
    // A redirect from our own first hop carries a one-time proof. The marker
    // alone is forgeable and never bypasses Fetch Metadata admission.
    if ((handedOff && !handoffValid) || (req.get('sec-fetch-site') === 'cross-site' && !handoffValid && !(req.get('sec-fetch-mode') === 'navigate' && req.get('sec-fetch-dest') === 'document' && req.get('sec-fetch-user') === '?1'))) {
      res.status(403).send('Start the Gmail connection from the application.');
      return;
    }
    if (!['http:', 'https:'].includes(callback.protocol) || callback.username || callback.password || callback.hash) {
      throw new Error('Invalid configured Google redirect URI');
    }
    // A host-only proof cookie must be set on the callback host. This preserves
    // configured localhost/127.0.0.1 and public-origin popup return workflows.
    if (new URL(input.requestOrigin).origin !== callback.origin && !handoffValid) {
      const start = new URL('/auth/google/start', callback.origin);
      start.searchParams.set('origin', targetOrigin);
      if (purpose !== 'gmail') start.searchParams.set('purpose', purpose);
      start.searchParams.set('callback_origin', '1');
      start.searchParams.set('handoff', this.handoffs.issue(callback.origin, targetOrigin));
      res.redirect(start.toString());
      return;
    }
    // The verified one-time handoff permits proxy Host rewriting; the OAuth
    // callback still requires the browser's host-only binding cookie.
    const peer = req.socket.remoteAddress || 'unknown';
    const peerFlows = [...this.flows.values()].filter(flow => flow.peer === peer);
    if (peerFlows.length >= 8) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil((Math.min(...peerFlows.map(flow => flow.expiresAt)) - this.now()) / 1000))));
      res.status(429).send('Too many pending Gmail connections from this connection. Finish an existing connection or retry later.');
      return;
    }
    if (this.flows.size >= this.maxEntries) {
      res.setHeader('Retry-After', '600');
      res.status(503).send('Too many pending Gmail connections. Finish an existing connection or retry later.');
      return;
    }
    const state = randomBytes(32).toString('base64url');
    const binding = randomBytes(32).toString('base64url');
    const verifier = randomBytes(48).toString('base64url');
    this.flows.set(state, {
      purpose,
      targetOrigin: new URL(input.targetOrigin).origin,
      redirectUri: input.redirectUri,
      clientId: input.clientId,
      verifier,
      bindingHash: digest(binding),
      expiresAt: this.now() + FLOW_TTL_MS,
      peer,
    });
    // One cookie per flow supports concurrent popups without overwriting their
    // browser binding. No Domain attribute and no verifier in browser storage.
    res.cookie(cookieName(state, input.redirectUri), binding, { ...cookieOptions(input.redirectUri), maxAge: FLOW_TTL_MS });
    const params = new URLSearchParams({
      client_id: input.clientId, redirect_uri: input.redirectUri,
      response_type: 'code', scope: input.scope, access_type: 'offline',
      // Drive backup asks for drive.file alone; it must not inherit Gmail scopes granted to the same client.
      prompt: 'consent', include_granted_scopes: purpose === 'gmail' ? 'true' : 'false', state,
      code_challenge: digest(verifier).toString('base64url'), code_challenge_method: 'S256',
    });
    res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params}`);
  }

  consume(req: Request, res: Response, clientId: string): Omit<Flow, 'bindingHash' | 'expiresAt' | 'peer'> | null {
    this.sweep();
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    const state = req.query.state;
    if (typeof state !== 'string' || !TOKEN_PATTERN.test(state)) return null;
    const flow = this.flows.get(state);
    if (!flow) return null;
    const binding = readBinding(req.headers.cookie, cookieName(state, flow.redirectUri));
    if (!binding || !timingSafeEqual(digest(binding), flow.bindingHash)) return null;
    // Consume synchronously before any provider request, including denied or
    // malformed callbacks. A stolen state without its cookie cannot consume it.
    this.flows.delete(state);
    res.clearCookie(cookieName(state, flow.redirectUri), cookieOptions(flow.redirectUri));
    if (clientId !== flow.clientId || (req.query.iss !== undefined && req.query.iss !== 'https://accounts.google.com')) return null;
    const { bindingHash: _bindingHash, expiresAt: _expiresAt, peer: _peer, ...proof } = flow;
    return proof;
  }

  pendingCount() { this.sweep(); return this.flows.size; }
}
