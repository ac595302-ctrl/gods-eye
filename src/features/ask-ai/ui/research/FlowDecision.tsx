import React, { useState } from 'react';
import type { FlowChoice, FlowRun, PlanShape } from '../../../../shared/intelFlow';


export type FlowDecide = (turnId: string, choice: FlowChoice['choice'], note?: string) => void;
/** What the person can do with a run of steps that waits for them, or that stopped. The same in the chat and on the plan
 * (owner, 24 Dec 2026). A note is optional: it goes to the steps that follow. */
export default function FlowDecision({ turnId, run, plan, disabled, onDecide }: { turnId: string; run: FlowRun; plan: PlanShape; disabled?: boolean; onDecide: FlowDecide }) {
  const [note, setNote] = useState(''), waiting = run.state === 'waiting', words = note.trim() || undefined, name = (id?: string) => plan.nodes.find(node => node.id === id)?.name;
  if (!waiting && run.state !== 'stopped') return null;
  const stopped = [...run.passes].reverse().find(pass => pass.state !== 'done'), from = name(stopped?.node), again = name(plan.flow?.decide?.again);
  return <div className="flow-decide">
    <textarea className="ge-field" rows={1} aria-label="What the next steps must know" placeholder={waiting ? 'Add what they must know, if you want' : 'Add what the next steps must know, if you want'} maxLength={600} value={note} disabled={disabled} onChange={event => setNote(event.target.value)} />
    <div>{waiting ? <>
      <button type="button" className="ge-btn ge-btn-primary" disabled={disabled} onClick={() => onDecide(turnId, 'on', words)}>{run.open.length ? 'Go on, and say what is open' : 'Go on'}</button>
      <button type="button" className="ge-btn" disabled={disabled} onClick={() => onDecide(turnId, 'again', words)}>Look again</button>
      {again && <small>“Look again” starts at {again}.</small>}</>
      : <button type="button" className="ge-btn ge-btn-primary" disabled={disabled} onClick={() => onDecide(turnId, 'resume', words)}>{from ? `Go on from ${from}` : 'Go on'}</button>}</div>
  </div>;
}
/** The words that stand in the chat as the person's own turn. */
export const decisionWords = (choice: FlowChoice['choice'], note?: string) => `${choice === 'on' ? 'Go on and write the answer.' : choice === 'again' ? 'Look again.' : 'Go on where you stopped.'}${note ? ` ${note}` : ''}`;
export const stepNow = (run: FlowRun, plan: PlanShape) => run.passes.filter(pass => pass.state === 'running').map(pass => `${plan.nodes.find(node => node.id === pass.node)?.name || 'A step'}${pass.time > 1 ? ` (time ${pass.time})` : ''}`).join(' and ');
/** Stopped here, before the server says so. */
export const stoppedFlow = (run: FlowRun): FlowRun => run.state !== 'running' ? run : { ...run, state: 'stopped', endedAt: new Date().toISOString(), passes: run.passes.map(pass => pass.state === 'running' ? { ...pass, state: 'stopped' } : pass) };
