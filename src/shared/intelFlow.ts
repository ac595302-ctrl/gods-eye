import { z } from 'zod';

/** A research plan whose steps the app runs one at a time (owner, 24 Dec 2026): each step has its own result, a step can go
 * back when a condition holds, and the person can decide before the answer is written. */
const id = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
export const FLOW_WHEN_MAX = 300, FLOW_MOST_TIMES = 5, FLOW_MOST_PASSES = 60, FLOW_NOTE_MAX = 600;
export const flowPlanSchema = z.object({
  back: z.array(z.object({ from: id, to: id, when: z.string().trim().min(3).max(FLOW_WHEN_MAX), max: z.number().int().min(1).max(FLOW_MOST_TIMES) }).strict()).max(4),
  /** The person decides before the answer; "Look again" goes back to this step. */ decide: z.object({ again: id }).strict().optional(),
}).strict();
export type FlowPlan = z.infer<typeof flowPlanSchema>;
export type FlowWay = FlowPlan['back'][number];

const when = z.string().datetime();
const passSchema = z.object({ node: id, /** The first, second … time of this step in this run. */ time: z.number().int().min(1).max(FLOW_MOST_PASSES), state: z.enum(['running', 'done', 'failed', 'stopped']), startedAt: when, endedAt: when.optional(),
  /** What it found, in one sentence. */ result: z.string().max(400).optional(), sources: z.number().int().nonnegative().optional(), /** It went back after this pass. */ back: z.boolean().optional(),
  /** What the later steps read; the newest pass of a step keeps it until the answer is written. */ text: z.string().max(8_000).optional() }).strict();
export const flowRunSchema = z.object({
  state: z.enum(['running', 'waiting', 'done', 'stopped', /** A later turn of the chat goes on with it. */ 'continued']), question: z.string().max(4_000), startedAt: when, endedAt: when.optional(),
  /** The row of steps that comes next. */ row: z.number().int().min(0).max(13), /** The steps of this round start at this pass: what stands before it ran before the last way back. */ since: z.number().int().min(0).max(FLOW_MOST_PASSES).optional(), passes: z.array(passSchema).max(FLOW_MOST_PASSES),
  /** Ways back that were used, and how often. */ used: z.array(z.object({ from: id, times: z.number().int().min(0).max(FLOW_MOST_TIMES) }).strict()).max(4),
  /** What is still open: a condition that held at the last time allowed. */ open: z.array(z.string().max(400)).max(6),
  decided: z.boolean().optional(), /** What the person said when they decided. */ note: z.string().max(FLOW_NOTE_MAX).optional(),
}).strict();
export type FlowRun = z.infer<typeof flowRunSchema>;
export type FlowPass = FlowRun['passes'][number];
export const flowChoiceSchema = z.object({ turnId: z.string().min(16).max(128), choice: z.enum(['on', 'again', 'resume']), note: z.string().trim().max(FLOW_NOTE_MAX).optional() }).strict();
export type FlowChoice = z.infer<typeof flowChoiceSchema>;

type Node = { id: string; role: string; dependsOn: string[] };
const LEADER = 'alco-executive-orchestrator';
/** The rows of the drawing, and the order of the run: the plan first, then each row; the steps of one row do not wait for
 * each other. The answer comes after the last row. */
