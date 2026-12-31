import React, { useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, ChevronUp, CircleAlert, Columns2, CornerLeftUp, FileText, Layers, MessageSquare, PenLine, Plus, Route, Shapes, Trash2, User, UserCheck, Users, X } from 'lucide-react';
import '../../automation/ui/flows.css';
import './intelWorkflow.css';
import { Options, Word } from '../../automation/ui/Words';
import { useRoomFor } from '../../../platform/windows/useBoxWidth';
import { useModelChoice } from '../../ask-ai/ui/research/useModelChoice';
import type { ResearchTrace } from '../../../shared/externalResearch';
import type { ResearchProgress } from '../../../shared/researchProgress';
import { defaultIntelWorkflow, expertModelProblem, intelWorkflowSchema, type IntelWorkflow } from '../../../shared/intelWorkflow';
import { downloadFullPromptDraft, useFullPromptDraftStore } from '../runtime/fullPromptDraftStore';
import { leaderOf, MOST_BESIDE, movesOf, placeBeside, placeBetween, stepRows, takeOut, withRows, type Step } from '../runtime/workflowRows';
import ExpertTeamStage, { expertChange, expertMode, expertOptions, type ExpertChange, type ExpertMode } from './ExpertTeamStage';
import { relatedRoleActivity } from './intelRoleActivity';
import { OFFERED, STEP_KINDS } from './stepKinds';
import { newStep, planGraph, planOf, PLANS, stepsKey } from './workflowPlans';
import WorkflowStepStage from './WorkflowStepStage';
import { CheckHead, DescribeField, DrawnWay, useProposedPlan } from './DescribePlan';
import { usePlanDescribe } from '../runtime/planDescribeStore';
import type { ProposedPlan } from '../runtime/planFromWords';
import { flowRowOf, wayBackName, wayOnName } from '../../../shared/intelFlow';
import { oneOf, useRememberedState } from '../../../platform/rememberedPlace';
import type { FlowDecide } from '../../ask-ai/ui/research/FlowDecision';
import { GROUP_NAME, GROUP_WORDS, groupWords, placeName, times, withWayBack } from '../runtime/planWays';
import PlanLoops, { type Loop } from './PlanLoops';
import PlanRun, { RunHead } from './PlanRun';
import PlanRuns, { useSavedRuns, type ChatRun } from './PlanRuns';
import PlanSteps, { WayCard } from './PlanSteps';

type Tab = 'plans' | 'steps' | 'runs';
const TABS: [Tab, string][] = [['plans', 'Plans'], ['steps', 'Steps'], ['runs', 'Runs']];
const EXPERTS = 'experts', MOST_STEPS = 12, LEADER_NAME = STEP_KINDS['alco-executive-orchestrator'].name;
/** The first sentence of a task: a card says what the step is for and the open step has the rest. */
const APP_TASKS = new Set([...defaultIntelWorkflow().nodes.map(step => step.prompt), ...Object.values(STEP_KINDS).map(kind => kind.task)]);
const firstSentence = (text: string) => text.match(/^[\s\S]*?[.!?](?=\s|$)/)?.[0].trim() || text.trim();
const MODE_ICONS: Record<ExpertMode, typeof User> = { none: User, helpers: Users, team: Users };

/** The way of a question to its answer, drawn as it goes: the question on top, the steps under it, the answer at the end. A
 * step opens where it stands, a new one comes in on the line between two, and a whole plan is one press (owner, 23 Dec 2026:
 * "Find sources after question ... I don't see question. I had to guess"). */
