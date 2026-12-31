import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { forgetPreviews, makeStep, previewStep, usesModel, type Flow, type FlowItem, type FlowStep, type FlowWhen, type StepPreview } from '../runtime/flowClient';
import { choice, keptWords, plural, sayStep } from './flowWords';

/**
 * The live result of each step, for its card and for the large view beside it (22 Dec 2026). The engine reads only this
 * computer: no provider, no model, nothing written. A changed word is read 200 ms after the last key; until the new
 * result is there, the old one stays with the words that it belongs to, so nothing flashes.
 */
export type StepView = {
  /** `ask`: an empty place. `later`: only a run knows. `none`: looked, and there is nothing. */
  state: 'ask' | 'reading' | 'ready' | 'later' | 'none' | 'failed';
  /** The one line on the step's card. */
  line: string;
  /** The step as it was when this was read. */
  step: FlowStep;
  items: FlowItem[];
  /** What the step works on: the last results before it. */
  before: FlowItem[]; beforeCount: number;
  found?: StepPreview;
  /** The step as a sentence, with what its choices really give: "Save the report to Memory". */
  sentence: string;
  choiceWords?: StepPreview['choiceWords'];
};
type Kept = { step: FlowStep; preview?: StepPreview; failed?: string };
const EMPTY: Record<string, Kept> = {};
const noStop = (sentence: string) => sentence.replace(/\.\s*$/, '');

// "Try again" on a result that did not load: every step in view is read once more.
let turn = 0;
const turns = new Set<() => void>(), nowTurn = () => turn, onTurn = (listener: () => void) => { turns.add(listener); return () => { turns.delete(listener); }; };
export async function readStepsAgain() { await forgetPreviews(); turn += 1; for (const listener of turns) listener(); }

/** Reads these steps of a workflow. `wait`: how long after a change, so typing does not read each key. */
function useRead(flow: Flow | null, ids: string[], wait: number): Record<string, Kept> {
  const [kept, setKept] = useState(EMPTY), first = useRef(true), again = useSyncExternalStore(onTurn, nowTurn, nowTurn);
  const asked = flow ? JSON.stringify([ids, flow.when, flow.steps.map(step => [step.id, step.kind, step.settings])]) : '';
  useEffect(() => {
    if (!flow || !ids.length) return;
    const owner = new AbortController(), put = (step: FlowStep, value: Omit<Kept, 'step'>) => { if (!owner.signal.aborted) setKept(old => ({ ...old, [step.id]: { step, ...value } })); };
    const timer = setTimeout(() => {
      for (const step of flow.steps) if (ids.includes(step.id)) void previewStep(flow, step.id, owner.signal).then(preview => put(step, { preview }), error => put(step, { failed: error instanceof Error ? error.message : 'This could not be read now.' }));
    }, first.current ? 0 : wait);
    first.current = false;
    return () => { clearTimeout(timer); owner.abort(); };
  }, [asked, again]);
  return kept;
}

