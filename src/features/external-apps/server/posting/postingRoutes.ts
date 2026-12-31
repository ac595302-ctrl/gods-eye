import fs from 'node:fs';
import path from 'node:path';
import express, { type Express, type RequestHandler } from 'express';
import { postingSchema, type Posting } from '../../shared/posting';

/** The accounts and places that reports go to: names and addresses only, in one small file of this profile. No password,
 * key or cookie is ever here; a sign-in stays in the window of its account (desktop/postingWindow.cjs). */
export function createPostingStore(file: string) {
  let kept: Posting = { accounts: [] }, problem = '';
  try { if (fs.existsSync(file)) kept = postingSchema.parse(JSON.parse(fs.readFileSync(file, 'utf8'))); }
  catch { problem = 'The saved accounts could not be read. They stay in their file; adding one here starts a new list.'; }
  return {
    read: () => ({ ...kept, ...(problem ? { problem } : {}) }),
    write(value: unknown) {
      const next = postingSchema.parse(value);
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      if (problem) fs.renameSync(file, `${file}.unread-${Date.now()}`);
      const temporary = `${file}.${process.pid}.partial`;
      fs.writeFileSync(temporary, JSON.stringify(next), { mode: 0o600 }); fs.renameSync(temporary, file);
      kept = next; problem = ''; return kept;
    },
  };
}

export function registerPostingRoutes(app: Express, deps: { read: RequestHandler; mutate: RequestHandler; store: ReturnType<typeof createPostingStore> }) {
  const operatorOnly: RequestHandler = (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    if (/^Bearer gek_v1\./i.test(String(req.headers.authorization || ''))) { res.status(403).json({ error: 'This is for the person at this computer only.' }); return; }
    next();
  };
  app.get('/api/posting', deps.read, operatorOnly, (_req, res) => { res.json(deps.store.read()); });
  app.put('/api/posting', deps.mutate, operatorOnly, express.json({ limit: '128kb' }), (req, res) => {
    const parsed = postingSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: 'This list of accounts is not complete. Nothing was changed.' }); return; }
    try { res.json(deps.store.write(parsed.data)); } catch { res.status(500).json({ error: 'The accounts were not saved. Nothing was changed.' }); }
  });
}
