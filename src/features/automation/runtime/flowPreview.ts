import { noJson } from '../../../shared/noJson';
import type { FlowPreviewNames, FlowPreviewRead, FlowPreviewRows } from '../server/flowPreviewRead';
import { FLOW_LIMITS, controlText, flowBlanks, stepKind, type Flow, type FlowItem, type FlowProblem, type FlowStep, type FlowValue } from './flowModel';
import { planned, problemOf, runStep, subjectOf, type FlowServices, type StepContext, type StepResult } from './flowSteps';
import { appFlowServices, collectNames, newsAsk, withOpen } from './flowServices';
import { countedWords, plural, publishersOf } from './flowText';

/**
 * The live result beside a step (22 Dec 2026). It runs the same step code as a run does, as a try, on services that read
 * only this computer: the Feed's own index, Memory, kept prices, and the inbox that is already here. It never asks a
 * provider or a model and never writes. A step that would do so says what it will read or do.
 *
 * Steps share their work: the result of the first step is read once for all the steps after it, and kept for half a
 * minute. A read stops when nobody waits for it any more, so typing on costs nothing.
 */
export type StepPreview = {
  /** What this step gives to the next one. */
  count: number;
  /** Everything that matches, also what the step does not keep. */
  total: number;
  /** This computer holds more than was counted. */
  atLeast?: true;
  /** How many publishers or apps the results come from. */
  sources: number;
  sentence: string;
  items: FlowItem[];
  /** Results of `count` that are not in `items`. */
  more: number;
  note?: string;
  /** The step reads nothing before it runs, or it would write or use a model: `sentence` says what it will do. */
  plan?: true;
  /** A required word is missing: the question to show. */
  ask?: string;
  problem?: FlowProblem;
  /** For a control, how many results each choice gives: `{ hours: { '24': 6, '72': 13 } }`. */
  choices?: Record<string, Record<string, number>>;
  /** For a control, what each choice keeps, in words: `{ what: { last: 'the report', all: 'the report and 5 stories' } }`. */
  choiceWords?: Record<string, Record<string, string>>;
};
/** Something that a step reads when it runs, and that is not on this computer now. */
class LaterOnly extends Error {}
type Worked = StepResult & { atLeast?: true; choices?: StepPreview['choices']; choiceWords?: StepPreview['choiceWords']; ask?: string; problem?: FlowProblem; /** Why the steps after it have nothing to show before a run. */ waits?: 'later' | 'blank' };

