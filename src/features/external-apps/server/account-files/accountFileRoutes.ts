import express, { type Express, type Request, type RequestHandler, type Response } from 'express';
import type { AccountFiles, AccountProvider, AccountView, AccountViews, SignInStart } from '../../../../platform/studio/originals/shared/accountContract';
import type { OriginalPlace } from '../../../../platform/studio/originals/server/originalPlace';
import { addOriginalPlace, studioOriginals } from '../../../../platform/studio/originals/server/originalRoutes';
import type { OriginalService } from '../../../../platform/studio/originals/server/originalService';
import { SHEET_FILE_LIMITS } from '../../../../platform/sheets/server/sheetFiles';
import type { OAuthTokenStore } from '../oauth/oauthTokenStore';
import { accountCalls, AccountError } from './accountCalls';
import { AccountSignIns, signInPage, type SignIn } from './accountSignIn';
import { GOOGLE_FILES_SCOPE, googleFileTokens, MICROSOFT_FILES_SCOPE, MICROSOFT_SIGN_IN, microsoftFileTokens } from './accountTokens';
import { explainGoogle, GOOGLE_KINDS, googleOriginals } from './googleOriginals';
import { explainMicrosoft, microsoftOriginals } from './microsoftOriginals';

/** Files in Google Drive and OneDrive for Report Studio (22 Dec 2026). Operator-only: an agent key reaches none of it.
 *   GET    /api/integrations/account-files                       both connections, without any key
 *   POST   /api/integrations/account-files/:provider/sign-in     { id, url }: the page to open in the browser
 *   GET    /api/integrations/account-files/sign-in/:id           waiting | done | failed
 *   DELETE /api/integrations/account-files/sign-in/:id           the person stopped waiting
 *   GET    /api/integrations/account-files/:provider/files       ?folder= ?find= ?next=
 *   POST   /api/integrations/account-files/:provider/open        { fileId } -> the file's content
 *   POST   /api/integrations/account-files/:provider/sign-out
 *   GET    /auth/google/callback, /auth/microsoft/callback       where the browser comes back
 * Nothing runs by itself: every call to an account follows a press. Nothing of a file is kept here. */
const AT = '/api/integrations/account-files';
export type AccountFileDeps = {
  read: RequestHandler; mutate: RequestHandler;
  getEnv(...names: string[]): string | undefined; getAppBaseUrl(req: Request): string; getGoogleRedirectUri(req: Request): string;
  store?: OAuthTokenStore; fetcher?: typeof fetch; now?: () => number; wait?(ms: number, signal?: AbortSignal): Promise<void>;
  originals?: () => OriginalService; connect?(provider: AccountProvider, place: OriginalPlace<{ fileId?: string }>): void;
};

