import { useCallback, useEffect, useRef, useState, type FormEvent, type PointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Clock, Copy, History, List, MessageSquareText, Play, Plus, Square, Trash2, X } from 'lucide-react';
import { lazy } from '../../../platform/lazyView';
import { useModelChoice } from '../../ask-ai/ui/research/useModelChoice';
import { FLOW_LIMITS, continueRun, deleteFlow, describeAccess, describeMoment, duplicateFlow, flowBlanks, makeStep, missingNeeds, needsModelAnswer, runFlow, stepKind, stepsThatFit, stepsWithoutInput, stopRun, tryAgain, undoDelete, useFlowRun, useFlows, useRunningFlows, usesModel, whenProblem, stepSentence, type Flow, type FlowListItem, type FlowRun, type FlowStep, type FlowValue, type StepKind, type StepNeedState } from '../runtime/flowClient';
import { addSentence } from './addSentence';
import { deleteEditedFlow } from './flowDeletion';
import { orderProblem } from './flowWords';
import { openRepair } from './openResult';
import { AskStage, EarlierRun, Head, LastMade, NeedStage, OfferStage, PreviewStage, RunStage, mainStep, worthiest } from './Stage';
import { StepCard } from './StepCard';
import { useOfferedView, useStartView, useStepViews } from './stepViews';
import { STEP_ICONS } from './stepIcons';
import { stopsIt, useFlowEdit } from './useFlowEdit';
import { useNarrow } from './useNarrow';
import { AloneStage, LastRuns, WhenCard, WhenStage, newWhen } from './When';

const CatalogModelControl = lazy(() => import('../../ask-ai/ui/research/CatalogModelControl'));
export type Opened = { flow: Flow; saved: boolean; /** The run to show first: a failed one that the person wants to see. */ runId?: string; /** Words of the sentence that no rule could use. */ unused?: string; /** It was switched on in the list: ask first how it uses the AI model. */ asking?: boolean };

/** A run of other steps than the ones that stand here now. A failed run stays with its step while the person repairs it. */
const isEarlier = (run: FlowRun, flow: Flow) => run.steps.some(item => { const own = flow.steps.find(step => step.id === item.stepId); return !own || run.state === 'done' && item.title !== stepSentence(own); });

