import { gmailFetch } from '../hub/gmailMail';
import type express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { godsEyeDataPath } from '../../../../server/dataDirectory';
import { oauthTokenStore, type OAuthProvider, type StoredOAuthToken } from './oauthTokenStore';
import { OAuthRefreshFlights } from './oauthRefreshFlights';
import { BoundedRetentionCache } from '../../../../platform/cache/server/boundedRetentionCache';
import { GoogleOAuthFlowStore } from './googleOAuthFlow';
import { XOAuthFlowStore } from './xOAuthFlow';
import { ConnectorError } from '../connectors/types';
import type { DurableXReadCooldownOwner } from '../connectors/xReadCooldown';
import { requestXReadJson } from '../connectors/xReadRuntime';
import type { XReadTransport } from '../connectors/drivers/x/xTransport';
import type { XGatewayPost, XGatewayPostPage } from '../../contracts/legacyX';
import { X_MEDIA_FIELDS, X_TWEET_EXPANSIONS, X_TWEET_FIELDS, X_USER_FIELDS } from '../../contracts/xReadFields';
import { sentencesWithin } from "../../../../shared/wordLines";

type OAuthRuntimePorts = { getEnv(...names: string[]): string; serverHost: string; serverPort: number; isDevelopment: boolean; evidenceVaultReadyAtStartup: boolean };

