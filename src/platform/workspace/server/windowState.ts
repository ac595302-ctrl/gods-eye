import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import express, { type Express, type RequestHandler } from 'express';
import { decryptLocalBytes, encryptLocalBytes } from './workspaceStore';
import { godsEyeDataPath } from '../../../server/dataDirectory';

/** What the window keeps in its own storage (notes, drafts, saved views, layouts), once more in the data folder, so that a
 * backup holds it (27 Dec 2026). The window's storage stays the one that the app reads; this copy is only for a restore.
 * One sealed file for each part, and only parts that changed are written (client/windowState.ts sends them). */
type Part = { version: string; bytes: number };
type Index = { schema: typeof SCHEMA; at: string; parts: Record<string, Part> };
const SCHEMA = 'gods-eye.window-state/v1' as const, MOST_PARTS = 5_000, MOST_PART_BYTES = 64 * 1024 * 1024;
const PART = /^(local|sheet|sheet-index|picture):.{1,300}$/s;

export class WindowState {
  constructor(private readonly folder = godsEyeDataPath('window-state')) {}
  private get indexPath() { return path.join(this.folder, 'index.json'); }
  private file(name: string) { return path.join(this.folder, `${createHash('sha256').update(name).digest('hex').slice(0, 40)}.gec`); }
  private put(file: string, bytes: Buffer | string) {
    fs.mkdirSync(this.folder, { recursive: true, mode: 0o700 });
    const temp = `${file}.${randomUUID().slice(0, 8)}.tmp`;
    try { fs.writeFileSync(temp, bytes, { mode: 0o600, flag: 'wx' }); fs.renameSync(temp, file); } finally { fs.rmSync(temp, { force: true }); }
  }
  index(): Index {
    try { const value = JSON.parse(fs.readFileSync(this.indexPath, 'utf8')) as Index; if (value?.schema === SCHEMA && value.parts && typeof value.parts === 'object') return value; } catch { /* none yet, or damaged: the window sends all parts again */ }
    return { schema: SCHEMA, at: '', parts: {} };
  }
  /** The window names all its parts; the answer says which ones to send. Parts it no longer has are removed. */
  plan(versions: Record<string, string>): string[] {
    const names = Object.keys(versions); if (names.length > MOST_PARTS || names.some(name => !PART.test(name))) throw Object.assign(new Error('The window named parts that cannot be kept.'), { statusCode: 400 });
    const index = this.index(); let gone = 0;
    for (const name of Object.keys(index.parts)) if (!Object.hasOwn(versions, name)) { fs.rmSync(this.file(name), { force: true }); delete index.parts[name]; gone++; }
    if (gone) this.put(this.indexPath, JSON.stringify(index));
    return names.filter(name => index.parts[name]?.version !== String(versions[name]));
  }
  save(name: string, version: string, value: Buffer) {
    if (!PART.test(name) || !version || version.length > 80) throw Object.assign(new Error('This part cannot be kept.'), { statusCode: 400 });
    const sealed = encryptLocalBytes(zlib.zstdCompressSync(value), `window-state:${name}`);
    this.put(this.file(name), Buffer.concat([sealed.iv, sealed.tag, sealed.ciphertext]));
    const index = this.index(); index.parts[name] = { version, bytes: value.length }; index.at = new Date().toISOString(); this.put(this.indexPath, JSON.stringify(index));
  }
  read(name: string): Buffer {
    const bytes = fs.readFileSync(this.file(name));
    return zlib.zstdDecompressSync(decryptLocalBytes({ iv: bytes.subarray(0, 12), tag: bytes.subarray(12, 28), ciphertext: bytes.subarray(28) }, `window-state:${name}`));
  }
}

export function registerWindowStateRoutes(app: Express, deps: { read: RequestHandler; mutate: RequestHandler; state?: WindowState }) {
  const state = deps.state ?? new WindowState(), base = '/api/workspace/window-state';
  const operator: RequestHandler = (req, res, next) => /^Bearer gek_v1\./i.test(req.headers.authorization || '') ? void res.status(403).json({ error: 'The window\'s own storage is for the local operator.' }) : next();
  const answer = (work: (req: express.Request, res: express.Response) => void): RequestHandler => (req, res) => {
    try { res.setHeader('Cache-Control', 'no-store'); work(req, res); } catch (error) { res.status((error as { statusCode?: number }).statusCode ?? 500).json({ error: error instanceof Error ? error.message : 'The window\'s storage was not kept.' }); }
  };
  app.get(base, deps.read, operator, answer((_req, res) => { const index = state.index(); res.json({ at: index.at || null, parts: Object.keys(index.parts) }); }));
  app.post(`${base}/plan`, deps.mutate, operator, answer((req, res) => { res.json({ send: state.plan(req.body?.versions && typeof req.body.versions === 'object' ? req.body.versions : {}) }); }));
  app.get(`${base}/part`, deps.read, operator, answer((req, res) => { const name = String(req.query.name || ''); if (!state.index().parts[name]) return void res.status(404).json({ error: 'This part is not kept.' }); res.type('application/octet-stream').send(state.read(name)); }));
  app.put(`${base}/part`, deps.mutate, operator, express.raw({ type: 'application/octet-stream', limit: MOST_PART_BYTES }), answer((req, res) => { state.save(String(req.query.name || ''), String(req.query.version || ''), Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0)); res.json({ ok: true }); }));
}
