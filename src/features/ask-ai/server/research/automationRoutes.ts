import type { Express, Request, RequestHandler, Response } from 'express';
import { z } from 'zod';
import { ResearchAutomationStoreError, type AutomationCreateInput, type ResearchAutomationTask, type ResearchAutomationTaskDto } from './automationStore';
import type { ResearchAutomationRuntimeApi } from './automationRuntime';

const taskId = z.string().uuid();
const pauseResume = z.object({ action: z.enum(['pause', 'resume']) }).strict();

function parseTaskId(value: unknown) {
  const parsed = taskId.safeParse(value);
  if (!parsed.success) throw new ResearchAutomationStoreError('invalid_input', 'Invalid automation ID.');
  return parsed.data;
}

function taskDto(task: ResearchAutomationTask): ResearchAutomationTaskDto {
  const { connectionBinding: _hostOnlyBinding, ...dto } = task;
  return dto;
}

function sendError(res: Response, error: unknown) {
  if (error instanceof ResearchAutomationStoreError) {
    res.status(error.status).json({ error: error.message, code: error.code });
    return;
  }
  res.status(500).json({ error: 'Research automation request could not complete.' });
}

export interface ResearchAutomationRouteDeps {
  runtime: ResearchAutomationRuntimeApi;
  requireRead: RequestHandler;
  requireMutation: RequestHandler;
  assertOperator(actor: unknown): void;
}

export function registerResearchAutomationRoutes(app: Express, deps: ResearchAutomationRouteDeps) {
  const base = '/api/connectors/research/automations';
  const operator: RequestHandler = (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    // Connector agent keys authorize scoped provider reads, never operator-owned schedules or delegation.
    if (String(req.headers.authorization || '').startsWith('Bearer gek_v1.')) {
      res.status(403).json({ error: 'Operator access required.', code: 'operator_required' });
      return;
    }
    try { deps.assertOperator(req); next(); }
    catch { res.status(403).json({ error: 'Operator access required.', code: 'operator_required' }); }
  };

  app.get(base, deps.requireRead, operator, (_req, res) => {
    try { res.json({ tasks: deps.runtime.list().map(taskDto) }); }
    catch (error) { sendError(res, error); }
  });

  app.post(base, deps.requireMutation, operator, (req, res) => {
    try {
      // The encrypted store owns the full strict schema validation. Do not run or await a child here.
      const task = deps.runtime.create(req.body as AutomationCreateInput);
      res.status(201).json({ task: taskDto(task) });
    } catch (error) { sendError(res, error); }
  });

  app.patch(`${base}/:id`, deps.requireMutation, operator, (req, res) => {
    try {
      const id = parseTaskId(req.params.id);
      const body = pauseResume.safeParse(req.body);
      if (!body.success) throw new ResearchAutomationStoreError('invalid_input', 'Choose pause or resume.');
      const task = body.data.action === 'pause' ? deps.runtime.pause(id) : deps.runtime.resume(id);
      res.json({ task: taskDto(task) });
    } catch (error) { sendError(res, error); }
  });

  app.delete(`${base}/:id`, deps.requireMutation, operator, (req: Request, res: Response) => {
    try {
      const task = deps.runtime.cancel(parseTaskId(req.params.id));
      res.json({ task: taskDto(task) });
    } catch (error) { sendError(res, error); }
  });
}
