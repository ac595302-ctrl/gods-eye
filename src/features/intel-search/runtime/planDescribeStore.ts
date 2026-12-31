import { create } from 'zustand';
import type { IntelWorkflow } from '../../../shared/intelWorkflow';
import { noJson } from '../../../shared/noJson';
import { planForModel, type PlanLine } from './planFromWords';

/** One "Describe it" at a time, kept while the person looks at the chat or at another feature. The words stay until a plan
 * from them is used, so a failure or a stop costs nothing of what was written. */
export type PlanChoice = { engine: string; model: string; effort: string };
type Drawn = { /** The plan that the model read. */ base: IntelWorkflow; lines: PlanLine[]; tag: string; said: string; by: string; began: number; ms?: number };
type State = {
  words: string; state: 'idle' | 'writing' | 'ready'; error: string; drawn: Drawn | null; /** The drawing before this one, which a stop or a failure brings back. */ earlier: Drawn | null;
  say(words: string): void; draw(ask: { base: IntelWorkflow; choice: PlanChoice; by: string; team: boolean }): Promise<void>; stop(): void; clear(): void;
};
let run: AbortController | null = null;
const FAILED = 'The model did not answer. Try again, or choose another model.';

async function readLines(response: Response, take: (line: Record<string, unknown>) => void) {
  const reader = response.body!.getReader(), decoder = new TextDecoder(); let rest = '';
  for (;;) {
    const { value, done } = await reader.read(); rest += decoder.decode(value, { stream: !done });
    const lines = rest.split('\n'); rest = done ? '' : lines.pop()!;
    for (const line of lines) if (line.trim()) take(JSON.parse(line));
    if (done) return;
  }
}

export const usePlanDescribe = create<State>((set, get) => ({
  words: '', state: 'idle', error: '', drawn: null, earlier: null,
  say(words) { set({ words, error: '' }); },
  async draw({ base, choice, by, team }) {
    const said = get().words.trim(); if (!said || get().state === 'writing') return;
    const own = run = new AbortController(), earlier = get().drawn, began = Date.now(), drawn: Drawn = { base, lines: [], tag: `d${began.toString(36)}`, said, by, began };
    set({ state: 'writing', error: '', drawn, earlier });
    const mine = () => run === own && !own.signal.aborted;
    try {
      const response = await fetch('/api/intel/plan', { method: 'POST', credentials: 'same-origin', signal: own.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ words: said, team, plan: planForModel(base), ...choice }) });
      if (!response.ok || !response.body) { const body = await response.json().catch(noJson); throw Error(body.error || FAILED); }
      let ended = false;
      await readLines(response, line => {
        if (!mine()) return;
        if (line.type === 'error') throw Error(String(line.error || FAILED));
        if (line.type === 'end') { ended = true; set({ state: 'ready', words: '', earlier: null, drawn: { ...drawn, lines: line.lines as PlanLine[], ms: Date.now() - began } }); }
        else set(now => ({ drawn: { ...drawn, lines: [...now.drawn!.lines, line as PlanLine] } }));
      });
      if (!ended && mine()) throw Error('The connection stopped before the plan was complete. Try again.');
    } catch (error) {
      own.abort(); if (run !== own || get().state !== 'writing') return;
      const known = error instanceof Error && !/fetch|network|JSON/i.test(error.message) ? error.message : FAILED;
      set({ state: earlier ? 'ready' : 'idle', drawn: earlier, earlier: null, error: known });
    }
  },
  stop() { run?.abort(); run = null; const { earlier } = get(); set({ state: earlier ? 'ready' : 'idle', drawn: earlier, earlier: null, error: '' }); },
  clear() { run?.abort(); run = null; set({ state: 'idle', drawn: null, earlier: null, error: '' }); },
}));
