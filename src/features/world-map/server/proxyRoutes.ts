import { cityCatalogUrl } from '../runtime/cityModels';
import type express from 'express';
import type { RequestHandler } from 'express';
import { createHttpRequestLifetime, withHttpRequestLifetime } from '../../../server/httpRequestLifetime';
import { createTxdotDistrictCache } from './cameras/txdotDistricts';
import { readBoundedNewsJson } from '../../global-feed/server/ingestion/network/newsResponseBody';
import type { safeExternalFetch as externalFetch } from '../../../platform/network/server/safeExternalFetch';
import { createAircraftCache, lookupAircraft, validCallsign, validHex } from './aircraft/aircraftLookup';
import { installedProxiedFeedCache, withProxiedFeedCache } from './proxiedFeedCache';
import {NWS_STORM_ALERT_URL} from '../runtime/normalizeStormAlerts';
import {NWS_STORM_ALERT_PATH} from '../runtime/stormAlerts';

export interface WorldMapProxyDependencies {
  expensiveApiLimiter: RequestHandler;
  requireSensitiveRead: RequestHandler;
  getEnv(...names: string[]): string;
  safeExternalFetch: typeof externalFetch;
  readLimitedText(response: Response, maxBytes: number, signal?: AbortSignal): Promise<string>;
  parseCsvRecords(csv: string): Record<string, string>[];
  sanitizeProxyPath(rawPath: string): string;
  proxyFixedUpstream(res: express.Response, url: string, label: string,
    options?: { timeoutMs?: number; maxBytes?: number; headers?: Record<string, string>; json?: boolean }): Promise<unknown>;
}
/** Fixed upstreams, guard order, byte/time budgets and exact-route precedence are unchanged. */
export function registerWorldMapProxyRoutes(app: express.Express, deps: WorldMapProxyDependencies) {
  const { expensiveApiLimiter, requireSensitiveRead, getEnv, safeExternalFetch, readLimitedText,
    parseCsvRecords, sanitizeProxyPath } = deps;
  // Feeds with a policy (call limits, revision cadence) are read once per interval through the bounded server cache,
  // however many windows ask; every other address goes to the fixed proxy unchanged (proxiedFeedCache.ts).
  const proxyFixedUpstream = withProxiedFeedCache(deps.proxyFixedUpstream, installedProxiedFeedCache(app));
  app.get('/api/world-map/city-models', expensiveApiLimiter, requireSensitiveRead, async (_req, res) => {
    try {
      await proxyFixedUpstream(res, cityCatalogUrl, 'Geoscope', { timeoutMs: 12_000, maxBytes: 6_000_000, json: true });
    } catch { if (!res.headersSent) res.status(502).json({error:'City directory unavailable.'}); }
  });
  // One fixed, shared current CAP index on explicit weather-alert layer enable.
  app.get(NWS_STORM_ALERT_PATH, expensiveApiLimiter, requireSensitiveRead, async (_req,res) =>
    proxyFixedUpstream(res,NWS_STORM_ALERT_URL,'US National Weather Service',{
      timeoutMs:10_000,maxBytes:5_000_000,json:true,
      headers:{Accept:'application/geo+json','User-Agent':getEnv('WORLD_MAP_USER_AGENT')||'GodsEyeLocal/1.0 (+https://github.com/ac595302-ctrl/gods-eye)'}
    }));
  // BEGIN PRESERVED WORLD MAP PROXY
  // Keep the full proxy contract unchanged. Camera discovery needs code/name,
  // not the 13+ MB district boundary geometry returned by the upstream list.
  const readTxdotDistricts = createTxdotDistrictCache(async signal => {
    const { response } = await safeExternalFetch('https://its.txdot.gov/its/Main/GetDistrictsByStateCode?stateCode=TX', {
      signal, headers: { 'User-Agent': getEnv('WORLD_MAP_USER_AGENT') || 'GodsEyeLocal/1.0 (+https://github.com/ac595302-ctrl/gods-eye)' },
    }, { timeoutMs: 12_000, maxRedirects: 2 });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`TxDOT returned ${response.status}`);
    }
    return readBoundedNewsJson(response, 20_000_000,signal);
  });
  app.get('/api/txdot/districts', expensiveApiLimiter, requireSensitiveRead, async (req, res) => {
    try { res.json(await withHttpRequestLifetime(req,res,signal=>readTxdotDistricts(signal))); }
    catch (error: any) {
      if(req.aborted||res.destroyed)return;
      console.warn('TxDOT district discovery failed:', error?.message || error);
      res.status(error?.name === 'AbortError' || error?.name === 'TimeoutError' ? 504 : 502).json({ error: 'TxDOT district discovery unavailable' });
    }
  });

  // Proxy TxDOT API requests
  app.get("/api/txdot/*", expensiveApiLimiter, requireSensitiveRead, async (req, res) => {
    try {
      const txdotPath = sanitizeProxyPath(req.params[0]);
      const query = new URLSearchParams(req.query as Record<string, string>).toString();
      const url = `https://its.txdot.gov/its/${txdotPath}${query ? '?' + query : ''}`;
      return proxyFixedUpstream(res, url, "TxDOT API", { timeoutMs: 8000, maxBytes: 8_000_000, headers: { 'User-Agent': getEnv('WORLD_MAP_USER_AGENT') || 'GodsEyeLocal/1.0 (+https://github.com/ac595302-ctrl/gods-eye)' } });
    } catch (error) {
      console.error('TxDOT Proxy Error:', error);
      res.status(500).json({ error: 'Failed to fetch from TxDOT API' });
    }
  });

  // OpenSky requires a written license even for an internal operational REST integration.
  // Only a deployment operator can attest to an agreement in server configuration.
  const openSkyOperational = () => getEnv('GODS_EYE_OPENSKY_OPERATIONAL_LICENSE') === '1';
  app.get('/api/aircraft/provider-access', requireSensitiveRead, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ openSkyOperational: openSkyOperational() });
  });

  // Proxy OpenSky API requests, including cached snapshots, only while access is permitted.
  app.get("/api/opensky/*", expensiveApiLimiter, requireSensitiveRead, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!openSkyOperational()) {
      return res.status(403).json({ error: 'OpenSky requires a written agreement for operational use.', code: 'OPENSKY_LICENSE_REQUIRED' });
    }
    try {
      const openskyPath = sanitizeProxyPath(req.params[0]);
      const query = new URLSearchParams(req.query as Record<string, string>).toString();
      const url = `https://opensky-network.org/api/${openskyPath}${query ? '?' + query : ''}`;
      return proxyFixedUpstream(res, url, "OpenSky API", { timeoutMs: 10000, maxBytes: 8_000_000, json: true });
    } catch (error) {
      console.error('OpenSky Proxy Error:', error);
      if (!res.headersSent) {
        res.status(503).json({ error: 'OpenSky data unavailable' });
      } else {
        res.end();
      }
    }
  });

  // Proxy ADSB.lol API requests
  app.get("/api/adsb/*", expensiveApiLimiter, requireSensitiveRead, async (req, res) => {
    try {
      const adsbPath = sanitizeProxyPath(req.params[0]);
      const query = new URLSearchParams(req.query as Record<string, string>).toString();
      const url = `https://api.adsb.lol/v2/${adsbPath}${query ? '?' + query : ''}`;
      return proxyFixedUpstream(res, url, "ADSB API", { timeoutMs: 8000, maxBytes: 5_000_000, headers: { 'User-Agent': getEnv('WORLD_MAP_USER_AGENT') || 'GodsEyeLocal/1.0 (+https://github.com/ac595302-ctrl/gods-eye)' } });
    } catch (error) {
      console.error('ADSB Proxy Error:', error);
      res.status(500).json({ error: 'Failed to fetch from ADSB API' });
    }
  });

  // Proxy USGS Earthquakes API
  app.get("/api/usgs/*", expensiveApiLimiter, requireSensitiveRead, async (req, res) => {
    try {
      const usgsPath = sanitizeProxyPath(req.params[0]);
      const query = new URLSearchParams(req.query as Record<string, string>).toString();
      const url = `https://earthquake.usgs.gov/${usgsPath}${query ? '?' + query : ''}`;
      return proxyFixedUpstream(res, url, "USGS API", { timeoutMs: 8000, maxBytes: 5_000_000 });
    } catch (error) {
      console.error('USGS Proxy Error:', error);
      res.status(500).json({ error: 'Failed to fetch from USGS API' });
    }
  });

  // World Bank country figures for World Map layers. Fixed addresses; only an indicator code varies.
  app.get("/api/world-bank/countries", expensiveApiLimiter, requireSensitiveRead, async (_req, res) =>
    proxyFixedUpstream(res, "https://api.worldbank.org/v2/country?format=json&per_page=400", "World Bank API", { timeoutMs: 15000, maxBytes: 800_000, json: true }));
  app.get("/api/world-bank/indicator/:code", expensiveApiLimiter, requireSensitiveRead, async (req, res) => {
    if (!/^[A-Z]{2}(\.[A-Z0-9]{2,6}){1,4}$/.test(req.params.code)) { res.status(400).json({ error: 'Invalid indicator.' }); return; }
    return proxyFixedUpstream(res, `https://api.worldbank.org/v2/country/all/indicator/${req.params.code}?format=json&mrnev=1&per_page=400`, "World Bank API", { timeoutMs: 15000, maxBytes: 800_000, json: true });
  });

  // One open match's events for the Node Engine. Digits only, so this can't reach anything else there.
  app.get("/api/node-engine/open-match/:id", expensiveApiLimiter, requireSensitiveRead, async (req, res) => {
    if (!/^\d{1,9}$/.test(req.params.id)) { res.status(400).json({ error: 'Invalid match.' }); return; }
    return proxyFixedUpstream(res, `https://raw.githubusercontent.com/statsbomb/open-data/master/data/events/${req.params.id}.json`, "StatsBomb Open Data", { timeoutMs: 15000, maxBytes: 8_000_000 });
  });

  // Proxy NASA EONET API
  app.get("/api/nasa/*", expensiveApiLimiter, requireSensitiveRead, async (req, res) => {
    try {
      const nasaPath = sanitizeProxyPath(req.params[0]);
      const nasaRoot = nasaPath.split("/")[0];
      if (!["events", "categories", "sources", "layers", "magnitudes"].includes(nasaRoot)) {
        return res.status(400).json({ error: "Unsupported NASA API path" });
      }
      const query = new URLSearchParams(req.query as Record<string, string>).toString();
      const url = `https://eonet.gsfc.nasa.gov/api/v3/${nasaPath}${query ? '?' + query : ''}`;
      // EONET answers JSON labelled application/rss+xml (25 Nov 2026): ask for JSON and serve what parses as JSON.
      return proxyFixedUpstream(res, url, "NASA API", { timeoutMs: 8000, maxBytes: 5_000_000, headers: { Accept: "application/json" }, json: true });
    } catch (error) {
      console.error('NASA Proxy Error:', error);
      res.status(500).json({ error: 'Failed to fetch from NASA API' });
    }
  });

  // Proxy TfL API
  app.get("/api/tfl/*", expensiveApiLimiter, requireSensitiveRead, async (req, res) => {
    try {
      const tflPath = sanitizeProxyPath(req.params[0]);
      const query = new URLSearchParams(req.query as Record<string, string>).toString();
      const url = `https://api.tfl.gov.uk/${tflPath}${query ? '?' + query : ''}`;
      return proxyFixedUpstream(res, url, "TfL API", { timeoutMs: 8000, maxBytes: 5_000_000 });
    } catch (error) {
      console.error('TfL Proxy Error:', error);
      res.status(500).json({ error: 'Failed to fetch from TfL API' });
    }
  });

  // Proxy ISS API
  app.get("/api/iss/*", expensiveApiLimiter, requireSensitiveRead, async (req, res) => {
    try {
      const issPath = sanitizeProxyPath(req.params[0]);
      const query = new URLSearchParams(req.query as Record<string, string>).toString();
      const url = `https://api.wheretheiss.at/v1/${issPath}${query ? '?' + query : ''}`;
      return proxyFixedUpstream(res, url, "ISS API", { timeoutMs: 8000, maxBytes: 2_000_000 });
    } catch (error) {
      console.error('ISS Proxy Error:', error);
      res.status(500).json({ error: 'Failed to fetch from ISS API' });
    }
  });

  // Safe packaged NASA FIRMS fire detections endpoint.
  // Keeps the FIRMS MAP_KEY server-side and returns bounded JSON that can feed
  // World Map + Unified Memory without exposing credentials to the browser.
  app.get("/api/firms/fires", expensiveApiLimiter, requireSensitiveRead, async (req, res) => {
    const lifetime=createHttpRequestLifetime(req,res);
    try {
      const mapKey = getEnv("NASA_FIRMS_MAP_KEY", "FIRMS_MAP_KEY");
      if (!mapKey) {
        res.status(503).json({ error: "NASA FIRMS MAP_KEY is not configured." });
        return;
      }

      const source = String(req.query.source || "VIIRS_SNPP_NRT").trim();
      const allowedSources = new Set(["VIIRS_SNPP_NRT", "VIIRS_NOAA20_NRT", "VIIRS_NOAA21_NRT", "MODIS_NRT"]);
      if (!allowedSources.has(source)) {
        res.status(400).json({ error: "Unsupported FIRMS source." });
        return;
      }

      const area = String(req.query.area || "-180,-90,180,90").trim();
      const bbox = area.split(",").map((part) => Number(part.trim()));
      if (
        bbox.length !== 4 ||
        bbox.some((value) => !Number.isFinite(value)) ||
        bbox[0] < -180 || bbox[2] > 180 || bbox[1] < -90 || bbox[3] > 90 ||
        bbox[0] >= bbox[2] || bbox[1] >= bbox[3]
      ) {
        res.status(400).json({ error: "FIRMS area must be a valid west,south,east,north bounding box." });
        return;
      }

      const dayRange = Math.min(10, Math.max(1, Number(req.query.dayRange || 1) || 1));
      const limit = Math.min(1000, Math.max(1, Number(req.query.limit || 250) || 250));
      const date = typeof req.query.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
        ? req.query.date
        : "";
      const areaPath = bbox.join(",");
      const datePath = date ? `/${date}` : "";
      const url = `https://firms.modaps.eosdis.nasa.gov/api/area/csv/${encodeURIComponent(mapKey)}/${source}/${areaPath}/${dayRange}${datePath}`;
      const { response: upstream } = await safeExternalFetch(url, {
        headers: {
          "User-Agent": "GodsEye/preview FIRMS world-map ingest",
          Accept: "text/csv,*/*;q=0.8",
        },signal:lifetime.signal,
      }, { timeoutMs: 8000, maxRedirects: 2 });
      const text = await readLimitedText(upstream,5_000_000,lifetime.signal);
      if (!upstream.ok) {
        res.status(upstream.status).json({ error: "FIRMS API request failed", status: upstream.status, detail: text.slice(0, 500) });
        return;
      }

      const fires = parseCsvRecords(text)
        .map((record, index) => ({
          id: `firms-${source}-${record.acq_date || "unknown"}-${record.acq_time || "time"}-${record.latitude}-${record.longitude}-${index}`,
          latitude: Number(record.latitude),
          longitude: Number(record.longitude),
          brightness: Number(record.bright_ti4 || record.brightness || record.bright_ti5 || 0) || 0,
          confidence: record.confidence || "unknown",
          frp: Number(record.frp || 0) || 0,
          scan: Number(record.scan || 0) || 0,
          track: Number(record.track || 0) || 0,
          acqDate: record.acq_date || "",
          acqTime: record.acq_time || "",
          satellite: record.satellite || "",
          instrument: record.instrument || source,
          daynight: record.daynight || "",
          source,
        }))
        .filter((fire) => Number.isFinite(fire.latitude) && Number.isFinite(fire.longitude))
        .slice(0, limit);

      res.json({
        fires,
        source,
        area: areaPath,
        dayRange,
        date: date || null,
        fetchedAt: new Date().toISOString(),
      });
    } catch (error) {
      if(lifetime.signal.aborted||res.destroyed)return;
      console.error('FIRMS packaged endpoint error:', error);
      res.status(500).json({ error: 'Failed to fetch from FIRMS API' });
    } finally { lifetime.dispose(); }
  });

  // Proxy NASA FIRMS API
  app.get("/api/firms/*", expensiveApiLimiter, requireSensitiveRead, async (req, res) => {
    try {
      const firmsPath = sanitizeProxyPath(req.params[0]);
      const query = new URLSearchParams(req.query as Record<string, string>).toString();
      const url = `https://firms.modaps.eosdis.nasa.gov/api/${firmsPath}${query ? '?' + query : ''}`;
      return proxyFixedUpstream(res, url, "FIRMS API", { timeoutMs: 8000, maxBytes: 5_000_000 });
    } catch (error) {
      console.error('FIRMS Proxy Error:', error);
      res.status(500).json({ error: 'Failed to fetch from FIRMS API' });
    }
  });

  // END PRESERVED WORLD MAP PROXY

  // The flight card's lookup: registry record, filed route and a credited photo for one aircraft (owner, 23 Nov 2026).
  const aircraftCache = createAircraftCache();
  const aircraftJson = async (url: string, signal: AbortSignal) => {
    const { response } = await safeExternalFetch(url, { signal, headers: { Accept: 'application/json',
      'User-Agent': getEnv('WORLD_MAP_USER_AGENT') || 'GodsEyeLocal/1.0 (+https://github.com/ac595302-ctrl/gods-eye)' } }, { timeoutMs: 6000, maxRedirects: 2 });
    const body = await readLimitedText(response, 300_000, signal);
    if (!response.ok) throw Object.assign(Error('Aircraft source returned ' + response.status), { statusCode: 502, upstreamStatus: response.status });
    return JSON.parse(body);
  };
  app.get('/api/aircraft/:hex', expensiveApiLimiter, requireSensitiveRead, async (req, res) => {
    const hex = String(req.params.hex || '').toLowerCase(), callsign = String(req.query.callsign || '').trim().toUpperCase();
    if (!validHex(hex) || (callsign && !validCallsign(callsign))) return void res.status(400).json({ error: 'Invalid aircraft address or callsign.' });
    const key = hex + ':' + callsign, cached = aircraftCache.get(key);
    if (cached) return void res.json(cached);
    const lifetime = createHttpRequestLifetime(req, res);
    try {
      const value = await lookupAircraft(hex, callsign, aircraftJson, lifetime.signal);
      if (!value.unanswered && (value.aircraft || value.route || value.photo)) aircraftCache.set(key, value);
      if (!lifetime.signal.aborted) res.json(value);
    } catch {
      if (!res.headersSent) res.status(503).json({ error: 'Aircraft records unavailable' });
    } finally { lifetime.dispose(); }
  });
}
