import { useEffect, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { stepKind, usesModel, useFlowRun, type Flow, type FlowBlank, type FlowItem, type FlowOpen, type FlowRun, type FlowStep, type FlowStepRun, type FlowValue } from '../runtime/flowClient';
import { useOwnerWindow } from '../../../platform/windows/ownerWindow';
import { startVisibilityOwnedInterval } from '../../../utils/visibilityScheduler';
import { newsSubjects } from './flowLocal';
import { capital, choice, clock, dayWord, host, plural } from './flowWords';
import { openRepair, useOpenMade } from './openResult';
import { readStepsAgain, type StepView } from './stepViews';
import { Message, Moments, Names, OpenButton, PlacesMap, ReportPage, Rows, Sources, StoryGrid, Table, Written } from './Results';

/** The right side: what the chosen step has in hand, large and as itself. */
export function Head({ title, text, children }: { title: string; text?: ReactNode; children?: ReactNode }) {
  return <header className="flow-head"><div><h2>{title}</h2>{text && <p>{text}</p>}</div>{children && <div className="flow-head-do">{children}</div>}</header>;
}
const noStop = (sentence: string) => sentence.replace(/\.\s*$/, '');

/** One question for one empty place, large, with something to press. */
export function AskStage({ blank, onAnswer }: { blank: FlowBlank & { long?: boolean; placeholder?: string }; onAnswer(value: string): void }) {
  const [text, setText] = useState(''), subjects = blank.control === 'words' ? newsSubjects() : [];
  const send = (event?: FormEvent) => { event?.preventDefault(); if (text.trim()) onAnswer(text.trim()); };
  const keys = (event: KeyboardEvent) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) send(event as unknown as FormEvent); };
  const field = { value: text, 'aria-label': blank.ask, autoFocus: true, placeholder: blank.placeholder, onKeyDown: keys, onChange: (event: { target: { value: string } }) => setText(event.target.value) };
  return (
    <div className="flow-ask">
      <h2>{blank.ask}</h2>
      <form className={`ge-composer ${blank.long ? '' : 'ge-composer-line'}`} onSubmit={send}>
        {blank.long ? <textarea rows={2} {...field} /> : <input type="text" autoComplete="off" {...field} />}
        <button type="submit" className="ge-btn ge-btn-primary" disabled={!text.trim()}>Show</button>
      </form>
      {subjects.length > 0 && <div className="flow-ask-picks" role="group" aria-label="In your feed now">{subjects.map(item => <button key={item.words} type="button" className="ge-btn ge-btn-small" onClick={() => onAnswer(item.words)}>{item.words}</button>)}</div>}
    </div>
  );
}

const PLAN = ['What happened', 'What is confirmed', 'What to watch'];
function ReportPlan({ step }: { step: FlowStep }) {
  if (!usesModel(step)) return null;
  const own = String(step.settings.ask || '').trim();
  return <div className="flow-plan">{own ? <section><h4>It answers</h4><p>{own}</p></section> : PLAN.map((title, index) => <section key={title}><h4>{title}</h4><i style={{ width: `${92 - index * 9}%` }} /><i style={{ width: `${64 + index * 8}%` }} /></section>)}</div>;
}
const stockItems = (items: FlowItem[]) => items.map(item => ({ ...item, title: item.title || item.symbol || '' }));

/** A written result with its sources in the order of their numbers. */