/** One read serves every step and every copy of a workflow that asks for the same thing. */
function ask<T>(asked: FlowPreviewRead | Omit<Extract<FlowPreviewRead, { read: 'news' }>, 'now'>, signal: AbortSignal): Promise<T> {
  const body = JSON.stringify(asked);
  return together(`read:${body}`, async inner => {
    const response = await fetch('/api/tools/flows/preview', { method: 'POST', credentials: 'same-origin', cache: 'no-store', signal: inner, headers: { 'Content-Type': 'application/json' }, body });
    const value = await response.json().catch(noJson) as T & { error?: string };
    if (!response.ok) throw new Error(value.error || 'This preview could not be read. Try again in a moment.');
    return value;
  }, signal);
}
const never = () => { throw new Error('A preview does not write.'); };
/** One step's services. `rows` is what the last read says about everything that matches. */
function localServices(step: FlowStep, facts: { rows?: FlowPreviewRows; note?: string }): FlowServices {
  const limit = Number(step.settings.count) || 20, once = new Map<string, Promise<unknown>>();
  // The counts of the choices run the same step again: its reads are made once.
  const only = <T,>(key: string, work: () => Promise<T>) => { if (!once.has(key)) once.set(key, work()); return once.get(key) as Promise<T>; };
  const linked = (items: FlowItem[], signal: AbortSignal) => {
    const wanted = items.filter(item => item.memory?.objectId || item.memory?.revisionId).map(item => ({ id: item.id, /* A name is its own name; only the others are asked for theirs. */ ...(item.kind === 'entity' || item.kind === 'place' ? {} : { objectId: item.memory?.objectId }), revisionId: item.memory?.revisionId })).filter(item => item.objectId || item.revisionId);
    return only(`names:${wanted.length}:${wanted[0]?.id || ''}`, () => wanted.length ? ask<FlowPreviewNames>({ read: 'names', items: wanted }, signal) : Promise.resolve<FlowPreviewNames>({ names: {}, places: {} }));
  };
  const services: FlowServices = {
    ...appFlowServices,
    async findNews(wanted, signal) {
      const found = await only('news', () => newsAsk(wanted).then(news => ask<FlowPreviewRows>({ read: 'news', ...news, limit, choices: (stepKind('find-news').controls.hours.choices || []).map(choice => Number(choice.value)) }, signal)));
      facts.rows = found;
      return found.items.map(withOpen);
    },
    async quotes(symbols, signal) {
      const found = await ask<FlowPreviewRows>({ read: 'prices', symbols }, signal);
      if (!found.items.length) throw new LaterOnly(`It will read the price of ${plural(symbols.length, 'stock')}. No price of them is on this computer yet.`);
      const dates = found.items.flatMap(item => item.at ? [Date.parse(item.at)] : []);
      facts.note = [dates.length && Date.now() - Math.min(...dates) > 3_600_000 && 'These are the last prices on this computer. It reads new ones when it runs.', step.settings.news && 'It will also read the newest stories about them.'].filter(Boolean).join(' ') || undefined;
      return found.items.map(withOpen);
    },
    companyNews: () => Promise.resolve([]),
    async trading(symbols, signal) {
      const found = await only('trading', () => ask<FlowPreviewRows>({ read: 'trading', symbols }, signal));
      if (!found.items.length) throw new LaterOnly(`It will compare the volume of ${plural(Math.min(symbols.length, 48), 'stock')} with normal days. No volume of them is on this computer yet.`);
      facts.note = 'These are the last volumes on this computer. It reads new ones when it runs.';
      return { checked: found.items.length, items: found.items.map(item => ({ ...withOpen(item), times: Number(item.figures?.find(figure => figure.label === 'Times normal')?.value) || 0 })) };
    },
    appItems: (wanted, signal) => only(`apps:${wanted.important}`, () => appFlowServices.appItems(wanted, signal)),
    async records(wanted, signal) {
      const found = await ask<FlowPreviewRows>({ read: 'records', ...wanted }, signal);
      facts.rows = found;
      return found.items.map(withOpen);
    },
    async names(items, signal) { return collectNames(items, new Map(Object.entries((await linked(items, signal)).names))); },
    async places(items, signal) { const { places } = await linked(items, signal); return items.map(item => item.place || !places[item.id] ? item : { ...item, place: places[item.id] }); },
    async newestCause(when, signal) {
      if (when.kind !== 'story') return appFlowServices.newestCause(when, signal);
      const words = when.words.length ? when.words.join(when.match === 'all' ? ' ' : ', ') : when.topics[0] || '';
      if (!words) return { items: [] };
      const { items } = await ask<FlowPreviewRows>({ read: 'news', ...await newsAsk({ words, hours: 720 }), limit: 1, choices: [] }, signal);
      return items.length ? { items: items.map(withOpen), cause: items[0].title } : { items: [] };
    },
    model: never, research: never, ask: never, saveReport: never, saveRecords: never, saveTimeline: never, saveFile: never, saveMap: never, tell: never, keepNews: items => Promise.resolve(items),
  };
  return services;
}
const reads: Partial<Record<FlowStep['kind'], string[]>> = { 'read-apps': ['hours'], 'keep-only': ['hours'], 'unusual-trading': ['times'], 'people-places': ['what'], 'save-memory': ['what'] };

