import { Suspense, useEffect, useRef, useState } from 'react';
import { ArrowUp, Eye, Layers, Square } from 'lucide-react';
import { lazy } from '../../../../platform/lazyView';
import { appendDictation } from '../../../../shared/dictation';
import DictationControl from '../../../../components/ai/DictationControl';
import { useModelChoice } from '../../../ask-ai/ui/research/useModelChoice';
import { looksLikeSecret, setupGuide } from '../../shared/setupGuides';
import { hubRequest } from '../../runtime/hub';

const CatalogModelControl = lazy(() => import('../../../ask-ai/ui/research/CatalogModelControl'));
type Exchange = { question: string; answer?: string; openStep?: number; openApp?: string; error?: string };

/** Ask AI for setup (owner, 19 Dec 2026: "use the Ask AI surface in there just to ask questions and help with the
 * setup"). One press is one answer of the chosen model. It sees the steps on this page and the question; it never sees
 * a key, a message or Memory, and it changes nothing. */
export default function SetupAsk({ app, step, onOpenStep, onOpenApp }: { app: string; step?: number; onOpenStep?(step: number): void; onOpenApp?(app: string): void }) {
  const [text, setText] = useState(''), [talk, setTalk] = useState<Exchange[]>([]), [busy, setBusy] = useState(false), [stepOnly, setStepOnly] = useState(true);
  const owner = useRef<AbortController | null>(null), end = useRef<HTMLDivElement | null>(null), model = useModelChoice('ge.setup-help.model', true);
  useEffect(() => { setTalk([]); return () => owner.current?.abort(); }, [app]);
  const ask = async () => {
    const question = text.trim();
    if (!question || busy || !model.choice) return;
    if (looksLikeSecret(question)) { setTalk(current => [...current, { question: 'A key', error: 'That looks like a key, so it was not sent. Paste it into the field of its step.' }]); setText(''); return; }
    const run = new AbortController(); owner.current = run;
    setText(''); setBusy(true); setTalk(current => [...current.slice(-5), { question }]);
    const finish = (next: Partial<Exchange>) => setTalk(current => current.map((entry, index) => index === current.length - 1 ? { ...entry, ...next } : entry));
    try { finish(await hubRequest<{ answer: string; openStep?: number; openApp?: string }>('help', { app, question, ...(step && stepOnly ? { step } : {}), engine: model.choice.engine, model: model.choice.model, ...(model.choice.effort ? { effort: model.choice.effort } : {}) }, run.signal)); }
    catch (error) { finish({ error: run.signal.aborted ? 'Stopped.' : error instanceof Error ? error.message : 'The model did not answer.' }); }
    finally { if (owner.current === run) { owner.current = null; setBusy(false); } }
  };
  useEffect(() => { if (talk.length) end.current?.scrollIntoView({ block: 'nearest' }); }, [talk]);
  return <section className="hub-ask" aria-label="Help with the setup">
    {talk.length > 0 && <div className="hub-talk" aria-live="polite">{talk.map((entry, index) => <div key={index}>
      <p className="hub-question">{entry.question}</p>
      {entry.answer ? <p className="hub-answer">{entry.answer}</p> : entry.error ? <p className="hub-answer" role="alert">{entry.error}</p> : <p className="hub-answer" role="status">Reading the steps…</p>}
      {entry.openStep && onOpenStep && <button type="button" className="ge-btn ge-btn-small" onClick={() => onOpenStep(entry.openStep!)}>Open step {entry.openStep}</button>}
      {entry.openApp && onOpenApp && <button type="button" className="ge-btn ge-btn-small" onClick={() => onOpenApp(entry.openApp!)}>Open {setupGuide(entry.openApp)?.name || 'the steps'}</button>}
    </div>)}<div ref={end} /></div>}
    <form className="ge-composer" aria-label="Ask for help" onSubmit={event => { event.preventDefault(); void ask(); }}>
      <textarea rows={1} value={text} maxLength={1000} placeholder={step ? 'Ask about this step…' : 'Ask for help with any app…'} aria-label={step ? 'Ask about this step' : 'Ask for help with any app'}
        onChange={event => setText(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void ask(); } }} />
      <div className="ge-composer-row">
        {step ? <button type="button" className="ge-composer-quiet" aria-pressed={stepOnly} title={stepOnly ? 'The answer is about the open step' : 'The answer is about every step'} onClick={() => setStepOnly(value => !value)}><Eye size={16} strokeWidth={1.5} aria-hidden="true" />{stepOnly ? 'Sees this step only' : 'Sees every step'}</button>
          : <span className="hub-ask-scope"><Layers size={16} strokeWidth={1.5} aria-hidden="true" />Setup help</span>}
        <Suspense fallback={null}><CatalogModelControl label="Model and reasoning" {...model.control} disabled={busy} /></Suspense>
        <DictationControl disabled={busy} active sessionKey={`setup-${app}`} onTranscript={spoken => setText(current => appendDictation(current, spoken))} />
        {busy ? <button key="stop" type="button" className="ge-composer-send" aria-label="Stop" onClick={() => owner.current?.abort()}><Square size={13} fill="currentColor" aria-hidden="true" /></button>
          : <button key="send" type="submit" className="ge-composer-send" aria-label="Ask" disabled={!text.trim() || !model.choice}><ArrowUp size={18} strokeWidth={1.8} aria-hidden="true" /></button>}
      </div>
    </form>
  </section>;
}
