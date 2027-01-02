import express, { type Express, type RequestHandler, type Response } from 'express';
import { z } from 'zod';
import type { BlueskyPost, BlueskyThread } from './blueskyFeed';
import { readXMoreReplies, readXThread, X_POST_ID, xProblem } from './xFeed';
import { XEnhancementChanged, type XReading } from './xReading';

/** X without an account: the switch, the people followed, their posts, and one post with its conversation. Nothing here
 * writes to X. Mounted by blueskyFeed.ts, which owns the shelf, the served posts and their way into Memory. */
export function registerXRoutes(app: Express, deps: { read: RequestHandler; mutate: RequestHandler; x: XReading; fetchJson: (url: string, signal?: AbortSignal) => Promise<unknown>;
  serve(posts: BlueskyPost[]): BlueskyPost[]; present(posts: BlueskyPost[]): Promise<BlueskyPost[]>; keep(posts: BlueskyPost[]): void }) {
  const { x } = deps, body = express.json({ limit: '4kb' }), PAGE = 30;
  const refuse = (res: Response, error: unknown) => { const known = xProblem(error); res.status(known.problem === 'not_found' ? 404 : known.problem === 'wait' ? 429 : 502).json({ error: known.message, problem: known.problem }); };
  const off = (res: Response) => { if (x.status().on) return false; res.status(409).json({ error: 'Reading X without an account is off.', problem: 'off' }); return true; };
  app.get('/api/social/x', deps.read, (_req, res) => { res.setHeader('Cache-Control', 'no-store'); res.json(x.status()); });
  app.post('/api/social/x/enhance', deps.mutate, body, async (req, res) => {
    if (off(res)) return;
    if (req.body?.confirmBilledRead !== true || /^Bearer gek_v1\./i.test(String(req.headers.authorization || '')))
      return void res.status(403).json({ error: 'Confirm this billed read from the app.' });
    const input = z.object({ confirmBilledRead: z.literal(true), revision: z.number().int().nonnegative(),
      handles: z.array(z.string().min(1).max(15)).min(1).max(40) }).strict().safeParse(req.body);
    if (!input.success) return void res.status(400).json({ error: 'Review the selected X sources before confirming this search.' });
    try { res.json(await x.enhance(input.data.revision, input.data.handles)); }
    catch (error) {
      if (error instanceof XEnhancementChanged) return void res.status(409).json({ error: error.message });
      const limited = xProblem(error).problem === 'wait' || (error as {code?:string})?.code === 'rate_limited';
      res.status(limited ? 429 : 503).json({error: limited ? 'X API is cooling down. Free reading stays on.' :
        'Could not add API results. Check the X Bearer Token in Settings and X read access. Free reading stays on.'});
    }
  });
  app.post('/api/social/x/reading', deps.mutate, body, (req, res) => {
    const input = z.object({ on: z.boolean() }).strict().safeParse(req.body);
    if (!input.success) return void res.status(400).json({ error: 'Choose on or off.' });
    try { x.turn(input.data.on); if (input.data.on) x.shelf(); res.json(x.status()); } catch { res.status(500).json({ error: 'The choice could not be saved.' }); }
  });
  app.post('/api/social/x/sources', deps.mutate, body, (req, res) => {
    const input = z.object({ handles: z.array(z.string().trim().min(1).max(300)).max(40).nullable() }).strict().safeParse(req.body);
    if (!input.success) return void res.status(400).json({ error: 'Enter up to 40 public X source handles, or restore the defaults.' });
    try { x.setSources(input.data.handles); res.json(x.status()); } catch (error) { refuse(res, error); }
  });
  app.post('/api/social/x/people', deps.mutate, body, async (req, res) => {
    const input = z.object({ account: z.string().trim().min(1).max(300) }).strict().safeParse(req.body);
    if (!input.success) return void res.status(400).json({ error: 'Type a name such as @nasa, or paste the address of the account on X.' });
    if (off(res)) return;
    try { await x.follow(input.data.account); res.json(x.status()); } catch (error) { refuse(res, error); }
  });
  app.post('/api/social/x/people/local', deps.mutate, body, (req, res) => {
    const input = z.object({ accounts: z.array(z.string().trim().min(1).max(300)).min(1).max(40) }).strict().safeParse(req.body);
    if (!input.success) return void res.status(400).json({ error: 'Enter up to 40 public X accounts.' });
    if (off(res)) return;
    try { x.followLocal(input.data.accounts); res.json(x.status()); } catch (error) { refuse(res, error); }
  });
  app.delete('/api/social/x/people/:handle', deps.mutate, (req, res) => { x.unfollow(String(req.params.handle)); res.json(x.status()); });
  app.get('/api/social/x/following', deps.read, async (req, res) => {
    if (off(res)) return;
    try {
      const { posts, silent } = await x.following(req.query.refresh === '1' && !req.query.cursor), only = String(req.query.handle || '').toLowerCase();
      const list = only ? posts.filter((post) => (post.via || post.handle).toLowerCase() === only) : posts, from = Math.max(0, Math.min(Number.parseInt(String(req.query.cursor || '0'), 10) || 0, list.length));
      res.setHeader('Cache-Control', 'no-store');
      res.json({ posts: await deps.present(deps.serve(list.slice(from, from + PAGE))), cursor: from + PAGE < list.length ? String(from + PAGE) : null, silent });
    } catch (error) { refuse(res, error); }
  });
  const threads = new Map<string, { at: number; value: BlueskyThread }>();
  app.get('/api/social/x/thread', deps.read, async (req, res) => {
    const id = String(req.query.uri || '').match(X_POST_ID)?.[1], cursor = typeof req.query.cursor === 'string' ? req.query.cursor.slice(0, 2000) : '';
    if (!id) return void res.status(400).json({ error: 'Not an X post.' });
    if (off(res)) return;
    try {
      res.setHeader('Cache-Control', 'no-store');
      if (cursor) { const more = await readXMoreReplies(id, cursor, deps.fetchJson); deps.keep(more.replies.map((node) => node.post)); return void res.json(more); }
      let held = threads.get(id);
      if (!held || Date.now() - held.at > 2 * 60_000) {
        held = { at: Date.now(), value: await readXThread(id, deps.fetchJson) };
        threads.set(id, held); if (threads.size > 60) threads.delete(threads.keys().next().value!);
        // The post and its public replies join Memory as the conversation read now.
        deps.keep([held.value.post, ...held.value.replies.map((node) => node.post)]);
      }
      const [post] = await deps.present(deps.serve([held.value.post])); deps.serve(held.value.replies.map((node) => node.post));
      res.json({ ...held.value, post });
    } catch (error) { refuse(res, error); }
  });
}
