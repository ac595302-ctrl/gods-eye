import type express from 'express';
import crypto from 'node:crypto';
import { TLSSocket } from 'node:tls';
import { permitsUnauthenticatedLocalAccess } from '../requestAccessPolicy';
import { createDeploymentAccessGuards } from '../deploymentAccessGuards';
import { authenticateDeploymentRequest, permitsSessionMutation, resolveDeploymentAuthPolicy } from '../deploymentAuth';
import { requestPathForLog } from '../../features/external-apps/server/oauth/oauthSecurity';

export function createDeploymentHttpRuntime(deploymentAuthPolicy: ReturnType<typeof resolveDeploymentAuthPolicy>, isDevelopment: boolean) {
  // BEGIN PRESERVED DEPLOYMENT HTTP RUNTIME
function isLoopbackRequest(req: express.Request) {
  return permitsUnauthenticatedLocalAccess({
    remoteAddress: req.socket.remoteAddress,
    host: req.get("host"),
    origin: req.header("origin"),
    secFetchSite: req.header("sec-fetch-site"),
    secure: req.socket instanceof TLSSocket,
  });
}

const { requireLocalMutation, requireSensitiveRead } = createDeploymentAccessGuards(deploymentAuthPolicy);

function createRateLimiter({
  keyPrefix,
  windowMs,
  max,
}: {
  keyPrefix: string;
  windowMs: number;
  max: number;
}) {
  const buckets = new Map<string, { count: number; resetAt: number }>();

  return (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const now = Date.now();
    if (Math.random() < 0.02) {
      for (const [key, bucket] of buckets) {
        if (bucket.resetAt <= now) buckets.delete(key);
      }
    }

    const identity = req.ip || req.socket.remoteAddress || "local";
    const key = `${keyPrefix}:${identity}`;
    const current = buckets.get(key);
    const bucket = current && current.resetAt > now
      ? current
      : { count: 0, resetAt: now + windowMs };

    bucket.count += 1;
    buckets.set(key, bucket);

    res.setHeader("X-RateLimit-Limit", String(max));
    res.setHeader("X-RateLimit-Remaining", String(Math.max(0, max - bucket.count)));
    res.setHeader("X-RateLimit-Reset", String(Math.ceil(bucket.resetAt / 1000)));

    if (bucket.count > max) {
      return res.status(429).json({
        error: "Rate limit exceeded",
        retryAfterMs: Math.max(0, bucket.resetAt - now),
      });
    }

    next();
  };
}

const expensiveApiLimiter = createRateLimiter({ keyPrefix: "expensive-api", windowMs: 60_000, max: 240 });
const newsApiLimiter = createRateLimiter({ keyPrefix: "news-api", windowMs: 60_000, max: 120 });
const readerApiLimiter = createRateLimiter({ keyPrefix: "reader-api", windowMs: 60_000, max: 90 });
const searchApiLimiter = createRateLimiter({ keyPrefix: "search-api", windowMs: 60_000, max: 120 });
const aiApiLimiter = createRateLimiter({ keyPrefix: "ai-api", windowMs: 60_000, max: 80 });
const adminLoginLimiter = createRateLimiter({ keyPrefix: "admin-login", windowMs: 15 * 60_000, max: 12 });

function applyProductionHeaders(req: express.Request, res: express.Response, next: express.NextFunction) {
  const requestId = req.header("x-request-id") || crypto.randomUUID();
  const startedAt = Date.now();
  const cspNonce = crypto.randomBytes(18).toString("base64");

  (req as express.Request & { requestId?: string }).requestId = requestId;
  res.locals.cspNonce = cspNonce;
  res.setHeader("X-Request-Id", requestId);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin-allow-popups");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  res.setHeader("Permissions-Policy", "geolocation=(self), fullscreen=(self), clipboard-read=(self), clipboard-write=(self)");
  res.setHeader("Content-Security-Policy", [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'self'",
    "form-action 'self' https://accounts.google.com https://x.com",
    req.path.startsWith("/auth/")
      ? `script-src 'self' 'nonce-${cspNonce}' https://maps.googleapis.com https://maps.gstatic.com`
      : isDevelopment
        ? "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://maps.googleapis.com https://maps.gstatic.com"
        // Maps 3D compiles WebAssembly. Permit WASM in the trusted SPA without
        // granting JavaScript eval; auth pages and artifact CSPs stay separate.
        : "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://maps.googleapis.com https://maps.gstatic.com",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob: https:",
    "media-src 'self' data: blob: https:",
    "connect-src 'self' https: ws: wss:",
    "frame-src 'self' https:",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
  ].join("; "));

  if (req.path.startsWith("/api/") || req.path.startsWith("/auth/")) {
    res.setHeader("Cache-Control", "no-store");
  }

  res.on("finish", () => {
    if (!req.path.startsWith("/api/") && !req.path.startsWith("/auth/")) return;
    const durationMs = Date.now() - startedAt;
    if (res.statusCode >= 500 || durationMs > 2500) {
      console.warn(JSON.stringify({
        event: "slow_or_failed_request",
        requestId,
        method: req.method,
        path: requestPathForLog(req.originalUrl),
        status: res.statusCode,
        durationMs,
        feature: req.get("X-Gods-Eye-Feature") || null,
      }));
    }
  });

  next();
}

function deploymentLoginPage(invalid = false) {
  return `<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <title>God's Eye access</title>
      </head>
      <body style="background:#060b14;color:#e5faff;font-family:Inter,system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;padding:24px;box-sizing:border-box;">
        <main style="width:min(520px,100%);padding:32px;border:1px solid rgba(34,211,238,.28);border-radius:24px;background:#0b1422;box-shadow:0 24px 80px rgba(0,0,0,.45);">
          <p style="color:#67e8f9;letter-spacing:.2em;text-transform:uppercase;font-size:12px;font-weight:800;margin:0 0 10px;">Protected deployment</p>
          <h1 style="font-size:24px;margin:0 0 10px;">Enter the deployment access token</h1>
          <p style="color:#94a3b8;line-height:1.55;margin:0 0 24px;">The token is exchanged for a short-lived, HTTP-only session cookie. It is not written to browser storage.</p>
          ${invalid ? '<p role="alert" style="color:#fca5a5;margin:0 0 16px;">The access token was not accepted.</p>' : ''}
          <form method="post" action="/auth/admin/session" style="display:grid;gap:14px;">
            <label for="admin-token" style="font-weight:700;">Access token</label>
            <input id="admin-token" name="token" type="password" required autocomplete="current-password" style="background:#050a12;color:#e5faff;border:1px solid #24445a;border-radius:12px;padding:13px 14px;font:inherit;" />
            <button type="submit" style="background:#0e7490;color:white;border:0;border-radius:12px;padding:13px 16px;font:inherit;font-weight:800;cursor:pointer;">Open God's Eye</button>
          </form>
        </main>
      </body>
    </html>`;
}

function requireDeploymentAuthentication(req: express.Request, res: express.Response, next: express.NextFunction) {
  // Express finds a route without regard to case, so the check must read the path the same way.
  const path = req.path.toLowerCase();
  if (deploymentAuthPolicy.mode === "local") return next();
  if (path === "/api/health") return next();

  const protectedRoute = path.startsWith("/api/")
    || path === "/auth/google/start"
    || path === "/auth/x/start";
  if (!protectedRoute) return next();

  const authentication = authenticateDeploymentRequest(req, deploymentAuthPolicy);
  if (!authentication) {
    res.setHeader("WWW-Authenticate", 'Bearer realm="gods-eye"');
    if (!path.startsWith("/api/") && req.accepts("html")) return res.redirect(303, "/auth/admin/login");
    return res.status(401).json({ error: "Deployment authentication required", code: "DEPLOYMENT_AUTH_REQUIRED" });
  }

  if (authentication === "session" && !["GET", "HEAD", "OPTIONS"].includes(req.method)
    && !permitsSessionMutation(req, deploymentAuthPolicy)) {
    return res.status(403).json({ error: "Same-origin session request required", code: "DEPLOYMENT_CSRF_REJECTED" });
  }
  next();
}

  // END PRESERVED DEPLOYMENT HTTP RUNTIME
  return { isLoopbackRequest, requireLocalMutation, requireSensitiveRead, expensiveApiLimiter, newsApiLimiter, readerApiLimiter, searchApiLimiter, aiApiLimiter, adminLoginLimiter, applyProductionHeaders, deploymentLoginPage, requireDeploymentAuthentication };
}
