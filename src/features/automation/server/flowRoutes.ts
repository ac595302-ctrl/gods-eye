import express, { type Express, type RequestHandler, type Response } from 'express';
import type { OneAnswerService } from '../../ask-ai/server/research/oneAnswer';
import type { Flow, FlowItem, FlowStepRun } from '../runtime/flowModel';
import { answerTask, draftFlow, type FlowAuthority } from './flowAnswers';
import { previewAsk, type FlowPreviewNames, type FlowPreviewRead, type FlowPreviewRows } from './flowPreviewRead';
import { FLOW_ITEMS_BYTES, FlowError, type FlowRunEnd, type FlowStore } from './flowStore';

/** Reads what this computer holds, on the read worker (`flowPreviewRead.ts`). */
export type FlowPreviewReader = (ask: FlowPreviewRead, signal: AbortSignal) => Promise<FlowPreviewRows | FlowPreviewNames>;

/** Workflows and automations (21 Dec 2026): the saved list, runs and their results. Operator only: an agent key has its own
 * tools and cannot start or change an automation. Only `answer` and `draft` use a model, one call for each request. */
export function registerFlowRoutes(app: Express, deps: { read: RequestHandler; mutate: RequestHandler; store: () => FlowStore; models?: OneAnswerService; eligible?: FlowAuthority; preview?: FlowPreviewReader }) {
  const operatorOnly: RequestHandler = (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    if (String(req.headers.authorization || '').startsWith('Bearer gek_v1.')) { res.status(403).json({ error: 'Workflows belong to the person who uses the app, not to an agent key.' }); return; }
    next();
  };
  const read = [deps.read, operatorOnly], mutate = [deps.mutate, operatorOnly, express.json({ limit: FLOW_ITEMS_BYTES * 2 })];
  const answer = (res: Response, work: () => unknown) => {
    try { res.json(work()); }
    catch (error) {
      if (error instanceof FlowError) { res.status(error.status).json({ error: error.message }); return; }
      console.error('Workflow request failed:', error instanceof Error ? error.message : error);
      res.status(500).json({ error: 'The app could not do that. Try again.' });
    }
  };
  const name = (value: unknown) => { const text = String(value || ''); if (!/^[\w:.-]{4,200}$/.test(text)) throw new FlowError('This request has no usable identity.'); return text; };
  const store = deps.store;

  /** One model call; it stops when the window stops the run or goes away. */
  const ask = (work: (models: OneAnswerService | undefined, body: unknown, signal: AbortSignal) => Promise<unknown>): RequestHandler => async (req, res) => {
    const stop = new AbortController();
    res.on('close', () => { if (!res.writableEnded) stop.abort(); });
    try { res.json(await work(deps.models, req.body, stop.signal)); }
    catch (error) {
      if (stop.signal.aborted) { res.end(); return; }
      const problem = error as { status?: number; safe?: boolean; name?: string; message?: string };
      if (!problem.safe && problem.name !== 'ZodError') console.error('Workflow model call failed:', problem.message);
      res.status(problem.name === 'ZodError' ? 400 : problem.status || 502).json({ error: problem.safe ? problem.message : problem.name === 'ZodError' ? 'This request cannot be read.' : 'The model did not answer. Try again in a moment.' });
    }
  };
  app.post('/api/tools/flows/answer', ...mutate, ask((models, body, signal) => answerTask(models, body, signal, deps.eligible)));
  app.post('/api/tools/flows/draft', ...mutate, ask(async (models, body, signal) => ({ draft: await draftFlow(models, body, signal) })));

  /** The live result beside a step: a read of this computer's data, which stops when the window asks for something newer. */
  app.post('/api/tools/flows/preview', ...read, express.json({ limit: '64kb' }), async (req, res) => {
    const stop = new AbortController(), wanted = previewAsk(req.body, Date.now());
    res.on('close', () => { if (!res.writableEnded) stop.abort(); });
    if (!wanted || !deps.preview) { res.status(wanted ? 503 : 400).json({ error: 'This preview cannot be read.' }); return; }
    try { const found = await deps.preview(wanted, stop.signal); if (!stop.signal.aborted) res.json(found); }
    catch (error) {
      if (stop.signal.aborted) { res.end(); return; }
      console.error('Workflow preview failed:', error instanceof Error ? error.message : error);
      res.status(503).json({ error: 'The app is busy with another read. Try again in a moment.' });
    }
  });

  app.get('/api/tools/flows', ...read, (_req, res) => answer(res, () => ({ flows: store().list() })));
  app.get('/api/tools/flows/runs', ...read, (req, res) => answer(res, () => ({ runs: store().runs(req.query.flow ? name(req.query.flow) : undefined) })));
  app.get('/api/tools/flows/runs/:id', ...read, (req, res) => answer(res, () => { const run = store().run(name(req.params.id)); if (!run) throw new FlowError('This run is no longer kept.', 404); return { run }; }));
  app.post('/api/tools/flows/runs', ...mutate, (req, res) => answer(res, () => store().begin(req.body?.flow as Flow, Array.isArray(req.body?.input) ? req.body.input as FlowItem[] : [], name(req.body?.owner))));
  app.post('/api/tools/flows/runs/claim', ...mutate, (req, res) => answer(res, () => ({ work: store().claim(name(req.body?.owner)) })));
  app.post('/api/tools/flows/runs/release', ...mutate, (req, res) => answer(res, () => ({ released: store().release(name(req.body?.owner)) })));
  app.post('/api/tools/flows/runs/:id/renew', ...mutate, (req, res) => answer(res, () => { store().renew(name(req.params.id), name(req.body?.owner)); return { ok: true }; }));
  app.post('/api/tools/flows/runs/:id/step', ...mutate, (req, res) => answer(res, () => {
    const step = req.body?.step as FlowStepRun | undefined;
    if (!step || typeof step.stepId !== 'string') throw new FlowError('This step cannot be read.');
    store().step(name(req.params.id), name(req.body?.owner), step, Array.isArray(req.body?.items) ? req.body.items as FlowItem[] : []);
    return { ok: true };
  }));
  app.post('/api/tools/flows/runs/:id/end', ...mutate, (req, res) => answer(res, () => {
    const end = req.body?.end as FlowRunEnd | undefined;
    if (!end || !['done', 'failed', 'stopped', 'needs-you'].includes(end.state)) throw new FlowError('This run cannot end like this.');
    return { run: store().end(name(req.params.id), name(req.body?.owner), { ...end, sentence: String(end.sentence || '').slice(0, 1_000), seen: Array.isArray(end.seen) ? end.seen.map(String) : [] }) };
  }));
  app.post('/api/tools/flows/runs/:id/resume', ...mutate, (req, res) => answer(res, () => ({ work: store().resume(name(req.params.id), name(req.body?.owner), { ...(req.body?.from ? { from: String(req.body.from) } : {}), allow: req.body?.allow === true, ...(req.body?.flow ? { flow: req.body.flow as Flow } : {}) }) })));
  app.post('/api/tools/flows/runs/:id/stop', ...mutate, (req, res) => answer(res, () => ({ run: store().stop(name(req.params.id)) })));
  app.post('/api/tools/flows/:id/fresh', ...mutate, (req, res) => answer(res, () => ({ ids: store().fresh(name(req.params.id), Array.isArray(req.body?.ids) ? req.body.ids.map(String) : []) })));
  app.put('/api/tools/flows/:id', ...mutate, (req, res) => answer(res, () => { if (req.body?.id !== req.params.id) throw new FlowError('This workflow has no usable identity.'); const { change, createOnly, expected, ...flow } = req.body as Flow & { expected?: Flow; createOnly?: boolean; change?: { by?: unknown; count?: unknown } }; return { flow: store().save(flow as Flow, typeof change?.by === 'string' && Number.isSafeInteger(change.count) ? { by: change.by.slice(0, 80), count: change.count as number } : undefined, createOnly === true, expected) }; }));
  app.delete('/api/tools/flows/:id', ...mutate, (req, res) => answer(res, () => { store().remove(name(req.params.id), req.body?.expected as Flow | undefined); return { ok: true }; }));
}
