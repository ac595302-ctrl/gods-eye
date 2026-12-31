import type { Express, RequestHandler } from 'express';
import { createHttpRequestLifetime } from '../../../../server/httpRequestLifetime';
import type { IntelRuntimeStore } from '../../../../platform/memory/server/intelRuntimeStore';
import type { WorldMemoryReadService } from '../../../../platform/memory/server/worldMemoryReadService';
import { distanceKm, type LiveMapRequest, type LiveRead } from '../../../../platform/live-sources/server/liveSources';
import { activityKind, type ActivityKind, type MapActivityReceipt } from '../../contracts/worldActivity';
import type { ProxiedFeedCache } from '../proxiedFeedCache';
import { ActivityWithheld, keepActivity, savedActivity } from './memory';
import { fetchActivity } from './providers';
import { regionalActivity, type RegionalActivityReads } from './regional';

type Access = {
  read: RequestHandler;
  mutate: RequestHandler;
  cache: Pick<ProxiedFeedCache, 'read'>;
  store(): IntelRuntimeStore;
  worker(): Pick<WorldMemoryReadService, 'catalog' | 'record'>;
  regional: RegionalActivityReads;
};

// Camera selection stays local. Outside the receiver footprint do not make even a fixed network request.
// A provider error, a withdrawn edition and a valid observation with no nearby positions are distinct.
export function coastalReports(refresh: (signal: AbortSignal) => Promise<MapActivityReceipt>) {
  return async (at: LiveMapRequest, signal: AbortSignal): Promise<LiveRead> => {
    if (distanceKm(at, { lat: 62, lng: 23 }) > at.radiusKm + 900)
      return { rows: [], note: 'Outside Finnish coastal AIS coverage. No position was checked.' };
    const data = await refresh(signal), snap = data.snapshot;
    signal.throwIfAborted();
    if (data.state !== 'current' || snap.kind !== 'baltic')
      throw Error('No recent Fintraffic observation is available.');
    const nearby = snap.data.rows.map(row => ({row, km: distanceKm(at, row)}))
      .filter(({km}) => km <= at.radiusKm).sort((a, b) => a.km - b.km);
    return {
      rows: nearby.slice(0, at.limit).map(({row, km}) => ({
        id: 'ais:' + row.id, title: 'AIS ' + row.id + ' · ' + row.group,
        lat: row.lat, lng: row.lng, date: row.seenAt, url: data.source,
        facts: { kmAway: Math.round(km), ...(row.knots === null ? {} : {speedKnots: row.knots}),
          ...(row.course === null ? {} : {courseDegrees: row.course}), memoryRecord: data.objectId, version: data.versionId },
      })),
      total: nearby.length,
      note: [data.credit, data.terms, snap.data.updated, data.coverage, data.method].join(' · '),
    };
  };
}

export function registerActivityRoutes(app: Express, access: Access) {
  const refresh = async (kind: ActivityKind, signal: AbortSignal, history = true) => {
    const observation = await fetchActivity(kind, access.cache, signal, Date.now());
    signal.throwIfAborted();
    return keepActivity(access.store(), access.worker(), observation, signal, Date.now(), history);
  };
  const local: RequestHandler = (req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    if (/^Bearer gek_v1\./i.test(String(req.headers.authorization || ''))) {
      res.status(403).json({error: 'World activity requires the local operator.'});
      return;
    }
    next();
  };
  const handle: RequestHandler = async (req, res) => {
    const { signal: stop, dispose } = createHttpRequestLifetime(req, res);
    const signal = AbortSignal.any([stop, AbortSignal.timeout(18_000)]);
    try {
      if (req.params.kind === 'coverage' && req.method === 'GET') {
        const coverage = await regionalActivity(access.regional, signal);
        signal.throwIfAborted();
        return void res.json({ coverage });
      }
      const kind = activityKind.safeParse(req.params.kind);
      if (!kind.success) return void res.status(404).json({error: 'Unknown activity source.'});
      const observation = req.method === 'POST' ? await refresh(kind.data, signal)
        : await savedActivity(access.worker(), kind.data, signal);
      signal.throwIfAborted();
      res.json({ observation });
    } catch (error) {
      if (stop.aborted) return;
      if (error instanceof ActivityWithheld) return void res.status(410).json({error: error.message});
      // Do not leak exception strings, payloads, request URLs or DB paths to clients.
      res.status(503).json({ error: signal.aborted ? 'This source took too long to respond.' :
        req.method === 'GET' ? 'Unified Memory could not confirm the latest records.' :
        'A fresh observation could not be verified and saved. Try again later.' });
    } finally { dispose(); }
  };
  app.get('/api/world-map/activity/:kind', access.read, local, handle);
  app.post('/api/world-map/activity/:kind', access.read, local, access.mutate, handle);
  return { ships: coastalReports(signal => refresh('baltic', signal, false)) };
}
