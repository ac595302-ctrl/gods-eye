import { gmailWriteOwner } from './connectors/drivers/gmail/gmailConnection';
import { reviewedGmailMessage } from './connectors/drivers/gmail/gmailReadDriver';
import { gmailFetch } from './hub/gmailMail';
import type { Express, Request, Response, RequestHandler } from 'express';
import { ConnectorError } from './connectors/types';
import { oauthResultPage } from './oauth/oauthSecurity';
import { prepareGmailAction, type GmailActionInput } from './connectors/drivers/gmail/gmailAction';
import type { GmailTemplateSource } from './gmail/gmailTemplates';
import type { StoredOAuthToken, OAuthProvider } from './oauth/oauthTokenStore';
import type { GoogleOAuthFlowStore } from './oauth/googleOAuthFlow';
import type { GmailConnectorHost } from './connectors/drivers/gmail/gmailHost';
import type { GmailLegacyBridge } from './connectors/gmailLegacyBridge';
import type { BoundedRetentionCache } from '../../../platform/cache/server/boundedRetentionCache';
import type { OAuthHostPorts } from './oauthPorts';
type GmailCooldownScope = 'read' | 'write';
export interface GmailRouteDependencies extends Pick<OAuthHostPorts,
  'getEnv' | 'getAppBaseUrl' | 'getGoogleRedirectUri' | 'readOAuthTokens' | 'getValidGoogleToken' | 'gmailAuthStatus' | 'connectorStore'> {
  requireSensitiveRead: RequestHandler; requireLocalMutation: RequestHandler; requireGmailMutation: RequestHandler;
  googleOAuthFlows: GoogleOAuthFlowStore; gmailConnector: GmailConnectorHost; gmailLegacyBridge: GmailLegacyBridge;
  GMAIL_OAUTH_SCOPE: string; GMAIL_DEFAULT_MESSAGE_LIMIT: number; GMAIL_MAX_MESSAGE_LIMIT: number;
  GMAIL_DEFAULT_QUERY: string; GMAIL_DETAIL_CONCURRENCY: number; GMAIL_PAGE_SIZE: number; GMAIL_MESSAGES_CACHE_TTL_MS: number;
  gmailMessagesCache: BoundedRetentionCache<{expiresAt: number; payload: any}>;
  gmailMessagesInFlight: Map<string, Promise<any>>;
  getOAuthTargetOrigin(req: Request): string; getRequestOrigin(req: Request): string;
  isSafeOAuthTargetOrigin(origin: string, req: Request): boolean;
  exchangeGoogleCode(code: string, redirectUri: string, codeVerifier: string): Promise<any>;
  oauthExpiry(expiresIn: unknown): number;
  saveOAuthToken(provider: OAuthProvider, token: StoredOAuthToken): void; clearOAuthToken(provider: OAuthProvider): void;
  assertLegacyGmailReadEnabled(): void; assertGmailApiReady(scope?: GmailCooldownScope): void;
  activeGmailApiCooldownUntil(scope?: GmailCooldownScope): number;
  isGmailRateLimit(message: string): boolean; gmailRouteStatus(message: string, error?: unknown): number;
  makeGmailApiError(message: string, retryAfterHeader?: string | null, scope?: GmailCooldownScope): Error;
  gmailScopeStatus(token?: StoredOAuthToken): {scopes: string[]; missingScopes: string[]; readEnabled: boolean; sendEnabled: boolean; modifyEnabled: boolean; composeEnabled: boolean};
  gmailMessageToWireEvent(message: any): any;
  mapGmailDetailsWithConcurrency<T,R>(items: T[], concurrency: number, worker: (item:T,index:number)=>Promise<R>): Promise<R[]>;
  gmailProposalKey(req: Request): string; sendGmailApprovalError(res: Response, error: unknown): Response;
  /** Optional second Google connection that shares the registered callback (Drive backup, drive.file only). */
  driveBackupAuthorization?: { scope: string; complete(req: Request, res: Response, proof: { redirectUri: string; verifier: string }, targetOrigin: string): Promise<unknown> };
}
/** Route composition only. Consent, refresh, connection generations, approvals
 * and cached private data remain on their existing injected owners. */
