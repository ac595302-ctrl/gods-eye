import { useRef, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, Check, CircleAlert, Pause, Plus, Trash2 } from 'lucide-react';
import { Switch } from '../../../shared/ui/hubParts';
import { controlText, describeStep, stepKind, stepsThatFit, type FlowStep, type FlowStepRun, type FlowValue, type StepControl, type StepKind, type StepPreview } from '../runtime/flowClient';
import { newsSubjects } from './flowLocal';
import { plural } from './flowWords';
import type { StepView } from './stepViews';
import { STEP_ICONS } from './stepIcons';
import { Options, TextBox, Toggles, Word } from './Words';
import { Photo } from './Results';
import { StockField } from './Stocks';

/** What each choice of a control really gives here: how many results, or in words "the report and 5 stories". */
export type Gives = Pick<StepPreview, 'choices' | 'choiceWords'>;
export type ChangeStep = (settings: Record<string, FlowValue>) => void;

/** One control of a step, as a word of its sentence. */
export function ControlWord({ step, id, onChange, gives, open, onOpened }: { step: FlowStep; id: string; onChange: ChangeStep; gives?: Gives; open?: boolean; onOpened?(): void }) {
  const control = stepKind(step.kind).controls[id], value = step.settings[id], words = gives?.choiceWords?.[id], counts = words ? undefined : gives?.choices, shown = words?.[String(value)] ? { text: words[String(value)], blank: false } : controlText(control, value), before = useRef(value);
  const set = (next: FlowValue) => onChange({ [id]: next });
  const shared = { label: control.label, text: shown.text, blank: shown.blank && control.required, open, onOpened: () => { before.current = value; onOpened?.(); }, onEscape: () => set(before.current) };
  // Both choices keep the same: there is nothing to choose.
  if (words && Object.keys(words).length > 1 && new Set(Object.values(words)).size < 2) return <b>{shown.text}</b>;
  if (control.type === 'choice') return (
    <Word {...shared} onEscape={undefined} panel={close => <Options label={control.label} value={value} onPick={next => { set(next); close(); }}
      options={(control.choices || []).map(choice => ({ ...choice, label: words?.[String(choice.value)] || choice.label, ...(counts?.[id]?.[String(choice.value)] !== undefined ? { note: step.kind === 'find-news' ? plural(counts[id][String(choice.value)], 'story', 'stories') : String(counts[id][String(choice.value)]) } : {}) }))} />} />
  );
  return <span className="flow-word-hold" onFocusCapture={event => { if ((event.target as HTMLElement).classList.contains('flow-word')) before.current = value; }}><Word {...shared} panel={close => <ControlPanel step={step} id={id} control={control} value={value} set={set} done={close} />} /></span>;
}

/** What a person types into: a subject, stocks, an address, a question, a number. It offers what is at hand. */
export function ControlPanel({ step, id, control, value, set, done }: { step: FlowStep; id: string; control: StepControl; value: FlowValue | undefined; set(value: FlowValue): void; done(): void }) {
  const text = String(value ?? '');
  const subjects = id === 'words' ? newsSubjects().filter(item => item.words.toLowerCase() !== text.trim().toLowerCase()) : [];
  if (control.type === 'symbols') return <StockField label={control.label} value={text} onChange={set} onDone={done} />;
  if (control.type === 'number') return (
    <TextBox label={control.label} value={text} onChange={next => set(Number(next.replace(/[^\d.]/g, '')) || 0)} onDone={done} inputMode="numeric">
      <Toggles label="Often used" options={[0, 1, 2, 3, 5, 10].map(number => ({ value: number, label: number ? `${number}%` : 'any' }))} chosen={[Number(value) || 0]} onToggle={next => { set(next); done(); }} />
    </TextBox>
  );
  return (
    <TextBox label={control.label} value={text} onChange={set} onDone={done} long={control.type === 'long'} maxLength={control.maxLength} inputMode={control.type === 'address' ? 'url' : 'text'}
      placeholder={control.type === 'address' ? 'https://' : control.ask || control.blank}>
      {subjects.length > 0 && (step.kind === 'find-news' || step.kind === 'read-memory') && <Options first={false} label="In your feed now" head="In your feed now" options={subjects.map(item => ({ value: item.words, label: item.words, note: plural(item.count, 'story', 'stories') }))} onPick={next => { set(next); done(); }} />}
    </TextBox>
  );
}

/** The verb in front is lit; the words to choose are the controls. */
export function StepSentence({ step, onChange, gives, openControl, onOpened }: { step: FlowStep; onChange?: ChangeStep; gives?: Gives; openControl?: string | null; onOpened?(): void }) {
  const verb = stepKind(step.kind).verb.split(' ');
  return <>{describeStep(step).map((part, index) => {
    if ('control' in part) return onChange ? <ControlWord key={part.control} step={step} id={part.control} onChange={onChange} gives={gives} open={openControl === part.control} onOpened={onOpened} /> : <b key={part.control}>{part.text}</b>;
    if (index) return <span key={index}>{part.text}</span>;
    const words = part.text.split(' '); let same = 0;
    while (same < words.length && words[same] && words[same].replace(/:$/, '') === verb[same]) same += 1;
    same = Math.max(1, same);
    return <span key={index}><strong>{words.slice(0, same).join(' ')}</strong>{words.length > same ? ` ${words.slice(same).join(' ')}` : ''}</span>;
  })}</>;
}

