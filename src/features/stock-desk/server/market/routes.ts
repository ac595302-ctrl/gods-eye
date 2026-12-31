import {retainMarketWorkspace,retainMarketReadEvidence,readCanonicalMarketPacket} from './workspaceMemory';
import type { Express, Request, RequestHandler, Response } from 'express';
import type { AlcoMarketAggregateResult, AlcoMemoryOutboxRecord, AlcoSensitivity, AlcoSourceQuality } from '../../../../types/alcoMarket';
import { AlcoMarketStore, getAlcoMarketStore } from './store';
import { withHttpRequestLifetime } from '../../../../server/httpRequestLifetime';
import { getAlcoQuote, getAlcoQuotes } from '../quotes/service';

type AlcoMarketRouteDeps = {
  requireLocalMutation: RequestHandler;
  requireSensitiveRead: RequestHandler;
  store?: AlcoMarketStore;
  memory?: import('../../../../platform/memory/server/intelRuntimeStore').IntelRuntimeStore;
};

function asyncRoute(handler: (req: Request, res: Response) => Promise<unknown> | unknown): RequestHandler {
  return (req, res, next) => Promise.resolve(handler(req, res)).catch(next);
}
function routeError(error: unknown, res: Response) {
  if (res.destroyed || res.headersSent) return;
  const rawStatus = Number((error as { statusCode?: unknown })?.statusCode);
  const statusCode = Number.isFinite(rawStatus) && rawStatus >= 400 && rawStatus < 600 ? rawStatus : 500;
  res.status(statusCode).json({ error: error instanceof Error ? error.message : 'ALCO market request failed.' });
}

function parseLimit(value: unknown, fallback = 100) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.floor(parsed) : fallback;
}

function parseSensitivity(value: unknown): AlcoSensitivity {
  return ['public', 'internal', 'confidential', 'restricted'].includes(String(value)) ? value as AlcoSensitivity : 'restricted';
}

