import { Suspense, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { ArrowUp, Bell, ChevronDown, Eye, GitCompareArrows, Minus, Plus } from 'lucide-react';
import { lazy } from '../../../../../platform/lazyView';
import { Switch } from '../../../../../shared/ui/hubParts';
import { appendDictation } from '../../../../../shared/dictation';
import DictationControl from '../../../../../components/ai/DictationControl';
import { describeDeskAction, parseDeskLine, type DeskAction } from '../../lib/deskLine';
import { DeskMenu } from '../DeskMenu';

const DeskModelControl = lazy(() => import('../DeskModelControl'));

export interface DeskSight { chart: boolean; drawings: boolean; news: boolean; strip: boolean }
const SIGHT: Array<{ id: keyof DeskSight; title: string }> = [
  { id: 'chart', title: 'Chart, range and indicators' }, { id: 'drawings', title: 'Drawings · next question only' }, { id: 'news', title: 'Headlines' }, { id: 'strip', title: 'The other instruments' },
];
const STARTERS = [
  { icon: Plus, title: 'Add an instrument', text: 'add ' }, { icon: GitCompareArrows, title: 'Compare on the chart', text: 'compare ' },
  { icon: Minus, title: 'Draw a price level', text: 'level ' }, { icon: Bell, title: 'Set an alert', text: 'alert above ' },
];

/** The desk's command and question line. Commands run here at once. A question goes to the chosen model only when the
 * operator presses Send (or Enter), and the line under the field says which of the two Enter will do. */
export function DeskComposer({ focus, sight, onSight, sightNotes, message, onCommands, onAsk }: { focus: string; sight: DeskSight; onSight(next: DeskSight): void; /** What each part holds now, in words. */ sightNotes: Record<keyof DeskSight, string>; message: string; onCommands(actions: DeskAction[]): void; onAsk(question: string): void }) {
  const [text, setText] = useState(''), [dictating, setDictating] = useState(false), field = useRef<HTMLTextAreaElement>(null);
  const actions = useMemo(() => parseDeskLine(text, focus), [text, focus]);
  const ready = actions.length > 0 && actions.every((action) => action.type !== 'help' && !(action.type === 'compare' && !action.symbols.length));
  const [said, setSaid] = useState('');
  useEffect(() => setSaid(message), [message]);
  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (!ready || dictating) return;
    if (actions[0].type === 'ask') onAsk(actions[0].question); else onCommands(actions);
    setText('');
  };
  const start = (value: string) => { setText(value); setSaid(''); requestAnimationFrame(() => { field.current?.focus(); field.current?.setSelectionRange(value.length, value.length); }); };
  const hint = text.trim() ? actions.map(describeDeskAction).join(', then ') : said;
  return <form className="ge-composer desk-composer" aria-label="Desk commands and questions" onSubmit={submit}>
    <textarea ref={field} rows={1} aria-label="Command or question" aria-describedby="desk-composer-hint" value={text} maxLength={3000} placeholder="add AMD · compare NVDA · alert above 750 · or ask"
      onChange={(event) => { setText(event.target.value); setSaid(''); }} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); submit(); } }} />
    <p id="desk-composer-hint" className="desk-composer-hint" role="status">{hint}</p>
    <div className="ge-composer-row">
      <DeskMenu label="Commands" name="Commands" up start className="ge-composer-quiet" text={<Plus size={17} strokeWidth={1.5} aria-hidden="true" />}>{(close) => STARTERS.map(({ icon: Icon, title, text: value }) =>
        <button key={title} type="button" className="desk-chart-choice" onClick={() => { close(); start(value); }}><Icon size={16} strokeWidth={1.5} aria-hidden="true" /><span>{title}</span></button>)}</DeskMenu>
      <span className="ge-composer-sep" aria-hidden="true" />
      <DeskMenu label="What goes with a question" up start className="ge-composer-quiet" text={<><Eye size={16} strokeWidth={1.5} aria-hidden="true" />{sight.drawings ? 'Includes drawings once' : sight.chart ? 'Sees this chart' : 'Sees the price only'}<ChevronDown size={13} strokeWidth={1.5} aria-hidden="true" /></>}>{() => <>
        <p>This goes with your question, and only when you send one.</p>
        {SIGHT.map(({ id, title }) => <div key={id} className="desk-sight"><span>{title}<small>{sightNotes[id]}</small></span><Switch label={title} checked={sight[id]} onChange={(next) => onSight({ ...sight, [id]: next })} /></div>)}
      </>}</DeskMenu>
      <Suspense fallback={null}><DeskModelControl /></Suspense>
      <DictationControl sessionKey={focus} onBusyChange={setDictating} onTranscript={(words) => setText((current) => appendDictation(current, words))} />
      <button type="submit" className="ge-composer-send" aria-label={actions[0]?.type === 'ask' || !actions.length ? 'Send the question' : 'Run the command'} disabled={!ready || dictating}><ArrowUp size={18} strokeWidth={1.8} aria-hidden="true" /></button>
    </div>
  </form>;
}