/** The items of a step, drawn by what the step makes. `before` is what it was made from. */
export function StepResult({ step, items, before, flow, done }: { step: FlowStep; items: FlowItem[]; before: FlowItem[]; flow: Flow; done?: boolean }) {
  switch (step.kind) {
    case 'timeline': return <Moments items={items} />;
    case 'show-map': return <><PlacesMap items={items} /><Rows columns items={items.filter(item => item.place)} note={item => [item.place?.label, item.source].filter(Boolean).join(', ')} /></>;
    case 'report': {
      const page = items.find(item => item.kind === 'report'), title = page?.title || String(step.settings.title || '').trim() || subjectOf(flow);
      return <ReportPage title={title} text={page?.text} sources={page ? page.sources || [] : before.filter(item => item.kind !== 'report')} plan={done ? undefined : <ReportPlan step={step} />} />;
    }
    case 'save-memory': return <Rows items={items.length ? items : before} note={item => [capital(item.kind === 'article' ? 'story' : item.kind), item.source].filter(Boolean).join(', ')} />;
    case 'save-file': return step.settings.format === 'csv' ? <Table items={before.length ? before : items} /> : <article className="flow-page"><header><div><h3>{items.find(item => item.kind === 'file')?.title || String(step.settings.name || '') || flow.name}</h3></div></header>{items.find(item => item.kind === 'file')?.text ? <Written text={items.find(item => item.kind === 'file')!.text!} /> : <Rows items={before} />}</article>;
    case 'tell-me': { const said = items.find(item => item.kind === 'alert'); return <Message title={flow.name} text={said?.text || said?.title || messageOf(step, before)} item={before.find(item => item.picture) || before[0]} />; }
    case 'people-places': return <><PlacesMap items={items} /><Names items={items} /></>;
    case 'research': case 'ask-model': { const answer = items.find(item => item.kind === 'text'); return <>{answer?.text ? <Written text={answer.text} sources={answer.sources} /> : null}{answer?.sources?.length ? <Sources items={answer.sources} /> : before.length > 0 && <Rows columns items={before} />}</>; }
    case 'check-stocks': case 'unusual-trading': { const stocks = items.filter(item => item.kind !== 'article'), stories = items.filter(item => item.kind === 'article'); return <>{stocks.length > 0 && <Table items={stockItems(stocks)} />}{stories.length > 0 && <StoryGrid items={stories} />}</>; }
    default: return items.some(item => item.kind === 'article') ? <StoryGrid items={items} /> : <Rows items={items} columns={items.length > 8} />;
  }
}
const messageOf = (step: FlowStep, items: FlowItem[]) => String(step.settings.message || '').trim() || items[0]?.title || 'What it found';
export function subjectOf(flow: Pick<Flow, 'steps' | 'when' | 'name'>): string {
  for (const step of flow.steps) { const words = String(step.settings.words || step.settings.question || '').trim(); if (words) return capital(words); }
  return flow.when.kind === 'story' && flow.when.words.length ? capital(flow.when.words.join(', ')) : flow.name;
}

/** Nothing was found: say how to find more, with the real count behind each press. */
function Nothing({ step, view, onChange, tried }: { step: FlowStep; view?: StepView; onChange(settings: Record<string, FlowValue>): void; tried?: boolean }) {
  if (step.kind !== 'find-news') return <Head title={view?.found && !tried ? noStop(view.found.sentence) : 'Nothing matches'} text={view?.found?.note || 'Take away a word, or look further back in time.'} />;
  const hours = stepKind('find-news').controls.hours.choices || [], counts = view?.found?.choices?.hours || {}, words = String(step.settings.words || '').split(/\s+/);
  const wider = hours.filter(item => Number(item.value) > Number(step.settings.hours)).map(item => ({ ...item, count: counts[String(item.value)] || 0 })), useful = wider.filter((item, index) => item.count > (wider[index - 1]?.count || 0));
  return (
    <div className="flow-ask">
      <h2>No story about “{String(step.settings.words)}” in the last {choice(step, 'hours')}</h2>
      <p>{useful.length ? 'Look further back:' : tried ? 'Use fewer or other words.' : 'A run also asks the publishers. Fewer words find more.'}</p>
      <div className="flow-ask-picks">
        {useful.map(item => <button key={item.value} type="button" className="ge-btn" onClick={() => onChange({ hours: item.value })}>The last {item.label}<small>{plural(item.count, 'story', 'stories')}</small></button>)}
        {!useful.length && words.length > 1 && words.map(word => <button key={word} type="button" className="ge-btn" onClick={() => onChange({ words: word })}>{word}</button>)}
      </div>
    </div>
  );
}