function viewOf(flow: Pick<Flow, 'when' | 'steps'>, index: number, step: FlowStep, kept: Kept | undefined, before: FlowItem[], beforeCount: number, started: FlowItem[] = []): StepView {
  // Each new story goes on the same timeline: the stories of the last week show how it looks.
  const line7 = step.kind === 'timeline' && started.length ? [...started].sort((a, b) => (Date.parse(a.at || '') - Date.parse(b.at || '')) * (step.settings.order === 'oldest' ? 1 : -1)) : null;
  const found = kept?.preview, kind = keptWords(flow.steps.slice(0, index), step), choiceWords = found?.choiceWords || (kind ? { what: { [String(step.settings.what)]: kind } } : undefined);
  const base = { step: kept?.step || step, sentence: sayStep([...flow.steps.slice(0, index), step], index, choiceWords), ...(choiceWords ? { choiceWords } : {}), items: line7 || found?.items || [], before, beforeCount, ...(found ? { found } : {}) };
  if (!kept) return { ...base, state: 'reading', line: '' };
  if (!found) return { ...base, state: 'failed', line: kept.failed || '' };
  if (found.ask) return { ...base, state: 'ask', line: found.ask };
  if (found.problem) return { ...base, state: 'failed', line: found.problem.message };
  const starts = (flow.when.kind === 'story' || flow.when.kind === 'alert') && !index, some = (one: string, many?: string) => beforeCount ? plural(beforeCount, one, many) : '';
  const line = ((): string => {
    switch (step.kind) {
      case 'find-news': return found.count ? `Right now: ${plural(found.count, 'story', 'stories')}${found.sources > 1 ? ` from ${found.sources} publishers` : ''}` : `Nothing in your feed from the last ${choice(base.step, 'hours')}`;
      case 'timeline': return starts ? 'Adds each new story to one timeline' : found.count ? `${plural(found.count, 'moment')}, ${step.settings.order === 'oldest' ? 'oldest' : 'newest'} first` : 'Sorts the results by their date';
      case 'keep-only': return !beforeCount ? 'Drops what does not match' : found.count === beforeCount ? `Keeps all ${beforeCount}` : `Keeps ${found.count} of ${beforeCount}`;
      case 'report': return usesModel(step) ? some('source') ? `Written from ${some('source')}` : 'Written from the results' : some('source') ? `A list of ${some('source')}` : 'A list of the results';
      case 'save-memory': return starts ? 'Keeps each new story' : 'For every feature to find';
      case 'save-file': return step.settings.format === 'csv' ? some('row') ? `A table with ${some('row')}` : 'A table of the results' : 'A text of the results';
      case 'show-map': return found.count && beforeCount ? `${found.count} of ${beforeCount} have a place` : 'Shows the results that have a place';
      case 'tell-me': return 'A note in the app';
      case 'research': return 'Looks on the web and in Memory';
      case 'ask-model': return some('result') ? `Works with ${some('result')}` : 'Works with the results before it';
      default: return noStop(found.sentence);
    }
  })();
  const gives = ['report', 'save-memory', 'save-file', 'tell-me'].includes(step.kind);
  return { ...base, line, state: found.count || (gives && beforeCount) ? 'ready' : found.plan || gives ? 'later' : 'none' };
}

export function useStepViews(flow: Flow, start: StartView | null): StepView[] {
  const kept = useRead(flow, flow.steps.map(step => step.id), 200), started = start?.items;
  return useMemo(() => {
    // One new story starts one run: the newest real one stands for it.
    let before: FlowItem[] = started?.slice(0, 1) || [], beforeCount = before.length;
    return flow.steps.map((step, index) => {
      const view = viewOf(flow, index, step, kept[step.id], before, beforeCount, index ? [] : started);
      if (view.items.length) { before = view.items; beforeCount = view.found?.count || view.items.length; }
      else if (view.state === 'none') { before = []; beforeCount = 0; }
      return view;
    });
  }, [kept, started, flow.steps, flow.when]);
}
/** What an offered step would give in its place among the steps that are there. */
export function useOfferedView(flow: Flow, offered: FlowStep | null, at: number, last: StepView | undefined): StepView | null {
  const whole = useMemo(() => offered ? { ...flow, steps: [...flow.steps.slice(0, at), offered, ...flow.steps.slice(at)] } : null, [flow, offered, at]), kept = useRead(whole, offered ? [offered.id] : [], 0);
  if (!offered) return null;
  const items = last?.items.length ? last.items : last?.before || [];
  return viewOf(flow, at, offered, kept[offered.id], items, last?.items.length ? last.found?.count || items.length : last?.beforeCount || 0);
}

// --- The stories that would have started it --------------------------------------------------------------------------------
const START = 'the-start';
/** A story start as a question about the last seven days: the same words as "Find news", the same reading. */
function startFlow(when: FlowWhen): [Flow | null, string[]] {
  const words = when.kind === 'story' ? when.words.length ? when.words.join(when.match === 'all' ? ' ' : ', ') : when.topics[0] || '' : '';
  if (!words) return [null, []];
  const step = { ...makeStep('find-news', { words, hours: 168, count: 20 }), id: START };
  return [{ id: START, name: 'Start', steps: [step], when: { kind: 'hand' }, on: false, allowModelAlone: false, model: null, createdAt: 0, updatedAt: 0, origin: { kind: 'made' } }, [START]];
}
export type StartView = { words: string; state: 'reading' | 'ready' | 'failed'; items: FlowItem[]; total: number };
export function useStartView(when: FlowWhen): StartView | null {
  const [flow, ids] = startFlow(when), kept = useRead(flow, ids, 200)[START];
  return useMemo(() => !flow ? null : { words: String(kept?.step.settings.words || flow.steps[0].settings.words), state: kept?.preview ? 'ready' : kept?.failed ? 'failed' : 'reading', items: kept?.preview?.items || [], total: kept?.preview?.total || 0 }, [kept, flow?.steps[0].settings.words]);
}