export default function IntelWorkflowEditor({ graph, saved, onChange, busy, selectedNodeId, onSelect, onAsk, activity, deepThink = true, changed, onSave, onDiscard, run = null, onDecide, onStop, onOpenChat }: {
  /** The run of the open chat's steps, while it goes and after it. */ run?: ChatRun | null; onDecide?: FlowDecide; onStop?(): void; /** Opens a chat by its id; without one, the chat that is open. */ onOpenChat?(chatId?: string): void;
  /** False when the chosen engine has no Deep Think. */ deepThink?: boolean; graph: IntelWorkflow; /** The plan that was saved last: a ready plan does not replace it. */ saved: IntelWorkflow; onChange(graph: IntelWorkflow): void; busy: boolean; selectedNodeId?: string; /** Keeps the open step while another view is open. */ onSelect?(id?: string): void; onAsk(): void;
  activity?: { traces: ResearchTrace[]; phase?: ResearchProgress['phase'] }; changed: boolean; onSave(): void; onDiscard(): void;
}) {
  const leader = leaderOf(graph), rows = useMemo(() => stepRows(graph), [graph.nodes]), order = [leader, ...rows.flat()];
  const [open, setOpen] = useState(selectedNodeId), [naming, setNaming] = useState(false), [adding, setAdding] = useState<number | null>(null), [error, setError] = useState(''), [full, setFull] = useState(false), [undo, setUndo] = useState<{ words: string; graph: IntelWorkflow; id?: string } | null>(null);
  const [carried, setCarried] = useState<string | null>(null), [over, setOver] = useState('');
  const [name, setName] = useState(graph.name), frame = useRef<HTMLDivElement>(null), scroll = useRef<HTMLDivElement>(null), roomy = useRoomFor(frame, 900);
  const [kept, setTab] = useRememberedState<Tab>('intel-search:plan-tab', 'plans', oneOf(['plans', 'steps', 'runs'] as const), Boolean(run && (run.live || run.run.state === 'waiting'))), [asked, setAsked] = useState<Tab | null>(() => run && (run.live || run.run.state === 'waiting') ? 'runs' : null), tab = asked || kept;
  const pickTab = (next: Tab) => { setAsked(null); setTab(next); setPicked(null); };
  const [wayOpen, setWayOpen] = useState<string | null>(null), [closed, setClosed] = useState<string[]>([]), [room, setRoom] = useState(true), [words, setWords] = useState(false);
  const [picked, setPicked] = useState<string | null>(null), [reveal, setReveal] = useState<{ row: number; at: number }>(), savedRuns = useSavedRuns(tab === 'runs', `${run?.turnId}:${run?.run.state}`);
  // A run that starts shows itself; what the person chose before comes back with the next press.
  const live = run?.live ? run.turnId : ''; useEffect(() => { if (live) { setAsked('runs'); setPicked(null); } }, [live]);
  const earlier = picked ? savedRuns.runs?.find(item => item.turnId === picked) : null, seenRun: ChatRun | null = tab !== 'runs' ? null : earlier ? { ...earlier, live: false } : run;
  const drafts = useFullPromptDraftStore(state => state.entries), draftError = useFullPromptDraftStore(state => state.error);
  const catalog = useModelChoice('gods-eye:intel-experts:catalog', true).control, models = catalog.engines.find(item => item.id === 'codex')?.models || [];
  useEffect(() => { useFullPromptDraftStore.getState().load(); return () => useFullPromptDraftStore.getState().flush(); }, []);
  useEffect(() => { if (selectedNodeId) setOpen(selectedNodeId); }, [selectedNodeId]);
  // A space at the end of the name stays while the person types; the saved name has none.
  useEffect(() => { setName(current => current.trim() === graph.name ? current : graph.name); }, [graph.name]);
  // What opens comes into view with the least movement.
  useEffect(() => { if (open || adding !== null) frame.current?.querySelector('[data-open]')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, [open, adding]);
  const accept = (value: IntelWorkflow) => { const result = intelWorkflowSchema.safeParse(value); if (!result.success) { setError(result.error.issues[0].message); return false; } setError(''); onChange(result.data); return true; };
  const changeWays = (next: IntelWorkflow, said?: string) => { const before = graph; if (accept(next)) setUndo(said ? { words: said, graph: before } : null); };
  const update = (id: string, patch: Partial<Step>) => accept({ ...graph, nodes: graph.nodes.map(step => step.id === id ? { ...step, ...patch } : step) });
  const show = (id?: string) => { setOpen(id); onSelect?.(id); setAdding(null); setNaming(false); setError(''); };
  const place = (next: Step[][] | undefined, words?: string, id = open) => { if (next && accept(withRows(graph, next))) setUndo(words ? { words, graph, id } : null); };
  const add = (step: Step, at: number) => { if (accept(withRows(graph, placeBetween(rows, step, at)))) { show(step.id); setUndo(null); } };
  const back = () => { if (!undo) return; if (accept(undo.graph)) show(undo.id); setUndo(null); };

  const now = planOf(graph), ownSaved = planOf(saved) ? null : saved, isSaved = stepsKey(graph) === stepsKey(saved);
  const choose = (next: IntelWorkflow) => { setUndo({ words: `“${next.name}” took the place of “${graph.name}”.`, graph, id: undefined }); if (accept({ ...graph, name: next.name, nodes: next.nodes, flow: next.flow })) { show(undefined); scroll.current?.scrollTo({ top: 0 }); } };
  const mode = expertMode(graph, deepThink), team = graph.deepThink, setExperts = (change: ExpertChange) => accept({ ...graph, ...change });
  const teamModel = models.find(item => item.id === team?.model)?.name || team?.model, ownModels = team?.experts?.slice(0, team.count).filter(seat => seat.model || seat.effort).length || 0;
  const teamProblem = mode === 'team' && models.length ? expertModelProblem(team!, models) : null;
  /** The plan from the person's words, while it is drawn and until the person uses it or leaves it. */
  const drawn = useProposedPlan(models, deepThink), shown = drawn?.proposed?.graph;
  const use = (plan: ProposedPlan) => { setUndo({ words: `“${plan.graph.name}” took the place of “${graph.name}”.`, graph, id: undefined }); if (accept(plan.graph)) { show(undefined); usePlanDescribe.getState().clear(); scroll.current?.scrollTo({ top: 0 }); } };
  const teamWords = (value: IntelWorkflow, who: ExpertMode) => { const seats = value.deepThink; if (who === 'helpers') return { title: 'Up to three helpers', text: 'The model asks them when a question needs it. They use the model of your chat.' }; if (who !== 'team' || !seats) return undefined; const own = seats.experts?.slice(0, seats.count).filter(seat => seat.model || seat.effort).length || 0, tasks = seats.experts?.flatMap((seat, index) => seat.task ? [`${index + 1}. ${seat.task}`] : []) || []; return { title: `${seats.count} experts`, text: `Each takes a part of the question, ${seats.concurrency ?? 2} at a time. ${models.find(item => item.id === seats.model)?.name || seats.model} · ${seats.effort}${own ? `, ${own} with ${own === 1 ? 'its own model' : 'their own models'}` : ''}.${tasks.length ? ` ${tasks.join(' ')}` : ''}` }; };
  const pickMode = (next: ExpertMode) => { setExperts(expertChange(graph, next)); show(next === 'team' ? EXPERTS : open === EXPERTS ? undefined : open); };

  // A card that is carried goes on a line, between two rows, or beside the steps of a row.
  const drop = (key: string, next: (step: Step) => Step[][]) => carried ? {
    'data-over': over === key || undefined,
    onDragOver: (event: DragEvent) => { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; if (over !== key) setOver(key); },
    onDragLeave: (event: DragEvent) => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setOver(current => current === key ? '' : current); },
    onDrop: (event: DragEvent) => { event.preventDefault(); const step = order.find(item => item.id === carried); setCarried(null); setOver(''); if (step) place(next(step), `“${step.name}” has a new place.`); },
  } : {};

  const card = (id: string, label: string, icon: ReactNode, title: string, line: string, { warm = false, running = false, carry = false, body }: { warm?: boolean; running?: boolean; carry?: boolean; body: ReactNode }) => <div className="plan-card" data-open={open === id || undefined} data-carried={carried === id || undefined}>
    <button type="button" className="plan-card-top" aria-label={label} aria-expanded={open === id} draggable={carry && !busy && open !== id} onClick={() => show(open === id ? undefined : id)}
      onDragStart={event => { event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', title); show(undefined); setCarried(id); }} onDragEnd={() => { setCarried(null); setOver(''); }}>
      <span className="flow-tile" aria-hidden="true">{icon}</span>
      <span className="plan-card-words"><strong>{title}</strong><small data-tone={warm ? 'warm' : undefined}>{line}</small></span>
      {running ? <span className="flow-mark flow-spin" role="img" aria-label="Works now" /> : warm ? <CircleAlert className="plan-card-sign" data-tone="warm" aria-hidden="true" /> : open === id ? <ChevronUp className="plan-card-sign" aria-hidden="true" /> : null}
    </button>
    {open === id && <div className="plan-card-in">{body}</div>}
  </div>;
  const openWay = (from: string | null) => { setWayOpen(from); if (from && roomy) pickTab('steps'); };
  const loops: Loop[] = drawn || !graph.flow ? [] : [...graph.flow.back.map(way => ({ key: way.from, from: String(flowRowOf(graph.nodes, way.from)), to: String(flowRowOf(graph.nodes, way.to)), side: 'right' as const, title: wayBackName(way.when), text: `at most ${times(way.max)}`, bright: wayOpen === way.from, onPick: () => openWay(way.from) })),
    ...(graph.flow.decide ? [{ key: 'again', from: 'decide', to: String(flowRowOf(graph.nodes, graph.flow.decide.again)), side: 'left' as const, title: 'Look again', text: 'when you say so', dashed: true }] : [])];
  /** The way back in words under its step, where the page has no room for the line. */
  const wayWords = (steps: Step[]) => graph.flow?.back.filter(way => steps.some(step => step.id === way.from)).map(way => !roomy && wayOpen === way.from ? <WayCard key={way.from} graph={graph} way={way} busy={busy} onChange={changeWays} /> : room ? null : <button key={way.from} type="button" className="plan-loop-words" onClick={() => openWay(way.from)}><CornerLeftUp aria-hidden="true" /><span><strong>{wayBackName(way.when)}:</strong> back to {placeName(graph, way.to)}, at most {times(way.max)}</span></button>);
  const stepCard = (step: Step, row = -1) => {
    const kind = STEP_KINDS[step.role], lead = step.id === leader.id, seen = activity ? relatedRoleActivity(step.role, activity.traces, activity.phase) : null, title = lead && step.name === LEADER_NAME ? 'Plan' : step.name;
    const beside = lead ? [] : rows[row].filter(item => item.id !== step.id), moves = lead ? {} : movesOf(rows, step), move = (label: string, Icon: typeof User, next?: Step[][]) => next && <button type="button" className="ge-btn ge-btn-small" onClick={() => place(next)}><Icon aria-hidden="true" />{label}</button>;
    return card(step.id, `Step ${order.findIndex(item => item.id === step.id) + 1}: ${title}`, <kind.Icon size={17} />, title,
      seen ? `${seen.label} in the last answer${seen.failed ? `, ${seen.failed} did not work` : ''}` : APP_TASKS.has(step.prompt) ? lead ? 'Splits the question into parts.' : kind.does : firstSentence(step.prompt), {
        warm: Boolean(seen?.failed), running: seen?.running, carry: !lead,
        body: <><WorkflowStepStage key={`${step.id}:${step.role}`} step={step} busy={busy} seen={seen} full={full} onFull={setFull} onChange={patch => update(step.id, patch)} naming={naming} onNamed={() => setNaming(false)} />
          {!lead && !busy && <footer className="plan-card-foot">
            {beside.length > 0 && <p>It stands beside {beside.map(item => `“${item.name}”`).join(' and ')}: neither waits for the other.</p>}
            <div><button type="button" className="ge-btn ge-btn-small" aria-expanded={naming} onClick={() => setNaming(value => !value)}><PenLine aria-hidden="true" />Rename</button>
              <Word label="Kind of step" className="ge-btn ge-btn-small" text={<><Shapes aria-hidden="true" />Change the kind</>} panel={close => <Options label="Kind of step" value={step.role} onPick={role => { update(step.id, { role, ...(step.name === kind.name ? { name: STEP_KINDS[role].name } : {}), ...(APP_TASKS.has(step.prompt) ? { prompt: STEP_KINDS[role].task } : {}) }); close(); }} options={OFFERED.map(role => { const { Icon, name: title, does } = STEP_KINDS[role]; return { value: role, label: title, text: does, icon: <Icon size={16} /> }; })} />} />
              {row > 0 && !graph.flow?.back.some(way => way.from === step.id) && <button type="button" className="ge-btn ge-btn-small" onClick={() => { changeWays(withWayBack(graph, step.id), 'The steps run one at a time now, and this one can go back.'); openWay(step.id); }}><CornerLeftUp aria-hidden="true" />Let it go back</button>}
              {move('Earlier', ArrowUp, moves.up)}{move('Later', ArrowDown, moves.down)}{move(`Beside “${row > 0 ? rows[row - 1][0].name : ''}”`, Columns2, moves.beside)}
              <button type="button" className="ge-btn ge-btn-small plan-card-gone" aria-label="Remove this step" onClick={() => { place(takeOut(rows, step.id), `“${step.name}” is removed.`, step.id); show(undefined); }}><Trash2 aria-hidden="true" />Remove</button></div></footer>}</>,
      });
  };
  /** The line from one row to the next. A new step comes in here, and what it can be stands on the page, over nothing. */
  const line = (at: number) => {
    const before = at ? rows[at - 1].map(step => step.name).join(' and ') : leader.name === LEADER_NAME ? 'Plan' : leader.name, on = adding === at, room = !busy && graph.nodes.length < MOST_STEPS;
    // Where the way back does not hold, the line says so; the words are the place for a new step.
    const from = at ? graph.flow?.back.find(way => rows[at - 1].some(step => step.id === way.from)) : undefined, settled = from && wayOnName(from.when);
    return <div className="plan-line" data-open={on || undefined} data-words={settled && !on ? '' : undefined} {...drop(`line-${at}`, step => placeBetween(rows, step, at))}>
      {room && <button type="button" aria-label={on ? 'Close' : `Add a step after ${before}`} title={on ? 'Close' : 'Add a step here'} aria-expanded={on} onClick={() => { setOpen(undefined); onSelect?.(undefined); setAdding(on ? null : at); }}>{on ? <X aria-hidden="true" /> : settled ? <span>{settled}</span> : <Plus aria-hidden="true" />}</button>}
      {busy && settled && <p>{settled}</p>}
      {on && <section className="plan-new" aria-label="Add a step"><h3>What must happen here?</h3><ul>{OFFERED.map(role => { const { Icon, name: title, does } = STEP_KINDS[role]; return <li key={role}><button type="button" onClick={() => add(newStep(role), at)}><span className="flow-tile" aria-hidden="true"><Icon size={17} /></span><span><strong>{title}</strong><small>{does}</small></span></button></li>; })}</ul></section>}
    </div>;
  };

  const plans = [...(ownSaved ? [{ id: 'own', name: ownSaved.name, text: 'Your saved plan.', Icon: Route, on: isSaved, pick: () => choose(ownSaved) }] : []), ...PLANS.map(plan => ({ id: plan.id, name: plan.name, text: plan.does, Icon: plan.Icon, on: now?.id === plan.id, pick: () => choose(planGraph(plan, graph)) }))];
  const modes = expertOptions(deepThink), modeName = modes.find(item => item.value === mode)?.label || modes[0].label;
  const row = (key: string, on: boolean, Icon: typeof User, title: string, text: string, pick: () => void) => <button key={key} type="button" role="radio" aria-checked={on} aria-label={title} disabled={busy || Boolean(drawn)} onClick={() => { if (!on) pick(); }}><Icon size={17} strokeWidth={1.6} aria-hidden="true" /><span><strong>{title}</strong><small>{text}</small></span></button>;
  const tabs = <div className="ge-tabs plan-tabs" role="tablist" aria-label="The plan">{TABS.map(([id, label]) => <button key={id} type="button" role="tab" className="ge-tab" aria-selected={tab === id} disabled={Boolean(drawn)} onClick={() => pickTab(id)}>{label}</button>)}</div>;
  const steps_ = <PlanSteps graph={graph} busy={busy || Boolean(drawn)} step={open} way={wayOpen} onStep={id => { show(id); setWords(false); }} onWay={setWayOpen} onChange={changeWays} />;
  const runs_ = <PlanRuns now={run} saved={savedRuns} picked={picked} onPick={turnId => { setPicked(turnId); setWords(false); }} onStep={row => { setWords(false); setReveal({ row, at: Date.now() }); }} />;
  const field = <DescribeField graph={shown || graph} team={deepThink} busy={busy} />;
  return <section className="flows intel-workflow" aria-label="Prompt workflow editor"><h2 className="sr-only">Workflow</h2>
    <div className="plan-page" ref={frame} data-roomy={roomy || undefined}>
      {roomy && <aside className="plan-rail" data-still={drawn ? '' : undefined}>
        {tabs}
        {tab === 'steps' ? steps_ : tab === 'runs' ? runs_ : <><h3 id="plan-list" className="sr-only">Plans</h3><div role="radiogroup" aria-labelledby="plan-list">{plans.map(plan => row(plan.id, plan.on, plan.Icon, plan.name, plan.text, plan.pick))}</div>
        <h3 id="plan-who">Who works on it</h3><div role="radiogroup" aria-labelledby="plan-who">{modes.map(item => row(item.value, item.value === mode, MODE_ICONS[item.value], item.label, item.text, () => pickMode(item.value)))}</div>
        {!deepThink && <p>A team of experts needs a Codex model in your chat.</p>}</>}
      </aside>}
      {drawn ? <div className="plan-main" data-checking="">
        <CheckHead view={drawn} busy={busy} onUse={use} onLeave={() => usePlanDescribe.getState().clear()} />
        {error && <p className="plan-notice" role="alert">{error}</p>}
        <div className="plan-scroll" ref={scroll}><DrawnWay view={drawn} who={shown && teamWords(shown, expertMode(shown, deepThink))} /></div>{field}
      </div> : seenRun ? <div className="plan-main" data-run="">
        <RunHead value={seenRun} onStop={onStop} onChat={() => onOpenChat?.(earlier ? earlier.chatId : undefined)} />
        {!roomy && <div className="plan-choices"><button type="button" className="ge-btn ge-btn-small" onClick={() => pickTab('plans')}>Show the plan</button><button type="button" className="ge-btn ge-btn-small" aria-expanded={words} onClick={() => setWords(value => !value)}>{words ? 'Show the drawing' : 'What each step found'}</button></div>}
        <div className="plan-scroll">{!roomy && words ? runs_ : <PlanRun key={seenRun.turnId} value={seenRun} reveal={reveal} onDecide={earlier && earlier.chatId !== run?.chatId || seenRun.live ? undefined : earlier ? undefined : onDecide} />}</div>{roomy && field}
      </div> : <div className="plan-main">
        <header className="plan-head">
          <textarea rows={1} aria-label="Workflow name" value={name} maxLength={120} disabled={busy} spellCheck={false} onBlur={() => setName(graph.name)} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); } }} onChange={event => { const next = event.target.value.replace(/\n/g, ' '); setName(next); if (next.trim()) accept({ ...graph, name: next }); }} />
          {changed ? <div><button type="button" className="ge-btn" disabled={busy} onClick={() => { setUndo(null); show(undefined); onDiscard(); }}>Discard</button><button type="button" className="ge-btn ge-btn-primary" disabled={busy} onClick={() => { setUndo(null); onSave(); }}>Save workflow</button></div> : null}
          {undo && !busy ? <p role="status">{undo.words} <button type="button" className="flow-quiet" onClick={back}>Undo</button></p> : <p>{busy ? 'You can change the steps when the answer is ready.' : 'Your next question uses these steps.'}</p>}
          {!roomy && <div className="plan-choices"><Word label="Plan" text={<>{now?.name || (ownSaved && isSaved ? ownSaved.name : 'Your own steps')}<ChevronDown aria-hidden="true" /></>} panel={close => <Options label="Plan" value={plans.find(plan => plan.on)?.id} options={plans.map(plan => ({ value: plan.id, label: plan.name, text: plan.text, icon: <plan.Icon size={16} /> }))} onPick={id => { const next = plans.find(plan => plan.id === id)!; if (!next.on) next.pick(); close(); }} />} />
            <Word label="Who works on it" text={<>{modeName}<ChevronDown aria-hidden="true" /></>} panel={close => <Options label="Who works on it" value={mode} options={modes} onPick={next => { pickMode(next); close(); }} />} />
            <button type="button" className="ge-btn ge-btn-small" aria-expanded={words && tab !== 'runs'} onClick={() => { if (tab === 'runs') pickTab('steps'); setWords(value => tab === 'runs' || !value); }}>{words && tab !== 'runs' ? 'Show the drawing' : 'Ways and steps'}</button><button type="button" className="ge-btn ge-btn-small" aria-expanded={words && tab === 'runs'} onClick={() => { setWords(tab !== 'runs' || !words); pickTab(tab === 'runs' && words ? 'plans' : 'runs'); }}>Runs</button></div>}
        </header>
        {error && <p className="plan-notice" role="alert">{error}</p>}
        <div className="plan-scroll" ref={scroll}>
        {(drafts.length > 0 || draftError) && <details className="intel-prompt-recovery"><summary>Instructions not used yet · {drafts.length}</summary><p>You wrote these and did not press “Use these instructions”. The app kept them for you.</p>{draftError && <p role="alert">{draftError}<button type="button" onClick={() => useFullPromptDraftStore.getState().flush()} className="ge-btn ge-btn-small">Try again</button></p>}
          {drafts.map(entry => <div key={`${entry.nodeId}:${entry.role}`}><span><strong>{entry.nodeName}</strong></span><button type="button" disabled={!graph.nodes.some(item => item.id === entry.nodeId && item.role === entry.role)} onClick={() => { show(entry.nodeId); setFull(true); }} className="ge-btn ge-btn-small">Open</button><button type="button" onClick={() => downloadFullPromptDraft(entry)} className="ge-btn ge-btn-small">Download</button><button type="button" disabled={busy} onClick={() => useFullPromptDraftStore.getState().discard(entry)} className="ge-btn ge-btn-small">Delete</button></div>)}</details>}
        {!roomy && words ? tab === 'runs' ? runs_ : steps_ : <ol className="plan-way" aria-label="Steps of the research" data-carrying={carried ? true : undefined} data-loops={loops.length > 0 && room ? '' : undefined}>
          {loops.length > 0 && <PlanLoops loops={loops} room={room} onRoom={setRoom} still={`${open}:${closed.join()}:${adding}`} />}
          <li className="plan-end"><button type="button" className="plan-ask" onClick={onAsk}><MessageSquare size={17} aria-hidden="true" /><strong>Your question</strong></button><i /></li>
          <li><div className="plan-place" data-place="0">{stepCard(leader)}</div>{wayWords([leader])}{mode !== 'none' && <><i />{mode === 'team'
            ? card(EXPERTS, `Experts: ${team!.count} experts`, <Users size={17} />, `${team!.count} experts`, teamProblem || `Each takes a part of the question, ${team!.concurrency ?? 2} at a time. ${teamModel} · ${team!.effort}${ownModels ? `, ${ownModels} with ${ownModels === 1 ? 'its own model' : 'their own models'}` : ''}.`, { warm: Boolean(teamProblem), body: <ExpertTeamStage graph={graph} catalog={catalog} busy={busy} onChange={setExperts} /> })
            : <div className="plan-card" data-still><div className="plan-card-top"><span className="flow-tile" aria-hidden="true"><Users size={17} /></span><span className="plan-card-words"><strong>Up to three helpers</strong><small>The model asks them when a question needs it. They use the model of your chat.</small></span></div></div>}</>}</li>
          {rows.map((steps, at) => <li key={steps.map(step => step.id).join()}>{line(at)}
            {steps.length === 1 ? <div className="plan-place" data-place={at + 1} {...(!steps.some(step => step.id === carried) ? drop(`row-${at}`, step => placeBeside(rows, step, at)) : {})}>{stepCard(steps[0], at)}</div>
              : closed.includes(steps[0].id) ? <div className="plan-card" data-still data-closed data-place={at + 1}><button type="button" className="plan-card-top" aria-label={`Open ${GROUP_NAME}`} aria-expanded={false} onClick={() => setClosed(all => all.filter(id => id !== steps[0].id))}><span className="flow-tile" aria-hidden="true"><Layers size={17} /></span><span className="plan-card-words"><strong>{GROUP_NAME}</strong><small>{groupWords(steps)}</small></span><ChevronDown className="plan-card-sign" aria-hidden="true" /></button></div>
              : <section className="plan-group" data-place={at + 1} aria-label={GROUP_NAME} data-many={steps.length > MOST_BESIDE || undefined} {...(steps.length < MOST_BESIDE && !steps.some(step => step.id === carried) ? drop(`row-${at}`, step => placeBeside(rows, step, at)) : {})}><header><Layers aria-hidden="true" /><strong>{GROUP_NAME}</strong><span>{GROUP_WORDS}</span><button type="button" aria-label={`Close ${GROUP_NAME}`} onClick={() => { if (steps.some(step => step.id === open)) show(undefined); setClosed(all => [...all, steps[0].id]); }}><ChevronUp aria-hidden="true" /></button></header><div className="plan-row" data-count={Math.min(steps.length, MOST_BESIDE)}>{steps.map(step => <div key={step.id}>{stepCard(step, at)}</div>)}</div></section>}
            {wayWords(steps)}</li>)}
          <li className="plan-end">{line(rows.length)}{graph.flow?.decide && <><div className="plan-card" data-still data-place="decide"><div className="plan-card-top"><span className="flow-tile" aria-hidden="true"><UserCheck size={17} /></span><span className="plan-card-words"><strong>You decide</strong><small>It shows what it found and waits for your answer.</small></span></div></div>{!room && <p className="plan-loop-words"><CornerLeftUp aria-hidden="true" /><span><strong>Look again:</strong> back to {placeName(graph, graph.flow.decide.again)}, when you say so</span></p>}<div className="plan-line" data-words=""><p>Go on</p></div></>}
            <div className="plan-card" data-still data-place="answer"><div className="plan-card-top"><span className="flow-tile" aria-hidden="true"><FileText size={17} /></span><span className="plan-card-words"><strong>The answer</strong><small>Each claim names its source.</small></span></div></div></li>
        </ol>}
        {!busy && graph.nodes.length >= MOST_STEPS && <p className="plan-notice">A plan has up to {MOST_STEPS} steps. Remove one to add another.</p>}
        </div>{field}
      </div>}
    </div>
  </section>;
}