/** One connector state owner; no authorization or token-store behavior changes. */
export function createOAuthRuntime({ getEnv, serverHost, serverPort, isDevelopment, evidenceVaultReadyAtStartup }: OAuthRuntimePorts) {
  // BEGIN PRESERVED OAUTH CONSTANTS
const GMAIL_DEFAULT_MESSAGE_LIMIT = 120;
const GMAIL_MAX_MESSAGE_LIMIT = 200;
const GMAIL_PAGE_SIZE = 100;
const GMAIL_DETAIL_CONCURRENCY = 3;
const GMAIL_DEFAULT_QUERY = "in:anywhere -in:spam -in:trash newer_than:180d";
const GMAIL_MAX_BODY_CHARS = 120_000;
const GMAIL_MESSAGES_CACHE_TTL_MS = 10 * 60_000;
const GMAIL_OAUTH_SCOPE = [
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/gmail.modify",
  "https://www.googleapis.com/auth/gmail.compose",
].join(" ");
const GMAIL_REQUIRED_SCOPES = GMAIL_OAUTH_SCOPE.split(/\s+/).filter(Boolean);
type GmailApiCooldownScope = "read" | "write";
let gmailApiCooldownUntil: Record<GmailApiCooldownScope, number> = { read: 0, write: 0 };
// Freshness stays ten minutes; bounded retention preserves the existing explicitly labelled cooldown fallback.
const gmailMessagesCache = new BoundedRetentionCache<{ expiresAt: number; payload: any }>({ maxEntries: 32, maxBytes: 8 * 1024 * 1024 }, value => value.expiresAt + 60 * 60_000);
const gmailMessagesInFlight = new Map<string, Promise<any>>();

  // END PRESERVED OAUTH CONSTANTS
  // BEGIN PRESERVED OAUTH RUNTIME
const GMAIL_API_COOLDOWN_PATH = godsEyeDataPath("gmail-api-cooldown.json");
function readOAuthTokens(): Partial<Record<OAuthProvider, StoredOAuthToken>> {
  return oauthTokenStore.read();
}

function validFutureTimestamp(value: unknown) {
  const timestamp = Number(value || 0);
  return Number.isFinite(timestamp) && timestamp > Date.now() ? timestamp : 0;
}

function readGmailApiCooldowns(): Record<GmailApiCooldownScope, number> {
  try {
    if (!fs.existsSync(GMAIL_API_COOLDOWN_PATH)) return { read: 0, write: 0 };
    const data = JSON.parse(fs.readFileSync(GMAIL_API_COOLDOWN_PATH, "utf8"));
    return {
      read: validFutureTimestamp(data.readRetryUntil ?? data.retryUntil),
      write: validFutureTimestamp(data.writeRetryUntil),
    };
  } catch {
    return { read: 0, write: 0 };
  }
}

function readGmailApiCooldownUntil(scope: GmailApiCooldownScope = "read") {
  return readGmailApiCooldowns()[scope] || 0;
}

function rememberGmailApiCooldown(retryUntil: number, scope: GmailApiCooldownScope = "read") {
  if (!Number.isFinite(retryUntil) || retryUntil <= Date.now()) return;
  gmailApiCooldownUntil[scope] = Math.max(gmailApiCooldownUntil[scope] || 0, retryUntil);
  fs.mkdirSync(path.dirname(GMAIL_API_COOLDOWN_PATH), { recursive: true });
  fs.writeFileSync(
    GMAIL_API_COOLDOWN_PATH,
    `${JSON.stringify({
      readRetryUntil: gmailApiCooldownUntil.read || 0,
      writeRetryUntil: gmailApiCooldownUntil.write || 0,
      retryUntil: gmailApiCooldownUntil.read || 0,
      recordedAt: Date.now(),
    }, null, 2)}\n`,
    { mode: 0o600 }
  );
}

function activeGmailApiCooldownUntil(scope: GmailApiCooldownScope = "read") {
  const persisted = readGmailApiCooldownUntil(scope);
  gmailApiCooldownUntil[scope] = Math.max(gmailApiCooldownUntil[scope] || 0, persisted);
  if (gmailApiCooldownUntil[scope] <= Date.now()) {
    gmailApiCooldownUntil[scope] = 0;
  }
  return gmailApiCooldownUntil[scope] || 0;
}

gmailApiCooldownUntil = readGmailApiCooldowns();

function saveOAuthToken(provider: OAuthProvider, token: StoredOAuthToken) {
  oauthTokenStore.saveNewConnection(provider, token);
  if (provider === 'gmail') gmailMessagesCache.clear();
}

function clearOAuthToken(provider: OAuthProvider) {
  oauthTokenStore.clear(provider);
  if (provider === 'gmail') gmailMessagesCache.clear();
}

function getRequestOrigin(req: express.Request) {
  const proto = req.headers["x-forwarded-proto"]?.toString().split(",")[0] || req.protocol || "http";
  const host = req.get("host") || `${serverHost}:${serverPort}`;
  return `${proto}://${host}`;
}

function getAppBaseUrl(req: express.Request) {
  return getEnv("APP_URL") || getRequestOrigin(req);
}

function getGoogleRedirectUri(req: express.Request) {
  return getEnv("GOOGLE_REDIRECT_URI", "VITE_GOOGLE_REDIRECT_URI") || `${getAppBaseUrl(req).replace(/\/+$/, "")}/auth/google/callback`;
}

function getXRedirectUri(req: express.Request) {
  const configured = getEnv("X_REDIRECT_URI", "VITE_X_REDIRECT_URI");
  if (configured) return configured;

  const baseUrl = getAppBaseUrl(req).replace(/\/+$/, "");
  try {
    const url = new URL(baseUrl);
    if (isDevelopment && url.protocol === "http:" && url.hostname === "localhost") {
      url.hostname = "127.0.0.1";
      return `${url.origin}/auth/x/callback`;
    }
  } catch {
    // Fall through to the raw base URL.
  }

  return `${baseUrl}/auth/x/callback`;
}

function isSafeOAuthTargetOrigin(rawOrigin: string, req: express.Request) {
  try {
    const origin = new URL(rawOrigin);
    const appOrigin = new URL(getAppBaseUrl(req));
    const sameApp = origin.origin === appOrigin.origin;
    const loopback = ["localhost", "127.0.0.1", "::1"].includes(origin.hostname) || origin.hostname.startsWith("127.");
    return ["http:", "https:"].includes(origin.protocol) && (sameApp || (isDevelopment && loopback));
  } catch {
    return false;
  }
}

function getOAuthTargetOrigin(req: express.Request) {
  const requested = typeof req.query.origin === "string"
    ? req.query.origin
    : typeof req.query.targetOrigin === "string"
      ? req.query.targetOrigin
      : "";
  if (requested && isSafeOAuthTargetOrigin(requested, req)) return requested;
  return getAppBaseUrl(req);
}

const googleOAuthFlows = new GoogleOAuthFlowStore();
const xOAuthFlows = new XOAuthFlowStore();

function getXCrcSecret() {
  return getEnv("X_CONSUMER_SECRET", "X_API_SECRET", "TWITTER_CONSUMER_SECRET", "X_CLIENT_SECRET");
}

function buildXCrcChallengeResponse(crcToken: string) {
  const secret = getXCrcSecret();
  if (!secret) {
    throw new Error("X CRC validation needs X_CONSUMER_SECRET, X_API_SECRET, TWITTER_CONSUMER_SECRET, or X_CLIENT_SECRET configured.");
  }
  return {
    response_token: `sha256=${crypto.createHmac("sha256", secret).update(crcToken).digest("base64")}`,
  };
}

function maybeHandleXCrcChallenge(req: express.Request, res: express.Response) {
  const crcToken = typeof req.query.crc_token === "string" ? req.query.crc_token.trim() : "";
  if (!crcToken) return false;
  try {
    res.status(200).type("application/json").json(buildXCrcChallengeResponse(crcToken));
  } catch (error) {
    res.status(503).json({
      error: "x_crc_secret_missing",
      message: error instanceof Error ? error.message : "X CRC validation is not configured.",
    });
  }
  return true;
}

function oauthExpiry(expiresIn: unknown) {
  const seconds = Number(expiresIn);
  return Number.isFinite(seconds) && seconds > 0 ? Date.now() + seconds * 1000 : undefined;
}

function oauthScopeSet(token?: StoredOAuthToken) {
  return new Set(String(token?.scope || "").split(/\s+/).filter(Boolean));
}

function gmailScopeStatus(token?: StoredOAuthToken) {
  const scopes = oauthScopeSet(token);
  const hasScope = (scope: string) => scopes.has(scope);
  const readonly = "https://www.googleapis.com/auth/gmail.readonly";
  const send = "https://www.googleapis.com/auth/gmail.send";
  const modify = "https://www.googleapis.com/auth/gmail.modify";
  const compose = "https://www.googleapis.com/auth/gmail.compose";
  return {
    scopes: Array.from(scopes),
    missingScopes: GMAIL_REQUIRED_SCOPES.filter((scope) => !hasScope(scope)),
    readEnabled: hasScope(readonly) || hasScope(modify) || hasScope("https://mail.google.com/"),
    sendEnabled: hasScope(send) || hasScope("https://mail.google.com/"),
    modifyEnabled: hasScope(modify) || hasScope("https://mail.google.com/"),
    composeEnabled: hasScope(compose) || hasScope("https://mail.google.com/"),
  };
}

function gmailAuthStatus(req: express.Request) {
  const token = readOAuthTokens().gmail;
  const scopeStatus = gmailScopeStatus(token);
  const connected = Boolean(token?.accessToken || token?.refreshToken);
  const rateLimitUntil = activeGmailApiCooldownUntil("read");
  const sendRateLimitUntil = activeGmailApiCooldownUntil("write");
  return {
    connected,
    accountId: token?.accountEmail ? token.accountEmail.trim().toLowerCase() : null,
    expiresAt: token?.expiresAt || null,
    refreshAvailable: Boolean(token?.refreshToken),
    accountEmail: token?.accountEmail || null,
    connectionGeneration: token && Number.isSafeInteger(token.connectedAt) && token.connectedAt > 0
      ? String(token.connectedAt) : null,
    // Restricted Gmail evidence also requires an externally supplied World Memory
    // encryption key; the generated local-dev key is intentionally not sufficient.
    evidenceSaveEnabled: evidenceVaultReadyAtStartup
      && Boolean(getEnv("GODS_EYE_WORLD_MEMORY_KEY") || getEnv("GODS_EYE_MEMORY_KEY")),
    redirectUri: getGoogleRedirectUri(req),
    clientConfigured: Boolean(getEnv("VITE_GOOGLE_CLIENT_ID")),
    secretConfigured: Boolean(getEnv("GOOGLE_CLIENT_SECRET")),
    rateLimitUntil: rateLimitUntil > Date.now() ? rateLimitUntil : null,
    sendRateLimitUntil: sendRateLimitUntil > Date.now() ? sendRateLimitUntil : null,
    ...scopeStatus,
    needsReauth: connected && scopeStatus.missingScopes.length > 0,
  };
}

function gmailScopeErrorMessage(errorMessage: string) {
  if (/insufficient authentication scopes|insufficient permissions|forbidden|gmail\.send|gmail\.compose/i.test(errorMessage)) {
    return "Gmail needs updated send/draft permissions. Click Grant Send & Drafts, approve the new scopes, then retry.";
  }
  return errorMessage;
}

function gmailReadErrorStatus(message: string) {
  if (/rate limit|quota|retry after/i.test(message)) return 429;
  if (/not connected|refresh token|invalid_grant|unauthorized/i.test(message)) return 401;
  if (/insufficient authentication scopes|insufficient permissions|forbidden/i.test(message)) return 403;
  return 500;
}

function parseGmailRetryUntil(message: string, retryAfterHeader?: string | null) {
  const retryAfter = String(retryAfterHeader || "").trim();
  if (/^\d+$/.test(retryAfter)) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds) && seconds > 0) return Date.now() + seconds * 1000;
  }
  if (retryAfter) {
    const date = Date.parse(retryAfter);
    if (Number.isFinite(date) && date > Date.now()) return date;
  }
  const isoMatch = message.match(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/);
  if (isoMatch) {
    const date = Date.parse(isoMatch[0]);
    if (Number.isFinite(date) && date > Date.now()) return date;
  }
  return Date.now() + 5 * 60_000;
}

