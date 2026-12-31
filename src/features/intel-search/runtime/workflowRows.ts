import { dependencyDepths } from '../../../components/flow/stageFlowLayout';
import { orderedIntelNodes, type IntelWorkflow } from '../../../shared/intelWorkflow';
import { flowThatHolds } from '../../../shared/intelFlow';
import { arrangeInColumns } from './workflowDraft';

export type Step = IntelWorkflow['nodes'][number];
/** Side by side there is room for three. */
export const MOST_BESIDE = 3;
export const leaderOf = (graph: IntelWorkflow) => graph.nodes.find(step => step.role === 'alco-executive-orchestrator')!;

/** The steps as a person reads them: from top to bottom, and side by side where neither waits for the other. The step that
 * plans and answers is not in a row: it stands at both ends (owner, 23 Dec 2026). */
export function stepRows(graph: IntelWorkflow): Step[][] {
  const lead = leaderOf(graph).id, depths = dependencyDepths(graph.nodes), rows = new Map<number, Step[]>();
  for (const step of orderedIntelNodes(graph)) {
    if (step.id === lead) continue;
    const at = Math.max(1, depths.get(step.id) || 0);
    rows.set(at, [...(rows.get(at) || []), step]);
  }
  return [...rows].sort(([first], [second]) => first - second).map(([, row]) => row);
}

/** A plan with these rows: each step uses what the whole row above it found. */
export function withRows(graph: IntelWorkflow, rows: Step[][]): IntelWorkflow {
  const lead = leaderOf(graph), kept = rows.filter(row => row.length);
  const nodes = arrangeInColumns([{ ...lead, dependsOn: [] }, ...kept.flatMap((row, at) => row.map(step => ({ ...step, dependsOn: at ? kept[at - 1].map(before => before.id) : [lead.id] })))]);
  // A way that lost its step, or that would go forward now, leaves with the change.
  const { flow, ...rest } = graph, ways = flowThatHolds(nodes, flow); return { ...rest, nodes, ...(ways ? { flow: ways } : {}) };
}

const without = (rows: Step[][], id: string) => rows.map(row => row.filter(step => step.id !== id));
/** In a row of its own above the row with this number; the number of rows puts it last. */
export const placeBetween = (rows: Step[][], step: Step, at: number) => { const left = without(rows, step.id); return [...left.slice(0, at), [step], ...left.slice(at)].filter(row => row.length); };
/** Beside the steps of this row. */
export const placeBeside = (rows: Step[][], step: Step, at: number) => without(rows, step.id).map((row, index) => index === at ? [...row, step] : row).filter(row => row.length);
export const takeOut = (rows: Step[][], id: string) => without(rows, id).filter(row => row.length);

/** Where a step can go from where it stands. What is not possible is absent. */
export function movesOf(rows: Step[][], step: Step): { up?: Step[][]; down?: Step[][]; beside?: Step[][] } {
  const at = rows.findIndex(row => row.some(item => item.id === step.id)), alone = rows[at]?.length === 1;
  if (at < 0) return {};
  return {
    ...(alone && at === 0 ? {} : { up: placeBetween(rows, step, alone ? at - 1 : at) }),
    ...(alone && at === rows.length - 1 ? {} : { down: placeBetween(rows, step, alone ? at + 2 : at + 1) }),
    ...(alone && at > 0 && rows[at - 1].length < MOST_BESIDE ? { beside: placeBeside(rows, step, at - 1) } : {}),
  };
}
