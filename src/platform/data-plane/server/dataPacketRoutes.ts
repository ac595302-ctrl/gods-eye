import type { Express, Request, RequestHandler, Response } from 'express';
import { DataPacketStore, getDataPacketStore } from './dataPacketStore';

type Deps = { requireSensitiveRead: RequestHandler; requireLocalMutation: RequestHandler; store?: DataPacketStore };

function actor(req: Request) {
  return String(req.headers['x-gods-eye-actor-id'] || req.body?.actorId || 'local-owner').trim();
}

function sendError(error: unknown, res: Response) {
  const candidate = Number((error as { statusCode?: unknown })?.statusCode);
  const status = Number.isInteger(candidate) && candidate >= 400 && candidate < 600 ? candidate : error instanceof TypeError ? 400 : 500;
  res.status(status).json({ error: error instanceof Error ? error.message : 'Data-packet request failed.' });
}

export function registerDataPacketRoutes(app: Express, deps: Deps) {
  const store = deps.store || getDataPacketStore();

  app.get('/api/data-packets/recipes', deps.requireSensitiveRead, (req, res) => {
    try { res.json(store.listRecipes({ recipeId: String(req.query.recipeId || '') || undefined, status: (String(req.query.status || '') || undefined) as any, limit: Number(req.query.limit || 50), offset: Number(req.query.offset || 0) })); }
    catch (error) { sendError(error, res); }
  });
  app.get('/api/data-packets/recipes/:recipeId/:version', deps.requireSensitiveRead, (req, res) => {
    try { res.json({ recipe: store.getRecipe(String(req.params.recipeId), Number(req.params.version)) }); }
    catch (error) { sendError(error, res); }
  });
  app.post('/api/data-packets/recipes/preview', deps.requireLocalMutation, (req, res) => {
    try { res.json(store.previewRecipe(req.body || {})); }
    catch (error) { sendError(error, res); }
  });
  app.post('/api/data-packets/recipes/drafts', deps.requireLocalMutation, (req, res) => {
    try { res.status(201).json({ recipe: store.createRecipeDraft(req.body || {}, actor(req)) }); }
    catch (error) { sendError(error, res); }
  });
  app.post('/api/data-packets/recipes/:recipeId/publish', deps.requireLocalMutation, (req, res) => {
    try { res.json({ recipe: store.publishRecipe(String(req.params.recipeId), Number(req.body?.version), actor(req)) }); }
    catch (error) { sendError(error, res); }
  });
  app.get('/api/data-packets/recipes/:recipeId/compare', deps.requireSensitiveRead, (req, res) => {
    try { res.json({ comparison: store.compareRecipeVersions(String(req.params.recipeId), Number(req.query.leftVersion), Number(req.query.rightVersion)) }); }
    catch (error) { sendError(error, res); }
  });
  app.post('/api/data-packets/recipes/:recipeId/rollback', deps.requireLocalMutation, (req, res) => {
    try { res.status(201).json({ recipe: store.rollbackRecipe(String(req.params.recipeId), Number(req.body?.currentVersion), Number(req.body?.targetVersion), actor(req)) }); }
    catch (error) { sendError(error, res); }
  });
  app.post('/api/data-packets/runs', deps.requireLocalMutation, async (req, res) => {
    try { res.status(201).json(await store.executeRecipe({ ...(req.body || {}), actorId: actor(req) })); }
    catch (error) { sendError(error, res); }
  });
  app.get('/api/data-packets/runs/:runId', deps.requireSensitiveRead, (req, res) => {
    try { res.json(store.getRun(String(req.params.runId))); }
    catch (error) { sendError(error, res); }
  });
  app.get('/api/data-packets/instances/:packetId', deps.requireSensitiveRead, (req, res) => {
    try { res.json(store.getPacket(String(req.params.packetId))); }
    catch (error) { sendError(error, res); }
  });
  app.get('/api/data-packets/quarantine', deps.requireSensitiveRead, (req, res) => {
    try { res.json(store.listQuarantine({ status: (String(req.query.status || '') || undefined) as any, runId: String(req.query.runId || '') || undefined, limit: Number(req.query.limit || 100), offset: Number(req.query.offset || 0) })); }
    catch (error) { sendError(error, res); }
  });
  app.get('/api/data-packets/deliveries', deps.requireSensitiveRead, (req, res) => {
    try { res.json(store.listDeliveries({ runId: typeof req.query.runId === 'string' ? req.query.runId : undefined, packetId: typeof req.query.packetId === 'string' ? req.query.packetId : undefined, limit: Number(req.query.limit || 100), offset: Number(req.query.offset || 0) })); }
    catch (error) { sendError(error, res); }
  });
  app.post('/api/data-packets/quarantine/:id/resolve', deps.requireLocalMutation, (req, res) => {
    try { res.json({ quarantine: store.resolveQuarantine(String(req.params.id), req.body?.action, actor(req), String(req.body?.note || '')) }); }
    catch (error) { sendError(error, res); }
  });

  return store;
}