function isGmailRateLimit(message: string) {
  return /rate limit|quota|user-rate|retry after/i.test(message);
}

function makeGmailApiError(message: string, retryAfterHeader?: string | null, scope: GmailApiCooldownScope = "read") {
  const normalized = gmailScopeErrorMessage(message);
  if (!isGmailRateLimit(normalized)) return new Error(normalized);
  const retryUntil = parseGmailRetryUntil(normalized, retryAfterHeader);
  rememberGmailApiCooldown(retryUntil, scope);
  const retryAfter = activeGmailApiCooldownUntil(scope);
  const error = new Error(`Gmail ${scope} user-rate limit exceeded. Retry after ${new Date(retryAfter).toISOString()}.`) as Error & {
    status?: number;
    retryAfter?: string;
    scope?: GmailApiCooldownScope;
  };
  error.status = 429;
  error.retryAfter = new Date(retryAfter).toISOString();
  error.scope = scope;
  return error;
}

function assertGmailApiReady(scope: GmailApiCooldownScope = "read") {
  const retryUntil = activeGmailApiCooldownUntil(scope);
  if (retryUntil > Date.now()) {
    throw makeGmailApiError(`Gmail ${scope} user-rate limit exceeded. Retry after ${new Date(retryUntil).toISOString()}.`, null, scope);
  }
}

