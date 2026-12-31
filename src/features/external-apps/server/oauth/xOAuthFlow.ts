import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Request, Response } from 'express';
import { OAuthStartHandoff } from './oauthStartHandoff';

const FLOW_TTL_MS = 10 * 60_000;
const MAX_FLOWS_PER_PEER = 8;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const digest = (value: string) => createHash('sha256').update(value).digest();

type Flow = {
  targetOrigin: string;
  redirectUri: string;
  clientId: string;
  verifier: string;
  bindingHash: Buffer;
  expiresAt: number;
  peer: string;
};

export type XOAuthProof = Pick<Flow, 'targetOrigin' | 'redirectUri' | 'clientId' | 'verifier'>;

function cookieName(state: string, redirectUri: string) {
  const secure = new URL(redirectUri).protocol === 'https:';
  return `${secure ? '__Host-' : ''}gods-eye-x-oauth-${state}`;
}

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

/** One-time, browser-bound X PKCE transactions; pending flows fail closed on restart. */
export class XOAuthFlowStore {
  private readonly flows = new Map<string, Flow>();
  private readonly handoffs: OAuthStartHandoff;

  constructor(private readonly now = Date.now, private readonly maxEntries = 128) { this.handoffs = new OAuthStartHandoff(now, maxEntries); }

  private sweep() {
    for (const [state, flow] of this.flows) {
      if (flow.expiresAt <= this.now()) this.flows.delete(state);
    }
  }

  begin(req: Request, res: Response, input: {
    clientId: string;
    redirectUri: string;
    targetOrigin: string;
    requestOrigin: string;
    scope: string;
  }) {
    this.sweep();
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');

    const callback = new URL(input.redirectUri);
    const targetOrigin = new URL(input.targetOrigin).origin;
    const handedOff = req.query.callback_origin === '1';
    const handoffValid = handedOff && this.handoffs.consume(req.query.handoff, callback.origin, targetOrigin);
    if ((handedOff && !handoffValid) || (req.get('sec-fetch-site') === 'cross-site' && !handoffValid && !(req.get('sec-fetch-mode') === 'navigate'
      && req.get('sec-fetch-dest') === 'document' && req.get('sec-fetch-user') === '?1'))) {
      res.status(403).send('Start the X connection from the application.');
      return;
    }

    if (!['http:', 'https:'].includes(callback.protocol) || callback.username || callback.password || callback.hash) {
      throw new Error('Invalid configured X redirect URI');
    }

    // Set the browser proof on the callback host. This also supports configured
    // callback origins and local localhost/127.0.0.1 redirect combinations.
    if (new URL(input.requestOrigin).origin !== callback.origin && !handoffValid) {
      const start = new URL('/auth/x/start', callback.origin);
      start.searchParams.set('origin', targetOrigin);
      start.searchParams.set('callback_origin', '1');
      start.searchParams.set('handoff', this.handoffs.issue(callback.origin, targetOrigin));
      res.redirect(start.toString());
      return;
    }

    const peer = req.socket.remoteAddress || 'unknown';
    const peerFlows = [...this.flows.values()].filter(flow => flow.peer === peer);
    if (peerFlows.length >= MAX_FLOWS_PER_PEER) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil((Math.min(...peerFlows.map(flow => flow.expiresAt)) - this.now()) / 1000))));
      res.status(429).send('Too many pending X connections from this connection. Finish an existing connection or retry later.');
      return;
    }
    if (this.flows.size >= this.maxEntries) {
      res.setHeader('Retry-After', '600');
      res.status(503).send('Too many pending X connections. Finish an existing connection or retry later.');
      return;
    }

    const state = randomBytes(32).toString('base64url');
    const binding = randomBytes(32).toString('base64url');
    const verifier = randomBytes(48).toString('base64url');
    this.flows.set(state, {
      targetOrigin,
      redirectUri: input.redirectUri,
      clientId: input.clientId,
      verifier,
      bindingHash: digest(binding),
      expiresAt: this.now() + FLOW_TTL_MS,
      peer,
    });

    res.cookie(cookieName(state, input.redirectUri), binding, {
      ...cookieOptions(input.redirectUri),
      maxAge: FLOW_TTL_MS,
    });

    const challenge = digest(verifier).toString('base64url');
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: input.clientId,
      redirect_uri: input.redirectUri,
      scope: input.scope,
      state,
      code_challenge: challenge,
      code_challenge_method: 'S256',
    });
    res.redirect(`https://x.com/i/oauth2/authorize?${params.toString()}`);
  }

  consume(req: Request, res: Response, clientId: string): XOAuthProof | null {
    this.sweep();
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');

    const state = req.query.state;
    if (typeof state !== 'string' || !TOKEN_PATTERN.test(state)) return null;
    const flow = this.flows.get(state);
    if (!flow) return null;

    const binding = readBinding(req.headers.cookie, cookieName(state, flow.redirectUri));
    if (!binding || !timingSafeEqual(digest(binding), flow.bindingHash)) return null;

    // Consume before handling denial, malformed callbacks, or token exchange.
    this.flows.delete(state);
    res.clearCookie(cookieName(state, flow.redirectUri), cookieOptions(flow.redirectUri));
    if (clientId !== flow.clientId) return null;

    const { targetOrigin, redirectUri, verifier } = flow;
    return { targetOrigin, redirectUri, verifier, clientId: flow.clientId };
  }

  pendingCount() {
    this.sweep();
    return this.flows.size;
  }
}
