import type express from 'express';
import type { RequestHandler } from 'express';
import { createHttpRequestLifetime } from '../../../server/httpRequestLifetime';
import { cleanOpenSecretsQuery } from './alternative-data/openSecretsService';
import type { createLegacySearchRuntime } from '../../intel-search/server/legacyProviders';

type Ports = { openSecrets: ReturnType<typeof createLegacySearchRuntime>['openSecrets']; expensiveApiLimiter: RequestHandler; requireSensitiveRead: RequestHandler };
export function registerOpenSecretsRoutes(app: express.Express, { openSecrets, expensiveApiLimiter, requireSensitiveRead }: Ports) {
  // BEGIN PRESERVED OPEN SECRETS ROUTES
  app.get("/api/opensecrets/status", requireSensitiveRead, (_req, res) => {
    res.json(openSecrets.status());
  });

  app.get("/api/opensecrets/feed", expensiveApiLimiter, requireSensitiveRead, async (req, res) => {
    const lifetime = createHttpRequestLifetime(req, res);
    try {
      const limit = Math.min(Math.max(Number(req.query.limit) || 18, 1), 48);
      const query = cleanOpenSecretsQuery(req.query.q || req.query.query || "public companies markets federal lobbying campaign finance");
      const result = await openSecrets.feed(query, limit, lifetime.signal);
      res.json({
        ok: true,
        source: "OpenSecrets",
        status: openSecrets.status(),
        cache: result.cache,
        cachedAt: result.cachedAt,
        ...result.value,
      });
    } catch (error: any) {
      if (error?.name === "AbortError") return;
      console.error("OpenSecrets feed error:", error);
      res.status(502).json({ ok: false, error: error?.message || "Failed to fetch OpenSecrets feed", cache: "unavailable", status: openSecrets.status() });
    } finally {
      lifetime.dispose();
    }
  });

  app.get("/api/opensecrets/entity", expensiveApiLimiter, requireSensitiveRead, async (req, res) => {
    const lifetime = createHttpRequestLifetime(req, res);
    try {
      const symbol = String(req.query.symbol || "").trim().toUpperCase().replace(/[^A-Z0-9.\-]/g, "").slice(0, 16);
      const companyName = cleanOpenSecretsQuery(req.query.companyName || req.query.company || "");
      const query = cleanOpenSecretsQuery(req.query.q || req.query.query || companyName || symbol);
      const crpId = String(req.query.crpId || req.query.orgId || "").trim();
      const limit = Math.min(Math.max(Number(req.query.limit) || 8, 1), 24);
      if (!query && !crpId) return res.status(400).json({ error: "Provide query, companyName, symbol, or crpId." });

      const result = await openSecrets.entity({ symbol, companyName, query, crpId, limit }, lifetime.signal);
      res.json({ ...result.value, cache: result.cache, cachedAt: result.cachedAt });
    } catch (error: any) {
      if (error?.name === "AbortError") return;
      console.error("OpenSecrets entity error:", error);
      res.status(502).json({ ok: false, error: error?.message || "Failed to fetch OpenSecrets entity packet", cache: "unavailable", status: openSecrets.status() });
    } finally {
      lifetime.dispose();
    }
  });

  app.get("/api/alt/opensecrets", expensiveApiLimiter, async (req, res) => {
    const params = new URLSearchParams();
    ["symbol", "companyName", "company", "q", "query", "crpId", "orgId", "limit"].forEach((key) => {
      const value = req.query[key];
      if (typeof value === "string") params.set(key, value);
    });
    res.redirect(307, `/api/opensecrets/entity?${params.toString()}`);
  });

  // END PRESERVED OPEN SECRETS ROUTES
}
