import type { Express, RequestHandler } from 'express';
import express from 'express';
import { checkCitations, citationCheckRequest, type CitationCheckDeps } from './citationCheck';

/** POST /api/citations/check (research benchmark, 7 Dec 2026). The operator's windows ask for checks of the citations
 * they show; the answer lists each citation's link and quote verdicts. It reads retained text and asks each cited site
 * once (cached); it never calls a model or writes a record. Agent keys use the God's Eye connector operation instead. */
export function registerCitationRoutes(app: Express, deps: { read: RequestHandler; check: CitationCheckDeps }) {
  app.post('/api/citations/check', deps.read, express.json({ limit: '128kb' }), async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (String(req.headers.authorization || '').startsWith('Bearer gek_v1.')) { res.status(403).json({ error: 'Agent keys check citations through the God\'s Eye connector.' }); return; }
    const input = citationCheckRequest.safeParse(req.body);
    if (!input.success) { res.status(400).json({ error: input.error.issues[0]?.message || 'Name up to 60 citations to check.' }); return; }
    const controller = new AbortController();
    req.on('close', () => { if (!res.writableEnded) controller.abort(); });
    try { res.json(await checkCitations(input.data, deps.check, controller.signal)); }
    catch (error) { if (!controller.signal.aborted) res.status(500).json({ error: error instanceof Error && error.message.length < 200 ? error.message : 'The citations could not be checked.' }); }
  });
}