export function registerAlcoMarketRoutes(app: Express, deps: AlcoMarketRouteDeps) {
  const store = deps.store || getAlcoMarketStore();
  const read = deps.requireSensitiveRead;
  const mutate = deps.requireLocalMutation;

  // Canonical quote entry points. Provider credentials remain server-side and every
  // payload carries enough provenance for clients to render Live/Delayed/Stale truthfully.
  // These remain readable anywhere the legacy /api/quote route was readable; the
  // durable market-blackboard endpoints below retain their stricter read policy.
  app.get('/api/alco/market/quote', asyncRoute(async (req, res) => {
    try { res.json(await withHttpRequestLifetime(req, res, signal => getAlcoQuote(req.query.symbol, signal))); }
    catch (error) { routeError(error, res); }
  }));

  app.get('/api/alco/market/quotes', asyncRoute(async (req, res) => {
    try { res.json(await withHttpRequestLifetime(req, res, signal => getAlcoQuotes(req.query.symbols, signal))); }
    catch (error) { routeError(error, res); }
  }));

  app.post('/api/alco/market/retain-read',mutate,(req,res)=>{try{res.json(retainMarketReadEvidence(req.body,store,deps.memory));}catch(error){routeError(error,res);}});
  app.post('/api/alco/market/workspace-memory', mutate, (req,res)=>{try{res.json(retainMarketWorkspace(req.body,deps.memory,{requestToken:req.get('X-Stock-Capture')}));}catch(error){routeError(error,res);}});
  // Reviewed listing identity: an operator decision, recorded and reversible. No provider or model call.
  app.post('/api/alco/market/instruments/:id/listing-review', mutate, (req,res)=>{try{res.status(201).json(store.reviewInstrumentListing({instrumentId:String(req.params.id),mic:String(req.body?.mic||''),currency:typeof req.body?.currency==='string'?req.body.currency:undefined,decision:req.body?.decision==='reject'?'reject':'resolve',reason:String(req.body?.reason||''),actor:'operator'}));}catch(error){routeError(error,res);}});
  app.get('/api/alco/market/instruments/:id/listing', read, (req,res)=>{try{res.json({...store.resolveInstrument(String(req.params.id)),reviews:store.listInstrumentListingReviews(String(req.params.id))});}catch(error){routeError(error,res);}});
  app.post('/api/alco/market/listing-reviews/:id/reverse', mutate, (req,res)=>{try{res.json(store.reverseInstrumentListingReview(String(req.params.id),String(req.body?.reason||'')));}catch(error){routeError(error,res);}});

  app.get('/api/alco/market/status', read, (_req, res) => {
    const { databasePath: _databasePath, ...status } = store.getStatus();
    res.json({ ...status, mode: 'embedded-durable' });
  });

  app.get('/api/alco/market/instruments', read, (req, res) => {
    try {
      res.json(store.searchInstruments({
        query: typeof req.query.query === 'string' ? req.query.query : undefined,
        mic: typeof req.query.mic === 'string' ? req.query.mic : undefined,
        assetClass: typeof req.query.assetClass === 'string' ? req.query.assetClass : undefined,
        limit: parseLimit(req.query.limit, 50),
        offset: parseLimit(req.query.offset, 0),
      }));
    } catch (error) { routeError(error, res); }
  });

  app.post('/api/alco/market/instruments', mutate, (req, res) => {
    try { res.status(201).json({ instrument: store.upsertInstrument(req.body || {}) }); }
    catch (error) { routeError(error, res); }
  });

  app.get('/api/alco/market/instruments/:instrumentId', read, (req, res) => {
    try { res.json({ instrument: store.getInstrument(String(req.params.instrumentId || '')) }); }
    catch (error) { routeError(error, res); }
  });

  app.get('/api/alco/market/instruments/:instrumentId/state', read, (req, res) => {
    try { res.json({ state: store.getInstrumentState(String(req.params.instrumentId || ''), parseSensitivity(req.query.maxSensitivity)) }); }
    catch (error) { routeError(error, res); }
  });

  app.post('/api/alco/market/instruments/:instrumentId/aliases', mutate, (req, res) => {
    try { res.status(201).json({ alias: store.addInstrumentAlias(String(req.params.instrumentId || ''), req.body || {}) }); }
    catch (error) { routeError(error, res); }
  });

  app.post('/api/alco/market/provider-mappings', mutate, (req, res) => {
    try { res.status(201).json({ mapping: store.upsertProviderMapping(req.body || {}) }); }
    catch (error) { routeError(error, res); }
  });

  app.get('/api/alco/market/provider-mappings/resolve', read, (req, res) => {
    try {
      const mapping = store.resolveProviderInstrument(String(req.query.provider || ''), String(req.query.providerSymbol || ''), String(req.query.providerExchange || ''));
      if (!mapping) return res.status(404).json({ error: 'Provider instrument mapping not found.' });
      return res.json({ mapping });
    } catch (error) { return routeError(error, res); }
  });

  app.post('/api/alco/market/observations', mutate, (req, res) => {
    try {
      const result = store.appendObservation(req.body || {});
      res.status(result.created ? 201 : 200).json(result);
    } catch (error) { routeError(error, res); }
  });

  app.post('/api/alco/market/observations/batch', mutate, (req, res) => {
    try {
      const results = store.appendObservations(Array.isArray(req.body) ? req.body : req.body?.observations);
      const created = results.filter((result) => result.created).length;
      res.status(created > 0 ? 201 : 200).json({ results, created });
    } catch (error) { routeError(error, res); }
  });

  app.get('/api/alco/market/instruments/:instrumentId/observations', read, (req, res) => {
    try {
      res.json(store.listObservations({
        instrumentId: String(req.params.instrumentId || ''),
        kind: typeof req.query.kind === 'string' ? req.query.kind : undefined,
        provider: typeof req.query.provider === 'string' ? req.query.provider : undefined,
        sourceQuality: typeof req.query.sourceQuality === 'string' ? req.query.sourceQuality as AlcoSourceQuality : undefined,
        from: typeof req.query.from === 'string' ? req.query.from : undefined,
        to: typeof req.query.to === 'string' ? req.query.to : undefined,
        cursor: typeof req.query.cursor === 'string' ? req.query.cursor : undefined,
        limit: parseLimit(req.query.limit),
        maxSensitivity: parseSensitivity(req.query.maxSensitivity),
      }));
    } catch (error) { routeError(error, res); }
  });

  app.post('/api/alco/market/packets', mutate, (req, res) => {
    try {
      const result = store.createPacket(req.body || {});
      res.status(result.created ? 201 : 200).json(result);
    } catch (error) { routeError(error, res); }
  });

  app.get('/api/alco/market/packets/:packetId', read, (req, res) => {
    try { res.json({ packet: readCanonicalMarketPacket(String(req.params.packetId || ''),store,deps.memory) }); }
    catch (error) { routeError(error, res); }
  });

  app.get('/api/alco/market/source-health', read, (req, res) => {
    try {
      res.json(store.listSourceHealth({
        provider: typeof req.query.provider === 'string' ? req.query.provider : undefined,
        instrumentId: typeof req.query.instrumentId === 'string' ? req.query.instrumentId : undefined,
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
        limit: parseLimit(req.query.limit),
      }));
    } catch (error) { routeError(error, res); }
  });

  app.post('/api/alco/market/source-health', mutate, (req, res) => {
    try { res.status(201).json({ record: store.upsertSourceHealth(req.body || {}) }); }
    catch (error) { routeError(error, res); }
  });

  app.get('/api/alco/market/aggregate', read, (req, res) => {
    try {
      res.json(store.aggregate({
        groupBy: typeof req.query.groupBy === 'string' ? req.query.groupBy as AlcoMarketAggregateResult['groupBy'] : undefined,
        kind: typeof req.query.kind === 'string' ? req.query.kind : undefined,
        from: typeof req.query.from === 'string' ? req.query.from : undefined,
        to: typeof req.query.to === 'string' ? req.query.to : undefined,
        limit: parseLimit(req.query.limit),
      }));
    } catch (error) { routeError(error, res); }
  });

  app.post('/api/alco/market/memory-outbox', mutate, (req, res) => {
    try { res.status(201).json({ record: store.enqueueMemoryReference(req.body || {}) }); }
    catch (error) { routeError(error, res); }
  });

  app.get('/api/alco/market/memory-outbox', read, (req, res) => {
    try {
      const status = typeof req.query.status === 'string' ? req.query.status as AlcoMemoryOutboxRecord['status'] : undefined;
      res.json({ records: store.listMemoryOutbox({ status, limit: parseLimit(req.query.limit, 50) }) });
    } catch (error) { routeError(error, res); }
  });

  app.patch('/api/alco/market/memory-outbox/:id', mutate, (req, res) => {
    try { res.json({ record: store.markMemoryOutbox(String(req.params.id || ''), req.body || {}) }); }
    catch (error) { routeError(error, res); }
  });

  // Allows route registration to remain synchronous while preserving a common Express signature.
  app.get('/api/alco/market/revision', read, asyncRoute((_req, res) => res.json({ marketRevision: store.getMarketRevision() })));
}
