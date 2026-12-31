import { flowRowOf, flowRows, USUAL_WHEN, type FlowPass, type FlowPlan, type FlowRun, type FlowWay, type PlanShape } from '../../../shared/intelFlow';
import type { IntelWorkflow } from '../../../shared/intelWorkflow';

/** What the page says about the ways of a plan and about a run of its steps (owner, 24 Dec 2026). */
export const GROUP_NAME = 'Look from all sides', GROUP_WORDS = 'These do not wait for each other', LEADER = 'alco-executive-orchestrator', LEADER_NAME = 'Plan and answer';
type Node = PlanShape['nodes'][number];
export const stepTitle = (step: Pick<Node, 'role' | 'name'>) => step.role === LEADER && step.name === LEADER_NAME ? 'Plan' : step.name;
export const rowTitle = (row: Node[]) => row.length > 1 ? GROUP_NAME : row[0] ? stepTitle(row[0]) : '';
/** The name of the row where a way starts or ends: the steps of a group go together. */
export const placeName = (plan: PlanShape, id: string) => rowTitle(flowRows(plan.nodes)[flowRowOf(plan.nodes, id)] || []);
export const times = (count: number) => count === 1 ? '1 time' : `${count} times`;
const joined = (names: string[]) => names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
export const groupWords = (row: Node[]) => `${row.length} steps: ${joined(row.map(step => step.name))}.`;

/** A way back from this step. It leads to the first step after the plan, where the sources are found. */
export function withWayBack(graph: IntelWorkflow, from: string): IntelWorkflow {
  const rows = flowRows(graph.nodes), at = flowRowOf(graph.nodes, from), flow: FlowPlan = graph.flow || { back: [] };
  return { ...graph, flow: { ...flow, back: [...flow.back.filter(way => way.from !== from), { from, to: rows[at > 1 ? 1 : 0][0].id, when: USUAL_WHEN, max: 2 }] } };
}
export const changeWay = (graph: IntelWorkflow, from: string, change: Partial<FlowWay> | null): IntelWorkflow => ({ ...graph, flow: { ...graph.flow!, back: change ? graph.flow!.back.map(way => way.from === from ? { ...way, ...change } : way) : graph.flow!.back.filter(way => way.from !== from) } });
export const withDecision = (graph: IntelWorkflow, again: string | null): IntelWorkflow => { const { decide: _decide, ...flow } = graph.flow || { back: [] }; return { ...graph, flow: again ? { ...flow, decide: { again } } : flow }; };
export const stepByStep = (graph: IntelWorkflow, on: boolean): IntelWorkflow => { const { flow: _flow, ...rest } = graph; return on ? { ...rest, flow: { back: [] } } : rest; };
export const firstToFind = (graph: IntelWorkflow) => { const rows = flowRows(graph.nodes); return (rows[1] || rows[0])[0].id; };