function gmailRouteStatus(message: string, error?: unknown) {
  if (error instanceof ConnectorError) {
    if (error.code === 'capability_disabled' || error.code === 'scope_missing') return 403;
    if (error.code === 'connection_changed') return 409;
    if (error.code === 'not_connected') return 401;
    if (error.code === 'rate_limited') return 429;
  }
  const status = (error as { status?: number } | undefined)?.status;
  if (status) return status;
  if (/updated send\/draft permissions|updated draft permissions|authentication scopes/i.test(message)) return 403;
  return gmailReadErrorStatus(message);
}

async function exchangeGoogleCode(code: string, redirectUri: string, codeVerifier: string) {
  const clientId = getEnv("VITE_GOOGLE_CLIENT_ID");
  const clientSecret = getEnv("GOOGLE_CLIENT_SECRET");
  if (!clientId || !clientSecret) {
    throw new Error("Google OAuth needs VITE_GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET configured.");
  }

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
      code_verifier: codeVerifier,
    }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error_description || data.error || "Google token exchange failed");
  return data;
}

async function refreshGoogleToken(token: StoredOAuthToken) {
  if (!token.refreshToken) throw new Error("No Gmail refresh token stored. Reconnect Gmail with offline access.");
  const clientId = getEnv("VITE_GOOGLE_CLIENT_ID");
  const clientSecret = getEnv("GOOGLE_CLIENT_SECRET");
  if (!clientId || !clientSecret) throw new Error("Google OAuth client secret is missing.");

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: token.refreshToken,
      grant_type: "refresh_token",
    }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error_description || data.error || "Google token refresh failed");
  const nextToken = oauthTokenStore.updateIfCurrent("gmail", token, {
    accessToken: data.access_token,
    expiresAt: oauthExpiry(data.expires_in),
    scope: data.scope || token.scope,
    tokenType: data.token_type || token.tokenType,
  });
  if (!nextToken) throw new Error("Gmail connection changed during token refresh. Retry the request.");
  return nextToken;
}

