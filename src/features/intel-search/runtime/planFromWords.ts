import { EXPERTS_MAX, EXPERTS_MIN, EXPERT_TASK_MAX_CHARS, DEFAULT_EXPERT_TEAM, INTEL_ROLE_IDS, type ExpertSeat, type IntelWorkflow } from '../../../shared/intelWorkflow';
import { leaderOf, stepRows, withRows, type Step } from './workflowRows';

/** "Describe it" (owner, 23 Dec 2026): a person says in plain words how the research must go, and a model that the person
 * chose writes the steps. This file has the rules for that text: what counts as a step, which words are too long, what
 * stays from the plan that is there. The model only proposes; nothing of it is used before the person presses "Use". */
export const PLAN_WORDS_MAX = 4_000, PLAN_STEPS_MAX = 11, PLAN_TEXT_MAX = 40_000;
type Role = (typeof INTEL_ROLE_IDS)[number];
/** The short word that a model writes for each kind of step. The app plans and answers by itself, so that is no step here. */
export const PLAN_KINDS: Readonly<Record<string, Role>> = {
  find: 'discovery-search-scout', check: 'source-evidence-verifier', files: 'data-document-analyst', links: 'entity-relationship-mapper', order: 'chronology-causality-analyst',
  specialist: 'adaptive-domain-specialist', calculate: 'builder-tool-operator', doubt: 'red-team-failure-auditor', write: 'synthesis-deliverable-compiler',
};
export const kindWord = (role: Role) => Object.keys(PLAN_KINDS).find(word => PLAN_KINDS[word] === role) || 'specialist';
export type PlanExperts = { mode: 'one' | 'helpers' | 'team'; count?: number; model?: string; effort?: string; seats?: { role?: Role; task?: string; model?: string; effort?: string }[] };
export type PlanLine = { type: 'plan'; name?: string; lead?: string; experts?: PlanExperts } | { type: 'step'; keep?: string; role?: Role; name?: string; task?: string; row?: number };

const words = (value: unknown, most: number) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, most).trim() || undefined : undefined;
const whole = (value: unknown) => { const number = typeof value === 'string' && value.trim() ? Number(value) : value; return typeof number === 'number' && Number.isFinite(number) ? Math.round(number) : undefined; };
const kindOf = (value: unknown): Role | undefined => { const key = typeof value === 'string' ? value.trim().toLowerCase() : ''; return Object.hasOwn(PLAN_KINDS, key) ? PLAN_KINDS[key] : undefined; };
const present = <T extends object>(value: T): T => Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as T;

function expertsOf(value: unknown): PlanExperts | undefined {
  const given = value && typeof value === 'object' ? value as Record<string, unknown> : {}, mode = given.mode;
  if (mode !== 'one' && mode !== 'helpers' && mode !== 'team') return undefined;
  if (mode !== 'team') return { mode };
  const seats = (Array.isArray(given.seats) ? given.seats : []).slice(0, EXPERTS_MAX).map(item => { const seat = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>; return present({ role: kindOf(seat.kind), task: words(seat.task, EXPERT_TASK_MAX_CHARS), model: words(seat.model, 200), effort: words(seat.effort, 30) }); });
  const count = whole(given.count) ?? (seats.length || undefined);
  return present({ mode, count: count === undefined ? undefined : Math.min(EXPERTS_MAX, Math.max(EXPERTS_MIN, count, Math.min(seats.length, EXPERTS_MAX))), model: words(given.model, 200), effort: words(given.effort, 30), seats: seats.some(seat => Object.keys(seat).length) ? seats : undefined });
}
/** What one JSON object of the model means here. An unknown kind and an object without a use give nothing. */
export function planLines(value: unknown): PlanLine[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
  const given = value as Record<string, unknown>;
  // Some models put the whole plan in one object.
  if (Array.isArray(given.steps)) return [...planLines({ plan: given.plan ?? given.name, lead: given.lead, experts: given.experts }), ...given.steps.flatMap(planLines)];
  const row = whole(given.row), keep = words(given.keep, 64), role = kindOf(given.kind);
  if (keep || role) return [present({ type: 'step' as const, keep, role, name: words(given.name, 80), task: words(given.task, 1600), row })];
  const plan = present({ type: 'plan' as const, name: words(given.plan, 120), lead: words(given.lead, 1600), experts: expertsOf(given.experts) });
  return Object.keys(plan).length > 1 ? [plan] : [];
}

