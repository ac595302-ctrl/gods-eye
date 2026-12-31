import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronUp, CircleAlert, FileText, Layers, MessageSquare, Square, UserCheck } from 'lucide-react';
import FlowDecision, { type FlowDecide } from '../../ask-ai/ui/research/FlowDecision';
import { flowRowOf, flowRows, USUAL_WHEN, wayBackName } from '../../../shared/intelFlow';
import { GROUP_NAME, GROUP_WORDS, groupWords, newestPass, resultOf, rowState, stepTitle, times, type PlaceState } from '../runtime/planWays';
import type { ChatRun } from './PlanRuns';
import PlanLoops, { type Loop } from './PlanLoops';
import { STEP_KINDS } from './stepKinds';

const Mark = ({ state }: { state: PlaceState }) => state === 'done' ? <Check className="plan-card-sign" role="img" aria-label="Done" /> : state === 'running' ? <span className="flow-mark flow-spin" role="img" aria-label="Works now" /> : state === 'failed' || state === 'stopped' ? <CircleAlert className="plan-card-sign" data-tone="warm" role="img" aria-label={state === 'failed' ? 'It did not complete' : 'It was stopped'} /> : null;
export function RunHead({ value, onStop, onChat }: { value: ChatRun; onStop?(): void; onChat(): void }) {
  return <header className="plan-head"><h3 className="plan-title">{value.shape.name}</h3><div>{value.live && onStop ? <button type="button" className="ge-btn" onClick={onStop}><Square aria-hidden="true" />Stop</button> : <button type="button" className="ge-btn" onClick={onChat}><MessageSquare aria-hidden="true" />Open in Chat</button>}</div><p>{value.run.question}</p></header>;
}
/** One run, drawn as its plan: what each step found, where it went back, and where it waits for the person. */
export default function PlanRun({ value, reveal, onDecide }: { value: ChatRun; /** A row that comes into view. */ reveal?: { row: number; at: number }; /** Absent where the run belongs to a chat that is not open. */ onDecide?: FlowDecide }) {
  const { shape, run } = value, rows = useMemo(() => flowRows(shape.nodes), [shape]), way = useRef<HTMLOListElement>(null), [open, setOpen] = useState<number | null>(null), [room, setRoom] = useState(true);
  const states = rows.map((_, row) => rowState(shape, run, row)), waiting = run.state === 'waiting', done = run.state === 'done', writes = value.live && run.state === 'running' && run.row >= rows.length;
  const now = waiting ? 'decide' : done ? 'answer' : String(states.findIndex(state => state === 'running' || state === 'failed' || state === 'stopped'));
  const show = (place: string) => way.current?.querySelector(`[data-place="${place}"]`)?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  // The buttons of the decision come a moment after the card, when the chat is free again.
  const canDecide = Boolean(onDecide); useEffect(() => { show(now); }, [now, canDecide]);
  useEffect(() => { if (reveal) show(String(reveal.row)); }, [reveal]);
  const loops: Loop[] = [...(shape.flow?.back || []).map(item => { const used = run.used.find(entry => entry.from === item.from)?.times || 0; return { key: item.from, from: String(flowRowOf(shape.nodes, item.from)), to: String(flowRowOf(shape.nodes, item.to)), side: 'right' as const, title: used && item.when === USUAL_WHEN ? 'Sources disagreed' : wayBackName(item.when), text: used ? `went back ${used} ${used === 1 ? 'time' : 'times'} of ${item.max}` : `at most ${times(item.max)}`, bright: used > 0 }; }),
    ...(shape.flow?.decide ? [{ key: 'again', from: 'decide', to: String(flowRowOf(shape.nodes, shape.flow.decide.again)), side: 'left' as const, title: 'Look again', dashed: true }] : [])];
  const stopped = run.state === 'stopped' ? states.findIndex(state => state === 'failed' || state === 'stopped') : -1, resume = onDecide && run.state === 'stopped' ? <div className="plan-card-in"><FlowDecision turnId={value.turnId} run={run} plan={shape} onDecide={onDecide} /></div> : null;
  const card = (icon: React.ReactNode, title: string, words: string, state: PlaceState, extra: { place?: string; body?: React.ReactNode; closed?: boolean; onOpen?(): void } = {}) => { const top = <><span className="flow-tile" aria-hidden="true">{icon}</span><span className="plan-card-words"><strong>{title}</strong><small>{words}</small></span><Mark state={state} /></>;
    return <div className="plan-card" data-still data-place={extra.place} data-state={state} data-closed={extra.closed || undefined}>{extra.onOpen ? <button type="button" className="plan-card-top" aria-expanded={false} onClick={extra.onOpen}>{top}</button> : <div className="plan-card-top">{top}</div>}{extra.body}</div>; };
  const arrow = (later: boolean) => <i className="plan-arrow" data-later={later || undefined} />;
  return <ol ref={way} className="plan-way plan-run" aria-label="What the steps found">
    <PlanLoops loops={loops} room={room} onRoom={setRoom} still={`${open}:${now}:${run.passes.length}`} />
    <li className="plan-end"><div className="plan-ask"><MessageSquare size={17} aria-hidden="true" /><strong>Your question</strong></div></li>
    {rows.map((row, at) => { const state = states[at], place = String(at), loop = room ? undefined : loops.find(item => item.from === place);
      return <li key={row[0].id}>{arrow(state === 'later')}
        {row.length === 1 ? (() => { const { Icon, does } = STEP_KINDS[row[0].role]; return card(<Icon size={17} />, stepTitle(row[0]), state === 'later' ? at ? does : 'Splits the question into parts.' : resultOf(run, row[0].id), state, { place, body: at === stopped ? resume : undefined }); })()
          : open === at ? <section className="plan-group" data-place={place} aria-label={GROUP_NAME}><header><Layers aria-hidden="true" /><strong>{GROUP_NAME}</strong><span>{GROUP_WORDS}</span><button type="button" aria-label="Close the group" onClick={() => setOpen(null)}><ChevronUp aria-hidden="true" /></button></header><div className="plan-found">{row.map(step => { const { Icon } = STEP_KINDS[step.role], pass = newestPass(run, step.id); return <div key={step.id}>{card(<Icon size={16} />, stepTitle(step), resultOf(run, step.id) || 'It did not start yet.', !pass ? 'later' : pass.state)}</div>; })}</div>{at === stopped && resume}</section>
            : card(<Layers size={17} />, GROUP_NAME, groupWords(row), state, { place, closed: true, onOpen: () => setOpen(at), body: at === stopped ? resume : undefined })}
        {loop && <p className="plan-loop-words"><strong>{loop.title}</strong> {loop.text}</p>}
      </li>; })}
    {shape.flow?.decide && <li>{arrow(!waiting && !run.decided)}<div className="plan-card" data-still data-place="decide" data-state={waiting ? 'waiting' : run.decided ? 'done' : 'later'}><div className="plan-card-top"><span className="flow-tile" aria-hidden="true"><UserCheck size={17} /></span><span className="plan-card-words"><strong>You decide</strong>{waiting ? run.open.length ? run.open.map(item => <small key={item}>{item}</small>) : <small>Nothing is open. Go on, or let it look again.</small> : <small>{run.decided ? run.note || 'You said: go on.' : 'It shows what it found and waits for your answer.'}</small>}</span><Mark state={run.decided ? 'done' : 'later'} /></div>{waiting && (onDecide ? <div className="plan-card-in"><FlowDecision turnId={value.turnId} run={run} plan={shape} onDecide={onDecide} /></div> : !value.live && <p className="plan-elsewhere">Open its chat to decide.</p>)}</div></li>}
    <li className="plan-end">{arrow(!done && !writes)}{card(<FileText size={17} />, 'The answer', writes ? 'Your model writes it now.' : done ? 'It is ready in Chat.' : 'Each claim names its source.', writes ? 'running' : done ? 'done' : 'later', { place: 'answer', body: run.state === 'stopped' && stopped < 0 ? resume : undefined })}</li>
  </ol>;
}
