import type express from 'express';
import { readBoundedResponseBody } from '../../../platform/network/server/boundedResponseBody';
import type { safeExternalFetch } from '../../../platform/network/server/safeExternalFetch';
import { GPS_URL, GPS_PATH, GPS_REFRESH_MS, type GpsDay, type GpsCell } from '../contracts/gpsInterference';

function invalid(): never { throw Error('Invalid GPS accuracy dataset.'); }

/** Keep provider classifications, which also depend on sample size. Fail closed
 * on changes to the polygon or masking schema instead of implying coverage. */
export function parseGpsDay(data: any, fetchedAt: number): GpsDay {
  const { date, updated, masked_regions, features } = data || {};
  const start = Date.parse(date + 'T00:00:00Z');
  if (data?.type !== 'FeatureCollection' || !Number.isFinite(start) || new Date(start).toISOString().slice(0,10) !== date ||
      typeof updated !== 'string' || !updated.endsWith('Z') || !(Date.parse(updated) >= start && Date.parse(updated) <= fetchedAt) ||
      !Array.isArray(masked_regions) || masked_regions.length > 256 || !masked_regions.every(code => typeof code === 'string' && /^[A-Z]{2}$/.test(code)) ||
      !Array.isArray(features) || !features.length || features.length > 60_000) invalid();
  const cells: GpsCell[] = [], seen = new Set<string>();
  let green = 0;
  for (const feature of features) {
    const p = feature?.properties, geometry = feature?.geometry;
    if (!p || p.date !== date || p.source !== 'GPSInterference.com') invalid();
    if (p.colour === 'green') { green++; continue; }
    const {cell, colour, good, bad, percent} = p;
    if (!['yellow','red','purple'].includes(colour) || typeof cell !== 'string' || !/^-?\d{1,6}_-?\d{1,6}$/.test(cell) ||
        seen.has(cell) || !Number.isSafeInteger(good) || good < 0 || !Number.isSafeInteger(bad) || bad < 0 ||
        !Number.isFinite(percent) || percent < 0 || percent > 100 || geometry?.type !== 'Polygon' ||
        !Array.isArray(geometry.coordinates) || geometry.coordinates.length !== 1) invalid();
    const points = geometry.coordinates[0];
    if (!Array.isArray(points) || points.length < 4 || points.length > 16 ||
        !points.every(pt => Array.isArray(pt) && pt.length === 2 && Number.isFinite(pt[0]) && Math.abs(pt[0]) <= 180 &&
          Number.isFinite(pt[1]) && Math.abs(pt[1]) <= 90) ||
        points[0][0] !== points.at(-1)[0] || points[0][1] !== points.at(-1)[1]) invalid();
    seen.add(cell);
    cells.push({cell, date, colour, good, bad, percent, ring: points.slice(0,-1).flat()});
  }
  return {date, updated, fetchedAt, masked_regions, cells, green};
}

// One fixed global feed. No coordinates leave the app. One bounded read for
// concurrent viewers, with no prefetch, background work or retry timer.
export function gpsReader(fetchSafe: typeof safeExternalFetch, now = Date.now) {
  let retained: GpsDay | undefined, pending: Promise<GpsDay> | undefined, retryAt = 0;
  async function read() {
    const signal = AbortSignal.timeout(20_000);
    const {response} = await fetchSafe(GPS_URL, {headers: {Accept:'application/geo+json, application/json', 'User-Agent':'GodsEye/1.0 (daily GPS accuracy map)'}, signal},
      {maxRedirects: 0, retries: 0, timeoutMs: 14_000, signal});
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      const after = response.headers.get('Retry-After');
      if (after) {
        const until = /^\d+$/.test(after) ? now()+Number(after)*1000 : Date.parse(after);
        if (Number.isFinite(until)) retryAt = Math.max(retryAt, until);
      }
      throw Error('GPS accuracy source unavailable.');
    }
    const bytes = await readBoundedResponseBody(response, 14_000_000, {signal, timeoutMs: 16_000});
    const day = parseGpsDay(JSON.parse(new TextDecoder().decode(bytes)), now());
    if (retained && (day.date < retained.date || Date.parse(day.updated) < Date.parse(retained.updated))) invalid();
    retained = day;
    return day;
  }
  return async () => {
    if (retained && now() < retained.fetchedAt + GPS_REFRESH_MS) return retained;
    if (pending) return pending;
    if (now() < retryAt) throw Error('GPS accuracy refresh deferred.');
    pending = read().catch(error => { retryAt = Math.max(retryAt, now()+15*60_000); throw error; })
      .finally(() => { pending = undefined; });
    return pending;
  };
}

export function registerGpsInterference(app: express.Express, limit: express.RequestHandler, guard: express.RequestHandler, fetchSafe: typeof safeExternalFetch) {
  const read = gpsReader(fetchSafe);
  app.get(GPS_PATH, limit, guard, async (_req, res) => {
    res.set('Cache-Control','no-store');
    try { const day = await read(); if (!res.destroyed) res.json(day); }
    catch { if (!res.destroyed) res.status(503).json({error:'Daily GPS accuracy data unavailable.'}); }
  });
}