/** What an offered step would give, before it is added. */
export function OfferStage({ flow, step, view }: { flow: Flow; step: FlowStep; view: StepView }) {
  const kind = stepKind(step.kind), blind = view.state === 'ask' || view.state === 'none' || view.state === 'failed';
  return <><p className="flow-chip">Preview of “{kind.verb}”. Press it to add it.</p>{blind ? <Head title={kind.verb} text={kind.does} /> : <PreviewStage flow={flow} step={step} view={view} onChange={() => undefined} />}</>;
}

/** Before a run: what this computer knows already, and in plain words what only a run can know. */
export function PreviewStage({ flow, step, view, onChange }: { flow: Flow; step: FlowStep; view: StepView; onChange(settings: Record<string, FlowValue>): void }) {
  const { items, before, found, beforeCount } = view, asked = view.step, starts = flow.when.kind === 'story' || flow.when.kind === 'alert', first = flow.steps[0]?.id === step.id;
  if (view.state === 'reading') return <Head title={step.kind === 'find-news' ? 'Looking in your feed' : stepKind(step.kind).verb} />;
  if (view.state === 'failed') return <Head title="This did not load" text={view.line}><button type="button" className="ge-btn" onClick={() => found?.problem?.fix ? openRepair(found.problem.fix) : void readStepsAgain()}>{found?.problem?.fix?.label || 'Try again'}</button></Head>;
  if (view.state === 'none') return <Nothing step={asked} view={view} onChange={onChange} />;
  const said = noStop(found?.sentence || stepKind(step.kind).does), sources = plural(beforeCount, 'source');
  const head = ((): { title: string; text?: ReactNode } => {
    switch (step.kind) {
      case 'find-news': return { title: `${plural(found!.count, 'story', 'stories')} about ${asked.settings.words}`, text: [`From the last ${choice(asked, 'hours')}, from ${plural(found!.sources, 'publisher')}.`, found!.note].filter(Boolean).join(' ') };
      case 'research': return { title: String(asked.settings.question), text: 'An AI model answers this, and names its sources.' };
      case 'ask-model': return { title: capital(String(asked.settings.task)), text: beforeCount ? `An AI model does this. It gets only ${beforeCount === 1 ? 'this' : 'these'} ${plural(beforeCount, 'result')}.` : 'An AI model does this. It gets only what the steps before found.' };
      case 'read-page': return { title: `The page from ${host(String(asked.settings.address))}`, text: 'A run reads it.' };
      case 'timeline': return starts && first ? { title: 'Each new story goes on one timeline', text: items.length ? 'With the stories of the last 7 days it looks like this.' : 'Always the same one.' } : { title: items.length ? `${plural(found!.count || items.length, 'moment')} in order of time` : 'A timeline of the results', text: items.length ? span(items) : 'It uses the date of each result.' };
      case 'keep-only': return items.length && beforeCount ? { title: `${found!.count} of ${plural(beforeCount, 'result')} stay`, text: found!.count === beforeCount ? 'Add a word or a time to drop some.' : `${beforeCount - found!.count} are dropped` } : { title: 'Drops what does not match', text: 'A run shows what stays.' };
      case 'report': return { title: usesModel(step) ? 'Your report, before it is written' : 'Your list, before it is made', text: usesModel(step) ? `An AI model writes it${beforeCount ? ` from ${beforeCount === 1 ? 'this' : 'these'} ${sources}` : ''}. You find it in Report Studio.` : 'You find it in Report Studio.' };
      case 'save-memory': return { title: starts && first ? 'Each new story goes to Memory' : found?.count ? said.replace(/^It will keep (.+) in Memory$/, (_, what: string) => `Memory keeps ${what}`) : 'Memory keeps the result', text: 'Memory is what the app remembers: every feature can find it there. Nothing is added twice.' };
      case 'save-file': return { title: step.settings.format === 'csv' ? 'Your table' : 'Your text file', text: 'You find it in Unified Files.' };
      case 'show-map': return { title: items.length && beforeCount ? `${found!.count} of ${beforeCount} have a place` : 'Places on World Map', text: items.length ? 'You find them on World Map.' : 'A run finds the places that the stories name.' };
      case 'tell-me': return { title: 'You see this in the app', text: starts ? 'Each time a new story starts it.' : 'When the steps before are done.' };
      default: return { title: said, text: found?.note };
    }
  })();
  const shown = items.length ? items : before, plain = ['research', 'read-page', 'ask-model', 'check-stocks', 'unusual-trading', 'people-places', 'read-apps', 'read-memory'].includes(step.kind) && !items.length || step.kind === 'show-map' && !items.length;
  return <><Head {...head} />{plain ? before.length > 0 && <StoryOrRows items={before} /> : (shown.length > 0 || step.kind === 'tell-me' || step.kind === 'report') && <StepResult step={step} items={shown} before={before} flow={flow} />}</>;
}
function span(items: FlowItem[]): string {
  const times = items.map(item => Date.parse(item.at || '')).filter(Number.isFinite).sort((a, b) => a - b);
  return times.length > 1 ? `From ${dayWord(times[0])} to ${dayWord(times.at(-1)!)}` : '';
}