/** What a person comes back for: the run that works, waits or failed, else the last one that gave something. */
export const runToShow = ({ lastRun, lastResult }: FlowListItem): string | undefined => lastRun && ['working', 'waiting', 'needs-you', 'failed'].includes(lastRun.state) ? lastRun.id : lastResult?.runId;
/** The editor: the steps as sentences at the left, the live result of the chosen one at the right. */
export function Editor({ opened, slot, onAll, onOpen, onKeep, offer }: {
  opened: Opened; slot: HTMLElement | null; onAll(): void; onOpen(opened: Opened): void; onKeep(flow: FlowListItem): void;
  /** Shows one line at the bottom with one thing to press: "Deleted. Undo". */
  offer(text: string, action?: { label: string; run(): void }): void;
}) {
  const { flows } = useFlows(), listed = flows.find(item => item.id === opened.flow.id);
  const { flow, change, save, state, problem, latest, acknowledged } = useFlowEdit(opened.flow, opened.saved, onKeep);
  // The field or the row that opened this is gone: the keyboard goes on from here, not from the top of the window.
  const left = useRef<HTMLDivElement>(null);
  useEffect(() => { const page = left.current?.ownerDocument; if (page && page.activeElement === page.body) left.current!.focus({ preventScroll: true }); }, []);
  const running = useRunningFlows().find(run => run.flowId === flow.id);
  const [runId, setRunId] = useState<string | null>(opened.runId || null), run = useFlowRun(runId);
  const [selected, setSelected] = useState<string>(() => opened.asking || whenProblem(opened.flow.when) ? 'when' : flowBlanks(opened.flow)[0]?.stepId || (opened.runId && worthiest(opened.flow.steps)?.id) || (opened.flow.when.kind !== 'hand' && !opened.saved ? 'when' : opened.flow.steps[0]?.id || 'when'));
  const [deleting, setDeleting] = useState(false);
  const [follow, setFollow] = useState(Boolean(opened.runId)), [others, setOthers] = useState(false), [ask, setAsk] = useState<string | null>(null), [busy, setBusy] = useState(false), [note, setNote] = useState('');
  const [failedSteps, setFailedSteps] = useState<string>(''), [needs, setNeeds] = useState<StepNeedState[]>([]), [stopped, setStopped] = useState<StepNeedState | null>(null);
  const [asking, setAsking] = useState(Boolean(opened.asking)), [unused, setUnused] = useState(opened.unused || '');
  const stage = useRef<HTMLDivElement>(null), frame = useRef<HTMLDivElement>(null), narrow = useNarrow(frame);
  // An offered step under the pointer or the focus already shows what it would give.
  const [offered, setOffered] = useState<FlowStep | null>(null);
  const model = useModelChoice('ge.flows.model', flow.steps.some(usesModel) || run?.state === 'needs-you');
  const modelName = flow.model?.name || flow.model?.model || model.control.model?.name;

  // A run that already works, from another window or an earlier visit, is shown as it goes.
  useEffect(() => { if (running && running.id !== runId) { setRunId(running.id); setFollow(true); } }, [running?.id]);
  // The result of the last run is what the person comes back for: it is shown until they change something.
  useEffect(() => { const last = listed && runToShow(listed); if (!runId && last && !opened.asking && !stopsIt(latest.current)) { setRunId(last); setFollow(true); } }, [listed && runToShow(listed)]);
  // Where the run is, unless the person looks at another step.
  useEffect(() => {
    if (!run || !follow) return;
    const now = run.steps.find(step => step.state === 'working' || step.state === 'needs-you' || step.state === 'failed') || (run.state === 'working' ? [...run.steps].reverse().find(step => step.state === 'done') || run.steps[0] : mainStep(run.steps) || run.steps.find(step => step.state === 'stopped') || run.steps.at(-1));
    if (isEarlier(run, flow)) setSelected('runs');
    else if (now) setSelected(now.stepId);
  }, [run, follow]);
  useEffect(() => { stage.current?.scrollTo({ top: 0 }); }, [selected]);
  const needsKey = `${flow.steps.map(step => step.kind).join()}|${flow.model?.engine || ''}`;
  useEffect(() => { let here = true; void missingNeeds(flow).then(found => { if (here) setNeeds(found); }).catch(() => undefined); return () => { here = false; }; }, [needsKey]);

  // --- What the steps have in hand, before a run ------------------------------------------------------------------------
  const start = useStartView(flow.when), views = useStepViews(flow, start), told = flow.steps.at(-1)?.kind === 'tell-me', // A message comes last: what is added goes before it.
    place = (kind: string) => told && kind !== 'tell-me' ? flow.steps.length - 1 : flow.steps.length, offeredView = useOfferedView(flow, offered, offered ? place(offered.kind) : 0, offered ? views[place(offered.kind) - 1] : undefined);
  const blanks = flowBlanks(flow), without = stepsWithoutInput(flow), step = flow.steps.find(item => item.id === selected), index = step ? flow.steps.indexOf(step) : -1;
  const shownRun = run && !isEarlier(run, flow) ? run : null, stepRun = step && shownRun?.steps.find(item => item.stepId === step.id);
  const working = shownRun?.state === 'working' || shownRun?.state === 'waiting';

  // --- Changes ------------------------------------------------------------------------------------------------------------
  const failed = shownRun?.state === 'failed' || shownRun?.state === 'needs-you' || shownRun?.state === 'stopped' ? shownRun : null;
  const settle = () => { if (!failed) setRunId(null); };
  const setStep = (id: string, settings: Record<string, FlowValue>) => {
    setUnused('');
    if (failed) setFailedSteps(old => `${old} ${id}`); else settle();
    change(old => ({ steps: old.steps.map(item => item.id === id ? { ...item, settings: { ...item.settings, ...settings } } : item) }));
  };
  const setSteps = (steps: FlowStep[]) => { setUnused(''); setRunId(null); change({ steps }); };
  const select = (id: string) => { setOffered(null); setAsking(false); setSelected(id); setFollow(false); setStopped(null); };
  /** It was on, and the new step uses an AI model: ask the one question again, so that it does not stay off in silence. */
  const askIfOff = (was: boolean) => { if (was && !latest.current.on && !stopsIt(latest.current) && needsModelAnswer(latest.current)) { select('when'); setAsking(true); } };
  const add = (kind: StepKind, at = place(kind.id)) => { const step = makeStep(kind.id), was = flow.on; setSteps([...flow.steps.slice(0, at), step, ...flow.steps.slice(at)]); setOthers(false); select(step.id); askIfOff(was); };
  const addFirst = (kind: StepKind) => { const step = makeStep(kind.id); setSteps([step, ...flow.steps]); select(step.id); };
  const move = (id: string, by: number) => {
    const steps = [...flow.steps], from = steps.findIndex(item => item.id === id), [item] = steps.splice(from, 1); steps.splice(from + by, 0, item);
    const wrong = orderProblem({ ...flow, steps });
    if (wrong && !orderProblem(flow)) { offer(wrong); return; }
    setSteps(steps);
  };
  const remove = (id: string) => {
    const at = flow.steps.findIndex(item => item.id === id), gone = flow.steps[at], before = flow.steps, left = before.filter(item => item.id !== id);
    setSteps(left); setSelected((left[at] || left[at - 1])?.id || 'when');
    offer(`Removed “${stepKind(gone.kind).verb}”.`, { label: 'Undo', run: () => { setSteps(before); setSelected(id); } });
  };

  // --- Run, stop, go on ---------------------------------------------------------------------------------------------------
  /** The one thing that is missing, shown where the person gives it. True when something was missing. */
  const askFor = useCallback((flow: Flow): boolean => {
    if (whenProblem(flow.when) && flow.when.kind !== 'hand') { setSelected('when'); setFollow(false); setAsk('when'); return true; }
    const blank = flowBlanks(flow)[0];
    if (blank) { setSelected(blank.stepId); setFollow(false); return true; }
    if (!flow.steps.length) { setNote('Choose a step first.'); return true; }
    return false;
  }, []);
  const guard = async (work: () => Promise<unknown>) => {
    setBusy(true); setNote('');
    try { await work(); } catch (error) { setNote(error instanceof Error ? error.message : 'The app could not do that. Try again.'); } finally { setBusy(false); }
  };
  const go = () => {
    const flow = latest.current, blank = flowBlanks(flow)[0];
    if (blank || !flow.steps.length) { askFor(flow); return; }
    void guard(async () => {
      // What is not connected is said before anything starts.
      const [missing] = await missingNeeds(flow);
      if (missing) { select(missing.stepId); setStopped(missing); return; }
      if (!(await save(true))) throw new Error('This workflow is not saved yet, so it did not run. Try again.');
      setFailedSteps(''); setFollow(true);
      setRunId(await runFlow(withModel(flow), {}));
    });
  };
  const withModel = (flow: Flow): Flow => flow.model || !model.choice || !flow.steps.some(usesModel) ? flow : { ...flow, model: { engine: model.choice.engine as 'codex' | 'opencode', model: model.choice.model, effort: model.choice.effort, name: model.control.model?.name } };
  const again = (stepId?: string) => runId && void guard(async () => { if (failedSteps) await save(); setFollow(true); await tryAgain(runId, stepId, withModel(latest.current)); setFailedSteps(''); });
  const goOn = (always: boolean) => runId && void guard(async () => { if (always) { change({ allowModelAlone: true }, true); } setFollow(true); await continueRun(runId); });
  const turn = (on: boolean) => {
    if (on && stopsIt(latest.current)) { askFor(latest.current); return; }
    if (on && needsModelAnswer(latest.current)) { select('when'); setAsking(true); return; }
    void guard(async () => { change({ on }); if (!(await save())) change({ on: !on }); });
  };
  const answer = (alone: boolean) => { setAsking(false); void guard(async () => { const was = latest.current.on; change({ on: true, allowModelAlone: alone, model: withModel(latest.current).model }); if (!(await save())) change({ on: was }); }); };
  const drop = () => { setDeleting(true); void guard(async () => {
    const gone = await deleteEditedFlow(latest, save, deleteFlow, () => acknowledged.current || opened.flow); onAll();
    offer(`“${gone.name}” is in the Recycle Bin.`, { label: 'Undo', run: () => void undoDelete(gone.id).catch(() => offer('It could not be put back. It is in the Recycle Bin.')) });
  }).finally(() => setDeleting(false)); };
  const copy = () => void guard(async () => { await save(); const twin = await duplicateFlow(latest.current); onOpen({ flow: twin, saved: true }); });

  const showRun = (id: string) => { setRunId(id); setFollow(true); };
  const waits = listed?.waiting.find(item => item.id !== runId);
  const auto = flow.when.kind !== 'hand', lead = auto && !flow.on && !working, ahead = told ? flow.steps.slice(0, -1) : flow.steps, fits = stepsThatFit(!ahead.length && (flow.when.kind === 'story' || flow.when.kind === 'alert') && flow.steps.length ? [makeStep('find-news')] : ahead), room = flow.steps.length < FLOW_LIMITS.steps;
  const ready = !blanks.length && !whenProblem(flow.when) && flow.steps.length > 0;
  const blank = step && blanks.find(item => item.stepId === step.id), need = step && needs.find(item => item.stepId === step.id);
  const picker = (item: FlowStep) => usesModel(item) && (selected === item.id || model.control.engines.length > 0 && !modelName) ? (
    <div className="flow-model">{need && needs.some(entry => entry.stepId === item.id) ? <p className="flow-line" data-tone="warm"><span>{need.message}</span><button type="button" className="flow-quiet" onClick={() => openRepair(need.fix)}>{need.fix.label}</button></p>
      : <CatalogModelControl label="Model and reasoning" {...model.control} disabled={working} />}</div>
  ) : null;
  const before = shownRun && index > 0 ? [...shownRun.steps.slice(0, index)].reverse().find(item => item.preview.length)?.preview || [] : views[index]?.before || [];

  const actions = <button type="button" className="ge-btn ge-btn-small" title="All workflows" onClick={onAll}><List aria-hidden="true" /><span>All workflows</span></button>;
  const lastDone = shownRun?.state === 'done' ? shownRun.id : listed?.lastResult?.runId || null, fit = !offered && (selected === 'runs' || auto && selected === 'when' && !asking && !whenProblem(flow.when));
  let right: ReactNode;
  if (offered && offeredView && !narrow) right = <OfferStage flow={flow} step={offered} view={offeredView} />;
  else if (run && !shownRun && selected === 'runs') right = <EarlierRun run={run} busy={busy} onContinue={() => goOn(false)} onDrop={() => void guard(async () => { await stopRun(run.id); setRunId(null); })} />;
  else if (selected === 'runs') right = <><LastRuns flow={flow} alone onOpen={showRun} />{lastDone && <LastMade flow={flow} runId={lastDone} />}</>;
  else if (asking && auto) right = <AloneStage flow={flow} modelName={modelName} onPick={answer} />;
  else if (selected === 'when' && auto) right = whenProblem(flow.when) && flow.when.kind === 'story'
    ? <AskStage key="when" blank={{ stepId: '', control: 'words', ask: 'What should the story be about?', placeholder: 'A topic, a place or a company' }} onAnswer={words => { change({ when: { ...flow.when, words: words.split(',').map(word => word.trim()).filter(Boolean) } as Flow['when'] }); const next = flow.steps.find(item => blanks.some(entry => entry.stepId === item.id)); if (next) setSelected(next.id); }} />
    : <WhenStage flow={flow} start={start} nextRunAt={listed?.nextRunAt}>{lastDone && <LastMade flow={flow} runId={lastDone} />}<LastRuns flow={flow} onOpen={showRun} /></WhenStage>;
  else if (!step) right = <Head title={flow.steps.length ? 'Choose a step' : 'What should it do?'} text="Pick one at the left. You can change it later." />;
  else if (blank) right = <AskStage key={`${step.id}${blank.control}`} blank={{ ...blank, long: stepKind(step.kind).controls[blank.control].type === 'long', placeholder: blank.control === 'words' ? 'A topic, a place or a company' : blank.control === 'address' ? 'https://' : '' }}
    onAnswer={value => { setStep(step.id, { [blank.control]: value }); const next = blanks.find(item => item !== blank); if (next) setSelected(next.stepId); }} />;
  else if (stopped?.stepId === step.id) right = <NeedStage message={stopped.message} fix={stopped.fix} onAgain={go} />;
  else if (shownRun && stepRun) right = <RunStage flow={flow} step={step} known={views[index]} run={shownRun} stepRun={stepRun} before={before} changed={failedSteps.includes(step.id)} busy={busy} modelName={modelName} onContinue={goOn} onAgain={again} onSelect={select} onChange={settings => { setRunId(null); setStep(step.id, settings); }} />;
  else if (without.includes(step.id)) right = <FirstStep step={step} onPick={addFirst} />;
  else right = <PreviewStage flow={flow} step={step} view={views[index]} onChange={settings => setStep(step.id, settings)} />;

  const stageNode = <div className="flow-stage" data-fit={fit || undefined}><div className="flow-stage-scroll" ref={stage}><div className="flow-stage-in" key={offered ? 'offered' : `${selected}${shownRun ? 'run' : ''}`}>{right}</div></div></div>;
  const rows = (kinds: StepKind[]) => <ul>{kinds.map(kind => <AddRow key={kind.id} kind={kind} onAdd={kind => add(kind)} shown={offered?.kind === kind.id} onPoint={flow.steps.length ? on => setOffered(old => on ? old?.kind === kind.id ? old : makeStep(kind.id) : old?.kind === kind.id ? null : old) : undefined} />)}</ul>;
  // What comes in by itself is worth a message: that offer stands first.
  const starts = flow.when.kind === 'story' || flow.when.kind === 'alert', firstOffer = (kind: StepKind) => starts && kind.id === 'tell-me' ? 0 : 1;
  const best = [...fits.best, ...fits.more.filter(kind => !firstOffer(kind))].filter(kind => !flow.steps.some(item => item.kind === kind.id && kind.group === 'give')).sort((a, b) => firstOffer(a) - firstOffer(b)), few = flow.steps.length ? 3 : 6;
  return (
    <div className="flow-edit" ref={frame} data-narrow={narrow || undefined} inert={deleting || undefined} aria-busy={deleting || undefined}>
      {slot && createPortal(actions, slot)}
      <div className="flow-left" ref={left} tabIndex={-1}>
        <div className="flow-name">
          <textarea rows={1} aria-label="Name" value={flow.name} maxLength={FLOW_LIMITS.name} spellCheck={false} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); } }} onChange={event => change({ name: event.target.value.replace(/\n/g, ' ') })} />
          <span role="status">{state === 'saved' ? 'Saved' : state === 'saving' ? 'Saving' : ''}</span>
          {state !== 'new' && <>{listed?.lastRun && <button type="button" aria-label="Last runs" title="Last runs" aria-pressed={selected === 'runs'} onClick={() => select('runs')}><History /></button>}<button type="button" aria-label="Make a copy" title="Make a copy" onClick={copy}><Copy /></button><button type="button" aria-label="Delete" title="Delete" onClick={drop}><Trash2 /></button></>}
        </div>
        <div className="flow-steps">
          {'about' in flow.origin && flow.origin.about && <p className="flow-about">{flow.origin.about}</p>}
          {unused && <p className="flow-unused"><span>Not used: “{unused}”</span><button type="button" className="flow-icon" aria-label="Leave these words out" title="Leave these words out" onClick={() => setUnused('')}><X aria-hidden="true" /></button></p>}
          {waits && !working && <p className="flow-unused" data-tone="warm"><span>Ready for you, from {describeMoment(waits.createdAt)}{waits.beforeChange ? ', before your change' : ''}</span><button type="button" className="flow-quiet" onClick={() => showRun(waits.id)}>Look at it</button><button type="button" className="flow-quiet" disabled={busy} onClick={() => void guard(() => stopRun(waits.id))}>Drop it</button></p>}
          {narrow && (selected === 'runs' || asking) && stageNode}
          {auto ? <WhenCard flow={flow} selected={selected === 'when'} nextRunAt={listed?.nextRunAt} onSelect={() => select('when')} onChange={part => { settle(); change(part); if (part.when && part.when.kind === 'hand' && selected === 'when') setSelected(flow.steps[0]?.id || 'when'); else if (part.when) select('when'); }} onSwitch={turn} onAskAgain={() => { select('when'); setAsking(true); }} open={ask === 'when'} onOpened={() => setAsk(null)} below={narrow && selected === 'when' && !asking ? stageNode : undefined} />
            : <button type="button" className="flow-byitself" onClick={() => { change({ when: newWhen('daily') }); select('when'); }}><Clock aria-hidden="true" /><span>Make it run by itself</span></button>}
          <ol>{flow.steps.map((item, at) => (
            <StepCard key={item.id} step={item} index={at} count={flow.steps.length} view={views[at]} run={shownRun?.steps.find(entry => entry.stepId === item.id)} changed={failedSteps.includes(item.id)} selected={selected === item.id}
              onSelect={() => select(item.id)} onChange={settings => setStep(item.id, settings)} onMove={by => move(item.id, by)} onRemove={() => remove(item.id)} onAddAfter={room && at < flow.steps.length - 1 ? kind => add(kind, at + 1) : undefined} model={picker(item)} below={narrow && selected === item.id ? stageNode : undefined} />
          ))}</ol>
          {!working && (room ? <section className="flow-add" aria-label="Add a step">
            <h2>{flow.steps.length ? 'You can add' : 'Start with'}</h2>
            {rows(best.slice(0, few))}
            <button type="button" className="flow-byitself" aria-expanded={others} onClick={() => setOthers(value => !value)}><Plus aria-hidden="true" /><span>{others ? 'Fewer steps' : 'Other steps'}</span></button>
            {others && rows([...best.slice(few), ...fits.more.filter(kind => !best.includes(kind))])}
            <AddSentence flow={flow} onAdded={(part, id) => { settle(); setUnused(''); if (part.steps) setRunId(null); const was = flow.on; change(part); select(id); askIfOff(was); }} />
          </section> : <p className="flow-note">A workflow has up to {FLOW_LIMITS.steps} steps. Remove one to add another.</p>)}
        </div>
        <footer className="flow-foot">
          {(problem || note) && <p className="flow-problem" role="alert">{note || problem}{problem && !note && <button type="button" className="flow-quiet" onClick={() => void save()}>Try again</button>}</p>}
          {flow.steps.length > 0 && <p>{working ? 'You can open another feature. The run goes on.' : <>{describeAccess({ ...flow, model: null }, modelName?.replaceAll('-', '\u2011'))}</>}</p>}
          <div>
            {working ? <button type="button" className="ge-btn flow-main" disabled={busy} onClick={() => runId && void guard(() => stopRun(runId))}><Square aria-hidden="true" />Stop</button> : <>
              {lead ? <button type="button" className={`ge-btn flow-main ${ready ? 'ge-btn-primary' : ''}`} disabled={busy} onClick={() => turn(true)}>Switch it on</button>
                : auto && <p className="flow-is-on" role="status">It is on.</p>}
              <button type="button" className={`ge-btn ${auto ? '' : 'flow-main'} ${ready && !auto && !failed && shownRun?.state !== 'done' ? 'ge-btn-primary' : ''}`} disabled={busy} onClick={go}><Play aria-hidden="true" />{auto ? 'Run once now' : shownRun?.state === 'done' ? 'Run again' : failed ? 'Start again' : 'Run now'}</button>
            </>}
          </div>
        </footer>
      </div>
      {!narrow && stageNode}
    </div>
  );
}
/** One more sentence in the person's own words: the same local rules change the workflow. */
function AddSentence({ flow, onAdded }: { flow: Flow; onAdded(change: Partial<Flow>, select: string): void }) {
  const [text, setText] = useState(''), [note, setNote] = useState('');
  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (!text.trim()) return;
    const added = await addSentence(flow, text);
    if (!added) { setNote(flow.steps.length ? 'Say it like “also save it to Memory” or “only the last 24 hours”.' : 'Say it like “find news about Panama ports” or “check my stocks”.'); return; }
    setText(''); setNote(''); onAdded(added.change, added.select);
  };
  return <form className="flow-more-words" onSubmit={event => void send(event)}>
    <MessageSquareText aria-hidden="true" /><input type="text" autoComplete="off" aria-label="Say what else it should do" placeholder={flow.steps.length ? 'Or say it: also save it to Memory' : 'Or say it: find news about Panama ports'} value={text} maxLength={500} onChange={event => { setText(event.target.value); setNote(''); }} />
    {text.trim() && <button type="submit" className="ge-btn ge-btn-small">Add</button>}
    {note && <p className="flow-note" role="status">{note}</p>}
  </form>;
}
const NOWHERE = { x: -99, y: -99 };
let pressedAt = NOWHERE;
function AddRow({ kind, onAdd, onPoint, shown }: { kind: StepKind; onAdd(kind: StepKind): void; onPoint?(on: boolean): void; shown?: boolean }) {
  const Icon = STEP_ICONS[kind.id], wait = useRef(0);
  // A pointer that only passes over a row changes nothing, and neither does a row that moves under a pointer at rest: the
  // step that was just added stays in view.
  const point = (on: boolean, now = false) => { window.clearTimeout(wait.current); wait.current = 0; if (!onPoint) return; if (now) onPoint(on); else wait.current = window.setTimeout(() => { wait.current = 0; onPoint(on); }, on ? 90 : 60); };
  const moved = (event: PointerEvent) => { if (event.pointerType !== 'mouse' || Math.hypot(event.clientX - pressedAt.x, event.clientY - pressedAt.y) < 10) return; pressedAt = NOWHERE; if (!shown && !wait.current) point(true); };
  useEffect(() => () => window.clearTimeout(wait.current), []);
  return <li data-shown={shown || undefined}><button type="button" onPointerMove={moved} onPointerLeave={() => point(false)} onFocus={event => { if (event.currentTarget.matches(':focus-visible')) point(true, true); }} onBlur={() => point(false, true)} onClick={event => { pressedAt = { x: event.clientX, y: event.clientY }; point(false, true); onAdd(kind); }}><span className="flow-tile" aria-hidden="true"><Icon size={16} /></span><span><strong>{kind.verb}</strong><small>{kind.does}</small></span></button></li>;
}
/** A first step with nothing to work on: say what to find, with one press. */
function FirstStep({ step, onPick }: { step: FlowStep; onPick(kind: StepKind): void }) {
  return <div className="flow-ask"><h2>What should it work on?</h2><p>“{stepKind(step.kind).verb}” needs something first.</p><ul className="flow-first">{stepsThatFit([]).best.slice(0, 5).map(kind => <AddRow key={kind.id} kind={kind} onAdd={onPick} />)}</ul></div>;
}

