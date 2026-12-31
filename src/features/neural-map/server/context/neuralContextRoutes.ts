import type { Express, Request, RequestHandler, Response } from 'express';
import type { NeuralContextAuthorization, NeuralContextRequest } from '../../../../types/neuralContext';
import { getAlcoMarketStore } from '../../../stock-desk/server/market/store';
import { NeuralContextService } from './neuralContextService';

type NeuralContextRouteDeps = {
  requireSensitiveRead: RequestHandler;
  requireLocalMutation?: RequestHandler;
  service?: NeuralContextService;
  resolveAuthorization: (req: Request) => NeuralContextAuthorization | null | Promise<NeuralContextAuthorization | null>;
};

function asyncRoute(handler: (req: Request, res: Response) => Promise<unknown> | unknown): RequestHandler {
  return (req, res, next) => Promise.resolve(handler(req, res)).catch(next);
}

function routeError(error: unknown, res: Response) {
  const rawStatus = Number((error as { statusCode?: unknown })?.statusCode);
  const statusCode = Number.isFinite(rawStatus) && rawStatus >= 400 && rawStatus < 600 ? rawStatus : 500;
  res.status(statusCode).json({ error: error instanceof Error ? error.message : 'Neural Context request failed.' });
}

function requestBody(req: Request): NeuralContextRequest {
  return (req.body?.request || req.body || {}) as NeuralContextRequest;
}

export function registerNeuralContextRoutes(app: Express, deps: NeuralContextRouteDeps) {
  const service = deps.service || new NeuralContextService(getAlcoMarketStore());
  const read = deps.requireSensitiveRead;

  app.post('/api/neural-context/scope', read, asyncRoute(async (req, res) => {
    try {
      const authorization = await deps.resolveAuthorization(req);
      if (!authorization) return res.status(403).json({ error: 'Server-approved Neural Context authorization is required.' });
      const requested = req.body?.request || {};
      const requestedView = 'knowledge' as const;
      if (!authorization.allowedViews.includes(requestedView)) return res.status(403).json({ error: `View "${requestedView}" is not authorized.` });
      const requestedFeatures = Array.isArray(requested.featureIds) ? requested.featureIds.map(String) : [];
      const allowedFeatures = new Set(authorization.allowedFeatureIds);
      const featureIds = [...new Set(requestedFeatures.filter((featureId: string) => allowedFeatures.has(featureId)))];
      if (!featureIds.length) return res.status(403).json({ error: 'No requested feature scopes are authorized.' });
      const allowedInstruments = new Set(authorization.allowedInstrumentIds);
      const instrumentIds = [...new Set((Array.isArray(requested.instrumentIds) ? requested.instrumentIds.map(String) : [])
        .filter((instrumentId: string) => authorization.allowAllInstruments || allowedInstruments.has(instrumentId)))]
        .slice(0, 100);
      const bounded = (value: unknown, fallback: number, maximum: number, minimum: number) => {
        const parsed = Math.floor(Number(value));
        return Number.isFinite(parsed) ? Math.min(maximum, Math.max(minimum, parsed)) : fallback;
      };
      return res.json({
        scope: {
          workspaceId: authorization.workspaceId,
          view: requestedView,
          featureIds,
          instrumentIds,
          nodeIds: (Array.isArray(requested.nodeIds) ? [...new Set(requested.nodeIds.map(String))] : []).slice(0, authorization.maxNodes),
          edgeIds: (Array.isArray(requested.edgeIds) ? [...new Set(requested.edgeIds.map(String))] : []).slice(0, authorization.maxEdges),
          packetIds: (Array.isArray(requested.packetIds) ? [...new Set(requested.packetIds.map(String))] : []).slice(0, 100),
          tokenBudget: bounded(requested.tokenBudget, Math.min(8_000, authorization.maxTokenBudget), authorization.maxTokenBudget, 256),
          maxNodes: bounded(requested.maxNodes, Math.min(80, authorization.maxNodes), authorization.maxNodes, 1),
          maxEdges: bounded(requested.maxEdges, Math.min(160, authorization.maxEdges), authorization.maxEdges, 0),
          includeEvidence: requested.includeEvidence !== false,
          includeRawSamples: Boolean(requested.includeRawSamples && authorization.includeRawSamples),
          ...(requested.timeWindow && typeof requested.timeWindow === 'object' ? { timeWindow: requested.timeWindow } : {}),
        },
      });
    } catch (error) { return routeError(error, res); }
  }));

  app.post('/api/neural-context/query', read, asyncRoute(async (req, res) => {
    try { res.json({ packet: service.query(requestBody(req), await deps.resolveAuthorization(req)) }); }
    catch (error) { routeError(error, res); }
  }));

  app.post('/api/neural-context/feature-data-packet', read, asyncRoute(async (req, res) => {
    try { res.json({ packet: service.getFeatureDataPacket(requestBody(req), await deps.resolveAuthorization(req)) }); }
    catch (error) { routeError(error, res); }
  }));

  app.post('/api/neural-context/alco-market', read, asyncRoute(async (req, res) => {
    try { res.json({ packet: service.getAlcoMarketContext(requestBody(req), await deps.resolveAuthorization(req)) }); }
    catch (error) { routeError(error, res); }
  }));

  app.post('/api/neural-context/expand', read, asyncRoute(async (req, res) => {
    try { res.json({ packet: service.expand(requestBody(req), await deps.resolveAuthorization(req)) }); }
    catch (error) { routeError(error, res); }
  }));

  app.post('/api/neural-context/compare', read, asyncRoute(async (req, res) => {
    try {
      res.json({ comparison: service.compare({
        workspaceId: String(req.body?.workspaceId || ''),
        leftPacketId: String(req.body?.leftPacketId || ''),
        rightPacketId: String(req.body?.rightPacketId || ''),
      }, await deps.resolveAuthorization(req)) });
    } catch (error) { routeError(error, res); }
  }));

  app.get('/api/neural-context/packets/:packetId', read, asyncRoute(async (req, res) => {
    try {
      const authorization = await deps.resolveAuthorization(req);
      if (!authorization) return res.status(403).json({ error: 'Server-approved Neural Context authorization is required.' });
      const packet = service.marketStore.getNeuralContextPacket(String(req.params.packetId || ''));
      if (packet.workspaceId !== authorization.workspaceId) return res.status(403).json({ error: 'Context packet is outside the authorized workspace.' });
      return res.json({ packet });
    } catch (error) { return routeError(error, res); }
  }));

  app.get('/api/neural-context/audit', read, asyncRoute(async (req, res) => {
    try {
      const authorization = await deps.resolveAuthorization(req);
      if (!authorization) return res.status(403).json({ error: 'Server-approved Neural Context authorization is required.' });
      return res.json({ events: service.marketStore.listNeuralContextAudit({
        workspaceId: authorization.workspaceId,
        limit: Number(req.query.limit || 100),
      }) });
    } catch (error) { return routeError(error, res); }
  }));
}