/** Reads the objects out of a text that is still being written. Words, commas, a code fence and an array around them are
 * passed over, and a brace inside a quoted text does not end an object. */
export function planReader() {
  let held = '', at = 0, start = -1, depth = 0, quoted = false, escaped = false;
  return (piece: string): PlanLine[] => {
    held += piece; const found: PlanLine[] = [];
    for (; at < held.length; at++) {
      const sign = held[at];
      if (quoted) { if (escaped) escaped = false; else if (sign === '\\') escaped = true; else if (sign === '"') quoted = false; continue; }
      if (sign === '"' && depth) quoted = true;
      else if (sign === '{') { if (!depth++) start = at; }
      else if (sign === '}' && depth && !--depth) { try { found.push(...planLines(JSON.parse(held.slice(start, at + 1)))); } catch { /* Not an object after all. */ } start = -1; }
    }
    // Only the object that is not finished is kept.
    if (start < 0) { held = ''; at = 0; } else if (start) { held = held.slice(start); at -= start; start = 0; }
    return found;
  };
}

export type PlanMark = 'new' | 'changed' | 'same';
export type ProposedPlan = { graph: IntelWorkflow; marks: Record<string, PlanMark>; /** Names of the steps that a changed plan leaves out. A plan that keeps no step is another plan, and has none. */ gone: string[]; /** What the person must know before the plan is used. */ notes: string[]; experts: boolean };
type OfferedModel = { id: string; name: string; efforts: string[] };
type Drawing = { plan?: Extract<PlanLine, { type: 'plan' }>; steps: { step: Step; row: number }[] };

/** The steps in the order of their rows. A step without a row number stands after the one before it. */
function drawing(base: IntelWorkflow, lines: readonly PlanLine[], tag: string, taskOf: (role: Role) => { name: string; task: string }): Drawing {
  const result: Drawing = { steps: [] }, used = new Set<string>(), lead = leaderOf(base).id; let row = 0;
  for (const line of lines) {
    if (line.type === 'plan') { result.plan = { ...result.plan, ...line }; continue; }
    const kept = line.keep && line.keep !== lead && !used.has(line.keep) ? base.nodes.find(node => node.id === line.keep) : undefined;
    if (!kept && !line.role || result.steps.length >= PLAN_STEPS_MAX) continue;
    row = line.row !== undefined && line.row > 0 ? line.row : row + 1;
    const role = line.role || kept!.role, usual = taskOf(role);
    if (kept) {
      used.add(kept.id);
      // Instructions that a person wrote for this step stay with it. A step of another kind has its own.
      const { basePrompt, ...rest } = kept, step: Step = { ...rest, ...(basePrompt && role === kept.role ? { basePrompt } : {}), role, name: line.name || (role === kept.role ? kept.name : usual.name), prompt: line.task || (role === kept.role ? kept.prompt : usual.task) };
      result.steps.push({ step, row });
    } else result.steps.push({ step: { id: `${tag}-${result.steps.length + 1}`, name: line.name || usual.name, role, prompt: line.task || usual.task, dependsOn: [], x: 0, y: 0 }, row });
  }
  return result;
}

/** The plan of these lines, or null when they hold no step. It works on a part of the lines too, so a plan is drawn while
 * the model still writes. `base` is the plan that the model read and the person saw; the marks compare with it. `tag` names
 * the new steps of this press, so no step takes over what was kept for another one. */