/** How long the step works already. It ticks only while a step works and is on the screen. */
function Elapsed({ since }: { since: number | null }) {
  const view = useOwnerWindow(), [now, setNow] = useState(Date.now), seconds = Math.max(0, Math.round((now - (since || now)) / 1000));
  useEffect(() => { const clock = startVisibilityOwnedInterval(() => setNow(Date.now()), 1000, { ownerWindow: view }); return () => clock.stop(); }, [view]);
  return <span className="flow-elapsed">{seconds < 60 ? plural(seconds, 'second') : `${plural(Math.floor(seconds / 60), 'minute')} ${plural(seconds % 60, 'second')}`}</span>;
}
/** What a run did, as one line in the past: each part goes to its step. */
function Did({ run, shown, onSelect }: { run: FlowRun; shown: string; onSelect(stepId: string): void }) {
  const done = run.steps.filter(step => step.part), made = useOpenMade();
  if (done.length < 2) return null;
  // A part that lives somewhere opens there; the others show their step.
  return <p className="flow-did">{done.map((step, index) => <span key={step.stepId}>{index ? ' ' : ''}<button type="button" className="flow-quiet" aria-current={step.stepId === shown || undefined} onClick={() => step.open ? made.open(step.open) : onSelect(step.stepId)}>{noStop(step.part!)}.</button></span>)}{made.gone && <span role="alert" data-tone="warm"> {made.gone}</span>}</p>;
}
/** An app or an account that a step needs is not there: say it before anything runs, with the place to repair it. */
export function NeedStage({ message, fix, onAgain }: { message: string; fix: FlowOpen; onAgain(): void }) {
  return <div className="flow-ask"><h2>{message}</h2><p>The rest is ready. Nothing ran yet.</p><div className="flow-ask-picks"><button type="button" className="ge-btn ge-btn-primary" onClick={() => openRepair(fix)}>{fix.label}</button><button type="button" className="ge-btn" onClick={onAgain}>Run again</button></div></div>;
}

