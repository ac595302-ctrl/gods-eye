import React, { useEffect, useState } from 'react';
import { CornerLeftUp, FileText, History, Layers, UserCheck } from 'lucide-react';
import { conversationClient } from '../../ask-ai/ui/research/conversationClient';
import type { FlowRun, PlanShape, SavedFlowRun } from '../../../shared/intelFlow';
import { startVisibilityOwnedInterval } from '../../../utils/visibilityScheduler';
import { useOwnerWindow } from '../../../platform/windows/ownerWindow';
import { clock, outcome, runLines, timeWords, whenWords } from '../runtime/planWays';
import { STEP_KINDS } from './stepKinds';

/** The run of the open chat, live while it goes. */
export type ChatRun = { chatId?: string; turnId: string; shape: PlanShape; run: FlowRun; live: boolean };
export function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(() => Date.now());
  const ownerWindow = useOwnerWindow();
  useEffect(() => { const timer = startVisibilityOwnedInterval(() => setNow(Date.now()), 1000, { runOnResume: true, ownerWindow }); return () => timer.stop(); }, []);
  return <time>{clock(now - since)}</time>;
}
/** The runs of all chats, read when the list opens and again when a run ends. */
export function useSavedRuns(on: boolean, mark: string) {
  const [runs, setRuns] = useState<SavedFlowRun[] | null>(null), [error, setError] = useState(false), [turn, setTurn] = useState(0);
  useEffect(() => { if (!on) return; const owner = new AbortController(); setError(false); conversationClient.flowRuns(owner.signal).then(value => setRuns(Array.isArray(value) ? value : []), () => { if (!owner.signal.aborted) setError(true); }); return () => owner.abort(); }, [on, mark, turn]);
  return { runs, error, again: () => setTurn(value => value + 1) };
}

/** What each step of this run found and how long it took, and the runs before it. */
export default function PlanRuns({ now, saved, picked, onPick, onStep }: { now: ChatRun | null; saved: ReturnType<typeof useSavedRuns>; /** The turn of an earlier run that is drawn. */ picked: string | null; onPick(turnId: string | null): void; onStep(row: number): void }) {
  const earlier = (saved.runs || []).filter(item => item.turnId !== now?.turnId), shown = picked ? earlier.find(item => item.turnId === picked) : null, one = shown || now, run = one?.run;
  const waiting = run?.state === 'waiting', writes = Boolean(now?.live && !shown && run && run.state === 'running' && !run.passes.some(pass => pass.state === 'running') && run.row >= Math.max(1, ...runLines(one!.shape, run).map(line => line.row + 1)));
  return <div className="plan-words">
    {one && run ? <><h3>{shown ? whenWords(run.startedAt) : `This run, ${timeWords(run.startedAt)}`}</h3><ol className="run-lines">
      {runLines(one.shape, run).map(line => { const Icon = line.again ? CornerLeftUp : line.node ? STEP_KINDS[line.node.role].Icon : Layers; return <li key={line.key}><button type="button" className="words-step" data-state={line.state} onClick={() => onStep(line.row)}><Icon aria-hidden="true" /><span><strong>{line.title}</strong><small data-tone={line.state === 'failed' ? 'warm' : undefined}>{line.words}</small></span>{line.ms !== undefined ? <time>{clock(line.ms)}</time> : now?.live && line.since ? <Elapsed since={line.since} /> : null}</button></li>; })}
      {waiting && <li><p className="words-step" data-chosen=""><UserCheck aria-hidden="true" /><span><strong>You decide</strong><small>It waits for you.</small></span></p></li>}
      {(writes || run.state === 'done') && <li><p className="words-step"><FileText aria-hidden="true" /><span><strong>The answer</strong><small>{writes ? 'Your model writes it now.' : 'It is ready.'}</small></span></p></li>}
    </ol></> : saved.runs && !earlier.length ? <p className="runs-none">No runs yet. When the steps of a plan run one at a time, you see here what each step found and how long it took.</p> : null}
    {shown && now && <button type="button" className="ge-btn ge-btn-small" onClick={() => onPick(null)}>Back to this run</button>}
    {earlier.length > 0 && <><h3>Earlier</h3><ol>{earlier.map(item => <li key={item.turnId}><button type="button" className="words-step" aria-pressed={item.turnId === picked} onClick={() => onPick(item.turnId === picked ? null : item.turnId)}><History aria-hidden="true" /><span><strong>{whenWords(item.run.startedAt)}</strong><small>{item.run.question}</small><small>{outcome(item.shape, item.run)}</small></span></button></li>)}</ol></>}
    {saved.error && <p className="runs-none" role="alert">The earlier runs could not be read. <button type="button" className="flow-quiet" onClick={saved.again}>Try again</button></p>}
  </div>;
}