const oauthRefreshFlights = new OAuthRefreshFlights();

async function getValidGoogleToken() {
  const token = readOAuthTokens().gmail;
  if (!token?.accessToken) throw new Error("Gmail is not connected.");
  if (token.expiresAt && token.expiresAt - Date.now() < 90_000) {
    return oauthRefreshFlights.run("gmail", token, refreshGoogleToken);
  }
  return token;
}

async function resolveGmailAccountEmail(token: StoredOAuthToken) {
  if (token.accountEmail) return token.accountEmail;
  try {
    const profileResponse = await gmailFetch("https://gmail.googleapis.com/gmail/v1/users/me/profile", {
      headers: { Authorization: `Bearer ${token.accessToken}` },
    });
    if (!profileResponse.ok) return "";
    const profile = await profileResponse.json().catch(() => ({}));
    const emailAddress = typeof profile.emailAddress === "string" ? profile.emailAddress.trim() : "";
    if (!emailAddress) return "";
    if (!oauthTokenStore.updateIfCurrent("gmail", token, { accountEmail: emailAddress })) return "";
    return emailAddress;
  } catch {
    return "";
  }
}

async function exchangeXCode(code: string, redirectUri: string, verifier: string) {
  const clientId = getEnv("VITE_X_CLIENT_ID");
  const clientSecret = getEnv("X_CLIENT_SECRET");
  if (!clientId) throw new Error("X OAuth needs VITE_X_CLIENT_ID configured.");

  const headers: Record<string, string> = { "Content-Type": "application/x-www-form-urlencoded" };
  if (clientSecret) {
    headers.Authorization = `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`;
  }

  const body = new URLSearchParams({
    code,
    grant_type: "authorization_code",
    client_id: clientId,
    redirect_uri: redirectUri,
    code_verifier: verifier,
  });

  const response = await fetch("https://api.x.com/2/oauth2/token", { method: "POST", headers, body });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error_description || data.error || "X token exchange failed");
  return data;
}

