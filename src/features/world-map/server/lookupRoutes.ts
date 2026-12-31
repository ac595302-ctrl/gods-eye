import type express from 'express';
import type { RequestHandler } from 'express';
import { createHttpRequestLifetime } from '../../../server/httpRequestLifetime';
import type { safeExternalFetch } from '../../../platform/network/server/safeExternalFetch';

type Ports = { expensiveApiLimiter: RequestHandler; requireSensitiveRead: RequestHandler; safeExternalFetch: typeof safeExternalFetch; readLimitedText(response: Response, maxBytes: number, signal?: AbortSignal): Promise<string> };
export function registerPublicMapLookupRoutes(app: express.Express, { expensiveApiLimiter, requireSensitiveRead, safeExternalFetch, readLimitedText }: Ports) {
  // BEGIN PRESERVED PUBLIC MAP LOOKUP ROUTES
  app.get("/api/geo/search", expensiveApiLimiter, requireSensitiveRead, async (req, res) => {
    const lifetime=createHttpRequestLifetime(req,res);
    try {
      const query = String(req.query.q || req.query.query || "").trim();
      if (!query) return res.status(400).json({ error: "Search query is required" });

      const lookupUrl = new URL("https://nominatim.openstreetmap.org/search");
      lookupUrl.searchParams.set("q", query);
      lookupUrl.searchParams.set("format", "jsonv2");
      lookupUrl.searchParams.set("limit", String(Math.min(Math.max(Number(req.query.limit) || 5, 1), 20)));
      lookupUrl.searchParams.set("addressdetails", "1");

      const { response, finalUrl } = await safeExternalFetch(lookupUrl.toString(), {
        headers: {
          Accept: "application/json",
          "User-Agent": "GodsEye/3.0 (+local map geocoding)",
        },
        signal:lifetime.signal,
      }, { timeoutMs: 6500, maxRedirects: 2 });

      if (!response.ok) { void response.body?.cancel().catch(()=>undefined);return res.status(response.status).json({ error: `Geocoding returned HTTP ${response.status}` }); }
      const payload = JSON.parse(await readLimitedText(response, 500_000,lifetime.signal));
      const results = Array.isArray(payload)
        ? payload.map((item: any) => {
          const lat = Number(item?.lat);
          const lng = Number(item?.lon);
          return {
            id: String(item?.osm_id || item?.place_id || `${lat},${lng}`),
            name: String(item?.display_name || item?.name || query),
            label: String(item?.name || item?.display_name || query).split(",")[0],
            lat,
            lng,
            type: item?.type || item?.category || "location",
            class: item?.class || "",
            importance: Number(item?.importance || 0),
            address: item?.address || null,
          };
        }).filter((item: any) => Number.isFinite(item.lat) && Number.isFinite(item.lng))
        : [];

      res.json({ query, results, finalUrl });
    } catch (error: any) {
      if(lifetime.signal.aborted||res.destroyed)return;
      console.error("Geo search error:", error);
      res.status(500).json({ error: error?.message || "Failed to search locations" });
    } finally { lifetime.dispose(); }
  });

  app.get("/api/wiki/summary", expensiveApiLimiter, requireSensitiveRead, async (req, res) => {
    const lifetime=createHttpRequestLifetime(req,res);
    try {
      const title = String(req.query.title || req.query.q || "").trim();
      if (!title) return res.status(400).json({ error: "Title is required" });

      const summaryUrl = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`;
      const { response, finalUrl } = await safeExternalFetch(summaryUrl, {
        headers: {
          Accept: "application/json",
          "User-Agent": "GodsEye/3.0 (+local location summary)",
        },
        signal:lifetime.signal,
      }, { timeoutMs: 6500, maxRedirects: 2 });

      if (!response.ok) { void response.body?.cancel().catch(()=>undefined);return res.status(response.status).json({ error: `Wikipedia returned HTTP ${response.status}` }); }
      const payload = JSON.parse(await readLimitedText(response, 500_000,lifetime.signal));
      res.json({
        title: payload?.title || title,
        extract: payload?.extract || "",
        thumbnail: payload?.thumbnail || null,
        contentUrls: payload?.content_urls || null,
        pageUrl: payload?.content_urls?.desktop?.page || payload?.content_urls?.mobile?.page || finalUrl,
        coordinates: payload?.coordinates || null,
        description: payload?.description || "",
        source: "wikipedia",
      });
    } catch (error: any) {
      if(lifetime.signal.aborted||res.destroyed)return;
      console.error("Wiki summary error:", error);
      res.status(500).json({ error: error?.message || "Failed to fetch wiki summary" });
    } finally { lifetime.dispose(); }
  });

  // END PRESERVED PUBLIC MAP LOOKUP ROUTES
}
