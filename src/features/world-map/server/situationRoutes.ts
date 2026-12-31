import express, { type Express, type RequestHandler } from 'express';
import { createHttpRequestLifetime } from '../../../server/httpRequestLifetime';
import { z } from 'zod';
import { mapSituationPinSchema } from '../../../shared/mapResearch';
import { canonicalParentPinSchema } from '../../../shared/canonicalParentPins';
import type { IntelRuntimeStore } from '../../../platform/memory/server/intelRuntimeStore';
import type { SituationReads } from './situationEvidence';

// Only IDs, never the article body, coordinates or a client-provided interpretation of an event.
const requestSchema = mapSituationPinSchema.extend({
  visible: z.array(z.string().regex(/^news_article_[0-9a-f]{24}$/)).max(120).optional(),
}).strict();

export function registerSituationRoutes(app: Express, read: RequestHandler, deps: SituationReads & {
  mutate: RequestHandler;
  owner(): IntelRuntimeStore;
  editions(ids: string[], signal: AbortSignal): Promise<{revisionId: string; articleId: string}[]>;
}) {
  const local: RequestHandler = (req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    if (/^Bearer gek_v1\./i.test(String(req.headers.authorization || ''))) {
      res.status(403).json({ error: 'Situation reads require the local operator.' });
      return;
    }
    next();
  };
  // Local, explicit, reversible and bound to exactly one saved situation.
  // Validate the retained watch and change its grant in the same transaction.
  const access = z.object({ confirm: z.literal(true), allow: z.boolean(), pin: canonicalParentPinSchema }).strict();
  app.post('/api/world-map/situation-report-access', deps.mutate, local, express.json({ limit: '4kb' }), async (req, res) => {
    const parsed = access.safeParse(req.body);
    if (!parsed.success) return void res.status(400).json({ error: 'Confirm access for this situation.' });
    const { pin, allow } = parsed.data;
    const selected = mapSituationPinSchema.safeParse({ objectId: pin.objectId, ...pin.sources[0] });
    if (pin.sources.length !== 1 || !selected.success) return void res.status(400).json({ error: 'Choose one saved situation.' });
    const { objectId, sourceId, version } = selected.data;
    try {
      const { readCoverageWatch } = await import('./situationEvidence');
      const owner = deps.owner();
      owner.withWorldMemoryReadSnapshot(() => {
        const record = owner.readMemoryRecord({ id: objectId, sourceId, payloadNamespace: 'saved-file-' + version });
        if (req.aborted || !readCoverageWatch(selected.data, record) || record?.object.revision !== pin.revision)
          throw Error('Changed situation');
        owner.setWorldViewReportAccess(pin, allow);
      });
      res.json({ allowed: allow });
    } catch {
      res.status(409).json({ error: 'Access could not be changed. Review the saved situation and try again.' });
    }
  });
  const editionQuery = z.object({ revisionIds: z.array(z.string().regex(/^news_revision_[a-f0-9]{24}$/)).min(1).max(2400) }).strict();
  app.post('/api/world-map/current-editions', read, local, express.json({limit:'115kb'}), async (req,res) => {
    const request = editionQuery.safeParse(req.body);
    if (!request.success) return void res.status(400).json({error:'Choose valid editions.'});
    const owner = createHttpRequestLifetime(req,res);
    try {
      const editions = await deps.editions(request.data.revisionIds, AbortSignal.any([owner.signal, AbortSignal.timeout(12_000)]));
      if (!owner.signal.aborted) res.json({version:1,editions});
    } catch {
      if (!owner.signal.aborted) res.status(503).json({error:'Could not check current articles.'});
    }
  });
  app.get('/api/world-map/situation-places', read, local, async (req, res) => {
    const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (query.length < 2 || query.length > 80 || !/\p{L}/u.test(query)) return void res.status(400).json({ error: 'Use a place name.' });
    const { signal } = createHttpRequestLifetime(req, res);
    try {
      const { searchSituationPlaces } = await import('./situationPlaces');
      if (signal.aborted) return;
      const places = await searchSituationPlaces(query);
      if (!signal.aborted) res.json({ places });
    } catch {
      if (!signal.aborted) res.status(503).json({ error: 'The place list is unavailable.' });
    }
  });
  app.post('/api/world-map/situation-evidence', read, local, express.json({ limit: '10kb' }), async (req, res) => {
    const pin = requestSchema.safeParse(req.body);
    if (!pin.success) return void res.status(400).json({ error: 'Choose a saved situation.' });
    const request = createHttpRequestLifetime(req, res);
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(18_000)]);
    try {
      const { situationEvidence } = await import('./situationEvidence');
      const { visible, ...exact } = pin.data;
      const data = await situationEvidence(exact, deps, signal, visible);
      if (!data) return void res.status(409).json({ error: 'This situation changed. Refresh it in Situations.' });
      signal.throwIfAborted();
      res.json(data);
    } catch {
      if (!request.signal.aborted) res.status(503).json({ error: 'More coverage could not be read from Unified Memory.' });
    }
  });
}