async function refreshXToken(token: StoredOAuthToken) {
  if (!token.refreshToken) throw new Error("No X refresh token stored. Reconnect X with offline access.");
  const clientId = getEnv("VITE_X_CLIENT_ID");
  const clientSecret = getEnv("X_CLIENT_SECRET");
  if (!clientId) throw new Error("X client ID is missing.");

  const headers: Record<string, string> = { "Content-Type": "application/x-www-form-urlencoded" };
  if (clientSecret) {
    headers.Authorization = `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`;
  }

  const response = await fetch("https://api.x.com/2/oauth2/token", {
    method: "POST",
    headers,
    body: new URLSearchParams({
      refresh_token: token.refreshToken,
      grant_type: "refresh_token",
      client_id: clientId,
    }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error_description || data.error || "X token refresh failed");
  const nextToken = oauthTokenStore.updateIfCurrent("x", token, {
    accessToken: data.access_token,
    refreshToken: data.refresh_token || token.refreshToken,
    expiresAt: oauthExpiry(data.expires_in),
    scope: data.scope || token.scope,
    tokenType: data.token_type || token.tokenType,
  });
  if (!nextToken) throw new Error("X connection changed during token refresh. Retry the request.");
  return nextToken;
}

async function getValidXToken(access: DurableXReadCooldownOwner) {
  access.assertReady();
  const token = readOAuthTokens().x;
  if (!token?.accessToken) throw new ConnectorError('not_connected', 'X is not connected.');
  if (token.expiresAt && token.expiresAt - Date.now() < 90_000) {
    const refreshed = await oauthRefreshFlights.run("x", token, refreshXToken);
    access.assertReady();
    return refreshed;
  }
  return token;
}

async function getXSearchAccessToken(access: DurableXReadCooldownOwner) {
  access.assertEnabled('x.read');
  access.assertReady();
  const bearer = getEnv("X_BEARER_TOKEN");
  if (bearer) {
    return {
      accessToken: bearer,
      connectedAt: Date.now(),
      tokenType: "bearer",
    } satisfies StoredOAuthToken;
  }
  return getValidXToken(access);
}


async function xApiJson(
  token: StoredOAuthToken,
  pathName: string,
  params: URLSearchParams | undefined,
  timeoutMs: number,
  access: DurableXReadCooldownOwner,
  transport: XReadTransport,
) {
  const result = await requestXReadJson(token.accessToken, pathName, params || new URLSearchParams(), access, transport, timeoutMs);
  return { payload: result.payload as any, rateLimit: result.rateLimit };
}

async function ensureXAccountMetadata(
  token: StoredOAuthToken,
  persist: boolean,
  access: DurableXReadCooldownOwner,
  transport: XReadTransport,
) {
  if (token.accountId) return token;
  const params = new URLSearchParams({ "user.fields": "username,name,profile_image_url,verified" });
  const { payload } = await xApiJson(token, "/users/me", params, 8000, access, transport);
  if (!payload.data?.id) throw new Error("Unable to resolve X account");
  const metadata = {
    accountId: payload.data.id,
    username: payload.data.username,
    name: payload.data.name,
  };
  if (!persist) return { ...token, ...metadata };
  const nextToken = oauthTokenStore.updateIfCurrent("x", token, metadata);
  if (!nextToken) throw new Error("X connection changed while resolving account metadata. Retry the request.");
  return nextToken;
}

function xTimelineParams(limit: number, paginationToken?: string) {
  const params = new URLSearchParams({
    max_results: String(Math.max(5, Math.min(limit, 100))),
    "tweet.fields": X_TWEET_FIELDS,
    expansions: X_TWEET_EXPANSIONS,
    "user.fields": X_USER_FIELDS,
    "media.fields": X_MEDIA_FIELDS,
  });
  if (paginationToken) params.set("pagination_token", paginationToken);
  return params;
}

function boundedXQueryInteger(value: unknown, fallback: number, minimum: number, maximum: number, field: string) {
  if (value === undefined) return fallback;
  if (typeof value !== "string" || !/^(0|[1-9]\d*)$/.test(value)) {
    throw new ConnectorError("invalid_input", `Invalid X ${field}.`);
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum) {
    throw new ConnectorError("invalid_input", `X ${field} must be between ${minimum} and ${maximum}.`);
  }
  return parsed;
}

function boundedXQueryCursor(value: unknown) {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.length > 512 || !/^[A-Za-z0-9._~+/=-]+$/.test(value)) {
    throw new ConnectorError("invalid_input", "Invalid X pagination token.");
  }
  return value;
}

function xIncludes(payload: any) {
  const users = new Map<string, any>((payload.includes?.users || []).map((user: any) => [String(user.id), user]));
  const tweets = new Map<string, any>((payload.includes?.tweets || []).map((tweet: any) => [String(tweet.id), tweet]));
  const media = new Map<string, any>((payload.includes?.media || []).map((item: any) => [String(item.media_key), item]));
  return { users, tweets, media };
}


function legacyXMeta(page: Pick<XGatewayPostPage, "pagination">) {
  return {
    ...(page.pagination.resultCount === undefined ? {} : { result_count: page.pagination.resultCount }),
    ...(page.pagination.nextCursor === undefined ? {} : { next_token: page.pagination.nextCursor }),
  };
}

function legacyXRateLimit(rateLimit?: XGatewayPostPage["rateLimit"]) {
  return {
    limit: rateLimit?.limit || null,
    remaining: rateLimit?.remaining || null,
    reset: rateLimit?.reset || null,
  };
}

function xEventFromGatewayPost(post: XGatewayPost, token: StoredOAuthToken, sourceMode: "home" | "mentions") {
  const author = post.author || {};
  const username = author.username || post.authorId || "x";
  const title = sourceMode === "mentions"
    ? `X mention from @${username}: ${headlineFromTweet(post.text || "")}`
    : `X from @${username}: ${headlineFromTweet(post.text || "")}`;
  const url = post.url || (author.username
    ? `https://x.com/${author.username}/status/${post.id}`
    : `https://x.com/i/web/status/${post.id}`);
  const text = compactTweetText(post.text || "");
  const timestamp = post.createdAt ? Date.parse(post.createdAt) || Date.now() : Date.now();
  const expandedUrls = Array.isArray(post.links) ? post.links.slice(0, 8) : [];
  const image = post.media?.find((item) => item.url || item.previewImageUrl)?.url
    || post.media?.find((item) => item.previewImageUrl)?.previewImageUrl;
  const publicMetrics = post.publicMetrics || {};

  return {
    id: `x-${sourceMode}-${post.id}`,
    title,
    summary: text,
    source: author.username ? `@${author.username}` : "X",
    sourceType: "twitter",
    url,
    timestamp,
    metadata: {
      source: sourceMode === "home" ? "x-home-timeline" : "x-mentions",
      category: "social",
      preParsed: true,
      x: {
        mode: sourceMode,
        tweetId: post.id,
        authorId: post.authorId || author.id || null,
        accountId: token.accountId,
        accountUsername: token.username,
        username: author.username || null,
        name: author.name || null,
        profileImageUrl: null,
        verified: Boolean(author.verified),
        publicMetrics: {
          ...(publicMetrics.likeCount === undefined ? {} : { like_count: publicMetrics.likeCount }),
          ...(publicMetrics.replyCount === undefined ? {} : { reply_count: publicMetrics.replyCount }),
          ...(publicMetrics.repostCount === undefined ? {} : { retweet_count: publicMetrics.repostCount }),
          ...(publicMetrics.quoteCount === undefined ? {} : { quote_count: publicMetrics.quoteCount }),
        },
        authorMetrics: {},
        conversationId: post.conversationId,
        lang: post.language,
        urls: expandedUrls,
        references: post.references || [],
      },
      article: {
        title,
        content: text,
        textContent: text,
        excerpt: text.slice(0, 420),
        byline: author.username ? `@${author.username}` : "X",
        siteName: "X / Twitter",
        url,
        image,
        length: text.length,
        extractionMethod: "x-api-v2",
        links: expandedUrls,
      },
    },
  };
}

function compactTweetText(value: unknown, maxLength = 2800) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  return text.length > maxLength ? `${text.slice(0, maxLength)}...[truncated]` : text;
}

