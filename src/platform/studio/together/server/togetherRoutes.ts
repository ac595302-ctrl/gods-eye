import express, { type Express, type Request, type RequestHandler, type Response } from 'express';
import { godsEyeDataPath } from '../../../../server/dataDirectory';
import { SHEET_FILE_LIMITS } from '../../../sheets/server/sheetFiles';
import { decryptLocalSecret, encryptLocalSecret } from '../../../workspace/server/workspaceStore';
import { readSteps } from '../shared/sharedLog';
import { cleanWords, isPersonId, readHave, readMark, type TogetherPlace } from '../shared/togetherContract';
import { failure } from './togetherSession';
import { TogetherService } from './togetherService';
import { TogetherStore } from './togetherStore';

/** Editing together (22 Dec 2026): operator-only. Nothing here opens a line to others until the person shares a document
 * or enters one; both are off at first. Only the way over the same network can be reached from here: the shared folder
 * (folderWire.ts) is tested but switched off, because its files are not encrypted and have no screen yet.
 *   GET    /api/studio-together/events?line=       what happens in the documents this window has open (one stream a window)
 *   POST   /api/studio-together/join               { docId, name, code } -> the session
 *   GET    /api/studio-together/:docId             the session, or null
 *   PUT    /api/studio-together/:docId             first line: { kind, title, name }, then what everyone starts from
 *   GET    /api/studio-together/:docId/content?line=&me=&was=    first line: { mark, got, steps }, then the start
 *   POST   /api/studio-together/:docId/sync?line=  { me, steps, have, t, place? } -> { got, steps } | { again }
 *   PUT    /api/studio-together/:docId/start?line= first line: the mark, then the new start
 *   POST   /api/studio-together/:docId/close?line= the window shows the document no longer
 *   POST | DELETE /api/studio-together/:docId/invite    a code for one person | takes it back
 *   DELETE /api/studio-together/:docId/people/:person   the owner takes someone out
 *   PATCH  /api/studio-together/:docId             { name }
 *   DELETE /api/studio-together/:docId             leave: the document stays */

let service: TogetherService | null = null;
const streams = new Set<Response>();
/** The app ends: the others are told, and no line stays open. */
export function stopTogether() { for (const stream of streams) stream.end(); streams.clear(); void service?.stop(); }
const use = (text: string) => `gods-eye.${text}`;
/** Loopback is used only by the app's own test servers, which say so. */
const address = process.env.GODSEYE_TOGETHER_ADDRESS === '127.0.0.1' ? () => '127.0.0.1' : undefined;
export function studioTogether(): TogetherService {
  return (service ??= new TogetherService(new TogetherStore(godsEyeDataPath('report-studio-together')), { address, vault: { seal: (text, name) => encryptLocalSecret(text, use(name)), open: (sealed, name) => decryptLocalSecret(sealed as Parameters<typeof decryptLocalSecret>[0], use(name)) } }));
}
/** A first line of words, then a body as it is. */
export function splitHead(bytes: unknown): { head: Record<string, unknown>; body: Buffer } {
  const end = Buffer.isBuffer(bytes) ? bytes.indexOf(10) : -1;
  if (end <= 0) throw failure('The request is not complete.');
  try { return { head: JSON.parse((bytes as Buffer).subarray(0, end).toString('utf8')), body: (bytes as Buffer).subarray(end + 1) }; } catch { throw failure('The request cannot be read.'); }
}
const headed = (head: unknown, body: Buffer) => Buffer.concat([Buffer.from(`${JSON.stringify(head)}\n`), body]);

