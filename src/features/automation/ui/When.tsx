import ReadProblem from '../../../shared/ui/ReadProblem';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Clock, X } from 'lucide-react';
import { Switch } from '../../../shared/ui/hubParts';
import { alertsApi, useAlertsSnapshot } from '../../alerts/runtime/alertsClient';
import { localAlertRefusal, matchesAlertRuleId } from '../../alerts/shared/alertTypes';
import { FEED_TOPIC_BASES } from '../../global-feed/shared/feedTopics';
import { WEEKDAYS, describeStatus, describeWhen, nextRunOf, nextTimeAfter, parseClock, useFlowRuns, usesModel, weekdayName, whenProblem, type Flow, type FlowItem, type FlowRunBrief, type FlowStep, type FlowWhen, type Weekday } from '../runtime/flowClient';
import { newsSubjects } from './flowLocal';
import { capital, clock, dayAndTime, plural } from './flowWords';
import { useOpenMade } from './openResult';
import { Rows, StoryGrid } from './Results';
import type { StartView } from './stepViews';
import { Options, TextBox, Toggles, Word } from './Words';

/** When it runs: the first card of an automation, with its one switch, and what that means on the calendar. */
const NEW_WHEN = {
  daily: (): FlowWhen => ({ kind: 'daily', at: '08:00', days: [...WEEKDAYS] }),
  every: (): FlowWhen => ({ kind: 'every', minutes: 60 }),
  story: (): FlowWhen => ({ kind: 'story', words: [], match: 'any', topics: [] }),
  alert: (): FlowWhen => ({ kind: 'alert', ruleId: '', ruleName: '' }),
  open: (): FlowWhen => ({ kind: 'open' }),
};
export type StartKind = keyof typeof NEW_WHEN;
export const newWhen = (kind: StartKind) => NEW_WHEN[kind]();
type Choice = 'day' | 'weekday' | 'week' | 'days' | Exclude<StartKind, 'daily'> | 'hand';
const AT_A_TIME: { value: Choice; label: string }[] = [
  { value: 'day', label: 'Every day' }, { value: 'weekday', label: 'Every weekday' }, { value: 'week', label: 'Once a week' }, { value: 'days', label: 'On chosen days' }, { value: 'every', label: 'Again and again' },
];
const HAPPENS: { value: Choice; label: string }[] = [
  { value: 'story', label: 'A new story comes in' }, { value: 'alert', label: 'An alert comes' }, { value: 'open', label: 'The app opens' }, { value: 'hand', label: 'I press Run' },
];
const pickOf = (when: FlowWhen): Choice | undefined => when.kind !== 'daily' ? when.kind : !when.days.length || when.days.length === 7 ? 'day' : when.days.join() === WEEKDAYS.join() ? 'weekday' : when.days.length === 1 ? 'week' : undefined;
function whenFor(pick: Choice, old: FlowWhen): FlowWhen {
  const at = old.kind === 'daily' ? old.at : '08:00';
  if (pick === 'day') return { kind: 'daily', at, days: [] };
  if (pick === 'weekday') return { kind: 'daily', at, days: [...WEEKDAYS] };
  if (pick === 'week') return { kind: 'daily', at, days: [1] };
  if (pick === 'days') return { kind: 'daily', at, days: old.kind === 'daily' && old.days.length ? old.days : [...WEEKDAYS] };
  return pick === 'hand' ? { kind: 'hand' } : pick === old.kind ? old : newWhen(pick);
}
const EVERY = [15, 30, 60, 120, 240, 360, 720, 1440];
const span = (minutes: number) => minutes % 60 ? plural(minutes, 'minute') : plural(minutes / 60, 'hour');
const DAYS: Weekday[] = [1, 2, 3, 4, 5, 6, 0];
const TOPICS = FEED_TOPIC_BASES.filter(base => base !== 'NONE');
const topicName = (topic: string) => topic.charAt(0) + topic.slice(1).toLowerCase();

