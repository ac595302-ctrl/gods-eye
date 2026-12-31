import type { Express, RequestHandler } from 'express';
import type { IntelRuntimeStore } from '../intelRuntimeStore';
import type { StorageSettings } from './storageSettings';
import { ColdValueUnavailable, currentColdStorageTransport, memoryColdCache, memoryColdTierContext } from '../coldTier/coldTier';
import { coldFiles } from '../coldTier/coldFiles';

/** Memory storage for the local operator (27 Nov 2026): the switches, honest local / Google Drive / total sizes for
 * Unified Files, and the on-demand read of a cold admission payload. Never accepts SQL, paths or credentials. */
export function registerMemoryStorageRoutes(app: Express, store: IntelRuntimeStore, read: RequestHandler, mutate: RequestHandler) {
  const operator: RequestHandler = (req, res, next) => /^Bearer gek_v1\./i.test(req.headers.authorization || '') ? void res.status(403).json({ error: 'Memory storage settings require the local operator.' }) : next();
  app.get('/api/world-memory/storage', read, operator, (_req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const usage = store.storageUsage(memoryColdCache(store.readStorageSettings()));
      res.json({ ...usage, googleDrive: { ...usage.googleDrive, connected: Boolean(currentColdStorageTransport()) }, coldFiles: coldFiles().usage() });
    } catch (error) { res.status(500).json({ error: error instanceof Error ? error.message : 'Memory storage status failed.' }); }
  });
  app.get('/api/world-memory/storage/receipts/:batchId/payload', read, operator, async (req, res) => {
    const owner = new AbortController(); res.once('close', () => { if (!res.writableEnded) owner.abort(); });
    const context = memoryColdTierContext(store);
    try {
      const found = await store.readStagingBatchPayload(String(req.params.batchId).slice(0, 200), context, owner.signal);
      if (!found) return void res.status(404).json({ error: 'No promotion receipt has that ID.' });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ location: found.location, payload: JSON.parse(found.payload) });
    } catch (error) {
      const status = error instanceof ColdValueUnavailable ? 503 : 500;
      res.status(status).json({ error: error instanceof Error ? error.message : 'The admission payload could not be read.', retryable: status === 503 });
    } finally { context.memoryKey?.fill(0); }
  });
  app.put('/api/world-memory/storage/settings', mutate, operator, (req, res) => {
    const patch = req.body && typeof req.body === 'object' ? req.body as Partial<StorageSettings> : {};
    try { res.json({ settings: store.saveStorageSettings(patch) }); }
    catch (error) { res.status(400).json({ error: error instanceof Error ? error.message : 'Memory storage settings were not saved.' }); }
  });
}
