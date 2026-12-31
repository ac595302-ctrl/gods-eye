import type { Express, RequestHandler } from 'express';
import express from 'express';
import { z } from 'zod';
import { MAP_ARTICLE_ROUTE, mapArticleRecords, type MapArticleRecord } from '../contracts/reportArticles';
import type { ReadMapArticles } from './reportMapPolicy';
import { reportMapPinsSchema } from '../contracts/report';
import { hasWorkspaceLink } from '../contracts/reportLinks';
import type { AuthorizeReport, ReportParents } from '../runtime/reportActions';
import type { BlueskyAccount } from '../../global-feed/server/social/blueskyAccount';
import { blueskyPostOf } from '../../external-apps/shared/posting';
import { BlueskyAccountError } from '../../global-feed/server/social/blueskyAccount';

/** Report Studio publishing (news program pass 3, 4 Dec 2026). The page asks; the operator confirms; then exactly one
 * post or one webhook delivery happens. Nothing here runs on a timer, on a view opening or for an agent key.
 * X, Threads and the rest open their own compose pages from the browser, so the operator posts there. */
export const BLUESKY_POST_MAX_GRAPHEMES = 300;
export const REPORT_WEBHOOK_MAX_BYTES = 1_000_000;

const graphemes = (text: string) => {
  const Segmenter = (Intl as unknown as { Segmenter?: new (locale?: string, options?: { granularity: 'grapheme' }) => { segment(input: string): Iterable<unknown> } }).Segmenter;
  return Segmenter ? [...new Segmenter(undefined, { granularity: 'grapheme' }).segment(text)].length : [...text].length;
};
const postLink = z.string().trim().max(500).refine(value => Boolean(blueskyPostOf(value)));
const postSchema = z.object({ mapPins: reportMapPinsSchema.optional(), mapArticles: mapArticleRecords.optional(), expectedHandle: z.string().trim().min(1).max(300).optional(), text: z.string().trim().min(1).max(3000), confirmed: z.literal(true), /** The post it answers, or the post it quotes. */ answers: postLink.optional(), quotes: postLink.optional() }).strict();
const webhookSchema = z.object({
  mapPins: reportMapPinsSchema.optional(), mapArticles: mapArticleRecords.optional(),
  confirmed: z.literal(true),
  report: z.object({ id: z.string().uuid(), title: z.string().min(1).max(200), format: z.string().max(40).optional(), html: z.string().max(900_000), markdown: z.string().max(256_000),
    citations: z.array(z.object({ title: z.string().max(1000), url: z.string().max(4000).optional() }).strict()).max(500) }).strict(),
}).strict();

/** The configured webhook as a safe HTTPS address, or null. */
export function reportWebhookTarget(raw: string | undefined): URL | null {
  try {
    const url = new URL(String(raw || '').trim());
    return url.protocol === 'https:' && !url.username && !url.password ? url : null;
  } catch { return null; }
}

