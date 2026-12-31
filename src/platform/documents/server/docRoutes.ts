import express, { type Express, type Request, type RequestHandler, type Response } from 'express';
import { runSheetFileWorker } from '../../sheets/server/sheetFileWorker';
import { DOC_FILE_LIMITS, type DocFileFormat } from './docFiles';

/**
 * Document file routes (F-407 C2): operator-only open & save for .docx and .odt.
 *   POST /api/documents/open?name=&id=     raw file bytes -> { doc }
 *   POST /api/documents/save?format=       StudioDocument JSON -> binary file + X-Document-Fidelity header
 */

const MEDIA: Record<DocFileFormat, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  odt: 'application/vnd.oasis.opendocument.text',
};

function safeDownloadName(title: string, format: DocFileFormat): string {
  const base = title.replace(/[\u0000-\u001f\u007f"\\/:*?<>|]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Document';
  return `${base}.${format}`;
}

export function registerStudioDocumentRoutes(app: Express, deps: { mutate: RequestHandler }) {
  const operatorOnly: RequestHandler = (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    if (/^Bearer gek_v1\./i.test(String(req.headers.authorization || ''))) {
      res.status(403).json({ error: 'Documents are opened and saved by the operator, not an agent key.' });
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
      res.status(status).json({ error: status >= 500 ? 'The document could not be opened or saved.' : (error as Error).message });
      if (status >= 500) console.error('[documents]', error);
    });
  };

  app.post('/api/documents/open', operatorOnly, deps.mutate, express.raw({ type: 'application/octet-stream', limit: DOC_FILE_LIMITS.bytes }), handle(async (req, res, signal) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw Object.assign(new Error('Send the document bytes as application/octet-stream.'), { statusCode: 400 });
    const name = String(req.query.name || '').slice(0, 255);
    if (!name) throw Object.assign(new Error('Name the file (?name=).'), { statusCode: 400 });
    const asked = String(req.query.id || '');
    const id = /^[A-Za-z0-9_-]{1,80}$/.test(asked) ? asked : `doc-${crypto.randomUUID()}`;
    const { body } = await runSheetFileWorker({ operation: 'open-document', bytes: req.body, name, id }, signal);
    res.status(200).type('application/json').send(Buffer.from(body.buffer, body.byteOffset, body.byteLength));
  }));

  app.post('/api/documents/save', operatorOnly, deps.mutate, express.raw({ type: 'application/octet-stream', limit: DOC_FILE_LIMITS.bytes }), handle(async (req, res, signal) => {
    const format = String(req.query.format || '') as DocFileFormat;
    if (!(format in MEDIA)) throw Object.assign(new Error('Choose docx or odt.'), { statusCode: 400 });
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw Object.assign(new Error('Send the document JSON as application/octet-stream.'), { statusCode: 400 });
    const saved = await runSheetFileWorker({ operation: 'save-document', bytes: req.body, format }, signal);
    const filename = safeDownloadName(saved.title || 'Document', format);
    res.status(200);
    res.setHeader('Content-Type', MEDIA[format]);
    res.setHeader('Content-Disposition', `attachment; filename="${filename.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(filename)}`);
    res.setHeader('X-Document-Fidelity', encodeURIComponent(JSON.stringify(saved.fidelity ?? [])));
    res.setHeader('Access-Control-Expose-Headers', 'X-Document-Fidelity, Content-Disposition');
    res.send(Buffer.from(saved.body.buffer, saved.body.byteOffset, saved.body.byteLength));
  }));
}
