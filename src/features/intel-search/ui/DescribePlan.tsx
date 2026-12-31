import React, { useEffect, useMemo, useRef, useState } from 'react';
import { MessageSquare, Square, Users } from 'lucide-react';
import { lazy } from '../../../platform/lazyView';
import type { IntelWorkflow } from '../../../shared/intelWorkflow';
import { startVisibilityOwnedInterval } from '../../../utils/visibilityScheduler';
import { useOwnerWindow } from '../../../platform/windows/ownerWindow';
import { useModelChoice } from '../../ask-ai/ui/research/useModelChoice';
import { usePlanDescribe } from '../runtime/planDescribeStore';
import { PLAN_WORDS_MAX, proposePlan, type PlanMark, type ProposedPlan } from '../runtime/planFromWords';
import { leaderOf, MOST_BESIDE, stepRows, type Step } from '../runtime/workflowRows';
import { STEP_KINDS } from './stepKinds';

const CatalogModelControl = lazy(() => import('../../ask-ai/ui/research/CatalogModelControl'));
const MARKS: Record<PlanMark, string> = { new: 'New', changed: 'Changed', same: 'As before' };
const seconds = (ms: number) => ms < 1000 ? 'less than a second' : `${Math.round(ms / 1000)} s`;
const taskOf = (role: Step['role']) => STEP_KINDS[role];

/** The plan that the words made, drawn again with each step that comes in. */
export function useProposedPlan(models: Parameters<typeof proposePlan>[2]['models'], team: boolean) {
  const drawn = usePlanDescribe(state => state.drawn), state = usePlanDescribe(state => state.state);
  const proposed = useMemo(() => drawn && proposePlan(drawn.base, drawn.lines, { tag: drawn.tag, taskOf, models, team }), [drawn, models, team]);
  return state === 'idle' || !drawn ? null : { drawn, proposed, writing: state === 'writing' };
}

/** Say it in plain words and a model draws the steps (owner, 23 Dec 2026). Every model of every connected engine can do it,
 * and it runs only on the press. While a plan stands here for a check, the same field changes it. */
export function DescribeField({ graph, team, busy }: { /** The plan that the words can change. */ graph: IntelWorkflow; team: boolean; busy: boolean }) {
  const { words, state, error, drawn, say, draw, stop } = usePlanDescribe(), field = useRef<HTMLTextAreaElement>(null);
  const model = useModelChoice('gods-eye:intel-plan:model', true), writing = state === 'writing', checking = state === 'ready' && Boolean(drawn);
  const press = () => { if (words.trim() && model.choice && !writing) void draw({ base: graph, choice: model.choice, by: model.control.model?.name || model.choice.model, team }); };
  return <div className="plan-say">
    {error && <p role="alert">{error}</p>}
    <form className="ge-composer" aria-label="Describe it" onSubmit={event => { event.preventDefault(); press(); }}>
      <textarea ref={field} rows={1} value={writing ? drawn?.said || '' : words} readOnly={writing} maxLength={PLAN_WORDS_MAX} aria-label={checking ? 'Say what must be different' : 'Say how the research must go'} placeholder={checking ? 'Say what must be different' : 'Say how the research must go, and a model draws the steps'}
        onChange={event => say(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); press(); } }} />
      <div className="ge-composer-row">
        <React.Suspense fallback={null}><CatalogModelControl label="Model that draws the plan" {...model.control} disabled={writing} /></React.Suspense>
        <span className="ge-composer-end">{/* A key each: as one element, Stop became the submit button within its own click and the form was sent again. */}{writing ? <button key="stop" type="button" className="ge-btn" onClick={stop}><Square aria-hidden="true" />Stop</button>
          : !model.ready && !model.control.loading && model.control.engines.length > 0 ? <button key="connect" type="button" className="ge-btn" onClick={model.control.onManage}>Connect a model</button>
          : <button key="draw" type="submit" className={`ge-btn${words.trim() ? ' ge-btn-primary' : ''}`} disabled={!words.trim() || !model.choice || busy && checking}>{checking ? 'Draw it again' : 'Draw the plan'}</button>}</span>
      </div>
    </form>
  </div>;
}

/** Counts while the model works: the person sees that it goes on, and for how long. */
function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(() => Date.now());
  const ownerWindow = useOwnerWindow();
  useEffect(() => { const clock = startVisibilityOwnedInterval(() => setNow(Date.now()), 1000, { runOnResume: true, ownerWindow }); return () => clock.stop(); }, []);
  return <>{Math.max(0, Math.round((now - since) / 1000))} s</>;
}

