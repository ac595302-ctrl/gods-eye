import type { LucideIcon } from 'lucide-react';
import { ClipboardCheck, FileSpreadsheet, ListOrdered, Network, Newspaper, Search, ShieldQuestion } from 'lucide-react';
import { defaultIntelWorkflow, type IntelWorkflow } from '../../../shared/intelWorkflow';
import { flowRows, USUAL_WHEN } from '../../../shared/intelFlow';
import { leaderOf, stepRows, withRows, type Step } from '../runtime/workflowRows';
import { STEP_KINDS, type IntelRole } from './stepKinds';

export type Plan = { id: string; name: string; does: string; Icon: LucideIcon; rows: IntelRole[][]; /** The app runs its steps one at a time, with these ways between them. */ flow?: IntelWorkflow['flow'] };
const find: IntelRole = 'discovery-search-scout', check: IntelRole = 'source-evidence-verifier', events: IntelRole = 'chronology-causality-analyst', links: IntelRole = 'entity-relationship-mapper', files: IntelRole = 'data-document-analyst', count: IntelRole = 'builder-tool-operator', doubt: IntelRole = 'red-team-failure-auditor';
/** Plans that are ready to use. The first one is what the app starts with. */
export const PLANS: Plan[] = [
  { id: 'research', name: 'Research plan', does: 'Finds sources and checks each claim.', Icon: ClipboardCheck, rows: [[find], [check]] },
  { id: 'quick', name: 'Quick answer', does: 'Finds sources and answers.', Icon: Search, rows: [[find]] },
  { id: 'timeline', name: 'What happened when', does: 'Puts the events in order.', Icon: ListOrdered, rows: [[find], [events], [check]] },
  { id: 'links', name: 'Who is connected', does: 'Maps people, organizations and places.', Icon: Network, rows: [[find], [links], [check]] },
  { id: 'figures', name: 'Figures and tables', does: 'Reads files and calculates.', Icon: FileSpreadsheet, rows: [[find], [files], [count], [check]] },
  { id: 'claim', name: 'Test a claim', does: 'Argues against it before it answers.', Icon: ShieldQuestion, rows: [[find], [check], [doubt]] },
  { id: 'report', name: 'Full report', does: 'Looks from all sides, goes back when sources disagree, and asks you before it answers.', Icon: Newspaper, rows: [[find], [events, links, files], [check]], flow: { back: [{ from: check, to: find, when: USUAL_WHEN, max: 2 }], decide: { again: find } } },
];
const kindStep = (role: IntelRole): Step => ({ id: role, name: STEP_KINDS[role].name, role, prompt: STEP_KINDS[role].task, dependsOn: [], x: 0, y: 0 });
export const newStep = (role: IntelRole): Step => ({ ...kindStep(role), id: crypto.randomUUID() });

/** The steps of a ready plan. Who works on the question is another choice, so it stays. */
export function planGraph(plan: Plan, graph: IntelWorkflow): IntelWorkflow {
  const { flow: _ways, ...rest } = graph, base = { ...rest, name: plan.name, nodes: defaultIntelWorkflow().nodes }, steps = plan.id === 'research' ? base : withRows(base, plan.rows.map(row => row.map(kindStep)));
  return plan.flow ? { ...steps, flow: plan.flow } : steps;
}
const text = (step: Step) => [step.role, step.name, step.prompt, step.basePrompt || ''];
const waysKey = ({ nodes, flow }: IntelWorkflow) => { const place = (id: string) => flowRows(nodes).map(row => row.findIndex(step => step.id === id)).flatMap((at, row) => at < 0 ? [] : [[row, at]]); return flow ? [flow.back.map(way => [place(way.from), place(way.to), way.when, way.max]), flow.decide ? place(flow.decide.again) : null] : null; };
export const stepsKey = (graph: IntelWorkflow) => JSON.stringify([text(leaderOf(graph)), stepRows(graph).map(row => row.map(text)), waysKey(graph)]);
/** The ready plan that these steps are, or none when a person changed them. */
export const planOf = (graph: IntelWorkflow) => { const key = stepsKey(graph); return PLANS.find(plan => stepsKey(planGraph(plan, graph)) === key); };
