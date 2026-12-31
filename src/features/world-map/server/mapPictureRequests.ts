import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { godsEyeDataPath } from '../../../server/dataDirectory';

/** World Map picture requests from outside agents (5 Dec 2026, news program pass 4 follow-up).
 *
 * Owner: World Map. Purpose: a request the operator approved in External Apps waits here until World Map, open on
 * screen, flies to the place and the operator chooses Take picture; the picture itself is the ordinary map capture
 * record in Unified Memory (mapCapture.ts). Only the drawn map can be pictured, so nothing is taken in the background.
 * This is operational queue state, not research data: a place, a label, a reason and the outcome. Bounds: 20 waiting,
 * 60 kept in all, a waiting request expires after 7 days. Identity: a random request ID. Recovery: one JSON file,
 * replaced whole (temporary file, then rename); an unreadable file starts an empty queue and is kept beside it. */
export type MapPictureRequest = {
  id: string; lat: number; lng: number; rangeKm: number; label: string; reason: string;
  status: 'waiting' | 'taken' | 'declined' | 'expired'; recordId: string | null; requestedAt: string; settledAt: string | null;
};
export type MapPictureRequests = ReturnType<typeof createMapPictureRequests>;

const MAX_WAITING = 20, MAX_KEPT = 60, EXPIRES_MS = 7 * 86_400_000;

export function createMapPictureRequests(options: { file: string; now?: () => number }) {
  const now = options.now || Date.now;
  let rows: MapPictureRequest[] = [];
  try {
    const parsed = JSON.parse(fs.readFileSync(options.file, 'utf8')) as { schema?: string; requests?: MapPictureRequest[] };
    if (parsed?.schema === 'gods-eye.map-picture-requests.v1' && Array.isArray(parsed.requests)) rows = parsed.requests.slice(-MAX_KEPT);
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') try { fs.renameSync(options.file, `${options.file}.unreadable-${now()}`); } catch { /* left in place */ }
  }
  const save = () => {
    fs.mkdirSync(path.dirname(options.file), { recursive: true });
    const temp = `${options.file}.${process.pid}.tmp`;
    fs.writeFileSync(temp, JSON.stringify({ schema: 'gods-eye.map-picture-requests.v1', requests: rows }));
    fs.renameSync(temp, options.file);
  };
  const expire = () => {
    let changed = false;
    for (const row of rows) if (row.status === 'waiting' && now() - Date.parse(row.requestedAt) > EXPIRES_MS) { row.status = 'expired'; row.settledAt = new Date(now()).toISOString(); changed = true; }
    if (changed) save();
  };
  return {
    add(input: Pick<MapPictureRequest, 'lat' | 'lng' | 'rangeKm' | 'label' | 'reason'>): MapPictureRequest {
      expire();
      if (rows.filter(row => row.status === 'waiting').length >= MAX_WAITING) throw Object.assign(Error(`${MAX_WAITING} map pictures are already waiting. Take or decline some in World Map first.`), { statusCode: 409 });
      const row: MapPictureRequest = { id: `map-picture-request:${randomUUID()}`, lat: input.lat, lng: input.lng, rangeKm: input.rangeKm, label: input.label.slice(0, 120), reason: input.reason.slice(0, 500),
        status: 'waiting', recordId: null, requestedAt: new Date(now()).toISOString(), settledAt: null };
      rows = [...rows, row];
      // Settled requests go first when the file is full; waiting ones are bounded above.
      while (rows.length > MAX_KEPT) { const index = rows.findIndex(item => item.status !== 'waiting'); rows.splice(index < 0 ? 0 : index, 1); }
      save();
      return row;
    },
    list(limit = 20): MapPictureRequest[] { expire(); return rows.slice(-Math.max(1, Math.min(MAX_KEPT, limit))).reverse(); },
    waiting(): MapPictureRequest[] { expire(); return rows.filter(row => row.status === 'waiting'); },
    /** The operator's outcome in World Map: the picture's Memory record, or a decline. A settled request stays settled. */
    settle(id: string, outcome: { taken: true; recordId: string } | { taken: false }): MapPictureRequest {
      expire();
      const row = rows.find(item => item.id === id);
      if (!row) throw Object.assign(Error('That picture request is not known.'), { statusCode: 404 });
      if (row.status !== 'waiting') throw Object.assign(Error(`That picture request is already ${row.status}.`), { statusCode: 409 });
      row.status = outcome.taken ? 'taken' : 'declined';
      row.recordId = outcome.taken ? outcome.recordId.slice(0, 200) : null;
      row.settledAt = new Date(now()).toISOString();
      save();
      return row;
    },
  };
}

let shared: MapPictureRequests | null = null;
/** One queue per server: the agent connector adds to it and World Map's routes read and settle it. */
export function sharedMapPictureRequests(): MapPictureRequests {
  return shared ??= createMapPictureRequests({ file: godsEyeDataPath('world-map', 'picture-requests.json') });
}

/** World Map's side: the waiting requests, and the operator's outcome for one. The local operator only: an agent key
 * reaches the queue through the connector, which can add a request after approval and read its state, never settle it. */
export function registerMapPictureRequestRoutes(app: import('express').Express, deps: { read: import('express').RequestHandler; mutate: import('express').RequestHandler; requests?: () => MapPictureRequests }) {
  const queue = deps.requests || sharedMapPictureRequests;
  const operatorOnly: import('express').RequestHandler = (req, res, next) => /^Bearer gek_v1\./i.test(req.get('authorization') || '')
    ? void res.status(403).json({ error: 'Map picture requests are settled by the local operator in World Map.' }) : next();
  app.get('/api/world-map/picture-requests', deps.read, operatorOnly, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try { res.json({ requests: queue().waiting() }); } catch (error) { res.status(500).json({ error: error instanceof Error ? error.message : 'The requests could not be read.' }); }
  });
  app.post('/api/world-map/picture-requests/:id', deps.mutate, operatorOnly, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const body = req.body as { outcome?: unknown; recordId?: unknown } | undefined;
      const outcome = body?.outcome === 'taken' && typeof body.recordId === 'string' && /^[A-Za-z0-9._:-]{1,200}$/.test(body.recordId) ? { taken: true as const, recordId: body.recordId }
        : body?.outcome === 'declined' ? { taken: false as const } : null;
      if (!outcome) throw Object.assign(Error('Send outcome "taken" with the picture record ID, or "declined".'), { statusCode: 400 });
      res.json({ request: queue().settle(String(req.params.id).slice(0, 200), outcome) });
    } catch (error) { res.status((error as { statusCode?: number }).statusCode || 500).json({ error: error instanceof Error ? error.message : 'The request could not be settled.' }); }
  });
}
