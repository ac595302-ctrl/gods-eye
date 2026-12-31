import express, { type Express, type Request, type RequestHandler, type Response } from 'express';
import { z } from 'zod';
import { AGENT_APPS, HUB_APPS, type HubApp } from '../../shared/hub';
import type { AgentLinks } from './agentLinks';
import { HubError } from './hubConnection';
import type { HubService } from './hubService';
import { hubRouteSchema, hubSettingsSchema } from './hubStore';
import type { AnswerDraft } from './answerDraft';
import type { SetupHelp } from './setupHelp';
import { modelChoiceInput } from '../../../ask-ai/server/research/oneAnswer';

/** The hub's routes (20 Dec 2026). All are the operator's own: an agent key is refused, and it reaches messages only
 * through the connector gateway, where a message waits for the person's yes. A pasted key is checked, saved sealed, and
 * never returned. Nothing here runs a model except `help`, on the person's question. */
const key = z.string().trim().min(10).max(400);
const connectInput = z.discriminatedUnion('app', [
  z.object({ app: z.literal('discord'), token: key }).strict(),
  z.object({ app: z.literal('telegram'), token: key }).strict(),
  z.object({ app: z.literal('slack'), token: key, appToken: key }).strict(),
  z.object({ app: z.literal('gmail'), account: z.string().trim().toLowerCase().email().max(254), token: z.string().min(16).max(40) }).strict(),
  z.object({ app: z.literal('bluesky'), account: z.string().trim().min(3).max(260), token: key }).strict(),
]);
const placeId = z.string().trim().min(1).max(300);
const owner = z.string().uuid();
const owners = z.object({ gmail: owner, discord: owner, telegram: owner, slack: owner, bluesky: owner }).partial().strict();
const sendInput = z.object({
  // A longer text gets the app's own answer, with its limit (hubTooLong).
  app: z.enum(HUB_APPS), placeId, owner, text: z.string().max(20_000), replyTo: z.string().max(300).optional(),
  link: z.object({ url: z.string().url().max(2000).refine(value => /^https?:/i.test(value)), title: z.string().trim().min(1).max(300), description: z.string().max(400).optional(), imageUrl: z.string().url().max(2000).refine(value => value.startsWith('https:')).optional() }).strict().optional(),
}).strict();
const readInput = z.object({ owners, ids: z.array(z.string().max(600)).max(400).optional(), all: z.boolean().optional(), app: z.enum(HUB_APPS).optional(), place: placeId.optional() }).strict();
const helpInput = z.object({ app: z.string().min(1).max(40), step: z.number().int().min(0).max(12).optional(), question: z.string().trim().min(1).max(1000), engine: z.string().min(1).max(40), model: z.string().min(1).max(120), effort: z.string().min(1).max(40).optional() }).strict();
const draftInput = z.object({ ...modelChoiceInput, app: z.enum(HUB_APPS), notes: z.string().trim().max(2000).optional(), message: z.object({ from: z.string().max(200), text: z.string().min(1).max(4000), title: z.string().max(300).optional() }).strict().optional() }).strict()
  .refine(input => Boolean(input.notes || input.message));
const permissions = z.object({ read: z.boolean(), prepare: z.boolean(), send: z.boolean() }).strict();

export type HubRouteDeps = {
  read: RequestHandler;
  mutate: RequestHandler;
  hub: () => HubService;
  agents: () => AgentLinks;
  /** Mail and Bluesky keep their keys with the owners that already hold them. Each checks the key first. */
  connectGmail(account: string, password: string): Promise<{ account: string }>;
  disconnectGmail(): Promise<void>;
  connectBluesky(handle: string, password: string): Promise<{ account: string }>;
  disconnectBluesky(): Promise<void>;
  help: SetupHelp;
  draft: AnswerDraft;
};