export function registerAccountFileRoutes(app: Express, deps: AccountFileDeps) {
  const most = SHEET_FILE_LIMITS.bytes, signIns = new AccountSignIns(deps.now), originals = deps.originals ?? studioOriginals;
  const tokens = { google: googleFileTokens(deps), microsoft: microsoftFileTokens(deps) }, common = { fetcher: deps.fetcher, wait: deps.wait, now: deps.now };
  const google = googleOriginals({ calls: accountCalls({ ...common, name: 'Google Drive', token: tokens.google.token, explain: explainGoogle }), most, wait: deps.wait, account: () => tokens.google.current()?.accountEmail });
  const microsoft = microsoftOriginals({ calls: accountCalls({ ...common, name: 'OneDrive', token: tokens.microsoft.token, explain: explainMicrosoft }), most, wait: deps.wait, account: () => { const token = tokens.microsoft.current(); return token && { id: token.accountId, name: token.name }; } });
  const connect = deps.connect ?? addOriginalPlace;
  connect('google', google.place as OriginalPlace<{ fileId?: string }>); connect('microsoft', microsoft.place as OriginalPlace<{ fileId?: string }>);

  /** Microsoft lets an app on a computer come back to localhost at any port, so one address is given there once. */
  const microsoftReturn = (req: Request) => { const base = new URL(deps.getAppBaseUrl(req)); return /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(base.hostname) ? `http://localhost:${req.socket.localPort ?? base.port}/auth/microsoft/callback` : `${base.origin}/auth/microsoft/callback`; };
  const view = (provider: AccountProvider, req: Request): AccountView => {
    const own = tokens[provider], token = own.current(), ready = own.configured();
    return { ready, connected: Boolean(token?.accessToken), ...(token ? { account: provider === 'google' ? token.accountEmail : token.name } : {}),
      ...(ready ? {} : { missing: provider === 'google' ? ['Google Client ID', 'Google Client Secret'] : ['Microsoft Client ID'] }),
      returnAddress: provider === 'google' ? deps.getGoogleRedirectUri(req) : microsoftReturn(req).replace(/^http:\/\/localhost:\d+/, 'http://localhost') };
  };
  const providerOf = (req: Request): AccountProvider => { const { provider } = req.params; if (provider !== 'google' && provider !== 'microsoft') throw Object.assign(new Error('That account is not known.'), { statusCode: 404 }); return provider; };
  const text = (value: unknown, length: number) => (typeof value === 'string' && value && value.length <= length ? value : undefined);
  const operatorOnly: RequestHandler = (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    if (/^Bearer gek_v1\./i.test(String(req.headers.authorization || ''))) { res.status(403).json({ error: 'Files in your accounts are for you, not for an agent key.' }); return; }
    next();
  };
  const handle = (step: (req: Request, res: Response, signal: AbortSignal) => unknown): RequestHandler => (req, res) => {
    const owner = new AbortController();
    res.once('close', () => { if (!res.writableEnded) owner.abort(new Error('Request closed.')); });
    void (async () => { const answer = await step(req, res, owner.signal); if (!res.headersSent) res.json(answer ?? null); })().catch((error: unknown) => {
      if (res.headersSent || res.destroyed) return;
      const known = error instanceof AccountError, status = known ? error.statusCode : Number((error as { statusCode?: number })?.statusCode) || 500;
      res.status(status).json({ error: status === 500 ? 'The account could not be reached.' : (error as Error).message, ...(known ? { code: error.code } : {}) });
      // The words only: an error from the network can hold an address with a key in it.
      if (status === 500) console.error('[account-files]', (error as Error)?.name);
    });
  };
  const json = express.json({ limit: '16kb' });

  app.get(AT, operatorOnly, deps.read, handle((req): AccountViews => ({ google: view('google', req), microsoft: view('microsoft', req) })));
  app.get(`${AT}/sign-in/:id`, operatorOnly, deps.read, handle(req => signIns.look(String(req.params.id)) ?? { state: 'failed', reason: 'The sign-in took too long. Start it again.' }));
  app.delete(`${AT}/sign-in/:id`, operatorOnly, deps.mutate, handle(req => { signIns.stop(String(req.params.id)); return { ok: true }; }));
  app.post(`${AT}/:provider/sign-in`, operatorOnly, deps.mutate, json, handle((req): SignInStart => {
    const provider = providerOf(req), own = tokens[provider], hint = provider === 'google' ? own.current()?.accountEmail : undefined;
    if (!own.configured()) throw new AccountError('not_set_up', provider === 'google' ? 'Add the Google client ID and secret in Settings, Connection keys.' : 'Add the Microsoft client ID in Settings, Connection keys.');
    const clientId = deps.getEnv(provider === 'google' ? 'VITE_GOOGLE_CLIENT_ID' : 'MICROSOFT_CLIENT_ID')!;
    const item = signIns.begin(provider, provider === 'google' ? deps.getGoogleRedirectUri(req) : microsoftReturn(req), clientId);
    const question = { client_id: clientId, redirect_uri: item.redirectUri, response_type: 'code', state: item.state, code_challenge: item.challenge, code_challenge_method: 'S256' };
    return { id: item.id, url: provider === 'google'
      // Google's own page for choosing files, at the end of the sign-in: only what is chosen there is opened to this app.
      ? `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({ ...question, scope: GOOGLE_FILES_SCOPE, access_type: 'offline', prompt: 'consent', include_granted_scopes: 'false', trigger_onepick: 'true', mimetypes: GOOGLE_KINDS.join(','), ...(hint ? { login_hint: hint } : {}) })}`
      : `${MICROSOFT_SIGN_IN}/authorize?${new URLSearchParams({ ...question, scope: MICROSOFT_FILES_SCOPE, response_mode: 'query', prompt: 'select_account' })}` };
  }));
  app.get(`${AT}/:provider/files`, operatorOnly, deps.read, handle((req, _res, signal): Promise<AccountFiles> => {
    const provider = providerOf(req), find = text(req.query.find, 200), next = text(req.query.next, 4_000);
    return provider === 'google' ? google.files({ find, next }, signal) : microsoft.files({ folder: text(req.query.folder, 401), find, next }, signal);
  }));
  app.post(`${AT}/:provider/open`, operatorOnly, deps.mutate, json, handle(async (req, res, signal) => {
    const provider = providerOf(req), fileId = text((req.body as { fileId?: unknown })?.fileId, 401);
    if (!fileId) throw new AccountError('gone', 'Choose a file first.');
    const { bytes, name } = await originals().open(provider, { fileId }, signal);
    if (signal.aborted) return;
    res.setHeader('X-File-Name', encodeURIComponent(name));
    res.type('application/octet-stream').send(bytes);
  }));
  app.post(`${AT}/:provider/sign-out`, operatorOnly, deps.mutate, handle(req => { const provider = providerOf(req); tokens[provider].clear(); return view(provider, req); }));

  // ---------- the browser comes back ----------
  const finish = async (item: SignIn, req: Request, res: Response) => {
    const { provider } = item, maker = provider === 'google' ? 'Google' : 'Microsoft';
    const fail = (reason: string) => { signIns.finish(item, { state: 'failed', reason }); page(res, 400, 'Not signed in', `${reason} You can close this page.`); };
    if (req.query.error !== undefined) return fail(/AADSTS(90094|65001)|admin/i.test(String(req.query.error_description ?? '')) ? 'Your organization must allow this app first. Ask its administrator.' : `${maker} was not allowed to go on, so nothing was opened.`);
    const code = text(req.query.code, 4_096);
    if (!code) return fail(`${maker} did not finish the sign-in. Start it again.`);
    if (item.clientId !== deps.getEnv(provider === 'google' ? 'VITE_GOOGLE_CLIENT_ID' : 'MICROSOFT_CLIENT_ID')) return fail('The client ID was changed in the meantime. Start again.');
    try {
      const token = await tokens[provider].exchange(code, item.redirectUri, item.verifier);
      let account: string | undefined;
      if (provider === 'google') { account = await google.account().catch(() => '') || undefined; if (account) tokens.google.update(token, { accountEmail: account }); }
      else { const who = await microsoft.account().catch(() => undefined); account = who?.name; if (who) tokens.microsoft.update(token, { accountId: who.id, name: who.name }); }
      const fileId = provider === 'google' ? String(req.query.picked_file_ids ?? '').split(',').map(id => id.trim()).find(id => /^[A-Za-z0-9_-]{10,200}$/.test(id)) : undefined;
      signIns.finish(item, { state: 'done', ...(fileId ? { fileId } : {}), ...(account ? { account } : {}) });
      page(res, 200, fileId ? 'The file opens in the app' : 'You are signed in', 'You can close this page and go back to the app.');
    } catch (error) { fail(error instanceof AccountError ? error.message : `${maker} did not finish the sign-in. Start it again.`); }
  };
  const page = (res: Response, status: number, title: string, message: string) => { res.setHeader('Cache-Control', 'no-store'); res.setHeader('Referrer-Policy', 'no-referrer'); res.status(status).type('html').send(signInPage(title, message)); };
  // Google knows one return address for this app; an answer that is not for these files goes on to its other owner.
  app.get('/auth/google/callback', (req, res, next) => { const item = signIns.take('google', req.query.state); if (item) void finish(item, req, res); else next(); });
  app.get('/auth/microsoft/callback', (req, res) => { const item = signIns.take('microsoft', req.query.state); if (item) void finish(item, req, res); else page(res, 400, 'Not signed in', 'This sign-in is not known here, or it took too long. Start it again in the app.'); });
  return { signIns, places: { google: google.place, microsoft: microsoft.place } };
}