export function WhenSentence({ when, onChange, open, onOpened, days, onDays }: { when: FlowWhen; onChange(when: FlowWhen): void; open?: boolean; onOpened?(): void; /** The days are chosen one by one, on the card. */ days?: boolean; onDays?(on: boolean): void }) {
  const chosen = days && when.kind === 'daily' ? 'days' : pickOf(when), daily = when.kind === 'daily', pick = (close: () => void) => (choice: Choice) => {
    const next = whenFor(choice, when);
    onDays?.(choice === 'days'); onChange(next);
    // "Every weekday" keeps the panel open: the time belongs to it and stands beside it.
    if (next.kind !== 'daily' || choice === 'days' || choice === 'week') close();
  };
  const first = (text: string) => <Word label="When it runs" text={text} panel={close => <div className="flow-when-pop" data-daily={daily || undefined}>
    <Options label="At a time" head="At a time" options={AT_A_TIME} value={chosen} onPick={pick(close)} first={!HAPPENS.some(item => item.value === chosen)} />
    {when.kind === 'daily' && <div><p>At</p><Toggles label="Time" options={TIMES} chosen={[when.at]} onToggle={at => { onChange({ ...when, at }); close(); }} /></div>}
    <Options label="When something happens" head="When" options={HAPPENS} value={chosen} onPick={pick(close)} first={HAPPENS.some(item => item.value === chosen)} />
  </div>} />;
  if (when.kind === 'daily') return <>{first(describeWhen(when).replace(/ at \S+$/, ''))} at <TimeWord at={when.at} onChange={at => onChange({ ...when, at })} /></>;
  if (when.kind === 'every') return <>{first('Again and again')}, every <Word label="How often" text={span(when.minutes)} panel={close => <Options label="How often" value={when.minutes} options={EVERY.map(value => ({ value, label: span(value) }))} onPick={minutes => { onChange({ ...when, minutes }); close(); }} />} /></>;
  if (when.kind === 'open') return <>When {first('the app opens')}</>;
  if (when.kind === 'alert') return <>When {first('an alert comes')} from <RuleWord when={when} onChange={onChange} /></>;
  if (when.kind === 'story') {
    const words = [...when.words, ...when.topics.map(topicName)];
    return <>When {first('a new story comes in')} about <Word label="Words of the story" text={words.join(when.match === 'all' ? ' and ' : ' or ') || 'a topic or words'} blank={!words.length} open={open} onOpened={onOpened}
      panel={close => <StoryWords when={when} onChange={onChange} done={close} />} /></>;
  }
  return null;
}
function StoryWords({ when, onChange, done }: { when: FlowWhen & { kind: 'story' }; onChange(when: FlowWhen): void; done(): void }) {
  const [text, setText] = useState(when.words.join(', ')), subjects = newsSubjects().filter(item => !when.words.includes(item.words));
  const write = (value: string) => { setText(value); onChange({ ...when, words: value.split(',').map(word => word.trim()).filter(Boolean) }); };
  return (
    <TextBox label="Words of the story" value={text} onChange={write} onDone={done} placeholder="Which words should the story have?" maxLength={300}>
      <p>Put a comma between different words.</p>
      {when.words.length > 1 && <Toggles label="How the words count" options={[{ value: 'any', label: 'One of them is enough' }, { value: 'all', label: 'All of them' }]} chosen={[when.match]} onToggle={match => onChange({ ...when, match })} />}
      {subjects.length > 0 && <Options first={false} label="In your feed now" head="In your feed now" options={subjects.map(item => ({ value: item.words, label: item.words, note: plural(item.count, 'story', 'stories') }))} onPick={words => { onChange({ ...when, words: [...when.words, words] }); done(); }} />}
      <p>Or everything from a part of the feed</p>
      <Toggles label="Parts of the feed" options={TOPICS.map(value => ({ value, label: topicName(value) }))} chosen={when.topics as typeof TOPICS} onToggle={topic => onChange({ ...when, topics: when.topics.includes(topic) ? when.topics.filter(item => item !== topic) : [...when.topics, topic] })} />
    </TextBox>
  );
}
const TIMES = ['06:00', '07:00', '08:00', '09:00', '12:00', '17:00', '18:00', '21:00'].map(value => ({ value, label: value }));
function TimeWord({ at, onChange }: { at: string; onChange(at: string): void }) {
  const [text, setText] = useState(at);
  useEffect(() => { if (parseClock(text) && text !== at) setText(at); }, [at]);
  const write = (value: string) => { setText(value); const time = parseClock(value.replace('.', ':').replace(/^(\d{1,2})$/, '$1:00')); if (time) onChange(`${String(time.hour).padStart(2, '0')}:${String(time.minute).padStart(2, '0')}`); };
  return <Word label="Time" text={at} blank={!parseClock(at)} panel={close => (
    <TextBox label="Time" value={text} onChange={write} onDone={close} placeholder="08:00" maxLength={5} inputMode="text">
      <Toggles label="Often used" options={TIMES} chosen={[at]} onToggle={value => { write(value); close(); }} />
    </TextBox>
  )} />;
}
function RuleWord({ when, onChange }: { when: FlowWhen & { kind: 'alert' }; onChange(when: FlowWhen): void }) {
  const snapshot = useAlertsSnapshot(), [unread, setUnread] = useState(false);
  const load = () => alertsApi.load().then(() => setUnread(false), () => setUnread(true));
  useEffect(() => { if (!snapshot) void load(); }, []);
  const rules = [...(snapshot?.rules.filter(rule => !rule.situation) || []), ...(snapshot?.datasetRules || [])].map(rule => ({ value: rule.id, label: rule.name }));
  return <Word label="Which alert" text={when.ruleId ? when.ruleName || 'one rule' : 'any of my rules'} panel={close => <>{!snapshot && (unread ? <ReadProblem onRetry={load}>Your alert rules could not be read.</ReadProblem> : <p role="status">Reading your alert rules…</p>)}<Options label="Which alert" value={when.ruleId} options={[{ value: '', label: 'Any of my rules' }, ...rules]}
    onPick={ruleId => { onChange({ ...when, ruleId, ruleName: rules.find(rule => rule.value === ruleId)?.label || '' }); close(); }} /></>} />;
}

