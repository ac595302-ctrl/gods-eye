import { useState } from 'react';
import { Play } from 'lucide-react';
import { Switch } from '../../../shared/ui/hubParts';
import { continueRun, describeStatus, describeWhen, flowBlanks, isLost, needsModelAnswer, runFlow, setFlowOn, stepSentence, stopRun, whenProblem, type FlowListItem } from '../runtime/flowClient';
import { runToShow, type Opened } from './Editor';
import { capital, dayAndTime, resultOf, sayStep } from './flowWords';
import { useOpenMade } from './openResult';
import { STEP_ICONS } from './stepIcons';

/** The person's own workflows as a list on the start screen. */
export function Yours({ title, flows, onOpen }: { title: string; flows: FlowListItem[]; onOpen(opened: Opened): void }) {
  const [all, setAll] = useState(false), shown = all ? flows : flows.slice(0, 6);
  return (
    <section className="flow-yours" aria-label={title}>
      <h2>{title}</h2>
      <ul className="ge-card">{shown.map(flow => <OwnRow key={flow.id} flow={flow} onOpen={onOpen} />)}</ul>
      {flows.length > shown.length && <button type="button" className="flow-quiet" onClick={() => setAll(true)}>Show all {flows.length}</button>}
    </section>
  );
}
/** How the last run went comes first, then when the next one is. */
function whatItSays(flow: FlowListItem, now = Date.now()): { text: string; tone?: 'warm' } {
  if (isLost(flow)) return { text: describeStatus(flow, now), tone: 'warm' };
  const last = flow.lastRun, gave = flow.lastResult, waits = flow.waiting[0], when = last ? capital(dayAndTime(last.createdAt, now)) : '';
  if (waits) return { text: `Ready for you, from ${dayAndTime(waits.createdAt, now)}${waits.beforeChange ? ', before your change' : ''}`, tone: 'warm' };
  if (last?.state === 'failed') return { text: `${when} it stopped. ${last.sentence}`.trim(), tone: 'warm' };
  if (last?.state === 'working') return { text: 'Works now' };
  // A morning without news does not hide what the run before gave.
  const then = [last && last.id !== gave?.runId ? `${when}: ${last.sentence || 'done'}` : '', gave ? `${capital(dayAndTime(gave.at, now))}: ${gave.line || gave.sentence}` : ''].filter(Boolean).join(' ');
  if (flow.when.kind === 'hand') return { text: then || 'Not run yet' };
  // The switch beside it says already that it is off. An old one ran by itself in the former builder: it always says why it does not now.
  return { text: [then, flow.on || flow.old || !then ? describeStatus(flow, now) : ''].filter(Boolean).join(' ') };
}
function OwnRow({ flow, onOpen }: { flow: FlowListItem; onOpen(opened: Opened): void }) {
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState(''), made = useOpenMade(), last = flow.lastRun, waits = flow.waiting[0], said = whatItSays(flow), kind = resultOf(flow.steps);
  const Icon = STEP_ICONS[({ report: 'report', alert: 'tell-me', timeline: 'timeline', stocks: 'check-stocks', map: 'show-map', memory: 'save-memory', file: 'save-file', answer: 'research', news: 'find-news' } as const)[kind]];
  const open = (runId?: string, asking?: boolean) => onOpen({ flow, saved: true, ...(runId ? { runId } : {}), ...(asking ? { asking } : {}) });
  const act = async (work: () => Promise<unknown>) => { setBusy(true); setProblem(''); try { await work(); } catch (error) { setProblem(error instanceof Error ? error.message : 'The app could not do that. Try again.'); } finally { setBusy(false); } };
  const missing = flowBlanks(flow).length > 0 || whenProblem(flow.when) || !flow.steps.length;
  return (
    <li>
      <button type="button" className="flow-card-cover" aria-label={`Open ${flow.name}`} onClick={() => open(waits ? waits.id : runToShow(flow))} />
      <span className="flow-tile" aria-hidden="true"><Icon size={17} /></span>
      <div><strong>{flow.name}</strong><p>{[flow.when.kind === 'hand' ? '' : describeWhen(flow.when), flow.steps.map((step, index) => index || flow.when.kind !== 'hand' ? sayStep(flow.steps, index).replace(/^./, letter => letter.toLowerCase()) : stepSentence(step)).join(', then ')].filter(Boolean).join(', ')}</p><small data-tone={problem || made.gone ? 'warm' : said.tone}>{problem || made.gone || said.text}{waits && <button type="button" className="flow-quiet" disabled={busy} onClick={() => void act(() => stopRun(waits.id))}>Drop it</button>}</small></div>
      <div className="flow-yours-do">
        {flow.lastResult?.open && !made.lost && !waits && last?.state !== 'failed' && last?.state !== 'working' && <button type="button" className="ge-btn ge-btn-small" disabled={made.busy} onClick={() => made.open(flow.lastResult!.open!)}>{flow.lastResult.open.label}</button>}
        {waits ? <button type="button" className="ge-btn ge-btn-small ge-btn-primary" disabled={busy} onClick={() => void act(async () => { await continueRun(waits.id); open(waits.id); })}>Go on</button>
          : last?.state === 'failed' ? <button type="button" className="ge-btn ge-btn-small" onClick={() => open(last.id)}>See why</button>
          : last?.state === 'working' ? <button type="button" className="ge-btn ge-btn-small" onClick={() => open(last.id)}>Watch it</button>
          : missing ? <button type="button" className="ge-btn ge-btn-small" onClick={() => open()}>Finish it</button>
          : flow.when.kind === 'hand' ? <button type="button" className="ge-btn ge-btn-small" disabled={busy} onClick={() => void act(async () => open(await runFlow(flow)))}><Play aria-hidden="true" />Run now</button>
          : <Switch label={`Run “${flow.name}” by itself`} checked={flow.on} disabled={busy} onChange={on => { if (on && needsModelAnswer(flow)) open(undefined, true); else void act(() => setFlowOn(flow, on)); }} />}
      </div>
    </li>
  );
}