export function registerReportPublishRoutes(app: Express, deps: {
  authorizeReport?: AuthorizeReport; readMapArticles?: ReadMapArticles;
  read: RequestHandler; mutate: RequestHandler; bluesky: BlueskyAccount; getEnv(name: string): string | undefined;
  postWebhook(url: URL, body: string, signal: AbortSignal): Promise<{ status: number }>;
}) {
  const permitted = async (pins: ReportParents | undefined, signal: AbortSignal, articles?: MapArticleRecord[]) => {
    if (!pins) return !articles?.length;
    if (!deps.authorizeReport) return false;
    try { await deps.authorizeReport(pins, 'outbound', signal, articles); return true; }
    catch { return false; }
  };
  const operatorOnly: RequestHandler = (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    if (String(req.headers.authorization || '').startsWith('Bearer gek_v1.')) { res.status(403).json({ error: 'Publishing needs the operator, not an agent key.' }); return; }
    next();
  };
  app.post(MAP_ARTICLE_ROUTE, deps.read, operatorOnly, express.json({ limit: '32kb' }), (req, res) => {
    const data = z.object({ records: mapArticleRecords.min(1) }).strict().safeParse(req.body);
    if (!data.success) return void res.status(400).json({ error: 'Choose up to 36 article revisions.' });
    try {
      if (deps.readMapArticles) return void res.json({ items: deps.readMapArticles(data.data.records) });
    } catch { /* a failed lookup must never look like an empty eligible selection */ }
    res.status(503).json({ error: 'The saved article editions could not be checked.' });
  });
  app.get('/api/report-studio/publish/targets', deps.read, operatorOnly, (_req, res) => {
    const target = reportWebhookTarget(deps.getEnv('REPORT_WEBHOOK_URL'));
    res.json({ bluesky: deps.bluesky.status(), webhook: { configured: Boolean(target), host: target?.host || null } });
  });
  app.post('/api/report-studio/publish/bluesky', deps.mutate, operatorOnly, express.json({ limit: '32kb' }), async (req, res) => {
    const parsed = postSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: 'A confirmed post text is required.' }); return; }
    if (graphemes(parsed.data.text) > BLUESKY_POST_MAX_GRAPHEMES) { res.status(400).json({ error: `A Bluesky post holds ${BLUESKY_POST_MAX_GRAPHEMES} characters. Shorten it; nothing was posted.` }); return; }
    const owner = new AbortController(); req.on('close', () => { if (!res.writableEnded) owner.abort(); });
    try {
      const { expectedHandle, mapPins } = parsed.data;
      if (hasWorkspaceLink(parsed.data.text) || !await permitted(mapPins, owner.signal, parsed.data.mapArticles)) {
        res.status(403).json({ error: 'A source does not permit publishing. Nothing was posted.' }); return;
      }
      const current = () => !expectedHandle || deps.bluesky.status().handle?.replace(/^@/, '').toLowerCase() === expectedHandle.replace(/^@/, '').toLowerCase();
      if (!current()) { res.status(409).json({ error: 'The Bluesky account changed. Check it and confirm again.' }); return; }
      const { text, answers, quotes } = parsed.data, answered = answers && await deps.bluesky.postOf(blueskyPostOf(answers)!, owner.signal), quoted = quotes && await deps.bluesky.postOf(blueskyPostOf(quotes)!, owner.signal);
      if ((answers || quotes) && !await permitted(mapPins, owner.signal, parsed.data.mapArticles)) {
        res.status(403).json({ error: 'A source changed. Nothing was posted.' }); return;
      }
      if (!current()) { res.status(409).json({ error: 'The Bluesky account changed. Check it and confirm again.' }); return; }
      res.json(await (answered || quoted ? deps.bluesky.publish({ text, ...(answered ? { reply: { root: answered.root, parent: answered.post } } : {}), ...(quoted ? { quote: quoted.post } : {}) }, owner.signal) : deps.bluesky.createPost(text, owner.signal)));
    }
    catch (error) {
      if (error instanceof BlueskyAccountError) { res.status(error.problem === 'not_connected' ? 409 : error.problem === 'rejected' ? 401 : 502).json({ error: error.message, problem: error.problem }); return; }
      res.status(502).json({ error: 'Bluesky did not confirm the post. Check your profile before posting again.' });
    }
  });
  app.post('/api/report-studio/publish/webhook', deps.mutate, operatorOnly, express.json({ limit: '2mb' }), async (req, res) => {
    const target = reportWebhookTarget(deps.getEnv('REPORT_WEBHOOK_URL'));
    if (!target) { res.status(409).json({ error: 'Set an HTTPS website webhook in Settings first.' }); return; }
    const parsed = webhookSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: 'A confirmed report is required.' }); return; }
    const body = JSON.stringify({ type: 'gods-eye.report.published', version: 1, sentAt: new Date().toISOString(), report: parsed.data.report });
    if (Buffer.byteLength(body) > REPORT_WEBHOOK_MAX_BYTES) { res.status(413).json({ error: 'This report is too large for the webhook (1 MB).' }); return; }
    const owner = new AbortController(); req.on('close', () => { if (!res.writableEnded) owner.abort(); });
    try {
      if (hasWorkspaceLink(body) || !await permitted(parsed.data.mapPins, owner.signal, parsed.data.mapArticles)) {
        res.status(403).json({ error: 'A source does not permit publishing. Nothing was sent.' }); return;
      }
      const { status } = await deps.postWebhook(target, body, owner.signal);
      if (status < 200 || status >= 300) { res.status(502).json({ error: `Your website answered HTTP ${status}. Check it before sending again.` }); return; }
      res.json({ delivered: true, host: target.host, status });
    } catch { res.status(502).json({ error: 'Your website did not answer. Check it before sending again.' }); }
  });
}