/** One step: what it does as a sentence, and one line of what it found or will do. The whole card selects it. */
export function StepCard({ step, index, count, view, run, selected, openControl, onOpened, onSelect, onChange, onMove, onRemove, onAddAfter, model, changed, below }: {
  step: FlowStep; index: number; count: number; view: StepView; run?: FlowStepRun; selected: boolean; openControl?: string | null; onOpened?(): void;
  onSelect(): void; onChange: ChangeStep; onMove(by: -1 | 1): void; onRemove(): void; onAddAfter?(kind: StepKind): void; model?: ReactNode;
  /** The step was changed after it failed. */
  changed?: boolean;
  /** The step's result, under it in a narrow window. */
  below?: ReactNode;
}) {
  const kind = stepKind(step.kind), Icon = STEP_ICONS[step.kind], [more, setMore] = useState(false);
  const live = run && !changed ? run : undefined, state = live?.state, items = live?.preview.length ? live.preview : stepKind(step.kind).group === 'give' ? view.before : view.items;
  const pictures = items.filter(item => item.picture).slice(0, 3);
  const line = live ? live.problem && live.state === 'failed' ? live.problem.message : live.part || live.sentence || (live.state === 'waiting' ? view.line : '') : view.line;
  return (
    <li className="flow-card" data-selected={selected || undefined} data-state={state} data-ask={!live && view.state === 'ask' || undefined}>
      <button type="button" className="flow-card-cover" aria-label={`Step ${index + 1}: ${view.sentence}`} aria-pressed={selected} onClick={onSelect} />
      <div className="flow-card-in">
        <span className="flow-tile" aria-hidden="true"><Icon size={17} /></span>
        <div className="flow-card-text">
          <div className="flow-sentence"><StepSentence step={step} onChange={onChange} gives={{ choices: view.found?.choices, choiceWords: view.choiceWords }} openControl={openControl} onOpened={onOpened} /></div>
          {line && <p className="flow-line" data-tone={state === 'failed' || state === 'needs-you' || (!live && (view.state === 'ask' || view.state === 'none' || view.state === 'failed')) ? 'warm' : undefined}>
            {pictures.length > 0 && <span className="flow-line-pictures" aria-hidden="true">{pictures.map(item => <Photo key={item.id} item={item} />)}</span>}
            <span>{line}</span>
          </p>}
          {selected && more && kind.more.length > 0 && <dl className="flow-more">{kind.more.map(id => { const control = kind.controls[id]; return (
            <div key={id}><dt>{control.label}</dt><dd>{control.type === 'switch' ? <Switch label={control.label} checked={Boolean(step.settings[id])} onChange={next => onChange({ [id]: next })} /> : <ControlWord step={step} id={id} onChange={onChange} />}</dd></div>
          ); })}</dl>}
        </div>
        <StateMark state={state} />
      </div>
      {selected && state !== 'working' && (
        <div className="flow-card-foot">
          {model}
          {kind.more.length > 0 && <button type="button" className="flow-quiet" aria-expanded={more} onClick={() => setMore(value => !value)}>{more ? 'Fewer options' : 'More options'}</button>}
          <span>
            {onAddAfter && <Word label="Add a step after this one" text={<Plus aria-hidden="true" />} className="flow-icon" panel={close => <Options label="Add a step after this one" head="After this step" onPick={kind => { close(false); onAddAfter(kind); }}
              options={after(step).map(kind => { const Icon = STEP_ICONS[kind.id]; return { value: kind, label: kind.verb, text: kind.does, icon: <Icon size={16} /> }; })} />} />}
            {count > 1 && <><button type="button" aria-label="Move up" title="Move up" disabled={!index} onClick={() => onMove(-1)}><ArrowUp /></button>
              <button type="button" aria-label="Move down" title="Move down" disabled={index === count - 1} onClick={() => onMove(1)}><ArrowDown /></button></>}
            <button type="button" aria-label="Remove this step" title="Remove this step" onClick={onRemove}><Trash2 /></button>
          </span>
        </div>
      )}
      {below}
    </li>
  );
}
const after = (step: FlowStep) => { const fits = stepsThatFit([step]); return [...fits.best, ...fits.more.filter(kind => kind.group !== 'get')]; };
function StateMark({ state }: { state?: FlowStepRun['state'] }) {
  if (state === 'done') return <span className="flow-mark"><Check aria-hidden="true" /><span className="sr-only">Done</span></span>;
  if (state === 'working') return <span className="flow-mark flow-spin" role="img" aria-label="Works now" />;
  if (state === 'failed') return <span className="flow-mark" data-tone="warm"><CircleAlert aria-hidden="true" /><span className="sr-only">Failed</span></span>;
  if (state === 'needs-you') return <span className="flow-mark" data-tone="warm"><Pause aria-hidden="true" /><span className="sr-only">Waits for you</span></span>;
  return null;
}