/** The head of the check: who drew it, what goes away, and the two answers. */
export function CheckHead({ view, busy, onUse, onLeave }: { view: NonNullable<ReturnType<typeof useProposedPlan>>; busy: boolean; onUse(plan: ProposedPlan): void; onLeave(): void }) {
  const { drawn, proposed, writing } = view, count = proposed ? stepRows(proposed.graph).flat().length : 0;
  return <header className="plan-head plan-check">
    <h3>{writing && !proposed ? 'Your plan' : proposed?.graph.name || 'Your plan'}</h3>
    {!writing && proposed && <div><button type="button" className="ge-btn" onClick={onLeave}>Keep the old plan</button><button type="button" className="ge-btn ge-btn-primary" disabled={busy} onClick={() => onUse(proposed)}>Use this plan</button></div>}
    <p role="status">{writing ? count ? `${drawn.by} draws it. ${count} ${count === 1 ? 'step' : 'steps'} so far.` : `${drawn.by} reads your words.`
      : <>{drawn.by} drew {count} {count === 1 ? 'step' : 'steps'} in {seconds(drawn.ms || 0)}. {busy ? 'You can use the plan when the answer is ready.' : 'Check them. Nothing changes before you press “Use this plan”.'}</>}</p>
    {!writing && proposed && proposed.gone.length > 0 && <p>Not in it any more: {proposed.gone.map(name => `“${name}”`).join(', ')}.</p>}
    {!writing && proposed?.notes.map(note => <p key={note} data-tone="warm">{note}</p>)}
  </header>;
}

/** The way from the question to the answer as the model draws it. Each step says its whole task, because this is the check. */
export function DrawnWay({ view, who }: { view: NonNullable<ReturnType<typeof useProposedPlan>>; /** Who works on it, in words; empty for one model alone. */ who?: { title: string; text: string } }) {
  const { drawn, proposed, writing } = view, rows = proposed ? stepRows(proposed.graph) : [], lead = proposed ? leaderOf(proposed.graph) : null, last = useRef<HTMLLIElement>(null), top = useRef<HTMLOListElement>(null);
  // A plan that keeps nothing is new as a whole, so the word on each step would say nothing.
  const marks = proposed && rows.flat().some(step => proposed.marks[step.id] !== 'new') ? proposed.marks : null, count = rows.flat().length;
  useEffect(() => { if (writing && count) last.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, [writing, count]);
  // The check begins where the plan begins.
  useEffect(() => { if (!writing) top.current?.parentElement?.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }, [writing]);
  const card = (key: string, icon: React.ReactNode, title: string, text: string, mark?: PlanMark) => <div key={key} className="plan-card plan-drawn" data-still><div className="plan-card-top"><span className="flow-tile" aria-hidden="true">{icon}</span>
    <span className="plan-card-words"><strong>{title}</strong><small>{text}</small></span>{mark && <span className="plan-mark" data-mark={mark}>{MARKS[mark]}</span>}</div></div>;
  const step = (item: Step, title = item.name) => { const { Icon } = STEP_KINDS[item.role]; return card(item.id, <Icon size={17} />, title, item.prompt, marks?.[item.id]); };
  return <ol ref={top} className="plan-way plan-drawing" aria-label="The plan to check" data-writing={writing || undefined}>
    <li className="plan-end"><div className="plan-ask"><MessageSquare size={17} aria-hidden="true" /><span><strong>Your question</strong><small>What you ask in Chat</small></span></div><i /></li>
    {lead && <li>{step(lead, 'Plan')}{who && <><i />{card('who', <Users size={17} />, who.title, who.text, marks && proposed!.experts ? 'changed' : undefined)}</>}</li>}
    {rows.map((steps, at) => <li key={steps[0].id}><i className="plan-stroke" /><div className="plan-row" data-count={Math.min(steps.length, MOST_BESIDE)} data-many={steps.length > MOST_BESIDE || undefined}>{steps.length > 1 && <p className="plan-beside">These do not wait for each other</p>}{steps.map(item => <div key={item.id}>{step(item)}</div>)}</div></li>)}
    {writing ? <li className="plan-writing" ref={last}><i className="plan-stroke" /><p><span className="flow-mark flow-spin" aria-hidden="true" /><Elapsed since={drawn.began} /></p></li>
      : <li className="plan-end"><i className="plan-stroke" /><div className="plan-answer"><span aria-hidden="true"><b /><b /><b /><b /></span><p><strong>The answer</strong><small>The model of your chat writes it from what the steps found. Each claim names its source.</small></p></div></li>}
  </ol>;
}
