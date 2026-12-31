import express, { type Express, type RequestHandler } from 'express';
import { ZodError } from 'zod';
import { createHttpRequestLifetime } from '../../../server/httpRequestLifetime';
import { liveMapInput, liveSearchInput, liveSources, type LiveSources } from './liveSources';

/** The app's live sources over HTTP: which can be read now, and the two reads. The same register answers the models. */
export function registerLiveSourceRoutes(app: Express, deps: { read: RequestHandler; sources?: LiveSources }) {
  const sources = deps.sources || liveSources, body = express.json({ limit: '8kb' });
  const operator: RequestHandler = (req, res, next) => {
    if (/^Bearer\s+gek_v1\./i.test(req.get('authorization') || '')) { res.status(403).json({ error: 'Use the agent’s own live tools.' }); return; }
    next();
  };
  app.get('/api/live-sources', deps.read, operator, (_req, res) => { res.setHeader('Cache-Control', 'no-store'); res.json({ sources: sources.describe() }); });
  const answer = (run: (input: unknown, signal: AbortSignal) => ReturnType<LiveSources['search']>): RequestHandler => async (req, res) => {
    const lifetime = createHttpRequestLifetime(req, res);
    try {
      const read = await run(req.body, lifetime.signal);
      const results = sources.validateResults(read);
      if (!lifetime.signal.aborted) {
        const reads = results.flatMap(result => result.readAt ? [result.readAt] : []).sort();
        res.setHeader('Cache-Control', 'no-store');
        res.json({ results, readAt: reads[0] ?? null, servedAt: new Date().toISOString(), coverage: results.length ? 'per-source' : 'none-selected' });
      }
    }
    catch (error) { if (!lifetime.signal.aborted) res.status(error instanceof ZodError ? 400 : 502).json({ error: error instanceof ZodError ? 'This question is not complete.' : 'The live sources did not answer.' }); }
    finally { lifetime.dispose(); }
  };
  app.post('/api/live-sources/search', deps.read, operator, body, answer((input, signal) => sources.search(liveSearchInput.parse(input), signal)));
  app.post('/api/live-sources/map', deps.read, operator, body, answer((input, signal) => sources.map(liveMapInput.parse(input), signal)));
}