export function registerHubRoutes(app: Express, deps: HubRouteDeps) {
  const operatorOnly: RequestHandler = (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    if (/^Bearer gek_v1\./i.test(String(req.headers.authorization || ''))) { res.status(403).json({ error: 'This is for the person at this computer only.' }); return; }
    next();
  };
  const json = express.json({ limit: '64kb' });
  const run = (work: (req: Request, res: Response, signal: AbortSignal) => unknown): RequestHandler => async (req, res) => {
    const controller = new AbortController();
    res.on('close', () => { if (!res.writableEnded) controller.abort(); });
    try { const value = await work(req, res, controller.signal); if (!res.headersSent && !controller.signal.aborted) res.json(value ?? { ok: true }); }
    catch (error) {
      if (res.headersSent || controller.signal.aborted) return;
      if (error instanceof z.ZodError) { res.status(400).json({ error: 'Something is missing or is written wrong. Check the fields.' }); return; }
      const status = error instanceof HubError ? error.status : Number((error as { status?: number })?.status) || 500;
      if (status >= 500 && !(error instanceof HubError)) console.error('[hub] request failed:', error instanceof Error ? error.name : 'unknown');
      // 401 means "this window has no session" in the app; a refused key is the person's input.
      res.status(status === 401 ? 400 : status >= 400 && status < 600 ? status : 500).json({ error: error instanceof HubError || (error as { safe?: boolean })?.safe ? (error as Error).message : 'This did not work. Try again.' });
    }
  };
  const appOf = (req: Request): HubApp => { const app = HUB_APPS.find(entry => entry === req.params.app); if (!app) throw new HubError('This app is not known.', 404); return app; };
  const get = (path: string, work: Parameters<typeof run>[0]) => app.get(path, deps.read, operatorOnly, run(work));
  const post = (path: string, work: Parameters<typeof run>[0]) => app.post(path, deps.mutate, operatorOnly, json, run(work));

  get('/api/hub/inbox', () => deps.hub().inbox());
  get('/api/hub/state', () => ({ states: deps.hub().states() }));
  post('/api/hub/read', req => ({ counts: deps.hub().markRead(readInput.parse(req.body)) }));
  post('/api/hub/settings', req => ({ settings: deps.hub().setSettings(hubSettingsSchema.parse(req.body)) }));
  post('/api/hub/connect', async req => {
    const input = connectInput.parse(req.body);
    if (input.app === 'gmail') return deps.connectGmail(input.account, input.token.replace(/\s/g, ''));
    if (input.app === 'bluesky') return deps.connectBluesky(input.account.replace(/^@/, ''), input.token);
    return deps.hub().connect(input.app, input.app === 'slack' ? { token: input.token, appToken: input.appToken } : { token: input.token });
  });
  post('/api/hub/disconnect/:app', async req => {
    const target = appOf(req);
    if (target === 'gmail') await deps.disconnectGmail(); else if (target === 'bluesky') await deps.disconnectBluesky(); else deps.hub().disconnect(target);
    return { states: deps.hub().states() };
  });
  post('/api/hub/reconnect/:app', req => { const target = appOf(req); deps.hub().refresh(target); return { state: deps.hub().state(target) }; });
  get('/api/hub/places/:app', async req => {
    const service = deps.hub(), target = appOf(req), current = service.state(target).owner;
    if (!current || (req.query.owner !== undefined && owner.parse(req.query.owner) !== current)) throw new HubError('This connection changed. Reopen the conversation.', 409);
    const groups = await service.groups(target);
    if (service.state(target).owner !== current) throw new HubError('This connection changed. Reopen the conversation.', 409);
    return { groups, owner: current };
  });
  get('/api/hub/messages/:app/:place', (req, _res, signal) => {
    const service = deps.hub(), target = appOf(req);
    if (owner.parse(req.query.owner) !== service.state(target).owner) throw new HubError('This connection changed. Reopen the conversation.', 409);
    return service.messages(target, placeId.parse(req.params.place), typeof req.query.before === 'string' ? req.query.before.slice(0, 300) : undefined, signal);
  });
  post('/api/hub/send', async req => { const { app: target, owner: expected, ...input } = sendInput.parse(req.body); return { message: await deps.hub().send(target, input, expected) }; });
  post('/api/hub/route/:app/:place', req => { const { owner: expected, ...route } = hubRouteSchema.extend({ owner }).parse(req.body); return { route: deps.hub().setRoute(appOf(req), placeId.parse(req.params.place), route, expected) }; });
  get('/api/hub/shared', () => ({ links: deps.hub().sharedLinks() }));
  post('/api/hub/help', (req, _res, signal) => deps.help(helpInput.parse(req.body), signal));
  post('/api/hub/draft', (req, _res, signal) => deps.draft(draftInput.parse(req.body), signal));

  const agentOf = (req: Request) => { const found = AGENT_APPS.find(entry => entry === req.params.app); if (!found) throw new HubError('This app is not known.', 404); return found; };
  get('/api/hub/agents', () => ({ apps: deps.agents().states(), activity: deps.agents().activity(40) }));
  post('/api/hub/agents/:app/add', req => ({ app: deps.agents().add(agentOf(req), z.object({ write: z.boolean() }).strict().parse(req.body).write) }));
  post('/api/hub/agents/:app/permissions', req => ({ permissions: deps.agents().setPermissions(agentOf(req), permissions.parse(req.body)) }));
  post('/api/hub/agents/:app/check', req => deps.agents().check(agentOf(req)));
  post('/api/hub/agents/:app/open', req => deps.agents().open(agentOf(req)));
  post('/api/hub/agents/:app/remove', req => { deps.agents().remove(agentOf(req)); return { apps: deps.agents().states() }; });
  post('/api/hub/agents-stop', () => { deps.agents().stopAll(); return { apps: deps.agents().states(), activity: deps.agents().activity(40) }; });
}
