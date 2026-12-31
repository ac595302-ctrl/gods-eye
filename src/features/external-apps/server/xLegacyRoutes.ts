import type { Express, Request, Response, RequestHandler } from 'express';
import { ConnectorError, type ProviderConnectionSnapshot } from './connectors/types';
import { oauthResultPage } from './oauth/oauthSecurity';
import { temporaryCallbackReady } from './oauth/oauthCallbackHealth';
import { registerXLegacyReadRoutes } from './connectors/xLegacyReadRoutes';
import type { XOAuthFlowStore } from './oauth/xOAuthFlow';
import type { StoredOAuthToken, OAuthProvider } from './oauth/oauthTokenStore';
import type { XGatewayPost, XGatewayPostPage, XGatewayFollowingPage } from '../contracts/legacyX';
import type { IntelSearchResult } from '../../intel-search/contracts/legacySearchResult';
import { xConnectionSnapshot } from './connectors/drivers/x/xConnection';
import type { OAuthHostPorts } from './oauthPorts';

export interface XLegacyRouteDependencies extends Pick<OAuthHostPorts,
  'getEnv' | 'getAppBaseUrl' | 'getXRedirectUri' | 'getXCrcSecret' | 'readOAuthTokens' | 'ensureXAccountMetadata' | 'xReadAccess' | 'xReadTransport' | 'connectorStore'> {
  requireSensitiveRead: RequestHandler; requireLocalMutation: RequestHandler; searchApiLimiter: RequestHandler;
  xOAuthFlows: XOAuthFlowStore;
  getOAuthTargetOrigin(req: Request): string; getRequestOrigin(req: Request): string; isSafeOAuthTargetOrigin(origin: string, req: Request): boolean;
  exchangeXCode(code: string, redirectUri: string, verifier: string): Promise<any>; oauthExpiry(expiresIn: unknown): number;
  saveOAuthToken(provider: OAuthProvider, token: StoredOAuthToken): void; clearOAuthToken(provider: OAuthProvider): void;
  maybeHandleXCrcChallenge(req: Request, res: Response): boolean;
  boundedXQueryInteger(value: unknown, fallback: number, minimum: number, maximum: number, field: string): number;
  boundedXQueryCursor(value: unknown): string;
  invokeXRead<T>(operationId: string, input: unknown): Promise<T>;
  requireXConnection(): ProviderConnectionSnapshot; assertXConnectionCurrent(expected: ProviderConnectionSnapshot): void;
  legacyXMeta(page: Pick<XGatewayPostPage,'pagination'>): {next_token?: string; result_count?: number};
  legacyXRateLimit(rateLimit?: XGatewayPostPage['rateLimit']): {limit: string; remaining: string; reset: string};
  xEventFromGatewayPost(post: XGatewayPost, token: StoredOAuthToken, sourceMode: 'home'|'mentions'): any;
  cleanSearchQuery(value: unknown): string; toXRecentSearchQuery(query: string): string;
  compactTweetText(value: unknown, maxLength?: number): string; headlineFromTweet(text: string): string;
  makeSearchResult(result: Partial<IntelSearchResult>, source: string, query: string): IntelSearchResult | null;
}
/** Shared X connection, cooldown and transport identities remain on the host. */
export function registerXLegacyRoutes(app: Express, deps: XLegacyRouteDependencies) {
  const { getEnv, getAppBaseUrl, getXRedirectUri, getXCrcSecret, readOAuthTokens, ensureXAccountMetadata, xReadAccess, xReadTransport,
    requireSensitiveRead, requireLocalMutation, searchApiLimiter, xOAuthFlows, getOAuthTargetOrigin, getRequestOrigin, isSafeOAuthTargetOrigin,
    exchangeXCode, oauthExpiry, saveOAuthToken, clearOAuthToken, maybeHandleXCrcChallenge, boundedXQueryInteger, boundedXQueryCursor,
    invokeXRead, requireXConnection, assertXConnectionCurrent, legacyXMeta, legacyXRateLimit, xEventFromGatewayPost,
    cleanSearchQuery, toXRecentSearchQuery, compactTweetText, headlineFromTweet, makeSearchResult } = deps;
  // BEGIN PRESERVED X ROUTES
  app.get("/auth/x/start", async (req, res) => {
    try {
      const clientId = getEnv("VITE_X_CLIENT_ID");
      const redirectUri = getXRedirectUri(req);
      const targetOrigin = getOAuthTargetOrigin(req);
      if (!clientId) {
        return res.status(400).send(oauthResultPage({
          nonce: res.locals.cspNonce,
          title: "X OAuth Needs Setup",
          message: `Add VITE_X_CLIENT_ID in Settings, then add this callback URI in your X Developer Portal app: ${redirectUri}. Required OAuth 2.0 scopes: tweet.read users.read follows.read offline.access.`,
          targetOrigin,
          eventType: "X_AUTH_ERROR",
          errorCode: "missing_x_client_id",
        }));
      }

      // The readiness sheet is not the only entry point. A bookmarked or
      // delayed start URL must not send a browser to a dead temporary tunnel.
      if (!await temporaryCallbackReady(redirectUri)) {
        return res.status(503).send(oauthResultPage({
          nonce: res.locals.cspNonce,
          title: "X OAuth Callback Offline",
          message: "The configured X callback hostname no longer resolves. Configure a stable X_REDIRECT_URI, register it in the X Developer Portal, and restart the server.",
          targetOrigin,
          eventType: "X_AUTH_ERROR",
          errorCode: "x_callback_unavailable",
        }));
      }

      xOAuthFlows.begin(req, res, {
        clientId,
        redirectUri,
        targetOrigin,
        requestOrigin: getRequestOrigin(req),
        // Spaces (read-only space.read) only when the operator ticks it on the connect step.
        scope: `tweet.read users.read follows.read offline.access${req.query.spaces === "1" ? " space.read" : ""}`,
      });
    } catch (error) {
      res.status(500).send(error instanceof Error ? error.message : "Failed to start X OAuth");
    }
  });

  app.get("/auth/x/webhook", (req, res) => {
    if (maybeHandleXCrcChallenge(req, res)) return;
    res.json({
      ok: true,
      service: "x-webhook",
      crcReady: Boolean(getXCrcSecret()),
      callbackUri: `${getAppBaseUrl(req).replace(/\/+$/, "")}/auth/x/webhook`,
    });
  });

  app.post("/auth/x/webhook", (req, res) => {
    // X Account Activity posts can be added here later. For now this keeps
    // webhook validation separate from the OAuth redirect callback.
    res.status(202).json({ ok: true, accepted: true });
  });

  app.get("/auth/x/callback", async (req, res) => {
    if (maybeHandleXCrcChallenge(req, res)) return;

    const proof = xOAuthFlows.consume(req, res, getEnv("VITE_X_CLIENT_ID"));
    const targetOrigin = proof?.targetOrigin && isSafeOAuthTargetOrigin(proof.targetOrigin, req)
      ? proof.targetOrigin
      : getAppBaseUrl(req);
    const redirectUri = proof?.redirectUri || getXRedirectUri(req);

    if (!proof) {
      return res.status(400).send(oauthResultPage({
        nonce: res.locals.cspNonce,
        title: "X OAuth Failed",
        message: "The X authorization session expired or could not be verified in this browser. Start the connection again.",
        targetOrigin,
        eventType: "X_AUTH_ERROR",
        errorCode: "x_oauth_expired",
      }));
    }

    if (req.query.error) {
      return res.status(400).send(oauthResultPage({
        nonce: res.locals.cspNonce,
        title: "X OAuth Failed",
        message: "X did not complete authorization. Reconnect X and review the requested permissions.",
        targetOrigin,
        eventType: "X_AUTH_ERROR",
        errorCode: "x_oauth_denied",
      }));
    }

    const code = typeof req.query.code === "string" ? req.query.code : "";
    if (!code) {
      return res.status(400).send(oauthResultPage({
        nonce: res.locals.cspNonce,
        title: "X OAuth Failed",
        message: "The X authorization session expired or did not return a code. Start the connection again.",
        targetOrigin,
        eventType: "X_AUTH_ERROR",
        errorCode: "x_oauth_expired",
      }));
    }

    try {
      const data = await exchangeXCode(code, proof.redirectUri, proof.verifier);
      const token: StoredOAuthToken = {
        accessToken: data.access_token,
        refreshToken: data.refresh_token,
        expiresAt: oauthExpiry(data.expires_in),
        scope: data.scope,
        tokenType: data.token_type,
        connectedAt: Date.now(),
      };

      try {
        // The callback token is not yet persisted; only post-connect metadata lookups use CAS.
        const account = await ensureXAccountMetadata(token, false, xReadAccess, xReadTransport);
        token.accountId = account.accountId;
        token.username = account.username;
        token.name = account.name;
      } catch {
        // Account metadata is optional.
      }

      saveOAuthToken("x", token);
      res.send(oauthResultPage({
        nonce: res.locals.cspNonce,
        title: "X Connected",
        message: "X is connected for authenticated home timeline and mentions polling. Flash Wire can now ingest posts from accounts you follow.",
        targetOrigin,
        eventType: "X_AUTH_SUCCESS",
        payload: {
          token: "server-managed",
          expiresAt: token.expiresAt || null,
          refreshAvailable: Boolean(token.refreshToken),
          username: token.username || null,
          accountId: token.accountId || null,
          scope: token.scope || null,
        },
      }));
    } catch (error) {
      console.warn(JSON.stringify({
        event: "oauth_callback_failed",
        provider: "x",
        code: "x_oauth_failed",
        errorType: error instanceof Error ? error.name : "unknown",
      }));
      res.status(400).send(oauthResultPage({
        nonce: res.locals.cspNonce,
        title: "X OAuth Failed",
        message: `X authorization could not be completed. Verify the OAuth configuration and callback URI: ${redirectUri}`,
        targetOrigin,
        eventType: "X_AUTH_ERROR",
        errorCode: "x_oauth_failed",
      }));
    }
  });

  app.get("/api/integrations/x/status", requireSensitiveRead, (req, res) => {
    const token = readOAuthTokens().x;
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      readRevision: deps.connectorStore.xOperatorReadRevision(xConnectionSnapshot(token)),
      connected: Boolean(token?.accessToken || token?.refreshToken),
      expiresAt: token?.expiresAt || null,
      refreshAvailable: Boolean(token?.refreshToken),
      username: token?.username || null,
      accountId: token?.accountId || null,
      scope: token?.scope || null,
      redirectUri: getXRedirectUri(req),
      clientConfigured: Boolean(getEnv("VITE_X_CLIENT_ID")),
      secretConfigured: Boolean(getEnv("X_CLIENT_SECRET")),
      crcConfigured: Boolean(getXCrcSecret()),
      webhookUri: `${getAppBaseUrl(req).replace(/\/+$/, "")}/auth/x/webhook`,
      bearerConfigured: Boolean(getEnv("X_BEARER_TOKEN")),
    });
  });

  app.post("/api/integrations/x/disconnect", requireLocalMutation, (_req, res) => {
    clearOAuthToken("x");
    res.json({ ok: true });
  });

  registerXLegacyReadRoutes(app, {
    requireSensitiveRead,
    searchApiLimiter,
    handlers: {
      events: async (req) => {
        const limit = boundedXQueryInteger(req.query.limit, 80, 5, 100, "event limit");
        const modeValue = req.query.mode;
        const mode = modeValue === undefined ? "combined" : modeValue;
        if (mode !== "home" && mode !== "mentions" && mode !== "combined") {
          throw new ConnectorError("invalid_input", "X event mode must be home, mentions, or combined.");
        }
        const paginationToken = boundedXQueryCursor(req.query.paginationToken);
        const connection = requireXConnection();
        const token = readOAuthTokens().x;
        if (!token) throw new ConnectorError('not_connected', 'X is not connected.');
        const diagnostics: Record<string, unknown> = { mode, limit };
        const results: Array<ReturnType<typeof xEventFromGatewayPost>> = [];
        let firstFailure: unknown;
        const statusForDiagnostic = (error: unknown) => error instanceof ConnectorError
          ? error.code === 'not_connected' || error.code === 'not_authorized' ? 401
            : error.code === 'rate_limited' ? 429
              : error.code === 'invalid_input' ? 400
                : error.code === 'connection_changed' ? 409
                  : error.code === 'capability_disabled' || error.code === 'scope_missing' ? 403 : 502
          : 502;

        if (mode === "home" || mode === "combined") {
          try {
            const home = await invokeXRead<XGatewayPostPage>('x.timeline', { limit, paginationToken });
            assertXConnectionCurrent(connection);
            results.push(...home.posts.map((post) => xEventFromGatewayPost(post, token, 'home')));
            diagnostics.home = { count: home.posts.length, meta: legacyXMeta(home), rateLimit: legacyXRateLimit(home.rateLimit) };
          } catch (error) {
            if (error instanceof ConnectorError && error.code === 'connection_changed') throw error;
            firstFailure = error;
            diagnostics.homeError = {
              message: error?.message || "X home timeline failed",
              status: statusForDiagnostic(error),
              endpoint: `/users/${encodeURIComponent(connection.accountId)}/timelines/reverse_chronological`,
            };
            if (mode === "home") throw error;
          }
        }

        if (mode === "mentions" || mode === "combined") {
          try {
            const mentions = await invokeXRead<XGatewayPostPage>('x.mentions', { limit: Math.min(limit, 40) });
            assertXConnectionCurrent(connection);
            results.push(...mentions.posts.map((post) => xEventFromGatewayPost(post, token, 'mentions')));
            diagnostics.mentions = { count: mentions.posts.length, meta: legacyXMeta(mentions), rateLimit: legacyXRateLimit(mentions.rateLimit) };
          } catch (error) {
            if (error instanceof ConnectorError && error.code === 'connection_changed') throw error;
            firstFailure ||= error;
            diagnostics.mentionsError = {
              message: error?.message || "X mentions failed",
              status: statusForDiagnostic(error),
              endpoint: `/users/${encodeURIComponent(connection.accountId)}/mentions`,
            };
            if (mode === "mentions") throw error;
          }
        }

        const unique = Array.from(new Map(results.map((event) => [String(event.id).replace(/^x-(home|mentions)-/, "x-"), event])).values())
          .sort((left, right) => right.timestamp - left.timestamp)
          .slice(0, limit);
        if (unique.length === 0 && firstFailure) throw firstFailure;

        assertXConnectionCurrent(connection);
        const account = readOAuthTokens().x;
        if (!account || account.connectedAt !== Number(connection.generation)) {
          throw new ConnectorError('connection_changed', 'The X account changed during this read. Retry after reconnecting.');
        }
        return {
          events: unique,
          diagnostics: {
            ...diagnostics,
            accountId: connection.accountId,
            username: account.username || null,
            source: "x-api-v2",
            strategy: "reverse_chronological_home_timeline_plus_mentions",
          },
        };
      },
      following: async (req) => {
        const limit = boundedXQueryInteger(req.query.limit, 200, 1, 1000, "following limit");
        const paginationToken = boundedXQueryCursor(req.query.paginationToken);
        const connection = requireXConnection();
        const following = await invokeXRead<XGatewayFollowingPage>('x.following', { limit, paginationToken });
        assertXConnectionCurrent(connection);
        const account = readOAuthTokens().x;
        if (!account || account.connectedAt !== Number(connection.generation)) {
          throw new ConnectorError('connection_changed', 'The X account changed during this read. Retry after reconnecting.');
        }
        return {
          users: following.users.map((user) => ({
            id: user.id,
            ...(user.username ? { username: user.username } : {}),
            ...(user.name ? { name: user.name } : {}),
            ...(user.verified === undefined ? {} : { verified: user.verified }),
            ...(user.publicMetrics ? { public_metrics: {
              ...(user.publicMetrics.followersCount === undefined ? {} : { followers_count: user.publicMetrics.followersCount }),
              ...(user.publicMetrics.followingCount === undefined ? {} : { following_count: user.publicMetrics.followingCount }),
              ...(user.publicMetrics.postCount === undefined ? {} : { tweet_count: user.publicMetrics.postCount }),
            } } : {}),
          })),
          meta: legacyXMeta(following),
          rateLimit: legacyXRateLimit(following.rateLimit),
          accountId: connection.accountId,
          username: account.username || null,
        };
      },
      search: async (req) => {
        const query = cleanSearchQuery(req.query.query);
        if (!query) throw new ConnectorError("invalid_input", "Query is required.");
        if (query.length > 500) throw new ConnectorError("invalid_input", "X search query must be 500 characters or fewer.");
        const limit = boundedXQueryInteger(req.query.limit, 25, 10, 100, "search limit");
        const connection = requireXConnection();
        const page = await invokeXRead<XGatewayPostPage>('x.search', { query: toXRecentSearchQuery(query), limit });
        assertXConnectionCurrent(connection);
        const results = page.posts.map((post) => makeSearchResult({
          title: `${post.author.username ? `@${post.author.username}: ` : "X post: "}${headlineFromTweet(post.text)}`,
          url: post.url,
          description: compactTweetText(post.text, 900),
        }, "X Native", query)).filter(Boolean) as IntelSearchResult[];
        return {
          results,
          diagnostics: {
            source: "x-api-v2-recent-search",
            query: toXRecentSearchQuery(query),
            returned: results.length,
            bearerConfigured: Boolean(getEnv("X_BEARER_TOKEN")),
            oauthConnected: Boolean(readOAuthTokens().x?.accessToken),
            generatedAt: new Date().toISOString(),
          },
        };
      },
    },
  });

  // END PRESERVED X ROUTES
}