export function proposePlan(base: IntelWorkflow, lines: readonly PlanLine[], options: { tag: string; taskOf(role: Role): { name: string; task: string }; /** The models that a team can use; empty while they are not known. */ models?: readonly OfferedModel[]; team?: boolean }): ProposedPlan | null {
  const { plan, steps } = drawing(base, lines, options.tag, options.taskOf);
  if (!steps.length) return null;
  const rows = new Map<number, Step[]>(), notes: string[] = [], lead = leaderOf(base);
  for (const { step, row } of steps) rows.set(row, [...(rows.get(row) || []), step]);
  const drawn = withRows({ ...base, name: plan?.name || base.name, nodes: base.nodes.map(node => node.id === lead.id && plan?.lead ? { ...node, prompt: plan.lead } : node) }, [...rows].sort(([first], [second]) => first - second).map(([, row]) => row));
  const graph = { ...drawn, ...expertPlan(base, plan?.experts, options, notes) }, before = new Map(base.nodes.map(node => [node.id, node])), now = new Set(graph.nodes.map(node => node.id));
  const markOf = (step: Step): PlanMark => { const old = before.get(step.id); return !old ? 'new' : old.name === step.name && old.prompt === step.prompt && old.role === step.role ? 'same' : 'changed'; };
  return { graph, notes, marks: Object.fromEntries(graph.nodes.map(step => [step.id, markOf(step)])), gone: steps.some(({ step }) => before.has(step.id)) ? stepRows(base).flat().filter(step => !now.has(step.id)).map(step => step.name) : [], experts: whoWorks(graph) !== whoWorks(base) };
}
const whoWorks = (graph: IntelWorkflow) => JSON.stringify(graph.deepThink?.enabled ? graph.deepThink : graph.nativeExperts);
/** Who works on it, only when the words asked for it. A model that this account does not offer is named, never replaced in silence. */
function expertPlan(base: IntelWorkflow, asked: PlanExperts | undefined, { models = [], team = true }: { models?: readonly OfferedModel[]; team?: boolean }, notes: string[]): Partial<IntelWorkflow> | null {
  if (!asked) return null;
  const now = base.deepThink?.enabled ? 'team' : base.nativeExperts ? 'helpers' : 'one', off = base.deepThink ? { deepThink: { ...base.deepThink, enabled: false } } : {};
  if (asked.mode !== 'team') return asked.mode === now ? null : { ...off, nativeExperts: asked.mode === 'helpers' };
  if (!team) { notes.push('Your words ask for a team of experts. That needs a Codex model in your chat, so the plan has no team.'); return null; }
  const before = base.deepThink || DEFAULT_EXPERT_TEAM;
  const chosen = (model: string | undefined, effort: string | undefined, whose: string): { model?: string; effort?: string } => {
    if (!model && !effort) return {};
    const known = model ? models.find(item => item.id === model || item.name.toLowerCase() === model.toLowerCase()) : undefined;
    if (model && !known) { notes.push(`Your account does not offer the model “${model}” for ${whose}, so it uses the model of the team.`); return {}; }
    const levels = known?.efforts || models.find(item => item.id === before.model)?.efforts || [];
    return present({ model: known?.id, effort: effort && levels.includes(effort) ? effort : known ? known.efforts.includes(before.effort) ? before.effort : known.efforts.at(-1) : undefined });
  };
  const own = chosen(asked.model, asked.effort, 'the team'), seats = (asked.seats || []).map((seat, index): ExpertSeat => present({ role: seat.role as ExpertSeat['role'], task: seat.task, ...chosen(seat.model, seat.effort, `expert ${index + 1}`) }));
  const { experts: _former, ...rest } = before;
  return { deepThink: { ...rest, enabled: true, count: asked.count ?? Math.max(EXPERTS_MIN, seats.length || before.count), ...own, ...(seats.some(seat => Object.keys(seat).length) ? { experts: seats } : {}) } };
}

/** The plan that is there, as the model reads it: no instructions that a person wrote for a step, only that there are some. */
export const planForModel = (graph: IntelWorkflow) => ({
  name: graph.name, lead: leaderOf(graph).prompt, experts: graph.deepThink?.enabled ? { mode: 'team', count: graph.deepThink.count } : { mode: graph.nativeExperts ? 'helpers' : 'one' },
  steps: stepRows(graph).flatMap((row, index) => row.map(step => ({ id: step.id, row: index + 1, kind: kindWord(step.role), name: step.name, task: step.prompt }))),
});
