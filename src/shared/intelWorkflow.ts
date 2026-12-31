import { z } from 'zod';
import { flowPlanSchema, flowProblem } from './intelFlow';

export const INTEL_WORKFLOW_VERSION = 'intel-prompt-graph/v1' as const;
export const INTEL_ROLE_IDS = ['alco-executive-orchestrator', 'discovery-search-scout', 'source-evidence-verifier', 'data-document-analyst', 'entity-relationship-mapper', 'chronology-causality-analyst', 'adaptive-domain-specialist', 'builder-tool-operator', 'red-team-failure-auditor', 'synthesis-deliverable-compiler'] as const;
export const INTEL_WORKFLOW_MAX_CHARS = 1_600_000;
export const INTEL_BASE_PROMPT_MAX_CHARS = 150_000;
const id = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
export const EXPERTS_MIN = 2, EXPERTS_MAX = 10, EXPERT_TASK_MAX_CHARS = 600;
const modelId = z.string().trim().min(1).max(200), effortId = z.string().trim().min(1).max(30);
/** One expert of the Deep Think team. What is absent follows the team: its model and its level, and a kind of work and a
 * task that the plan chooses for the question (owner, 23 Dec 2026: "more customization with models used/reasoning"). */
const expertSeat = z.object({ role: z.enum(INTEL_ROLE_IDS).exclude(['alco-executive-orchestrator']).optional(), model: modelId.optional(), effort: effortId.optional(), task: z.string().max(EXPERT_TASK_MAX_CHARS).optional() }).strict();
export const intelWorkflowSchema = z.object({
  version: z.literal(INTEL_WORKFLOW_VERSION), name: z.string().trim().min(1).max(120),
  nativeExperts: z.boolean(),
  deepThink: z.object({ enabled: z.boolean(), count: z.number().int().min(EXPERTS_MIN).max(EXPERTS_MAX), concurrency: z.union([z.literal(1),z.literal(2),z.literal(3),z.literal(4),z.literal(8)]).optional(), model: modelId, effort: effortId, experts: z.array(expertSeat).max(EXPERTS_MAX).optional() }).strict().optional(),
  /** Present: the app runs the steps one at a time, with these ways. Absent: the model gets all steps at once. */ flow: flowPlanSchema.optional(),
  nodes: z.array(z.object({ id, name: z.string().trim().min(1).max(80), role: z.enum(INTEL_ROLE_IDS), prompt: z.string().max(1600), basePrompt: z.string().min(1).max(INTEL_BASE_PROMPT_MAX_CHARS).optional(), dependsOn: z.array(id).max(12), x: z.number().finite().min(-10000).max(10000), y: z.number().finite().min(-10000).max(10000) }).strict()).min(1).max(12),
}).strict().superRefine((graph, ctx) => {
  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  if (nodes.size !== graph.nodes.length) ctx.addIssue({ code: 'custom', message: 'Node IDs must be unique.' });
  if (graph.nodes.filter(node => node.role === 'alco-executive-orchestrator').length !== 1) ctx.addIssue({ code: 'custom', message: 'Keep exactly one step that plans and answers.' });
  const visiting = new Set<string>(), visited = new Set<string>();
  const visit = (key: string) => {
    if (visiting.has(key)) { ctx.addIssue({ code: 'custom', message: 'Workflow dependencies cannot contain a cycle.' }); return; }
    if (visited.has(key)) return;
    visiting.add(key);
    const node = nodes.get(key);
    for (const dependency of node?.dependsOn || []) {
      if (!nodes.has(dependency)) ctx.addIssue({ code: 'custom', message: 'Every dependency must refer to an existing node.' });
      else visit(dependency);
    }
    if (new Set(node?.dependsOn).size !== node?.dependsOn.length) ctx.addIssue({ code: 'custom', message: 'Dependencies must be unique.' });
    visiting.delete(key); visited.add(key);
  };
  for (const node of graph.nodes) visit(node.id);
  const wrongWay = graph.flow && flowProblem(graph.nodes, graph.flow); if (wrongWay) ctx.addIssue({ code: 'custom', message: wrongWay });
  if (JSON.stringify(graph).length > INTEL_WORKFLOW_MAX_CHARS) ctx.addIssue({ code: 'custom', message: 'Workflow exceeds its bounded full-prompt budget.' });
});
export type IntelWorkflow = z.infer<typeof intelWorkflowSchema>;
export type ExpertTeam = NonNullable<IntelWorkflow['deepThink']>;
export type ExpertSeat = NonNullable<ExpertTeam['experts']>[number];
export const DEFAULT_EXPERT_TEAM: ExpertTeam = { enabled: true, count: 8, concurrency: 2, model: 'gpt-6-luna', effort: 'xhigh' };
/** Every expert of the team with the model and level that it runs on. */
export function expertSeats(team: ExpertTeam) {
  return Array.from({ length: team.count }, (_, index) => { const seat = team.experts?.[index]; return { role: seat?.role, task: seat?.task?.trim() || undefined, model: seat?.model || team.model, effort: seat?.effort || team.effort }; });
}
/** The first choice of the team that this account does not offer now, or null. No other model takes its place. */
export function expertModelProblem(team: ExpertTeam, models: ReadonlyArray<{ id: string; name: string; efforts: string[] }>): string | null {
  const wrong = [{ model: team.model, effort: team.effort }, ...expertSeats(team)].findIndex(seat => !models.find(model => model.id === seat.model)?.efforts.includes(seat.effort));
  if (wrong < 0) return null;
  const seat = wrong ? expertSeats(team)[wrong - 1] : team, known = models.find(model => model.id === seat.model);
  return `${wrong ? `Expert ${wrong}` : 'The team of experts'} uses ${known?.name || seat.model} · ${seat.effort}. Your account does not offer this now. Choose another model under Workflow, Experts, or switch Deep Think off.`;
}
export function defaultIntelWorkflow(): IntelWorkflow {
  return { version: INTEL_WORKFLOW_VERSION, name: 'Research plan', nativeExperts: false, nodes: [
    { id: 'coordinator', name: 'Plan and answer', role: 'alco-executive-orchestrator', prompt: 'Decide what evidence the question needs. Keep a short plan and name what stays uncertain.', dependsOn: [], x: 0, y: 46 },
    { id: 'research', name: 'Find sources', role: 'discovery-search-scout', prompt: 'Find sources that answer the question. A source that only shares a word with it does not support it.', dependsOn: ['coordinator'], x: 240, y: 46 },
    { id: 'verify', name: 'Check the evidence', role: 'source-evidence-verifier', prompt: 'Check that a source says each claim before the answer is written. Name contradictions, missing evidence and sources that disagree.', dependsOn: ['research'], x: 480, y: 46 },
  ] };
}
export function orderedIntelNodes(graph: IntelWorkflow) {
  const validated = intelWorkflowSchema.parse(graph), output: IntelWorkflow['nodes'] = [], seen = new Set<string>();
  const visit = (node: IntelWorkflow['nodes'][number]) => { if (seen.has(node.id)) return; seen.add(node.id); for (const key of node.dependsOn) visit(validated.nodes.find(item => item.id === key)!); output.push(node); };
  validated.nodes.forEach(visit); return output;
}