async function work(flow: Flow, step: FlowStep, before: { input: FlowItem[]; follows: boolean; parts: StepContext['parts']; earlier: string[]; cause?: string; waits?: 'later' | 'blank' }, signal: AbortSignal): Promise<Worked> {
  const [blank] = flowBlanks({ steps: [step] });
  if (blank) return { items: before.input, preview: [], count: 0, sentence: blank.ask, ask: blank.ask, waits: 'blank' };
  // Nothing is read yet, so nothing is counted. A report has its title already, and Memory can name it.
  const unread = before.waits && before.input.every(item => item.plan) ? before.waits : undefined, names = step.kind === 'save-memory' && before.input.length > 0;
  if (unread && stepKind(step.kind).takes.length && step.kind !== 'research' && !names) return { items: step.kind === 'report' && unread === 'later' ? planned({ step, input: before.input }, 'report', subjectOf({ step, flow })).items.map(item => item.id === `plan:${step.id}` ? { ...item, by: step.id } : item) : before.input, preview: [], count: 0, plan: true, waits: unread, sentence: unread === 'blank' ? 'This waits for the words in the step before it.' : 'It will do this with what the steps before it find.' };
  if (step.kind === 'read-page') return { items: before.input, preview: [], count: 0, plan: true, waits: 'later', sentence: `It will read the page ${controlText(stepKind('read-page').controls.address, step.settings.address).text}.` };
  const facts: { rows?: FlowPreviewRows; note?: string } = {}, services = localServices(step, facts);
  const context = (changed: FlowStep): StepContext => ({ flow, step: changed, input: before.input, follows: before.follows && !before.waits, run: { id: 'preview', try: true, why: 'hand', startedAt: Date.now(), ...(before.cause ? { cause: before.cause } : {}) }, parts: before.parts, earlier: before.earlier, services, signal, progress: () => undefined });
  try {
    const result = await runStep(context(step)), rows = facts.rows, total = rows ? Math.max(rows.total, result.count) : result.total ?? result.count;
    const note = [rows && rows.total > result.count && !result.plan ? `${(rows.total - result.count).toLocaleString('en-US')} more matched; this step keeps ${result.count}.` : result.note, facts.note].filter(Boolean).join(' ') || undefined;
    let choices: StepPreview['choices'], choiceWords: StepPreview['choiceWords'];
    if (rows?.choices) choices = { [step.kind === 'find-news' ? 'hours' : 'kind']: rows.choices };
    else for (const control of reads[step.kind] || []) {
      const counts: Record<string, number> = {}, words: Record<string, string> = {};
      for (const choice of stepKind(step.kind).controls[control].choices || []) { const tried = await runStep(context({ ...step, settings: { ...step.settings, [control]: choice.value as FlowValue } })); counts[String(choice.value)] = tried.total ?? tried.count; words[String(choice.value)] = countedWords(tried.preview || []) + (unread && choice.value === 'all' ? ' and what the steps before it find' : ''); }
      choices = { ...choices, [control]: counts };
      if (step.kind === 'save-memory') choiceWords = { [control]: words };
    }
    if (unread && names) result.sentence = `It will keep ${choiceWords!.what[String(step.settings.what)]} in Memory.`;
    return { ...result, total, note, ...(before.waits && result.items.every(item => item.plan) ? { waits: before.waits } : {}), ...(rows?.atLeast ? { atLeast: true as const } : {}), ...(choices ? { choices } : {}), ...(choiceWords ? { choiceWords } : {}) };
  } catch (error) {
    if (signal.aborted) throw error;
    if (error instanceof LaterOnly) return { items: before.input, preview: [], count: 0, plan: true, waits: 'later', sentence: error.message };
    const problem = problemOf(error);
    return { items: before.input, preview: [], count: 0, sentence: problem.message, problem };
  }
}