/** What a step with an AI model does, in the words of the status: "It asks you before it writes the report." */
const MODEL_WORDS: Partial<Record<FlowStep['kind'], { ready: string; does: string }>> = {
  report: { ready: 'The report will be ready without you.', does: 'writes the report' }, research: { ready: 'The answer will be ready without you.', does: 'looks for the answer' }, 'ask-model': { ready: 'The answer will be ready without you.', does: 'asks the AI model' },
};
export const modelWords = (flow: Pick<Flow, 'steps'>) => { const step = flow.steps.find(usesModel); return step ? MODEL_WORDS[step.kind] || { ready: 'The result will be ready without you.', does: 'uses the AI model' } : null; };

export function WhenCard({ flow, selected, nextRunAt, onSelect, onChange, onSwitch, onAskAgain, open, onOpened, below }: {
  flow: Flow; selected: boolean; nextRunAt?: number | null; onSelect(): void; onChange(part: Partial<Flow>): void; onSwitch(on: boolean): void; /** Choose again if it works alone or asks first. */ onAskAgain(): void; open?: boolean; onOpened?(): void; below?: ReactNode;
}) {
  const { when, on } = flow, wait = whenProblem(when), model = modelWords(flow), [days, setDays] = useState(false);
  const choose = when.kind === 'daily' && (days || !['day', 'weekday'].includes(pickOf(when) || ''));
  return (
    <section className="flow-card flow-when" data-selected={selected || undefined} aria-label="When it runs">
      <button type="button" className="flow-card-cover" aria-label={`When: ${describeWhen(when)}`} aria-pressed={selected} onClick={onSelect} />
      <div className="flow-card-in">
        <span className="flow-tile" aria-hidden="true"><Clock size={17} /></span>
        <div className="flow-card-text">
          <div className="flow-sentence"><WhenSentence when={when} onChange={next => onChange({ when: next, ...(next.kind === 'hand' ? { on: false } : {}) })} open={open} onOpened={onOpened} days={days} onDays={setDays} /></div>
          {choose && <Toggles round label="Days" options={DAYS.map(value => ({ value, label: weekdayName(value).slice(0, 1), name: weekdayName(value) }))} chosen={when.kind === 'daily' && when.days.length ? when.days : DAYS}
            onToggle={day => { setDays(true); const now = when.days.length ? when.days : DAYS, left = now.includes(day) ? now.filter(item => item !== day) : [...now, day]; if (left.length) onChange({ when: { ...when, days: [...left].sort() } }); }} />}
          {wait && !selected && <p className="flow-line" data-tone="warm"><span>{wait}</span></p>}
        </div>
        {selected && <button type="button" className="flow-icon" aria-label="Run only when I press Run" title="Run only when I press Run" onClick={() => onChange({ when: { kind: 'hand' }, on: false })}><X aria-hidden="true" /></button>}
      </div>
      <div className="flow-switch-row">
        <p><strong>{on ? 'On.' : 'Off.'}</strong> {on ? describeStatus({ ...flow, nextRunAt }).replace(/^On\. /, '') : 'Switch it on to start.'}{on && model && <> <button type="button" className="flow-quiet" onClick={onAskAgain}>Change</button></>}</p>
        <Switch label="Run by itself" checked={on} onChange={onSwitch} />
      </div>
      {below}
    </section>
  );
}
/** One question when it goes on: does it use the AI model by itself, or ask first? Two equal answers, none chosen for the person. */
export function AloneStage({ flow, modelName, onPick }: { flow: Flow; modelName?: string; onPick(alone: boolean): void }) {
  const model = modelWords(flow);
  return <div className="flow-ask"><h2>Should it ask you first?</h2><p>It uses an AI model{modelName ? ` (${modelName})` : ''} when it {model?.does || 'runs'}.</p>
    <div className="flow-two"><button type="button" className="ge-card" onClick={() => onPick(true)}><strong>Do it by itself each time</strong><small>{model?.ready}</small></button>
      <button type="button" className="ge-card" onClick={() => onPick(false)}><strong>Ask me first</strong><small>It stops there and shows “Ready for you”.</small></button></div></div>;
}

