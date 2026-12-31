import express, { type Express, type Request, type RequestHandler, type Response } from 'express';
import { SHEET_FILE_LIMITS, type SheetFileFormat } from './sheetFiles';
import { runSheetFileWorker } from './sheetFileWorker';

/**
 * Sheet file routes (F-407 C1c). Operator only, like the live dataset routes: an agent key never opens or saves files
 * here. Both routes take raw bytes (application/octet-stream) and hand them to the Sheet file worker; nothing here keeps
 * a file, writes Memory or runs a model. The caller keeps the original bytes in Unified Memory beside its document.
 *   POST /api/sheets/open?name=&id=           a workbook file  →  { doc } (with the file's checksum in doc.source)
 *   POST /api/sheets/save?format=&sheet=      a document (JSON) →  the file, with what it kept in X-Sheet-Fidelity
 */

const DOCUMENT_BYTES = 256 * 1024 * 1024;
const MEDIA: Record<SheetFileFormat, string> = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  csv: 'text/csv; charset=utf-8',
};

/** A file name that is safe in a download header: no path, no quotes or control characters. */
export function downloadName(title: string, format: SheetFileFormat): string {
  const base = title.replace(/[\u0000-\u001f\u007f"\\/:*?<>|]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Sheet';
  return `${base}.${format}`;
}

export function registerSheetRoutes(app: Express, deps: { mutate: RequestHandler }) {
  const operatorOnly: RequestHandler = (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    if (/^Bearer gek_v1\./i.test(String(req.headers.authorization || ''))) { res.status(403).json({ error: 'Sheets are opened and saved by the operator, not an agent key.' }); return; }
    next();
  };
  const route = (handler: (req: Request, res: Response, signal: AbortSignal) => Promise<unknown>): RequestHandler => (req, res) => {
    const owner = new AbortController();
    res.once('close', () => { if (!res.writableEnded) owner.abort(new Error('Request closed.')); });
    void handler(req, res, owner.signal).catch((error: unknown) => {
      if (res.headersSent || res.destroyed) return;
      const status = Number((error as { statusCode?: number })?.statusCode) || 500;
      res.status(status).json({ error: status >= 500 ? 'The workbook could not be opened or saved. Nothing was changed.' : (error as Error).message });
      if (status >= 500) console.error('[sheets]', error);
    });
  };
  const bytesOf = (req: Request) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw Object.assign(new Error('Send the file as application/octet-stream.'), { statusCode: 400 });
    return req.body as Buffer;
  };

  app.post('/api/sheets/open', operatorOnly, deps.mutate, express.raw({ type: 'application/octet-stream', limit: SHEET_FILE_LIMITS.bytes }), route(async (req, res, signal) => {
    const bytes = bytesOf(req);
    const name = String(req.query.name || '').slice(0, 255);
    if (!name) throw Object.assign(new Error('Name the file (?name=).'), { statusCode: 400 });
    const asked = String(req.query.id || '');
    const id = /^[A-Za-z0-9_-]{1,80}$/.test(asked) ? asked : `sheet-${crypto.randomUUID()}`;
    const { body } = await runSheetFileWorker({ operation: 'open', bytes, name, id }, signal);
    res.status(200).type('application/json').send(Buffer.from(body.buffer, body.byteOffset, body.byteLength));
  }));

  app.post('/api/sheets/save', operatorOnly, deps.mutate, express.raw({ type: 'application/octet-stream', limit: DOCUMENT_BYTES }), route(async (req, res, signal) => {
    const format = String(req.query.format || '') as SheetFileFormat;
    if (!(format in MEDIA)) throw Object.assign(new Error('Choose xlsx, ods or csv.'), { statusCode: 400 });
    const sheet = req.query.sheet === undefined ? undefined : Number(req.query.sheet);
    if (sheet !== undefined && (!Number.isInteger(sheet) || sheet < 0 || sheet > 10_000)) throw Object.assign(new Error('The sheet number is not usable.'), { statusCode: 400 });
    const { body, fidelity, title } = await runSheetFileWorker({ operation: 'save', bytes: bytesOf(req), format, sheet }, signal);
    const name = downloadName(title || 'Sheet', format);
    res.status(200);
    res.setHeader('Content-Type', MEDIA[format]);
    res.setHeader('Content-Disposition', `attachment; filename="${name.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`);
    res.setHeader('X-Sheet-Fidelity', encodeURIComponent(JSON.stringify(fidelity ?? [])));
    res.setHeader('Access-Control-Expose-Headers', 'X-Sheet-Fidelity, Content-Disposition');
    res.send(Buffer.from(body.buffer, body.byteOffset, body.byteLength));
  }));
}