// --- One read for everybody who waits for it -------------------------------------------------------------------------------
/** Kept for half a minute, at most 40 results: owner is this window, and a reload empties it. */
const KEEP_MS = 30_000, KEPT = 40;
type Shared = { at: number; waiting: number; done: boolean; stop: AbortController; result: Promise<unknown> };
const shared = new Map<string, Shared>();
async function together<T>(key: string, work: (signal: AbortSignal) => Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  let entry = shared.get(key);
  if (!entry || (entry.done && Date.now() - entry.at > KEEP_MS)) {
    const stop = new AbortController(), made: Shared = { at: Date.now(), waiting: 0, done: false, stop, result: work(stop.signal) };
    made.result.then(() => { made.done = true; }, () => { if (shared.get(key) === made) shared.delete(key); });
    entry = made;
  }
  shared.delete(key); shared.set(key, entry);
  for (const [old, value] of shared) { if (shared.size <= KEPT) break; if (value.done) shared.delete(old); }
  const own = entry;
  own.waiting += 1;
  try {
    return await new Promise<T>((resolve, reject) => {
      const leave = () => reject(signal.reason);
      signal.addEventListener('abort', leave, { once: true });
      (own.result as Promise<T>).then(resolve, reject).finally(() => signal.removeEventListener('abort', leave));
    });
  } finally {
    own.waiting -= 1;
    if (!own.waiting && !own.done) { own.stop.abort(); if (shared.get(key) === own) shared.delete(key); }
  }
}
/** What was kept is read again, for example after a story was hidden. */
export const forgetPreviews = () => shared.clear();

const latest = new Map<string, AbortController>();
/** What this step gives now, from data on this computer. A newer question about the same step ends the older one. */
export async function previewStep(flow: Flow, stepId: string, signal?: AbortSignal): Promise<StepPreview> {
  const last = flow.steps.findIndex(step => step.id === stepId);
  if (last < 0) throw new Error('This step is not in the workflow any more.');
  const slot = `${flow.id}:${stepId}`, own = new AbortController(), both = signal ? AbortSignal.any([signal, own.signal]) : own.signal;
  latest.get(slot)?.abort(new DOMException('A newer preview was asked for.', 'AbortError'));
  latest.set(slot, own);
  try {
    let key = JSON.stringify([flow.when.kind === 'story' || flow.when.kind === 'alert' ? flow.when : '']);
    let before: Parameters<typeof work>[2] = { input: [], follows: false, parts: [], earlier: [] }, result: Worked | null = null;
    if (flow.when.kind === 'story' || flow.when.kind === 'alert') {
      const started = await together(`start:${key}`, inner => localServices(flow.steps[0], {}).newestCause(flow.when, inner), both);
      before = { input: started.items, follows: started.items.length > 0, parts: [], earlier: [], ...(started.cause ? { cause: started.cause } : {}) };
    }
    for (const step of flow.steps.slice(0, last + 1)) {
      // With its ID: a result knows the step that gave it. The read behind it is shared by what it asks (`ask`), so a copy
      // of the workflow reads nothing again. The name counts only for the steps that write it.
      key = `${key}\n${step.id}${step.kind}${JSON.stringify([step.settings, stepKind(step.kind).group === 'get' ? '' : flow.name])}`;
      const input = before;
      result = await together(key, inner => work(flow, step, input, inner), both);
      before = { ...before, input: result.items, follows: true, earlier: [step.id, ...before.earlier], waits: result.waits, parts: result.part ? [...before.parts, { text: result.part }] : before.parts };
    }
    const found = result!, shown = (found.preview ?? found.items).slice(0, FLOW_LIMITS.preview);
    return {
      count: found.count, total: found.total ?? found.count, sources: publishersOf(found.preview ?? found.items).length, sentence: found.sentence, items: shown, more: found.plan ? 0 : Math.max(0, found.count - shown.length),
      ...(found.atLeast ? { atLeast: true as const } : {}), ...(found.note ? { note: found.note } : {}), ...(found.plan ? { plan: true as const } : {}), ...(found.ask ? { ask: found.ask } : {}), ...(found.problem ? { problem: found.problem } : {}), ...(found.choices ? { choices: found.choices } : {}), ...(found.choiceWords ? { choiceWords: found.choiceWords } : {}),
    };
  } finally { if (latest.get(slot) === own) latest.delete(slot); }
}
