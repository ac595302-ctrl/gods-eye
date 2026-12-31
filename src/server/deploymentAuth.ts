import crypto from "node:crypto";
import net from "node:net";
import type { Request } from "express";

export type DeploymentAuthMode = "local" | "token";

export type DeploymentAuthPolicy = {
  mode: DeploymentAuthMode;
  bindHost: string;
  adminToken: string;
  publicOrigin: string | null;
  sessionTtlMs: number;
};

export type DeploymentAuthInput = {
  nodeEnv?: string;
  host?: string;
  authMode?: string;
  adminToken?: string;
  vaultKey?: string;
  publicOrigin?: string;
  sessionTtlMs?: number;
};

export const DEPLOYMENT_SESSION_COOKIE = "gods_eye_admin_session";
const DEFAULT_SESSION_TTL_MS = 12 * 60 * 60_000;
const MAX_SESSION_TTL_MS = 24 * 60 * 60_000;

function isLoopbackIpv4(address: string) {
  const octets = address.split(".");
  return octets.length === 4 && octets.every((octet) => /^\d{1,3}$/.test(octet) && Number(octet) <= 255)
    && Number(octets[0]) === 127;
}

export function isLoopbackBindHost(rawHost: string) {
  const host = rawHost.replace(/^\[|\]$/g, "").trim().toLowerCase();
  if (host === "localhost" || host === "::1") return true;
  return net.isIP(host) === 4 && isLoopbackIpv4(host);
}

function validateAdminToken(token: string) {
  if (Buffer.byteLength(token, "utf8") < 32) {
    throw new Error("GODS_EYE_ADMIN_TOKEN must contain at least 32 UTF-8 bytes in token auth mode.");
  }
  if (/^(?:change[-_ ]?me|password|admin|secret|token|example|test)/i.test(token) || new Set(token).size < 8) {
    throw new Error("GODS_EYE_ADMIN_TOKEN must be a high-entropy deployment secret, not a placeholder.");
  }
}

function validateVaultKey(key: string) {
  if (Buffer.byteLength(key, "utf8") < 32 || /^(?:change[-_ ]?me|password|admin|secret|example|test)/i.test(key)) {
    throw new Error("GODS_EYE_VAULT_KEY must be an explicit high-entropy secret of at least 32 UTF-8 bytes in token auth mode.");
  }
}

function normalizePublicOrigin(rawOrigin: string | undefined) {
  if (!rawOrigin?.trim()) return null;
  const parsed = new URL(rawOrigin.trim());
  if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password || parsed.pathname !== "/" || parsed.search || parsed.hash) {
    throw new Error("GODS_EYE_PUBLIC_ORIGIN/APP_URL must be an HTTP(S) origin without credentials, path, query, or fragment.");
  }
  return parsed.origin;
}

export function resolveDeploymentAuthPolicy(input: DeploymentAuthInput): DeploymentAuthPolicy {
  const bindHost = String(input.host || "127.0.0.1").trim();
  const adminToken = String(input.adminToken || "").trim();
  const requestedMode = String(input.authMode || "").trim().toLowerCase();
  if (requestedMode && requestedMode !== "local" && requestedMode !== "token") {
    throw new Error("GODS_EYE_AUTH_MODE must be either local or token.");
  }

  const loopback = isLoopbackBindHost(bindHost);
  const mode = (requestedMode || (adminToken || !loopback ? "token" : "local")) as DeploymentAuthMode;
  if (mode === "local" && !loopback) {
    throw new Error("Local auth mode may bind only to localhost or a loopback IP address.");
  }
  if (mode === "token") {
    validateAdminToken(adminToken);
    validateVaultKey(String(input.vaultKey || "").trim());
  }

  const publicOrigin = normalizePublicOrigin(input.publicOrigin);
  if (!loopback && (!publicOrigin || !publicOrigin.startsWith("https://"))) {
    throw new Error("Remote token auth requires GODS_EYE_PUBLIC_ORIGIN or APP_URL with an HTTPS origin.");
  }

  const requestedTtl = Number(input.sessionTtlMs || DEFAULT_SESSION_TTL_MS);
  const sessionTtlMs = Math.max(5 * 60_000, Math.min(MAX_SESSION_TTL_MS, Number.isFinite(requestedTtl) ? requestedTtl : DEFAULT_SESSION_TTL_MS));
  return { mode, bindHost, adminToken, publicOrigin, sessionTtlMs };
}

export function timingSafeSecretEqual(provided: string, expected: string) {
  const providedDigest = crypto.createHash("sha256").update(provided).digest();
  const expectedDigest = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(providedDigest, expectedDigest) && provided.length === expected.length;
}

function sessionSignature(adminToken: string, expiresAt: number) {
  return crypto.createHmac("sha256", adminToken).update(`gods-eye-admin-session-v1:${expiresAt}`).digest("base64url");
}

export function createDeploymentSession(adminToken: string, expiresAt: number) {
  return `v1.${expiresAt}.${sessionSignature(adminToken, expiresAt)}`;
}

export function verifyDeploymentSession(value: string, adminToken: string, now = Date.now()) {
  const match = value.match(/^v1\.(\d+)\.([A-Za-z0-9_-]{43})$/);
  if (!match) return false;
  const expiresAt = Number(match[1]);
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= now) return false;
  return timingSafeSecretEqual(match[2], sessionSignature(adminToken, expiresAt));
}

function cookieValue(req: Request, name: string) {
  const raw = req.header("cookie") || "";
  for (const entry of raw.split(";")) {
    const separator = entry.indexOf("=");
    if (separator < 0 || entry.slice(0, separator).trim() !== name) continue;
    try {
      return decodeURIComponent(entry.slice(separator + 1).trim());
    } catch {
      return "";
    }
  }
  return "";
}

function headerToken(req: Request) {
  const bearer = req.header("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
  return req.header("x-gods-eye-admin-token")?.trim() || bearer || "";
}

export function authenticateDeploymentRequest(req: Request, policy: DeploymentAuthPolicy): "header" | "session" | null {
  if (policy.mode === "local") return null;
  const provided = headerToken(req);
  if (provided && timingSafeSecretEqual(provided, policy.adminToken)) return "header";
  const session = cookieValue(req, DEPLOYMENT_SESSION_COOKIE);
  if (session && verifyDeploymentSession(session, policy.adminToken)) return "session";
  return null;
}

export function permitsSessionMutation(req: Request, policy: DeploymentAuthPolicy) {
  const fetchSite = req.header("sec-fetch-site")?.trim().toLowerCase();
  if (fetchSite && fetchSite !== "same-origin") return false;
  const origin = req.header("origin")?.trim();
  if (!origin) return false;
  const expected = policy.publicOrigin || `${req.protocol}://${req.get("host")}`;
  try {
    return new URL(origin).origin === new URL(expected).origin;
  } catch {
    return false;
  }
}