export function registerStudioTogetherRoutes(app: Express, deps: { mutate: RequestHandler; read: RequestHandler; service?: () => TogetherService }) {
  const service = deps.service ?? studioTogether;
  const operatorOnly: RequestHandler = (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    if (/^Bearer gek_v1\./i.test(String(req.headers.authorization || ''))) { res.status(403).json({ error: 'Documents are shared by the operator, not an agent key.' }); return; }
    next();
  };
  const handle = (step: (req: Request, docId: string) => Promise<unknown>): RequestHandler => (req, res: Response) => {
    const run = async () => {
      const docId = String(req.params.docId ?? '');
      if (docId && !/^[A-Za-z0-9_:.-]{1,120}$/.test(docId)) throw failure('That document is not known.');
      const answer = await step(req, docId);
      if (Buffer.isBuffer(answer)) res.type('application/octet-stream').send(answer); else res.json(answer ?? null);
    };
    run().catch((error: unknown) => {
      if (res.headersSent || res.destroyed) return;
      const status = Number((error as { statusCode?: number })?.statusCode) || 500;
      res.status(status).json({ error: status === 500 ? 'Editing together did not answer.' : (error as Error).message });
      if (status === 500) console.error('[together]', error);
    });
  };
  const raw = express.raw({ type: 'application/octet-stream', limit: SHEET_FILE_LIMITS.bytes }), json = express.json({ limit: '32mb' }), at = '/api/studio-together/:docId';
  const line = (req: Request) => { const id = String(req.query.line ?? ''); if (!/^[A-Za-z0-9-]{8,64}(?:\.\d{1,6})?$/.test(id)) throw failure('The window is not named.'); return id; };
  const words = (value: unknown, most: number) => (typeof value === 'string' && value.length <= most ? value : undefined);

  app.get('/api/studio-together/events', operatorOnly, deps.read, (req, res) => {
    let id: string; try { id = line(req); } catch (error) { res.status(400).json({ error: (error as Error).message }); return; }
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    res.write('event: ready\ndata: {}\n\n');
    const stop = service().connect(id, event => { res.write(`data: ${JSON.stringify(event)}\n\n`); });
    streams.add(res);
    req.on('close', () => { streams.delete(res); stop(); });
  });
  app.post('/api/studio-together/join', operatorOnly, deps.mutate, json, handle(req => {
    const body = req.body as Record<string, unknown>, docId = words(body.docId, 120), code = words(body.code, 200);
    if (!docId || !/^[A-Za-z0-9_:.-]+$/.test(docId) || code === undefined) throw failure('Write the code.');
    return service().join(docId, { name: String(body.name ?? ''), code });
  }));
  app.get(at, operatorOnly, deps.read, handle((_req, docId) => service().view(docId)));
  app.put(at, operatorOnly, deps.mutate, raw, handle((req, docId) => {
    const { head, body } = splitHead(req.body), { kind } = head;
    if ((kind !== 'sheet' && kind !== 'document' && kind !== 'deck') || !body.length) throw failure('The document to share is not described completely.');
    return service().share(docId, { kind, way: 'network', title: String(head.title ?? ''), name: String(head.name ?? '') }, body);
  }));
  app.patch(at, operatorOnly, deps.mutate, json, handle((req, docId) => service().rename(docId, String((req.body as { name?: unknown }).name ?? ''))));
  app.delete(at, operatorOnly, deps.mutate, handle(async (_req, docId) => { await service().leave(docId); return { ok: true }; }));
  app.get(`${at}/content`, operatorOnly, deps.read, handle(async (req, docId) => {
    const me = req.query.me, was = req.query.was;
    if (!isPersonId(me)) throw failure('The window is not named.');
    const { saved, ...head } = await service().content(docId, line(req), me, isPersonId(was) ? was : undefined);
    return headed(head, saved);
  }));
  app.post(`${at}/sync`, operatorOnly, deps.mutate, json, handle((req, docId) => {
    const body = req.body as Record<string, unknown>, place = body.place as TogetherPlace | null | undefined, steps = readSteps(body.steps);
    if (!isPersonId(body.me) || (Array.isArray(body.steps) && steps.length !== body.steps.length)) throw failure('These changes cannot be read.');
    return service().sync(docId, line(req), body.me, { steps, have: readHave(body.have), t: Number.isSafeInteger(body.t) ? body.t as number : 0, ...(place === undefined ? {} : { place: place && { text: cleanWords(place.text, 120), at: cleanWords(place.at, 200) } }) });
  }));
  app.put(`${at}/start`, operatorOnly, deps.mutate, raw, handle(async (req, docId) => {
    const { head, body } = splitHead(req.body), mark = readMark(head);
    if (!mark || !body.length) throw failure('The new start cannot be read.');
    return { ok: await service().start(docId, line(req), mark, Buffer.from(body)) };
  }));
  app.post(`${at}/close`, operatorOnly, deps.mutate, handle(async (req, docId) => { await service().close(docId, line(req)); return { ok: true }; }));
  app.post(`${at}/invite`, operatorOnly, deps.mutate, handle((_req, docId) => service().invite(docId)));
  app.delete(`${at}/people/:person`, operatorOnly, deps.mutate, handle((req, docId) => { if (!isPersonId(req.params.person)) throw failure('That person is not known.'); return service().take(docId, req.params.person); }));
  app.delete(`${at}/invite`, operatorOnly, deps.mutate, handle((_req, docId) => service().endInvite(docId)));
}
