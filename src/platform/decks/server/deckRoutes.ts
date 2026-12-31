import express, { type Express, type Request, type RequestHandler, type Response } from 'express';
import { runSheetFileWorker } from '../../sheets/server/sheetFileWorker';
import { DECK_FILE_LIMITS, type DeckFileFormat } from './deckFiles';

/**
 * Deck file routes (F-407 C3): operator-only open & save for .pptx and .odp.
 *   POST /api/decks/open?name=&id=     raw file bytes -> { deck }
 *   POST /api/decks/save?format=       DeckDocument JSON -> binary file + X-Deck-Fidelity header
 */

const MEDIA: Record<DeckFileFormat, string> = {
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odp: 'application/vnd.oasis.opendocument.presentation',
};

function safeDownloadName(title: string, format: DeckFileFormat): string {
  const base = title.replace(/[\u0000-\u001f\u007f"\\/:*?<>|]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Deck';
  return `${base}.${format}`;
}

export function registerStudioDeckRoutes(app: Express, deps: { mutate: RequestHandler }) {
  const operatorOnly: RequestHandler = (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    if (/^Bearer gek_v1\./i.test(String(req.headers.authorization || ''))) {
      res.status(403).json({ error: 'Decks are opened and saved by the operator, not an agent key.' });
      return;
    }
    next();
  };

  // The file work runs in the shared file worker; a closed request stops its job.
  const handle = (fn: (req: Request, res: Response, signal: AbortSignal) => Promise<unknown>): RequestHandler => (req, res) => {
    const owner = new AbortController();
    res.once('close', () => { if (!res.writableEnded) owner.abort(new Error('Request closed.')); });
    void fn(req, res, owner.signal).catch((error: unknown) => {
      if (res.headersSent || res.destroyed) return;
      const status = Number((error as { statusCode?: number })?.statusCode) || 500;
      res.status(status).json({ error: status >= 500 ? 'The presentation could not be opened or saved.' : (error as Error).message });
      if (status >= 500) console.error('[decks]', error);
    });
  };

  app.post('/api/decks/open', operatorOnly, deps.mutate, express.raw({ type: 'application/octet-stream', limit: DECK_FILE_LIMITS.bytes }), handle(async (req, res, signal) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw Object.assign(new Error('Send the deck bytes as application/octet-stream.'), { statusCode: 400 });
    const name = String(req.query.name || '').slice(0, 255);
    if (!name) throw Object.assign(new Error('Name the file (?name=).'), { statusCode: 400 });
    const asked = String(req.query.id || '');
    const id = /^[A-Za-z0-9_-]{1,80}$/.test(asked) ? asked : `deck-${crypto.randomUUID()}`;
    const { body } = await runSheetFileWorker({ operation: 'open-deck', bytes: req.body, name, id }, signal);
    res.status(200).type('application/json').send(Buffer.from(body.buffer, body.byteOffset, body.byteLength));
  }));

  app.post('/api/decks/save', operatorOnly, deps.mutate, express.raw({ type: 'application/octet-stream', limit: DECK_FILE_LIMITS.bytes }), handle(async (req, res, signal) => {
    const format = String(req.query.format || '') as DeckFileFormat;
    if (!(format in MEDIA)) throw Object.assign(new Error('Choose pptx or odp.'), { statusCode: 400 });
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw Object.assign(new Error('Send the deck JSON as application/octet-stream.'), { statusCode: 400 });
    const saved = await runSheetFileWorker({ operation: 'save-deck', bytes: req.body, format }, signal);
    const filename = safeDownloadName(saved.title || 'Deck', format);
    res.status(200);
    res.setHeader('Content-Type', MEDIA[format]);
    res.setHeader('Content-Disposition', `attachment; filename="${filename.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(filename)}`);
    res.setHeader('X-Deck-Fidelity', encodeURIComponent(JSON.stringify(saved.fidelity ?? [])));
    res.setHeader('Access-Control-Expose-Headers', 'X-Deck-Fidelity, Content-Disposition');
    res.send(Buffer.from(saved.body.buffer, saved.body.byteOffset, saved.body.byteLength));
  }));
}
