import { gmailFetch } from './hub/gmailMail';
import type { Express, RequestHandler } from 'express';
import { temporaryCallbackReady } from './oauth/oauthCallbackHealth';
import type { OAuthHostPorts } from './oauthPorts';
export type OAuthStatusDependencies = OAuthHostPorts & { requireSensitiveRead: RequestHandler };
/** Status probes use the same account/token/transport owners, never new ones. */
export function registerOAuthStatusRoutes(app: Express, deps: OAuthStatusDependencies) {
  const { getEnv, getAppBaseUrl, getGoogleRedirectUri, getXRedirectUri, getXCrcSecret,
    readOAuthTokens, getValidGoogleToken, getValidXToken, ensureXAccountMetadata, gmailAuthStatus,
    connectorStore, xReadAccess, xReadTransport, requireSensitiveRead } = deps;
  // BEGIN PRESERVED OAUTH STATUS
  app.get("/api/integrations/oauth-info", requireSensitiveRead, (req, res) => {
    const tokens = readOAuthTokens();
    res.json({
      google: {
        redirectUri: getGoogleRedirectUri(req),
        clientConfigured: Boolean(getEnv("VITE_GOOGLE_CLIENT_ID")),
        secretConfigured: Boolean(getEnv("GOOGLE_CLIENT_SECRET")),
        connected: Boolean(tokens.gmail?.accessToken || tokens.gmail?.refreshToken),
        expiresAt: tokens.gmail?.expiresAt || null,
        refreshAvailable: Boolean(tokens.gmail?.refreshToken),
        accountEmail: tokens.gmail?.accountEmail || null,
      },
      x: {
        redirectUri: getXRedirectUri(req),
        clientConfigured: Boolean(getEnv("VITE_X_CLIENT_ID")),
        secretConfigured: Boolean(getEnv("X_CLIENT_SECRET")),
        bearerConfigured: Boolean(getEnv("X_BEARER_TOKEN")),
        connected: Boolean(tokens.x?.accessToken || tokens.x?.refreshToken),
        expiresAt: tokens.x?.expiresAt || null,
        refreshAvailable: Boolean(tokens.x?.refreshToken),
        username: tokens.x?.username || null,
      },
    });
  });

  app.get("/api/integrations/oauth-health", requireSensitiveRead, async (req, res) => {
    const probe = req.query.probe === "1" || req.query.probe === "true";
    const tokens = readOAuthTokens();
    const google = gmailAuthStatus(req);
    const xToken = tokens.x;
    const x = {
      connected: Boolean(xToken?.accessToken || xToken?.refreshToken),
      expiresAt: xToken?.expiresAt || null,
      refreshAvailable: Boolean(xToken?.refreshToken),
      username: xToken?.username || null,
      accountId: xToken?.accountId || null,
      scope: xToken?.scope || null,
      redirectUri: getXRedirectUri(req),
      clientConfigured: Boolean(getEnv("VITE_X_CLIENT_ID")),
      secretConfigured: Boolean(getEnv("X_CLIENT_SECRET")),
      crcConfigured: Boolean(getXCrcSecret()),
      bearerConfigured: Boolean(getEnv("X_BEARER_TOKEN")),
    };
    const googleIssues = [
      !google.clientConfigured ? "Google client id missing" : "",
      !google.secretConfigured ? "Google client secret missing" : "",
      google.connected && google.needsReauth ? `Gmail missing scopes: ${google.missingScopes.join(", ")}` : "",
      google.connected && !google.refreshAvailable ? "Gmail refresh token missing; reconnect with consent/offline access" : "",
    ].filter(Boolean);
    const xCallbackReady = await temporaryCallbackReady(x.redirectUri);
    const xIssues = [
      !x.clientConfigured ? "X client id missing" : "",
      x.connected && !x.refreshAvailable ? "X refresh token missing; reconnect with offline.access" : "",
      !xCallbackReady ? "X callback hostname no longer resolves. Configure a live, stable X_REDIRECT_URI and register exactly that callback in the X Developer Portal; then restart the server." : x.redirectUri.includes("trycloudflare.com") ? "X callback uses a temporary Cloudflare URL; keep that tunnel online and registered in X Developer Portal" : "",
    ].filter(Boolean);
    const result: Record<string, unknown> = {
      generatedAt: Date.now(),
      probe,
      google: {
        ...google,
        startUrl: `/auth/google/start?origin=${encodeURIComponent(getAppBaseUrl(req))}`,
        ready: google.clientConfigured && google.secretConfigured && (!google.connected || (!google.needsReauth && google.readEnabled)),
        issues: googleIssues,
      },
      x: {
        ...x,
        startUrl: `/auth/x/start?origin=${encodeURIComponent(getAppBaseUrl(req))}`,
        ready: x.clientConfigured && xCallbackReady && (!x.connected || Boolean(x.refreshAvailable || x.expiresAt)),
        issues: xIssues,
      },
    };

    if (probe) {
      // A diagnostics request is not an override of the operator's connector
      // read switches. In particular, it must not refresh a token or list even
      // one private message when Gmail reads are off.
      const gmailProbeAllowed = connectorStore.isCapabilityEnabled('gmail', 'gmail.read');
      const googleProbe: Record<string, unknown> = {
        attempted: google.connected && gmailProbeAllowed,
        ...(google.connected && !gmailProbeAllowed ? { skipped: 'capability_disabled' } : {}),
      };
      if (google.connected && gmailProbeAllowed) {
        try {
          const token = await getValidGoogleToken();
          const [profileResponse, listResponse] = await Promise.all([
            gmailFetch("https://gmail.googleapis.com/gmail/v1/users/me/profile", {
              headers: { Authorization: `Bearer ${token.accessToken}` },
            }),
            gmailFetch("https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=1", {
              headers: { Authorization: `Bearer ${token.accessToken}` },
            }),
          ]);
          googleProbe.profileOk = profileResponse.ok;
          googleProbe.listOk = listResponse.ok;
          if (!profileResponse.ok || !listResponse.ok) {
            const errorPayload = await (!profileResponse.ok ? profileResponse : listResponse).json().catch(() => ({}));
            googleProbe.error = errorPayload?.error?.message || "Gmail probe failed";
          }
        } catch (error) {
          googleProbe.error = error instanceof Error ? error.message : "Gmail probe failed";
        }
      }
      const xProbeAllowed = connectorStore.isCapabilityEnabled('x', 'x.read');
      const xProbe: Record<string, unknown> = {
        attempted: x.connected && xProbeAllowed,
        ...(x.connected && !xProbeAllowed ? { skipped: 'capability_disabled' } : {}),
      };
      if (x.connected && xProbeAllowed) {
        try {
          const token = await getValidXToken(xReadAccess);
          const account = await ensureXAccountMetadata(token, true, xReadAccess, xReadTransport);
          xProbe.profileOk = Boolean(account.accountId);
          xProbe.username = account.username || null;
        } catch (error) {
          xProbe.error = error instanceof Error ? error.message : "X probe failed";
        }
      }
      (result.google as Record<string, unknown>).probe = googleProbe;
      (result.x as Record<string, unknown>).probe = xProbe;
    }

    res.json(result);
  });

  // END PRESERVED OAUTH STATUS
}