const WORTH: Partial<Record<FlowStep['kind'], number>> = { report: 9, 'show-map': 8, timeline: 7, research: 6, 'ask-model': 6, 'save-file': 5, 'people-places': 5, 'check-stocks': 4, 'unusual-trading': 4, 'save-memory': 3, 'tell-me': 1 };
/** The step that gives what the person wanted: a report before the message about it. */
export const worthiest = (steps: readonly FlowStep[]) => [...steps].sort((a, b) => (WORTH[b.kind] || 2) - (WORTH[a.kind] || 2))[0] as FlowStep | undefined;
/** The step to show when a run ends: what the person wanted, not the last message about it. */
export function mainStep(steps: readonly FlowStepRun[]): FlowStepRun | undefined {
  return [...steps].filter(step => step.state === 'done').sort((a, b) => (WORTH[b.kind] || 2) - (WORTH[a.kind] || 2))[0];
}

/** A run: while it works, when it waits for the person, when a step failed, and the finished result. */
export function RunStage({ flow, step, known, run, stepRun, before, changed, busy, modelName, onContinue, onAgain, onChange, onSelect }: {
  flow: Flow; step: FlowStep; /** What was known before the run: it stays until the first results are there. */ known?: StepView; run: FlowRun; stepRun: FlowStepRun; before: FlowItem[]; changed: boolean; busy: boolean; modelName?: string;
  onContinue(always: boolean): void; onAgain(stepId?: string): void; onChange(settings: Record<string, FlowValue>): void; onSelect(stepId: string): void;
}) {
  const earlier = run.steps.slice(0, run.steps.indexOf(stepRun)).reverse().find(item => item.preview.length || item.count), kept = earlier?.preview || [], after = run.steps[run.steps.indexOf(stepRun) + 1];
  const number = earlier ? run.steps.indexOf(earlier) + 1 : 0, result = <StepResult step={step} items={stepRun.preview} before={before} flow={flow} done />;
  const soFar = kept.length > 0 && earlier && <section className="flow-kept"><h3>Kept from step {number}: {noStop(earlier.sentence) || plural(earlier.count || kept.length, 'result')}</h3><StoryOrRows items={kept} /></section>;
  // A second try does not help before the cause is repaired: then the repair is the main press.
  const repair = Boolean(stepRun.problem?.fix && !stepRun.problem.again && !changed);
  if (stepRun.state === 'needs-you') return <>
    <Head title="Ready for you" text={`The next step uses an AI model${modelName ? ` (${modelName})` : ''}. It waits for your word before it does that.`} />
    <div className="flow-do"><button type="button" className="ge-btn ge-btn-primary" disabled={busy} onClick={() => onContinue(false)}>Go on</button>
      {flow.when.kind !== 'hand' && !flow.allowModelAlone && <button type="button" className="ge-btn" disabled={busy} onClick={() => onContinue(true)}>Go on, and do not ask again</button>}</div>
    {soFar}
  </>;
  if (stepRun.state === 'failed') return <>
    <Head title="This step did not finish" text={stepRun.problem?.message || stepRun.sentence} />
    <div className="flow-do"><button type="button" className={`ge-btn ${repair ? '' : 'ge-btn-primary'}`} disabled={busy} onClick={() => onAgain(stepRun.stepId)}>{changed ? 'Try again with the change' : 'Try again from here'}</button>
      {stepRun.problem?.fix && <button type="button" className={`ge-btn ${repair ? 'ge-btn-primary' : ''}`} onClick={() => openRepair(stepRun.problem!.fix!)}>{stepRun.problem.fix.label}</button>}
      {after && <button type="button" className="ge-btn" disabled={busy} onClick={() => onAgain(after.stepId)}>Go on without this step</button>}</div>
    {soFar || <p className="flow-note">You can also change the step at the left. The steps before it do not run again.</p>}
  </>;
  if (stepRun.state === 'working') return <><Head title={noStop(stepRun.sentence) || 'Works now'} text={<><Elapsed since={stepRun.startedAt} />{stepRun.count ? `, ${plural(stepRun.count, 'result')} so far` : ''}</>} />{stepRun.preview.length ? result : soFar || known && known.items.length > 0 && <StepResult step={step} items={known.items} before={before} flow={flow} />}</>;
  // A try only plans a step that uses a model or writes something.
  if (stepRun.state === 'waiting' && run.state === 'done') return <><Head title={noStop(stepRun.sentence)} text="A try. Nothing was saved or sent." /><StepResult step={step} items={stepRun.preview.length ? stepRun.preview : before} before={before} flow={flow} /></>;
  if (stepRun.state === 'waiting') return <><Head title="Waits for the step before" />{soFar}</>;
  if (stepRun.state === 'stopped') return <><Head title="Stopped here" text="What the finished steps found and made stays."><button type="button" className="ge-btn" disabled={busy} onClick={() => onAgain(stepRun.stepId)}>Go on from here</button></Head>{soFar}</>;
  if (!stepRun.count && !stepRun.preview.length && stepKind(step.kind).group !== 'give') return <Nothing step={step} view={known} onChange={onChange} tried />;
  const main = mainStep(run.steps) === stepRun, open = stepRun.open || (main ? run.result?.open : undefined), when = run.endedAt || stepRun.endedAt;
  return <>
    <Head title={noStop(stepRun.sentence) || 'Done'}
      text={run.try ? 'A try. Nothing was saved or sent.' : when ? `${capital(dayWord(when))} at ${clock(when)}${run.cause ? `, after “${run.cause}”` : ''}` : undefined}>
      {open && !run.try && <OpenButton open={open} primary={main} />}
    </Head>
    {run.state === 'done' && <Did run={run} shown={stepRun.stepId} onSelect={onSelect} />}
    {stepRun.note && <p className="flow-note">{stepRun.note}</p>}
    {result}
  </>;
}
/** Beside "when it runs": the result of the run before, as the person will get the next one. */
export function LastMade({ flow, runId }: { flow: Flow; runId: string }) {
  const run = useFlowRun(runId), main = run && mainStep(run.steps), step = main && flow.steps.find(item => item.id === main.stepId);
  if (!run || !main || !step || run.state !== 'done') return null;
  const at = run.steps.indexOf(main), before = [...run.steps.slice(0, at)].reverse().find(item => item.preview.length)?.preview || [], open = main.open || run.result?.open;
  return <section className="flow-kept"><Head title="What it made last time" text={`${capital(dayWord(run.createdAt))} at ${clock(run.createdAt)}`}>{open && <OpenButton open={open} />}</Head><StepResult step={step} items={main.preview} before={before} flow={flow} done /></section>;
}
/** A run of the workflow as it was before a change: what it made, or what it waits for. */
export function EarlierRun({ run, busy, onContinue, onDrop }: { run: FlowRun; busy: boolean; onContinue(): void; onDrop(): void }) {
  const main = mainStep(run.steps), waits = run.state === 'needs-you', parts = run.steps.filter(step => step.part || step.sentence), open = main?.open || run.result?.open, kept = [...run.steps].reverse().find(step => step.preview.length);
  return <>
    <Head title={waits ? 'Ready for you' : noStop(main?.sentence || run.result?.sentence || '') || 'This run'} text={`From ${dayWord(run.createdAt)} at ${clock(run.createdAt)}, before your change${waits ? '. It goes on with the steps that it started with.' : ''}`}>{open && <OpenButton open={open} primary={!waits} />}</Head>
    {waits && <div className="flow-do"><button type="button" className="ge-btn ge-btn-primary" disabled={busy} onClick={onContinue}>Go on</button><button type="button" className="ge-btn" disabled={busy} onClick={onDrop}>Drop it</button></div>}
    {parts.length > 0 && <p className="flow-did">{parts.map(step => `${noStop(step.part || step.sentence)}.`).join(' ')}</p>}
    {kept && <StoryOrRows items={kept.preview} />}
  </>;
}
const StoryOrRows = ({ items }: { items: FlowItem[] }) => items.some(item => item.kind === 'article' && item.picture) ? <StoryGrid items={items} /> : <Rows items={items} columns={items.length > 4} />;

