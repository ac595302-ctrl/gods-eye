import { createHash, timingSafeEqual } from "node:crypto";
import type { RequestHandler } from "express";

/** The only two requests an outside AI app may make without the window's session (20 Dec 2026): use one granted
 * operation, and read the state of its own approval. Until then Agent access could not work in the installed app: the
 * bridge had a valid key and this guard refused it. The key itself is checked by the connector gateway
 * (agentRequestAuth.ts), which also refuses anything that comes from a web page. Here only the form is checked, so every
 * other route stays closed to a key. */
const AGENT_KEY = /^Bearer gek_v1\.[0-9a-f]{32}\.[A-Za-z0-9_-]{43}$/;
const AGENT_REQUESTS: ReadonlyArray<[method: string, path: RegExp]> = [["POST", /^\/connectors\/invoke$/], ["GET", /^\/connectors\/approvals\/approval_[0-9a-f-]{36}\/status$/]];
export const isAgentRequest = (req: { method: string; path: string; headers: Record<string, string | string[] | undefined> }) =>
  req.headers.origin === undefined && req.headers["sec-fetch-site"] === undefined
  && AGENT_KEY.test(String(req.headers.authorization || "")) && AGENT_REQUESTS.some(([method, path]) => req.method === method && path.test(req.path));

/** Optional desktop-private API capability. Never replaces account/action guards. */
export function desktopRequestGuard(token?: string): RequestHandler {
  if (!token) return (_req, _res, next) => next();
  const expected = createHash("sha256").update(token).digest();
  return (req, res, next) => {
    const actual = req.header("x-gods-eye-desktop");
    if (
      actual &&
      timingSafeEqual(expected, createHash("sha256").update(actual).digest())
    )
      return next();
    if (isAgentRequest(req)) return next();
    res.status(401).json({ error: "Desktop API session required." });
  };
}
