import { clip, describeStep, FLOW_LIMITS, flowName, stepKind, stepsWithoutInput, type Flow, type FlowStep, type FlowValue } from '../runtime/flowClient';

/** Small words for workflows: counts, choices, names, dates, and what the steps give in the end. */
const text = (value: FlowValue | undefined) => String(value ?? '').trim();
export const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
export const choice = (step: FlowStep, control: string) => stepKind(step.kind).controls[control]?.choices?.find(item => item.value === step.settings[control])?.label ?? text(step.settings[control]);
const MADE: Partial<Record<FlowStep['kind'], string>> = { report: 'the report', research: 'the answer', 'ask-model': 'the answer', 'people-places': 'the names', 'find-news': 'the stories', 'check-stocks': 'the prices', 'read-page': 'the page' };
/** What a step keeps, in words, before anything was read: "the report" for "the result of the step before". */
export function keptWords(before: readonly FlowStep[], step: FlowStep): string | undefined {
  if (step.kind !== 'save-memory' || step.settings.what === 'all') return undefined;
  const maker = [...before].reverse().find(item => MADE[item.kind]);
  return maker && MADE[maker.kind];
}
/** A step as a sentence in its place among the others. `words`: what its choices really give. */
export function sayStep(steps: readonly FlowStep[], index: number, words?: Record<string, Record<string, string>>): string {
  const step = steps[index], kept = keptWords(steps.slice(0, index), step);
  return describeStep(step).map(part => 'control' in part ? words?.[part.control]?.[String(step.settings[part.control])] || kept || part.text : part.text).join('');
}
export function host(address: string): string {
  try { return new URL(/^https?:/i.test(address) ? address : `https://${address}`).hostname.replace(/^www\./, ''); } catch { return 'the page'; }
}
/** What the person will have at the end of these steps. */
export type ResultKind = 'report' | 'alert' | 'timeline' | 'stocks' | 'map' | 'memory' | 'file' | 'answer' | 'news';
export function resultOf(steps: readonly FlowStep[]): ResultKind {
  const market = steps.some(step => step.kind === 'check-stocks' || step.kind === 'unusual-trading');
  // A report that is also kept in Memory is a report: what a person reads comes before where it is kept.
  for (const step of [...steps].reverse()) {
    if (step.kind === 'report') return 'report';
    if (step.kind === 'timeline') return 'timeline';
    if (step.kind === 'show-map') return 'map';
    if (step.kind === 'research' || step.kind === 'ask-model') return 'answer';
  }
  if (market) return 'stocks';
  const kept = [...steps].reverse().find(step => step.kind === 'save-memory' || step.kind === 'save-file');
  return kept ? kept.kind === 'save-memory' ? 'memory' : 'file' : steps.some(step => step.kind === 'tell-me') ? 'alert' : 'news';
}

/** The name until the person writes one says what it gives: "Report about Panama ports", "Timeline of Taiwan chips". */
export function autoName(flow: Pick<Flow, 'steps' | 'when'>): string {
  const { when, steps } = flow, first = steps[0], own = flowName(flow);
  if (when.kind === 'alert' && first && stepKind(first.kind).group !== 'get') return own === stepKind(first.kind).verb ? `${when.ruleName ? `After “${when.ruleName}”` : 'After an alert'}: ${own.toLowerCase()}` : own;
  const about = first?.kind === 'find-news' ? text(first.settings.words) : first && stepKind(first.kind).group === 'get' ? '' : when.kind === 'story' ? [...when.words, ...when.topics.map(topic => topic.toLowerCase())].slice(0, 3).join(', ') : '';
  if (!about) return own;
  const names: Partial<Record<ResultKind, string>> = { report: `Report about ${about}`, timeline: `Timeline of ${about}`, map: `Map of ${about}`, memory: `Keep news about ${about}`, alert: `Tell me about ${about}` };
  return clip(names[resultOf(steps)] || `News about ${about}`, FLOW_LIMITS.name);
}

/** What the workflow is about: its first step with its words, and what starts it when that gives the subject. */
export const subjectKey = ({ steps: [first], when }: Pick<Flow, 'steps' | 'when'>) => JSON.stringify([first?.kind, first?.settings.words, first?.settings.symbols, first?.settings.question, when.kind === 'story' ? [when.words, when.topics] : when.kind === 'alert' ? when.ruleName : '']);

/** Why the steps cannot stand in this order; null when they can. */
export function orderProblem(flow: Pick<Flow, 'steps' | 'when'>): string | null {
  const first = flow.steps[0];
  if (!first || !stepsWithoutInput(flow).length) return null;
  return `“${stepKind(first.kind).verb}” cannot be first: it works on what a step before it found.`;
}

// --- Dates in words -----------------------------------------------------------------------------------------------------------
const day = (time: number) => { const date = new Date(time); return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime(); };
export const clock = (time: number) => new Date(time).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
export function dayWord(time: number, now = Date.now()): string {
  const days = Math.round((day(time) - day(now)) / 86_400_000);
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  if (days === -1) return 'yesterday';
  const date = new Date(time);
  return days > 1 && days < 7 ? date.toLocaleDateString('en-GB', { weekday: 'long' }) : date.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
}
export const dayAndTime = (time: number, now = Date.now()) => `${dayWord(time, now)} at ${clock(time)}`;
export function ago(at: string | number | undefined, now = Date.now()): string {
  const time = typeof at === 'number' ? at : Date.parse(at || '');
  if (!Number.isFinite(time)) return '';
  const minutes = Math.round((now - time) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return plural(minutes, 'minute') + ' ago';
  if (minutes < 24 * 60) return plural(Math.round(minutes / 60), 'hour') + ' ago';
  const days = Math.round((day(now) - day(time)) / 86_400_000);
  return days === 1 ? 'yesterday' : days < 7 ? `${days} days ago` : new Date(time).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}
export const capital = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);
