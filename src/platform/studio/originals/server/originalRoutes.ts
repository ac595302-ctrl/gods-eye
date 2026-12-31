import express, { type Express, type Request, type RequestHandler, type Response } from 'express';
import { runSheetFileWorker } from '../../../sheets/server/sheetFileWorker';
import { SHEET_FILE_LIMITS } from '../../../sheets/server/sheetFiles';
import { godsEyeDataPath } from '../../../../server/dataDirectory';
import type { OriginalLinkRequest } from '../shared/originalContract';
import { filePlace } from './filePlace';
import type { OriginalPlace } from './originalPlace';
import { OriginalService } from './originalService';
import { OriginalStore } from './originalStore';

/** Saving into the original file (21 Dec 2026): operator-only; an agent key can neither see nor write a person's files.
 *   GET    /api/studio-originals/:docId                 the link, or null
 *   PUT    /api/studio-originals/:docId                 link a document to the file it was just opened from
 *   DELETE /api/studio-originals/:docId                 stop saving to the file (the file stays)
 *   POST   /api/studio-originals/:docId/save?accept=&seen=    document JSON -> saved | changed | ask | blocked
 *   POST   /api/studio-originals/:docId/copy?accept=    the same, into a new file beside it
 *   POST   /api/studio-originals/:docId/undo            puts back the version before the last save
 *   POST   /api/studio-originals/:docId/theirs          the file's content now, and the last shared content
 *   POST   /api/studio-originals/:docId/settle          { version, ids }: the document holds the file's content now */

let service: OriginalService | null = null;
const places: ConstructorParameters<typeof OriginalService>[1] = { file: filePlace as OriginalPlace<{ path?: string }> };
export function studioOriginals(): OriginalService { return (service ??= new OriginalService(new OriginalStore(godsEyeDataPath('report-studio-originals')), places, runSheetFileWorker)); }
/** Connects a place in an account (its owner is External Apps). */
export function addOriginalPlace(provider: 'google' | 'microsoft', place: OriginalPlace<{ fileId?: string }>) { places[provider] = place; }

const failure = (message: string, statusCode: number) => Object.assign(new Error(message), { statusCode });
const texts = (value: unknown, most: number, length: number) => (Array.isArray(value) && value.length <= most && value.every(item => typeof item === 'string' && item.length <= length) ? value as string[] : null);

export function registerStudioOriginalRoutes(app: Express, deps: { mutate: RequestHandler; read: RequestHandler; service?: () => OriginalService }) {
  const service = deps.service ?? studioOriginals;
  const operatorOnly: RequestHandler = (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    if (/^Bearer gek_v1\./i.test(String(req.headers.authorization || ''))) { res.status(403).json({ error: 'Files are saved by the operator, not an agent key.' }); return; }
    next();
  };
  const handle = (step: (req: Request, docId: string, signal: AbortSignal) => Promise<unknown>): RequestHandler => (req, res: Response) => {
    const owner = new AbortController();
    res.once('close', () => { if (!res.writableEnded) owner.abort(new Error('Request closed.')); });
    const run = async () => {
      const docId = String(req.params.docId);
      if (!/^[A-Za-z0-9_:.-]{1,120}$/.test(docId)) throw failure('That document is not known.', 400);
      const answer = await step(req, docId, owner.signal);
      if (Buffer.isBuffer(answer)) res.type('application/json').send(answer); else res.json(answer ?? null);
    };
    run().catch((error: unknown) => {
      if (res.headersSent || res.destroyed) return;
      const status = Number((error as { statusCode?: number })?.statusCode) || 500;
      const { code } = error as { code?: unknown }; // an account's own code (sign_in, offline), for the button beside the words
      res.status(status).json({ error: status === 500 ? 'The file could not be saved.' : (error as Error).message, ...(typeof code === 'string' && /^[a-z_]{3,20}$/.test(code) ? { code } : {}) });
      if (status === 500) console.error('[originals]', error);
    });
  };
  const raw = express.raw({ type: 'application/octet-stream', limit: SHEET_FILE_LIMITS.bytes }), json = express.json({ limit: '4mb' });
  const document = (req: Request) => { if (!Buffer.isBuffer(req.body) || !req.body.length) throw failure('Send the document as application/octet-stream.', 400); return req.body; };
  const accept = (req: Request) => String(req.query.accept ?? '').split('|').map(item => item.trim()).filter(Boolean).slice(0, 40);
  const seen = (req: Request) => (typeof req.query.seen === 'string' && req.query.seen.length <= 300 ? req.query.seen : undefined);
  const at = '/api/studio-originals/:docId';

  app.get(at, operatorOnly, deps.read, handle((_req, docId) => service().status(docId)));
  app.put(at, operatorOnly, deps.mutate, json, handle((req, docId) => {
    const body = req.body as Partial<OriginalLinkRequest>, ids = texts(body.ids, 200_000, 120);
    if (!ids || typeof body.name !== 'string' || body.name.length > 255 || (body.provider === undefined ? typeof body.path !== 'string' || body.path.length > 4_096 : body.provider !== 'google' && body.provider !== 'microsoft') || !/^[0-9a-f]{64}$/.test(String(body.sha256)) || !['sheet', 'document', 'deck'].includes(String(body.kind))) throw failure('The file to link is not described completely.', 400);
    return service().link(docId, { kind: body.kind!, name: body.name, ids, sha256: body.sha256!, ...(body.provider ? { provider: body.provider } : { path: body.path }), ...(body.review === true ? { review: true } : {}) });
  }));
  app.delete(at, operatorOnly, deps.mutate, handle(async (_req, docId) => { await service().unlink(docId); return { ok: true }; }));
  app.post(`${at}/save`, operatorOnly, deps.mutate, raw, handle((req, docId, signal) => service().save(docId, document(req), { accept: accept(req), seen: seen(req), signal })));
  app.post(`${at}/copy`, operatorOnly, deps.mutate, raw, handle((req, docId, signal) => service().copy(docId, document(req), { accept: accept(req), signal })));
  app.post(`${at}/undo`, operatorOnly, deps.mutate, handle((_req, docId, signal) => service().undo(docId, signal)));
  app.post(`${at}/theirs`, operatorOnly, deps.mutate, handle((req, docId, signal) => service().theirs(docId, { seen: seen(req), signal })));
  app.post(`${at}/settle`, operatorOnly, deps.mutate, json, handle((req, docId) => {
    const { version, ids } = req.body as { version?: unknown; ids?: unknown }, own = texts(ids, 200_000, 120);
    if (typeof version !== 'string' || version.length > 300 || !own) throw failure('The version is not described completely.', 400);
    return service().settle(docId, version, own);
  }));
}
