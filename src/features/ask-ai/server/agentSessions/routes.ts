import type { Express, Request, RequestHandler, Response } from 'express';
import type { AgentEngineId } from '../../../../shared/agentSessions';
import { agentFailure, type AgentSessionHost } from './agentSessionHost';

export interface AgentSessionRouteDeps { host: AgentSessionHost; requireRead: RequestHandler; requireMutation: RequestHandler; assertOperator(actor: unknown): void }

/** One route set for both views (design §3). Operator only: a connector agent key never drives an agent session. */
export function registerAgentSessionRoutes(app: Express, deps: AgentSessionRouteDeps) {
  const { host } = deps, base = '/api/agent-sessions/:engine(codex|opencode)', chat = `${base}/sessions/:id`;
  const operator: RequestHandler = (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    if (String(req.headers.authorization || '').startsWith('Bearer gek_v1.')) { res.status(403).json({ error: 'Operator access required.' }); return; }
    try { deps.assertOperator(req); next(); } catch { res.status(403).json({ error: 'Operator access required.' }); }
  };
  const fail = (res: Response, error: unknown) => {
    const known = agentFailure(error);
    res.status(known?.status ?? 500).json({ error: known?.message ?? 'This did not work. Try again.' });
  };
  const read = [deps.requireRead, operator], mutate = [deps.requireMutation, operator];
  const engine = (req: Request) => req.params.engine as AgentEngineId;
  const words = (value: unknown, limit = 1024) => typeof value === 'string' ? value.slice(0, limit) : '';
  type Work = (req: Request, res: Response) => unknown;
  /** Sends what the host answers; nothing means "done". */
  const answer = (work: Work, status = 200): RequestHandler => async (req, res) => {
    try { const value = await work(req, res); if (!res.headersSent) res.status(status).json(value ?? { ok: true }); } catch (error) { if (!res.headersSent) fail(res, error); }
  };
  /** One long answer with events. The heartbeat keeps the connection; closing it lets go of the owner. */
  const stream = (open: (req: Request, write: (value: unknown) => void, end: () => void) => Promise<() => void> | (() => void)): RequestHandler => async (req, res) => {
    let stop: (() => void) | undefined, closed = false;
    const heartbeat = setInterval(() => { if (res.headersSent && !closed) res.write(': keep-alive\n\n'); }, 15_000);
    res.on('close', () => { closed = true; clearInterval(heartbeat); stop?.(); });
    const write = (value: unknown) => { if (!closed) res.write(`data: ${JSON.stringify(value)}\n\n`); };
    const head = () => { if (!res.headersSent) { res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' }); res.write(': open\n\n'); } };
    try {
      stop = await open(req, value => { head(); write(value); }, () => { head(); res.end(); });
      if (closed) stop(); else head();
    } catch (error) { clearInterval(heartbeat); if (!res.headersSent) fail(res, error); else res.end(); }
  };

  app.get(`${base}/capabilities`, ...read, answer((req, res) => { const owner = new AbortController(); res.on('close', () => owner.abort()); return host.capabilities(engine(req), owner.signal); }));
  app.get(`${base}/projects/folders`, ...read, answer(async req => ({ folders: await host.suggestFolders(words(req.query.path)) })));
  app.post(`${base}/projects`, ...mutate, answer(req => host.addProject(req.body?.path), 201));
  app.delete(`${base}/projects/:project`, ...mutate, answer(req => host.removeProject(req.params.project)));

  app.get(`${base}/sessions`, ...read, answer(req => host.list(engine(req), { search: words(req.query.search, 200), archived: req.query.archived === 'true', cursor: words(req.query.cursor, 120) || undefined })));
  app.get(`${base}/sessions/events`, ...read, stream((req, write) => host.watch(engine(req), write)));
  app.post(`${base}/sessions`, ...mutate, answer(req => host.create(engine(req), req.body), 201));
  app.get(chat, ...read, answer(req => host.open(engine(req), req.params.id)));
  app.patch(chat, ...mutate, answer(req => host.change(engine(req), req.params.id, req.body)));
  app.delete(chat, ...mutate, answer(req => host.remove(engine(req), req.params.id, req.query.copy === 'true')));
  app.get(`${chat}/events`, ...read, stream((req, write) => host.subscribe(engine(req), req.params.id, write)));
  app.post(`${chat}/fork`, ...mutate, answer(req => host.fork(engine(req), req.params.id), 201));
  app.post(`${chat}/send`, ...mutate, answer(async req => { await host.send(engine(req), req.params.id, req.body); return { accepted: true }; }, 202));
  app.post(`${chat}/interrupt`, ...mutate, answer(req => host.interrupt(engine(req), req.params.id)));
  app.post(`${chat}/compact`, ...mutate, answer(req => host.compact(engine(req), req.params.id, req.body)));
  app.post(`${chat}/rewind`, ...mutate, answer(req => host.rewind(engine(req), req.params.id, req.body?.item)));
  app.post(`${chat}/reply/:replyId`, ...mutate, answer(req => { host.reply(engine(req), req.params.id, req.params.replyId, req.body); }));
  app.get(`${chat}/review`, ...read, answer(req => host.review(engine(req), req.params.id)));
  app.post(`${chat}/review`, ...mutate, answer(req => host.decide(engine(req), req.params.id, req.body)));
  app.delete(`${chat}/copy`, ...mutate, answer(req => host.removeCopy(engine(req), req.params.id, req.query.sure === 'true')));
  app.get(`${chat}/folder`, ...read, answer(async req => ({ entries: await host.folder(engine(req), req.params.id, words(req.query.path)) })));
  app.get(`${chat}/file`, ...read, answer(req => host.file(engine(req), req.params.id, words(req.query.path))));
  app.post(`${chat}/terminal`, ...mutate, answer(req => host.openTerminal(engine(req), req.params.id), 201));
  app.get(`${chat}/terminal/:terminal`, ...read, stream((req, write, end) => host.attachTerminal(engine(req), req.params.id, req.params.terminal, text => write({ text }), end)));
  app.post(`${chat}/terminal/:terminal`, ...mutate, answer(req => { host.runInTerminal(engine(req), req.params.id, req.params.terminal, req.body?.line); }));
}
