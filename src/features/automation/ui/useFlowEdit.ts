import { useCallback, useEffect, useRef, useState } from 'react';
import { flowBlanks, flowName, needsModelAnswer, saveFlow, whenProblem, type Flow, type FlowListItem } from '../runtime/flowClient';
import { autoName, subjectKey } from './flowWords';

/**
 * A workflow in hand (21 Dec 2026). Every change is kept by itself, a moment after the last one and at once when the
 * person leaves; there is no Save button. A draft that nobody changed is not kept, so a look around leaves nothing behind.
 */
export type SaveState = 'new' | 'saving' | 'saved' | 'failed';
const WAIT = 600;
/** What stops its switch: an empty place, or a "when" without its time or words. */
export const stopsIt = (flow: Pick<Flow, 'steps' | 'when'>): string | null => whenProblem(flow.when) || flowBlanks(flow)[0]?.ask || (flow.steps.length ? null : 'What should it do? Add a step.');

export function useFlowEdit(start: Flow, startsSaved: boolean, onKept?: (flow: FlowListItem) => void) {
  // An untouched draft gets the name of this screen, which also says what starts it.
  const [flow, setFlow] = useState(() => start.name === flowName(start) ? { ...start, name: autoName(start) } : start), [state, setState] = useState<SaveState>(startsSaved ? 'saved' : 'new'), [problem, setProblem] = useState('');
  const acknowledged = useRef<Flow | null>(startsSaved && !(start as FlowListItem).old ? start : null);
  const latest = useRef(flow), dirty = useRef(false), timer = useRef<ReturnType<typeof setTimeout>>(undefined), here = useRef(true), stored = useRef(startsSaved), tell = useRef(onKept);
  tell.current = onKept;
  // The name follows the subject until the person writes one. A step more or less does not change a name that the person
  // has seen: "Report about Panama ports" stays that when it is also saved to Memory.
  const named = useRef(start.name !== flowName(start) && start.name !== autoName(start));

  /** The last write. While it works, an older one says nothing any more: only the last one knows whether all is saved. */
  const last = useRef<Promise<boolean>>(Promise.resolve(true));

  /** `keep`: also a draft that nobody changed. What ran belongs to the person's own workflows. */
  const save = useCallback((keep = false): Promise<boolean> => {
    clearTimeout(timer.current);
    if (keep && !stored.current) dirty.current = true;
    if (!dirty.current) return last.current;
    dirty.current = false;
    if (here.current) { setState('saving'); setProblem(''); }
    const mine: Promise<boolean> = saveFlow(latest.current, acknowledged).then(saved => {
      acknowledged.current = saved;
      stored.current = true;
      if (here.current && last.current === mine) { if (!dirty.current) setState('saved'); tell.current?.(saved); }
      return true;
    }, error => {
      if (last.current !== mine) return false;
      dirty.current = true;
      if (here.current) { setState('failed'); setProblem(error instanceof Error ? error.message : 'This change is not saved yet.'); }
      return false;
    });
    last.current = mine;
    return mine;
  }, []);
  const change = useCallback((next: Partial<Flow> | ((flow: Flow) => Partial<Flow>), now = false) => {
    const old = latest.current, part = typeof next === 'function' ? next(old) : next;
    if ('name' in part) named.current = Boolean(part.name?.trim());
    const flow: Flow = { ...old, ...part };
    if (!named.current && (!old.steps.length || subjectKey(flow) !== subjectKey(old))) flow.name = autoName(flow);
    // A switch cannot stay on over an empty place, or over a first AI model that nobody was asked about: it goes off, and
    // the card asks for what is missing.
    if (flow.when.kind === 'hand' || (flow.on && (stopsIt(flow) || needsModelAnswer(flow)))) flow.on = false;
    latest.current = flow; dirty.current = true;
    setFlow(flow);
    clearTimeout(timer.current);
    if (now) void save(); else timer.current = setTimeout(() => void save(), WAIT);
  }, [save]);
  useEffect(() => {
    here.current = true;
    return () => { here.current = false; if (dirty.current) void save(); };
  }, [save]);
  return { flow, change, save, state, problem, latest, acknowledged };
}