export function flowRows<T extends Node>(nodes: T[]): T[][] {
  const at = new Map(nodes.map(node => [node.id, node])), depths = new Map<string, number>();
  const depth = (node: T): number => { const known = depths.get(node.id); if (known !== undefined) return known; depths.set(node.id, 0); const own = Math.max(-1, ...node.dependsOn.map(key => at.get(key)).filter((item): item is T => Boolean(item)).map(depth)) + 1; depths.set(node.id, own); return own; };
  const rows = new Map<number, T[]>();
  for (const node of nodes) { const row = node.role === LEADER ? 0 : Math.max(1, depth(node)); rows.set(row, [...rows.get(row) || [], node]); }
  return [...rows].sort(([a], [b]) => a - b).map(([, row]) => row);
}
export const flowRowOf = (nodes: Node[], key: string) => flowRows(nodes).findIndex(row => row.some(node => node.id === key));
/** Why a way of the plan cannot run, in words, or null. */
export function flowProblem(nodes: Node[], flow: FlowPlan): string | null {
  const row = (key: string) => flowRowOf(nodes, key);
  if (new Set(flow.back.map(way => way.from)).size !== flow.back.length) return 'A step can go back in one way only.';
  for (const way of flow.back) { if (row(way.from) < 1 || row(way.to) < 0) return 'A way back must start and end at a step of the plan.'; if (row(way.to) >= row(way.from)) return 'A way back must lead to an earlier step.'; }
  return flow.decide && row(flow.decide.again) < 0 ? '“Look again” must lead to a step of the plan.' : null;
}
/** The ways that still hold after the steps changed. */
export function flowThatHolds(nodes: Node[], flow: FlowPlan | undefined): FlowPlan | undefined {
  if (!flow) return undefined; const row = (key: string) => flowRowOf(nodes, key);
  return { back: flow.back.filter(way => row(way.from) > 0 && row(way.to) >= 0 && row(way.to) < row(way.from)), ...(flow.decide ? { decide: row(flow.decide.again) >= 0 ? flow.decide : { again: (flowRows(nodes)[1] || flowRows(nodes)[0])[0].id } } : {}) };
}
/** A condition as a line of the drawing says it: its first part. */
export const shortWhen = (text: string) => { const first = text.split(/[,;:.]/)[0].trim() || text.trim(); return first.length <= 44 ? first : first.split(/\s+/).reduce((line, word) => line.length + word.length < 40 ? `${line} ${word}`.trim() : line, ''); };
export const USUAL_WHEN = 'Two sources disagree, or a claim has no source';
/** The words on a way back, and on the way on when its condition does not hold. */
export const wayBackName = (when: string) => when === USUAL_WHEN ? 'Sources disagree' : shortWhen(when);
export const wayOnName = (when: string) => when === USUAL_WHEN ? 'Sources agree' : 'Settled';
/** A run without the long texts, for the screen. */
export const flowForScreen = (run: FlowRun): FlowRun => ({ ...run, passes: run.passes.map(({ text: _text, ...pass }) => pass) });
export const newFlowRun = (question: string, now = new Date()): FlowRun => ({ state: 'running', question: question.slice(0, 4_000), startedAt: now.toISOString(), row: 0, passes: [], used: [], open: [] });
/** The run as it goes on after the person's choice, or after it stopped. */
export function continueFlow(run: FlowRun, choice: FlowChoice, nodes: Node[], flow: FlowPlan): FlowRun {
  const { endedAt: _ended, note: _note, ...rest } = run, passes = run.passes.filter(pass => pass.state === 'done'), base: FlowRun = { ...rest, passes, state: 'running', ...(choice.note || choice.choice === 'resume' && run.note ? { note: choice.note || run.note } : {}) };
  if (choice.choice === 'on') return { ...base, decided: true, row: flowRows(nodes).length };
  if (choice.choice === 'again') return { ...base, decided: false, used: [], open: [], since: passes.length, row: Math.max(0, flowRowOf(nodes, flow.decide?.again || '')) };
  return base;
}
/** What a drawing of a plan needs. */
export type PlanShape = { name: string; nodes: { id: string; name: string; role: import('./intelWorkflow').IntelWorkflow['nodes'][number]['role']; dependsOn: string[] }[]; flow?: FlowPlan };
/** One run as the list of runs shows it. */
export type SavedFlowRun = { chatId: string; turnId: string; /** Its steps and ways, without the tasks: enough to draw it. */ shape: PlanShape; run: FlowRun };