export function registerGmailLegacyRoutes(app: Express, deps: GmailRouteDependencies) {
  const { getEnv, getAppBaseUrl, getGoogleRedirectUri, readOAuthTokens, getValidGoogleToken, gmailAuthStatus, connectorStore,
    requireSensitiveRead, requireLocalMutation, requireGmailMutation, googleOAuthFlows, gmailConnector, gmailLegacyBridge,
    GMAIL_OAUTH_SCOPE, GMAIL_DEFAULT_MESSAGE_LIMIT, GMAIL_MAX_MESSAGE_LIMIT, GMAIL_DEFAULT_QUERY, GMAIL_DETAIL_CONCURRENCY,
    GMAIL_PAGE_SIZE, GMAIL_MESSAGES_CACHE_TTL_MS, gmailMessagesCache, gmailMessagesInFlight,
    getOAuthTargetOrigin, getRequestOrigin, isSafeOAuthTargetOrigin, exchangeGoogleCode, oauthExpiry, saveOAuthToken, clearOAuthToken,
    assertLegacyGmailReadEnabled, assertGmailApiReady, activeGmailApiCooldownUntil, isGmailRateLimit, gmailRouteStatus,
    makeGmailApiError, gmailScopeStatus, gmailMessageToWireEvent, mapGmailDetailsWithConcurrency, gmailProposalKey, sendGmailApprovalError } = deps;
  // BEGIN PRESERVED GMAIL ROUTES
  app.get("/auth/google/start", (req, res) => {
    try {
      const clientId = getEnv("VITE_GOOGLE_CLIENT_ID");
      const clientSecret = getEnv("GOOGLE_CLIENT_SECRET");
      const redirectUri = getGoogleRedirectUri(req);
      const targetOrigin = getOAuthTargetOrigin(req);
      if (!clientId || !clientSecret) {
        return res.status(400).send(oauthResultPage({
          nonce: res.locals.cspNonce,
          title: "Gmail OAuth Needs Setup",
          message: `Add VITE_GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in Settings, then add this authorized redirect URI in Google Cloud: ${redirectUri}`,
          targetOrigin,
          eventType: "GMAIL_AUTH_ERROR",
          errorCode: "missing_google_oauth_credentials",
        }));
      }
      googleOAuthFlows.begin(req, res, {
        clientId, redirectUri, targetOrigin,
        requestOrigin: getRequestOrigin(req),
        ...(req.query.purpose === 'drive-backup' && deps.driveBackupAuthorization
          ? { scope: deps.driveBackupAuthorization.scope, purpose: 'drive-backup' as const }
          : { scope: GMAIL_OAUTH_SCOPE }),
      });
    } catch (error) {
      res.status(500).send(error instanceof Error ? error.message : "Failed to start Gmail OAuth");
    }
  });

  app.get("/auth/google/callback", async (req, res) => {
    const proof = googleOAuthFlows.consume(req, res, getEnv("VITE_GOOGLE_CLIENT_ID"));
    const targetOrigin = proof?.targetOrigin && isSafeOAuthTargetOrigin(proof.targetOrigin, req)
      ? proof.targetOrigin
      : getAppBaseUrl(req);
    const redirectUri = proof?.redirectUri || getGoogleRedirectUri(req);
    if (proof?.purpose === 'drive-backup' && deps.driveBackupAuthorization) {
      await deps.driveBackupAuthorization.complete(req, res, proof, targetOrigin);
      return;
    }

    try {
      if (!proof) {
        return res.status(400).send(oauthResultPage({
          nonce: res.locals.cspNonce,
          title: "Gmail OAuth Failed",
          message: "The Gmail authorization session expired or could not be verified in this browser. Start the connection again.",
          targetOrigin,
          eventType: "GMAIL_AUTH_ERROR",
          errorCode: "gmail_oauth_expired",
        }));
      }
      if (req.query.error) {
        return res.status(400).send(oauthResultPage({
          nonce: res.locals.cspNonce,
          title: "Gmail OAuth Failed",
          message: "Google did not complete authorization. Reconnect Gmail and review the requested permissions.",
          targetOrigin,
          eventType: "GMAIL_AUTH_ERROR",
          errorCode: "gmail_oauth_denied",
        }));
      }

      const code = typeof req.query.code === "string" ? req.query.code : "";
      if (!code) {
        return res.status(400).send(oauthResultPage({
          nonce: res.locals.cspNonce,
          title: "Gmail OAuth Failed",
          message: "No authorization code was returned. Reconnect Gmail from God's Eye.",
          targetOrigin,
          eventType: "GMAIL_AUTH_ERROR",
          errorCode: "gmail_oauth_missing_code",
        }));
      }

      const data = await exchangeGoogleCode(code, proof.redirectUri, proof.verifier);
      const token: StoredOAuthToken = {
        accessToken: data.access_token,
        refreshToken: data.refresh_token,
        expiresAt: oauthExpiry(data.expires_in),
        scope: data.scope,
        tokenType: data.token_type,
        connectedAt: Date.now(),
      };

      try {
        const profileResponse = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/profile", {
          headers: { Authorization: `Bearer ${token.accessToken}` },
        });
        if (profileResponse.ok) {
          const profile = await profileResponse.json();
          token.accountEmail = profile.emailAddress;
        }
      } catch {
        // Gmail still works without profile metadata.
      }

      saveOAuthToken("gmail", token);
      res.send(oauthResultPage({
        nonce: res.locals.cspNonce,
        title: "Gmail Connected",
        message: token.refreshToken
          ? "Gmail is connected with offline refresh. You can close this window."
          : "Gmail connected, but Google did not return a refresh token. Revoke app access and reconnect if persistence does not survive expiry.",
        targetOrigin,
        eventType: "GMAIL_AUTH_SUCCESS",
        payload: {
          token: "server-managed",
          expiresAt: token.expiresAt || null,
          refreshAvailable: Boolean(token.refreshToken),
          accountEmail: token.accountEmail || null,
        },
      }));
    } catch (error) {
      console.warn(JSON.stringify({
        event: "oauth_callback_failed",
        provider: "gmail",
        code: "gmail_oauth_failed",
        errorType: error instanceof Error ? error.name : "unknown",
      }));
      res.status(400).send(oauthResultPage({
        nonce: res.locals.cspNonce,
        title: "Gmail OAuth Failed",
        message: `Gmail authorization could not be completed. Verify the OAuth configuration and redirect URI: ${redirectUri}`,
        targetOrigin,
        eventType: "GMAIL_AUTH_ERROR",
        errorCode: "gmail_oauth_failed",
      }));
    }
  });

  app.get("/api/integrations/gmail/status", requireSensitiveRead, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const status = gmailAuthStatus(req);
    const connection = gmailConnector.connection();
    const verified = connection && status.accountId === connection.accountId && status.connectionGeneration === connection.generation;
    res.json({
      ...status,
      writeOwner: verified ? gmailWriteOwner(connection) : undefined,
      mailboxKey: verified ? gmailConnector.mailboxKey() : undefined,
      connectorReadEnabled: connectorStore.isCapabilityEnabled('gmail', 'gmail.read'),
    });
  });

  app.post("/api/integrations/gmail/disconnect", requireLocalMutation, (_req, res) => {
    clearOAuthToken("gmail");
    res.json({ ok: true });
  });

  app.get("/api/integrations/gmail/messages/:messageId", requireSensitiveRead, async (req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      assertLegacyGmailReadEnabled();
      const messageId = String(req.params.messageId || "").replace(/^gmail-/, "");
      if (!/^[A-Za-z0-9_-]{8,160}$/.test(messageId)) {
        return res.status(400).json({ error: "Invalid Gmail message id" });
      }
      const key = gmailConnector.mailboxKey();
      if (req.get('X-GE-Mailbox') !== undefined && (!key || req.get('X-GE-Mailbox') !== key)) {
        throw new ConnectorError('connection_changed', 'Gmail access changed. Reopen the message.');
      }
      const connectionGeneration = readOAuthTokens().gmail?.connectedAt;
      if (!connectionGeneration) return res.status(401).json({ error: 'Gmail is not connected' });
      const token = await getValidGoogleToken();
      if (key !== gmailConnector.mailboxKey() || readOAuthTokens().gmail?.connectedAt !== connectionGeneration) {
        throw new ConnectorError('connection_changed', 'Gmail connection changed during the read. Retry.');
      }
      assertLegacyGmailReadEnabled();
      assertGmailApiReady();

      const msgRes = await gmailFetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}?format=full`, {
        headers: { Authorization: `Bearer ${token.accessToken}` },
      });
      const msgData = await msgRes.json().catch(() => ({}));
      if (!msgRes.ok) {
        throw makeGmailApiError(msgData.error?.message || "Failed to fetch Gmail message", msgRes.headers.get("retry-after"));
      }

      assertLegacyGmailReadEnabled();
      if (key !== gmailConnector.mailboxKey() || readOAuthTokens().gmail?.connectedAt !== connectionGeneration) {
        throw new ConnectorError('connection_changed', 'Gmail connection changed during the read. Retry.');
      }

      if (msgData?.id !== messageId) throw new ConnectorError('invalid_output', 'Gmail returned a different message. Reopen this message.');
      const event = gmailMessageToWireEvent(msgData);
      const reviewed = key ? reviewedGmailMessage(msgData, messageId, key) : undefined;
      res.json({
        ...(reviewed ? { gmailSelection: { messageId, threadId: reviewed.threadId, mailboxKey: key, revision: reviewed.readRevision } } : {}),
        event,
        article: event.metadata.article,
        gmailMessageId: messageId,
        gmailThreadId: msgData.threadId,
        accountId: readOAuthTokens().gmail?.accountEmail?.trim().toLowerCase() || null,
        connectionGeneration: String(connectionGeneration),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Gmail is not connected";
      res.status(gmailRouteStatus(message, error)).json({ error: message, retryAfter: (error as { retryAfter?: string } | undefined)?.retryAfter });
    }
  });

  app.get("/api/integrations/gmail/messages", requireSensitiveRead, async (req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      assertLegacyGmailReadEnabled();
      // A query-only cache key can return a previous account's private mail
      // after reconnect. Bind cached and coalesced reads to the durable OAuth
      // connection generation, and refuse a result if that generation changed
      // while the provider request was in flight.
      const connectionGeneration = readOAuthTokens().gmail?.connectedAt;
      if (!connectionGeneration) return res.status(401).json({ error: "Gmail is not connected" });
      const mailboxKey = gmailConnector.mailboxKey();
      const assertCurrentConnection = () => {
        assertLegacyGmailReadEnabled();
        if (readOAuthTokens().gmail?.connectedAt !== connectionGeneration || gmailConnector.mailboxKey() !== mailboxKey) {
          throw new ConnectorError("connection_changed", "Gmail connection changed during the read. Retry the request.");
        }
      };
      const limit = Math.min(Math.max(Number(req.query.limit || GMAIL_DEFAULT_MESSAGE_LIMIT), 1), GMAIL_MAX_MESSAGE_LIMIT);
      const query = typeof req.query.q === "string" && req.query.q.trim() ? req.query.q.trim() : GMAIL_DEFAULT_QUERY;
      const summaryOnly = req.query.summaryOnly === "1" || req.query.summaryOnly === "true";
      const initialPageToken = typeof req.query.pageToken === "string" ? req.query.pageToken : "";
      const cacheKey = JSON.stringify({ connectionGeneration, mailboxKey, limit, query, summaryOnly, pageToken: initialPageToken });
      const cached = gmailMessagesCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        assertCurrentConnection();
        return res.json({ ...cached.payload, cache: "memory", cacheTtlMs: cached.expiresAt - Date.now() });
      }
      const activeCooldown = activeGmailApiCooldownUntil();
      if (cached && activeCooldown > Date.now()) {
        assertCurrentConnection();
        return res.json({ ...cached.payload, cache: "stale-cooldown", retryAfter: new Date(activeCooldown).toISOString(), cacheTtlMs: 0 });
      }
      if (activeCooldown > Date.now()) {
        return res.status(429).json({
          error: `Gmail user-rate limit exceeded. Retry after ${new Date(activeCooldown).toISOString()}.`,
          retryAfter: new Date(activeCooldown).toISOString(),
          events: [],
          query,
          limit,
        });
      }

      const existing = gmailMessagesInFlight.get(cacheKey);
      const payloadPromise = existing || (async () => {
        const token = await getValidGoogleToken();
        assertCurrentConnection();
        assertGmailApiReady();
        const messages: any[] = [];
        let pageToken = initialPageToken;
        let nextPageToken = "";

        while (messages.length < limit) {
          assertCurrentConnection();
          const params = new URLSearchParams({
            maxResults: String(Math.min(GMAIL_PAGE_SIZE, limit - messages.length)),
            q: query,
          });
          if (pageToken) params.set("pageToken", pageToken);
          const listRes = await gmailFetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages?${params}`, {
            headers: { Authorization: `Bearer ${token.accessToken}` },
          });
          const listData = await listRes.json().catch(() => ({}));
          assertCurrentConnection();
          if (!listRes.ok) throw makeGmailApiError(listData.error?.message || "Failed to list Gmail messages", listRes.headers.get("retry-after"));
          if (Array.isArray(listData.messages)) messages.push(...listData.messages);
          nextPageToken = listData.nextPageToken || "";
          if (!nextPageToken) break;
          pageToken = nextPageToken;
        }

        const details = await mapGmailDetailsWithConcurrency(messages.slice(0, limit), GMAIL_DETAIL_CONCURRENCY, async (msg: any) => {
          assertCurrentConnection();
          const detailParams = new URLSearchParams({ format: summaryOnly ? "metadata" : "full" });
          if (summaryOnly) {
            ["Subject", "From", "Date", "Message-ID", "References"].forEach((header) => detailParams.append("metadataHeaders", header));
          }
          const msgRes = await gmailFetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(msg.id)}?${detailParams}`, {
            headers: { Authorization: `Bearer ${token.accessToken}` },
          });
          const detailPayload = await msgRes.json().catch(() => ({}));
          assertCurrentConnection();
          if (!msgRes.ok) {
            if (msgRes.status === 429 || isGmailRateLimit(detailPayload.error?.message || "")) {
              throw makeGmailApiError(detailPayload.error?.message || "Failed to fetch Gmail message details", msgRes.headers.get("retry-after"));
            }
            return null;
          }
          return detailPayload;
        });
        return {
          events: details.filter(Boolean).map(gmailMessageToWireEvent),
          nextPageToken,
          query,
          limit,
        };
      })();
      if (!existing) {
        gmailMessagesInFlight.set(cacheKey, payloadPromise);
        payloadPromise.finally(() => gmailMessagesInFlight.delete(cacheKey)).catch(() => undefined);
      }
      const payload = await payloadPromise;
      assertCurrentConnection();
      gmailMessagesCache.set(cacheKey, { payload, expiresAt: Date.now() + GMAIL_MESSAGES_CACHE_TTL_MS });
      res.json({ ...payload, cache: "fresh", cacheTtlMs: GMAIL_MESSAGES_CACHE_TTL_MS });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Gmail is not connected";
      res.status(gmailRouteStatus(message, error)).json({ error: message, retryAfter: (error as { retryAfter?: string } | undefined)?.retryAfter });
    }
  });

  // Interactive actions must identify the composition's original account. The
  // independent approval flow may start without a header, but an account known
  // at intake must still be the same after an awaited preflight.
  function bindSelection(req: Request, reply = false) {
    const direct = req.body?.execution === 'direct';
    const expected = req.get('X-GE-Gmail-Owner') ?? (direct ? undefined : gmailWriteOwner(gmailConnector.connection()));
    const mailbox = req.get('X-GE-Mailbox');
    const assertSelection = () => {
      if ((direct && !expected) || (expected !== undefined && (!expected || expected !== gmailWriteOwner(gmailConnector.connection())))
        || (direct && reply && !mailbox) || (mailbox !== undefined && (!mailbox || mailbox !== gmailConnector.mailboxKey()))) {
        throw new ConnectorError('connection_changed', 'Gmail access changed. Check the original account before continuing.');
      }
    };
    assertSelection();
    return assertSelection;
  }

  function submit(req: Request, input: GmailActionInput, assertSelection: () => void) {
    const key = gmailProposalKey(req);
    return req.body?.execution === 'direct'
      ? gmailLegacyBridge.executeDirect(req, input.kind, input, key, undefined, assertSelection)
      : gmailLegacyBridge.propose(req, input.kind, input, key, assertSelection);
  }

  app.post("/api/deliveries/gmail/send", requireGmailMutation, async (req, res) => {
    try {
      const assertSelection = bindSelection(req);
      const to = Array.isArray(req.body?.to) ? req.body.to : typeof req.body?.to === 'string' ? req.body.to.split(',') : [];
      const cc = Array.isArray(req.body?.cc) ? req.body.cc : typeof req.body?.cc === 'string' ? req.body.cc.split(',') : [];
      const bcc = Array.isArray(req.body?.bcc) ? req.body.bcc : typeof req.body?.bcc === 'string' ? req.body.bcc.split(',') : [];
      const subject = String(req.body?.subject || "God's Eye Mission Alert").slice(0, 240);
      const html = String(req.body?.html || req.body?.body || "");
      const text = typeof req.body?.text === "string" ? req.body.text : undefined;
      const attachments = Array.isArray(req.body?.attachments) ? req.body.attachments : [];
      const sourceType = ["manual", "reply", "draft", "mission", "automation"].includes(String(req.body?.sourceType || ""))
        ? String(req.body?.sourceType) as GmailTemplateSource
        : "manual";
      const input: GmailActionInput = { kind: 'send', to, cc, bcc, subject, html, text, attachments, sourceType };
      const preparedAction = prepareGmailAction(input);
      if (req.body?.dryRun === true) {
        const token = await getValidGoogleToken();
        assertSelection();
        if (!gmailScopeStatus(token).sendEnabled) {
          throw new Error("Gmail needs updated send/draft permissions. Click Grant Send & Drafts, approve the new scopes, then retry.");
        }
        assertGmailApiReady("write");
        return res.json({
          ok: true,
          dryRun: true,
          recipients: preparedAction.to.length,
          cc: preparedAction.cc.length,
          bcc: preparedAction.bcc.length,
          attachments: preparedAction.attachments.length,
          deliverability: preparedAction.deliverability,
        });
      }
      const proposed = await submit(req, input, assertSelection);
      res.status(proposed.httpStatus).json(proposed.body);
    } catch (error) {
      sendGmailApprovalError(res, error);
    }
  });

  app.post("/api/gmail/drafts", requireGmailMutation, async (req, res) => {
    try {
      const assertSelection = bindSelection(req);
      const to = Array.isArray(req.body?.to) ? req.body.to : typeof req.body?.to === 'string' ? req.body.to.split(',') : [];
      const cc = Array.isArray(req.body?.cc) ? req.body.cc : typeof req.body?.cc === 'string' ? req.body.cc.split(',') : [];
      const bcc = Array.isArray(req.body?.bcc) ? req.body.bcc : typeof req.body?.bcc === 'string' ? req.body.bcc.split(',') : [];
      const subject = String(req.body?.subject || "God's Eye Draft").slice(0, 240);
      const html = String(req.body?.html || req.body?.body || "");
      const text = typeof req.body?.text === "string" ? req.body.text : undefined;
      const attachments = Array.isArray(req.body?.attachments) ? req.body.attachments : [];
      const input: GmailActionInput = { kind: 'draft',
        draftId: typeof req.body?.draftId === "string" ? req.body.draftId : undefined,
        to,
        cc,
        bcc,
        subject,
        html,
        text,
        attachments,
        threadId: typeof req.body?.threadId === "string" ? req.body.threadId : undefined,
        inReplyTo: typeof req.body?.inReplyTo === "string" ? req.body.inReplyTo : undefined,
        references: typeof req.body?.references === "string" ? req.body.references : undefined,
      };
      const proposed = await submit(req, input, assertSelection);
      res.status(proposed.httpStatus).json(proposed.body);
    } catch (error) {
      sendGmailApprovalError(res, error);
    }
  });

  app.post("/api/gmail/reply", requireGmailMutation, async (req, res) => {
    try {
      if (req.body?.execution !== 'direct') gmailLegacyBridge.assertEnabled('send');
      const messageId = String(req.body?.messageId || "").replace(/^gmail-/, "");
      if (!/^[A-Za-z0-9_-]{8,160}$/.test(messageId)) {
        return res.status(400).json({ error: "Valid Gmail messageId is required" });
      }
      const assertSelection = bindSelection(req, true);
      const replyTarget = await gmailConnector.replyTarget(messageId, assertSelection);
      assertSelection();
      const to = req.body?.to === undefined ? [replyTarget.recipient]
        : Array.isArray(req.body.to) ? req.body.to : typeof req.body.to === 'string' ? req.body.to.split(',') : [];
      const cc = Array.isArray(req.body?.cc) ? req.body.cc : typeof req.body?.cc === 'string' ? req.body.cc.split(',') : [];
      const bcc = Array.isArray(req.body?.bcc) ? req.body.bcc : typeof req.body?.bcc === 'string' ? req.body.bcc.split(',') : [];
      const subject = String(req.body?.subject || replyTarget.subject).slice(0, 240);
      const html = String(req.body?.html || req.body?.body || "");
      const text = typeof req.body?.text === "string" ? req.body.text : undefined;
      const attachments = Array.isArray(req.body?.attachments) ? req.body.attachments : [];
      const replyInput: GmailActionInput = {
        kind: 'send', to, cc, bcc, subject, html, text, attachments,
        sourceType: 'reply', threadId: replyTarget.threadId,
        inReplyTo: replyTarget.inReplyTo, references: replyTarget.references,
      };
      const proposed = await submit(req, replyInput, assertSelection);
      res.status(proposed.httpStatus).json(proposed.body);
    } catch (error) {
      sendGmailApprovalError(res, error);
    }
  });

  app.get('/api/deliveries/gmail/approvals/:approvalId', requireSensitiveRead, (req, res) => {
    try {
      const approvalId = req.params.approvalId;
      if (typeof approvalId !== 'string' || !/^approval_[a-f0-9-]{36}$/.test(approvalId)) {
        return res.status(400).json({ error: 'Invalid approval ID.' });
      }
      const approval = connectorStore.getApproval(approvalId);
      if (!approval || approval.connectorId !== 'gmail') return res.status(404).json({ error: 'Gmail approval was not found.' });
      const outcome = gmailLegacyBridge.outcome(approvalId, approval.operationId === 'gmail.draft' ? 'draft' : 'send');
      res.setHeader('Cache-Control', 'no-store');
      res.status(outcome.httpStatus).json(outcome.body);
    } catch (error) { sendGmailApprovalError(res, error); }
  });

  // END PRESERVED GMAIL ROUTES
}