function headlineFromTweet(text: string) {
  const cleaned = text
    .replace(/https?:\/\/t\.co\/\S+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  // The post's first whole sentences as its headline; a long single sentence is kept whole up to 600 characters.
  if (!cleaned) return "New X post";
  return cleaned.length <= 280 ? cleaned : sentencesWithin(cleaned, 280) || (cleaned.length <= 600 ? cleaned : "X post");
}

function decodeGmailBody(data: string) {
  try {
    return Buffer.from(data.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
  } catch {
    return "";
  }
}

function extractGmailBodies(payload: any) {
  let htmlBody = "";
  let plainBody = "";
  const visit = (part: any) => {
    if (!part) return;
    if (part.mimeType === "text/plain" && part.body?.data) plainBody += decodeGmailBody(part.body.data);
    if (part.mimeType === "text/html" && part.body?.data) htmlBody += decodeGmailBody(part.body.data);
    if (Array.isArray(part.parts)) part.parts.forEach(visit);
  };
  visit(payload);
  return { htmlBody, plainBody };
}

function truncateGmailContent(value: string, maxLength = GMAIL_MAX_BODY_CHARS) {
  return value.length > maxLength
    ? `${value.substring(0, maxLength)}\n\n[TRUNCATED FOR MEMORY OPTIMIZATION]`
    : value;
}

async function mapGmailDetailsWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
) {
  const results: R[] = new Array(items.length);
  let nextIndex = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await worker(items[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}

function gmailMessageToWireEvent(msgData: any) {
  const headers = msgData.payload?.headers || [];
  const header = (name: string) => headers.find((h: any) => String(h.name).toLowerCase() === name.toLowerCase())?.value || "";
  const subject = header("Subject") || "Gmail message";
  const from = header("From") || "Unknown Sender";
  const date = header("Date");
  const timestamp = date ? Date.parse(date) || Date.now() : Date.now();
  const { htmlBody, plainBody } = extractGmailBodies(msgData.payload);
  const body = msgData.snippet || plainBody || "";
  const finalContent = plainBody || msgData.snippet || "";
  const finalHtmlContent = htmlBody || `<p>${finalContent.replace(/[&<>]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[char] || char))}</p>`;

  return {
    id: `gmail-${msgData.id}`,
    // Whole subject; whole sentences of the body (no ellipsis).
    title: subject,
    summary: body.length <= 500 ? body : sentencesWithin(body, 500) || (body.length <= 1000 ? body : ""),
    source: from.split("<")[0].trim() || from,
    sourceType: "email",
    url: `https://mail.google.com/mail/u/0/#inbox/${msgData.id}`,
    timestamp,
    metadata: {
      preParsed: true,
      gmailMessageId: msgData.id,
      gmailThreadId: msgData.threadId,
      article: {
        title: subject,
        content: truncateGmailContent(finalContent),
        htmlContent: truncateGmailContent(finalHtmlContent).replace(/\n\n\[TRUNCATED FOR MEMORY OPTIMIZATION\]$/, "<br/><br/>[TRUNCATED FOR MEMORY OPTIMIZATION]"),
        excerpt: body.substring(0, 500),
        byline: from.split("<")[0].trim() || from,
        siteName: "Gmail",
        length: finalContent.length,
      },
    },
  };
}

  // END PRESERVED OAUTH RUNTIME
  return { GMAIL_DEFAULT_MESSAGE_LIMIT, GMAIL_DEFAULT_QUERY, GMAIL_DETAIL_CONCURRENCY, GMAIL_MAX_MESSAGE_LIMIT, GMAIL_MESSAGES_CACHE_TTL_MS, GMAIL_OAUTH_SCOPE, GMAIL_PAGE_SIZE, activeGmailApiCooldownUntil, assertGmailApiReady, boundedXQueryCursor, boundedXQueryInteger, clearOAuthToken, compactTweetText, ensureXAccountMetadata, exchangeGoogleCode, exchangeXCode, getAppBaseUrl, getGoogleRedirectUri, getOAuthTargetOrigin, getRequestOrigin, getValidGoogleToken, getValidXToken, getXCrcSecret, getXRedirectUri, getXSearchAccessToken, gmailAuthStatus, gmailMessageToWireEvent, gmailMessagesCache, gmailMessagesInFlight, gmailRouteStatus, gmailScopeErrorMessage, gmailScopeStatus, googleOAuthFlows, headlineFromTweet, isGmailRateLimit, isSafeOAuthTargetOrigin, legacyXMeta, legacyXRateLimit, makeGmailApiError, mapGmailDetailsWithConcurrency, maybeHandleXCrcChallenge, oauthExpiry, readOAuthTokens, rememberGmailApiCooldown, resolveGmailAccountEmail, saveOAuthToken, xApiJson, xEventFromGatewayPost, xIncludes, xOAuthFlows };
}