// --- Beside the card: what this "when" means ---------------------------------------------------------------------------------
export function WhenStage({ flow, start, nextRunAt, children }: { flow: Flow; start: StartView | null; nextRunAt?: number | null; /** The last runs. */ children?: ReactNode }) {
  const { when } = flow, timed = when.kind === 'daily' || when.kind === 'every';
  return <>
    {timed ? <Calendar flow={flow} nextRunAt={nextRunAt} /> : when.kind === 'story' ? <StoryStarts when={when} start={start} /> : when.kind === 'alert' ? <AlertStarts when={when} />
      : <header className="flow-head"><div><h2>Each time the app opens</h2><p>It runs once, a moment after the app is ready.</p></div></header>}
    {when.kind !== 'open' && <p className="flow-note">{timed ? 'The app must be open. If the computer sleeps or the app is closed at that time, one missed run starts when you open it again.' : 'The app must be open. What comes while it is closed starts nothing.'}</p>}
    {children}
  </>;
}
const ENDS: Record<FlowRunBrief['state'], string> = { waiting: 'Waits to start', working: 'Works now', done: 'Done', failed: 'It stopped at a step', stopped: 'You stopped it', 'needs-you': 'Ready for you' };
/** What it did before. Each line opens the result of that run. */
export function LastRuns({ flow, onOpen, alone }: { flow: Flow; onOpen(runId: string): void; /** The list is the whole page, so it also says when it is empty. */ alone?: boolean }) {
  const { runs, state } = useFlowRuns(flow.id), made = useOpenMade();
  if (!runs.length) return alone ? <header className="flow-head"><div><h2>{state === 'loading' ? 'Last runs' : 'Not run yet'}</h2></div></header> : null;
  return <section className="flow-kept">{alone ? <h2>Last runs</h2> : <h3>Last runs</h3>}<ul className="flow-rows">{runs.map(run => (
    <li key={run.id} data-more={Boolean(run.open) || undefined}><button type="button" onClick={() => onOpen(run.id)}><span><strong>{capital(dayAndTime(run.createdAt))}{run.why === 'missed' ? ', after a missed time' : ''}</strong><small data-tone={run.state === 'failed' || run.state === 'needs-you' ? 'warm' : undefined}>{run.state === 'needs-you' ? `Ready for you${run.beforeChange ? ', from before your change' : ''}` : run.sentence || ENDS[run.state]}</small></span></button>{run.open && <button type="button" className="flow-quiet" onClick={() => made.open(run.open!)}>{run.open.label}</button>}</li>
  ))}</ul>{made.gone && <p className="flow-gone" role="alert">{made.gone}</p>}</section>;
}
function Calendar({ flow, nextRunAt }: { flow: Flow; nextRunAt?: number | null }) {
  const now = Date.now(), { when, on } = flow;
  const days = useMemo(() => {
    const today = new Date(), back = (today.getDay() + 6) % 7;
    return Array.from({ length: 14 }, (_, index) => {
      const start = new Date(today.getFullYear(), today.getMonth(), today.getDate() - back + index).getTime(), end = new Date(today.getFullYear(), today.getMonth(), today.getDate() - back + index + 1).getTime();
      const first = nextTimeAfter(when, Math.max(start - 1, now), now), runs = first !== null && first < end ? when.kind === 'every' ? Math.floor((end - 1 - first) / (when.minutes * 60_000)) + 1 : 1 : 0;
      return { start, runs, at: runs ? first! : 0, past: end <= now, today: start <= now && now < end };
    });
  }, [when, Math.floor(now / 60_000)]);
  const next = nextRunOf({ ...flow, nextRunAt }) ?? nextTimeAfter(when, now);
  return <>
    <header className="flow-head"><div><h2>{next ? `${on ? 'Next run' : 'First run would be'} ${dayAndTime(next)}` : 'Choose a time'}</h2><p>{describeWhen(when)}</p></div></header>
    <ol className="flow-calendar" data-one-time={when.kind === 'daily' || undefined} aria-label="The next two weeks">
      {DAYS.map(day => <li key={`d${day}`} aria-hidden="true">{weekdayName(day).slice(0, 3)}</li>)}
      {days.map(day => { const date = new Date(day.start); return (
        <li key={day.start} data-past={day.past || undefined} data-today={day.today || undefined} data-runs={day.runs || undefined} data-off={!on || undefined}>
          <span>{date.getDate() === 1 || day === days[0] ? date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : date.getDate()}</span>
          {day.runs > 0 && <b>{when.kind === 'every' ? plural(day.runs, 'run') : clock(day.at)}</b>}
        </li>
      ); })}
    </ol>
  </>;
}
function StoryStarts({ when, start }: { when: FlowWhen & { kind: 'story' }; start: StartView | null }) {
  if (whenProblem(when)) return null;
  if (!start || start.state === 'failed') return <header className="flow-head"><div><h2>{describeWhen(when)}</h2><p>It starts each time one arrives in Global Feed.</p></div></header>;
  const { total, items } = start, words = when.words.join(when.match === 'all' ? ' and ' : ' or ');
  return <>
    <header className="flow-head"><div>
      <h2>{start.state === 'reading' ? 'Looking in your feed' : total ? `In the last 7 days this would have started ${total === 1 ? 'once' : total === 2 ? 'twice' : `${total} times`}` : `No story about ${words || 'this'} in the last 7 days`}</h2>
      <p>{total ? 'The next new story starts it. These stories came before, so they do not start it.' : 'It starts when the next one comes in. Fewer words match more stories.'}</p>
    </div></header>
    {items.length > 0 && <StoryGrid items={items} />}
  </>;
}
function AlertStarts({ when }: { when: FlowWhen & { kind: 'alert' } }) {
  const snapshot = useAlertsSnapshot();
  const alerts = (snapshot?.alerts || []).filter(alert => !localAlertRefusal(alert) && (!when.ruleId || matchesAlertRuleId(alert, when.ruleId))).slice(0, 12)
    .map((alert): FlowItem => ({ id: alert.id, kind: 'alert', title: alert.title, source: alert.ruleName, at: alert.createdAt, open: { app: 'alerts', title: 'Alerts', label: 'Open Alerts' } }));
  return <>
    <header className="flow-head"><div><h2>{capital(when.ruleId ? `After “${when.ruleName}”` : 'After any alert')}</h2><p>{alerts.length ? 'The next alert starts it. These alerts came before, so they do not start it.' : 'It starts when the next alert comes.'}</p></div></header>
    {alerts.length > 0 && <Rows items={alerts} />}
  </>;
}