export const clock = (ms: number) => { const seconds = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`; };
export const passTime = (pass: FlowPass, now: number) => Date.parse(pass.endedAt || new Date(now).toISOString()) - Date.parse(pass.startedAt);
const nth = (time: number) => `${time}${time % 10 === 1 && time % 100 !== 11 ? 'st' : time % 10 === 2 && time % 100 !== 12 ? 'nd' : time % 10 === 3 && time % 100 !== 13 ? 'rd' : 'th'} time`;
export type RunLine = { key: string; title: string; words: string; ms?: number; since?: number; state: FlowPass['state']; row: number; /** It ran again because the run came back. */ again: boolean; node: Node | null };
const passWords = (pass: FlowPass) => pass.state === 'running' ? 'It works now.' : pass.state === 'failed' ? 'It did not complete.' : pass.state === 'stopped' ? 'It was stopped.' : `${pass.sources ? `${pass.sources} ${pass.time > 1 ? 'more ' : ''}${pass.sources === 1 ? 'source' : 'sources'}. ` : ''}${pass.result || ''}`.trim();
/** The run in the order in which it went. The steps of a group that ran together are one line. */
export function runLines(plan: PlanShape, run: FlowRun): RunLine[] {
  const rows = flowRows(plan.nodes), lines: RunLine[] = [];
  for (let at = 0; at < run.passes.length; at++) {
    const pass = run.passes[at], row = flowRowOf(plan.nodes, pass.node); if (row < 0) continue;
    const together = rows[row].length > 1 ? run.passes.slice(at).filter((item, index, all) => all.slice(0, index + 1).every(near => rows[row].some(step => step.id === near.node) && near.time === pass.time)) : [pass], node = rows[row].length > 1 ? null : rows[row][0];
    const start = Math.min(...together.map(item => Date.parse(item.startedAt))), ended = together.every(item => item.endedAt), state = (['running', 'failed', 'stopped', 'done'] as const).find(kind => together.some(item => item.state === kind))!, failed = together.find(item => item.state === 'failed');
    lines.push({ key: `${pass.node}:${pass.time}:${at}`, row, node, state, again: pass.time > 1 && row === Math.min(...run.passes.filter(item => item.time === pass.time).map(item => flowRowOf(plan.nodes, item.node)).filter(place => place >= 0)),
      title: `${rowTitle(rows[row])}${pass.time > 1 ? `, ${nth(pass.time)}` : ''}`, words: node ? passWords(pass) : failed ? `${stepTitle(rows[row].find(step => step.id === failed.node)!)} did not complete.` : state === 'running' ? 'They work now.' : `${together.length} ${together.length === 1 ? 'step' : 'steps'}.`,
      ...(ended ? { ms: Math.max(...together.map(item => Date.parse(item.endedAt!))) - start } : { since: start }) });
    at += together.length - 1;
  }
  return lines;
}
export type PlaceState = 'later' | 'running' | 'done' | 'failed' | 'stopped' | 'waiting';
/** How a row of the drawing stands in this run. What a way back made old is open again until it ran again. */
export function rowState(plan: PlanShape, run: FlowRun, row: number): PlaceState {
  const steps = flowRows(plan.nodes)[row], newest = steps.map(step => [...run.passes].reverse().find(pass => pass.node === step.id));
  if (newest.some(pass => pass?.state === 'running')) return 'running';
  if (newest.some(pass => pass?.state === 'failed')) return 'failed';
  if (newest.some(pass => pass?.state === 'stopped')) return 'stopped';
  if (newest.some(pass => !pass)) return 'later';
  return row >= run.row && (run.state === 'running' || run.state === 'stopped') ? 'later' : 'done';
}
export const newestPass = (run: FlowRun, id: string) => [...run.passes].reverse().find(pass => pass.node === id);
export const resultOf = (run: FlowRun, id: string) => { const pass = newestPass(run, id); if (!pass) return ''; const often = run.passes.filter(item => item.node === id && item.state === 'done').length; return `${passWords(pass)}${often > 1 && pass.state === 'done' ? ` It ran ${times(often)}.` : ''}`; };

const day = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
export const timeWords = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
export function whenWords(iso: string, now = new Date()) {
  const date = new Date(iso), days = Math.round((day(now) - day(date)) / 86_400_000);
  return `${days === 0 ? 'Today' : days === 1 ? 'Yesterday' : date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) })}, ${timeWords(iso)}`;
}
/** One earlier run in a sentence. */
export function outcome(plan: PlanShape, run: FlowRun) {
  if (run.state === 'waiting') return 'It waits for you.';
  if (run.state === 'done') return run.decided === undefined && run.endedAt ? `Answered in ${clock(Date.parse(run.endedAt) - Date.parse(run.startedAt))}.` : 'Answered after your decision.';
  const last = [...run.passes].reverse().find(pass => pass.state !== 'done'), name = last && plan.nodes.find(step => step.id === last.node);
  return last?.state === 'failed' ? `${stepTitle(name!)} did not complete.` : name ? `It stopped at ${stepTitle(name)}.` : 'It stopped before the answer.';
}
