import type { Express, Request, RequestHandler, Response } from 'express';
import { oauthResultPage, type OAuthErrorCode } from '../oauth/oauthSecurity';
import type { StoredOAuthToken } from '../oauth/oauthTokenStore';
import { DRIVE_BACKUP_SCOPE, DriveApi } from './driveApi';
import type { DriveBackupService } from './driveBackupService';
import type { DriveTokenOwner } from './driveToken';
import { DriveError } from './driveUpload';

type Deps = {
  service: DriveBackupService; tokens: DriveTokenOwner;
  requireSensitiveRead: RequestHandler; requireLocalMutation: RequestHandler;
  getEnv(...names: string[]): string | undefined; getAppBaseUrl(req: Request): string;
  exchangeGoogleCode(code: string, redirectUri: string, verifier: string): Promise<any>;
};

/** Backups cover the whole Memory, so only the local operator may run, restore-check or reveal them; agent tokens may not. */
const operator: RequestHandler = (req, res, next) => /^Bearer gek_v1\./i.test(req.headers.authorization || '') ? void res.status(403).json({ error: 'Drive backup requires the local operator.' }) : next();

function fail(res: Response, error: unknown) {
  const status = error instanceof DriveError && error.status >= 400 && error.status < 600 ? error.status : 400;
  res.status(status).json({ error: error instanceof Error ? error.message : 'Drive backup request failed.', code: error instanceof DriveError ? error.reason || undefined : undefined });
}

/** The files are named in src/server/bootstrap/backupFiles.ts. */
export const DRIVE_BACKUP_COVERAGE = 'Unified Memory with every record, source text, version, relationship and photo. Saved chats, investigations and their Codex threads. Agent chats, scheduled research, workflows and automations with their runs. Alerts with their rules and first reports, posting accounts and places, the inbox. Reports with their imported files, documents, sheets and decks. Drawings of the node engine, generated pictures and large files. Notes, drafts, saved views, watchlists and layouts of this window. The market history of Stock Desk. Files that wait in Google Drive already are named, not sent twice. Search indexes, models, map data and other files that the app can load again are left out.';

export function registerDriveBackupRoutes(app: Express, deps: Deps) {
  const { service, requireSensitiveRead: read, requireLocalMutation: mutate } = deps;
  const base = '/api/integrations/drive-backup';
  app.use(base, (_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });

  app.get(`${base}/status`, read, operator, async (req, res) => {
    // `local`: what this computer knows, without a read from Drive (platform/notifications/returnChecks.ts).
    if (req.query.local !== '1') await Promise.all([service.refreshRemote(req.query.refresh === '1'), service.sampleIdle()]);
    res.json({
      ...service.status(),
      oauthConfigured: Boolean(deps.getEnv('VITE_GOOGLE_CLIENT_ID') && deps.getEnv('GOOGLE_CLIENT_SECRET')),
      startUrl: `/auth/google/start?purpose=drive-backup&origin=${encodeURIComponent(deps.getAppBaseUrl(req))}`,
      scope: DRIVE_BACKUP_SCOPE, coverage: DRIVE_BACKUP_COVERAGE,
    });
  });
  app.post(`${base}/settings`, mutate, operator, (req, res) => { res.json({ settings: service.saveSettings(req.body) }); });
  app.post(`${base}/setup`, mutate, operator, (_req, res) => {
    try { const { created, key } = service.setUp(); res.json({ created, recoveryKey: created ? key : undefined }); } catch (error) { fail(res, error); }
  });
  app.post(`${base}/recovery-key`, mutate, operator, (_req, res) => {
    const key = service.revealRecoveryKey();
    if (!key) return void res.status(404).json({ error: 'No recovery key yet. Set up backups first.' });
    res.json({ recoveryKey: key });
  });
  app.post(`${base}/run`, mutate, operator, (_req, res) => {
    try { void service.begin('manual'); res.status(202).json({ started: true }); } catch (error) { fail(res, error); }
  });
  app.post(`${base}/restore-check`, mutate, operator, (req, res) => {
    try { void service.beginRestoreCheck(String(req.body?.fileId || '')); res.status(202).json({ started: true }); } catch (error) { fail(res, error); }
  });
  app.post(`${base}/cancel`, mutate, operator, (_req, res) => { res.json({ cancelled: service.cancel() }); });
  app.post(`${base}/disconnect`, mutate, operator, (_req, res) => { service.disconnect(); res.json({ ok: true }); });
}

/** Completes a Drive sign-in on the shared Google callback. */
export function driveBackupAuthorization(deps: Pick<Deps, 'tokens' | 'exchangeGoogleCode' | 'service'>) {
  const page = (res: Response, ok: boolean, title: string, message: string, targetOrigin: string, error?: OAuthErrorCode, payload?: Record<string, unknown>) =>
    res.status(ok ? 200 : 400).send(oauthResultPage({ nonce: res.locals.cspNonce, title, message, targetOrigin, eventType: ok ? 'DRIVE_BACKUP_AUTH_SUCCESS' : 'DRIVE_BACKUP_AUTH_ERROR', errorCode: error, payload }));
  return {
    scope: DRIVE_BACKUP_SCOPE,
    async complete(req: Request, res: Response, proof: { redirectUri: string; verifier: string }, targetOrigin: string) {
      if (req.query.error) return page(res, false, 'Google Drive not connected', 'Google did not complete authorization. Connect Google Drive again from External Apps.', targetOrigin, 'drive_oauth_denied');
      const code = typeof req.query.code === 'string' ? req.query.code : '';
      if (!code) return page(res, false, 'Google Drive not connected', 'Google returned no authorization code. Start again from External Apps.', targetOrigin, 'drive_oauth_missing_code');
      try {
        const data = await deps.exchangeGoogleCode(code, proof.redirectUri, proof.verifier);
        const scopes = String(data.scope || '').split(/\s+/);
        if (!scopes.includes(DRIVE_BACKUP_SCOPE)) return page(res, false, 'Google Drive not connected', 'Google did not grant access to files this app creates. Connect again and allow it.', targetOrigin, 'drive_oauth_scope');
        const token: StoredOAuthToken = { accessToken: data.access_token, refreshToken: data.refresh_token, expiresAt: Date.now() + Math.max(60, Number(data.expires_in) || 3600) * 1000, scope: data.scope, tokenType: data.token_type, connectedAt: Date.now() };
        token.accountEmail = await new DriveApi(token.accessToken).accountEmail().catch(() => '') || undefined;
        deps.tokens.save(token);
        void deps.service.refreshRemote(true);
        return page(res, true, 'Google Drive connected', token.refreshToken ? 'Drive backup can now store encrypted Memory backups in a folder only this app can see. You can close this window.' : 'Connected, but Google returned no refresh token, so automatic backups stop when this sign-in expires. Remove the app\'s access in your Google account and connect again.', targetOrigin, undefined, { accountEmail: token.accountEmail || null, refreshAvailable: Boolean(token.refreshToken) });
      } catch {
        return page(res, false, 'Google Drive not connected', 'Authorization could not be completed. Check the Google sign-in setup and try again.', targetOrigin, 'drive_oauth_failed');
      }
    },
  };
}
