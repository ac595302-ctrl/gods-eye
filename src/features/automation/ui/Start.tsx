import { Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Plus } from 'lucide-react';
import { describeWhen, draftFromSentence, draftWithModel, makeFlow, makeStep, refreshFlows, stepKind, type Flow, type FlowDraft, type FlowListItem, type FlowStep, type FlowWhen } from '../runtime/flowClient';
import { useModelChoice } from '../../ask-ai/ui/research/useModelChoice';
import { lazy } from '../../../platform/lazyView';
import type { Opened } from './Editor';
import { findCompanies, type Company } from './companies';
import { newsSubjects, useNewestStories, watchlist } from './flowLocal';
import { sayStep, type ResultKind } from './flowWords';
import { Yours } from './OwnFlows';
import { ResultPicture } from './Pictures';
import { asksSubject, nearestWords, reword, stillMissing, unusedWords, withSubject } from './say';
import { Toggles } from './Words';
import { newWhen, type StartKind } from './When';

const CatalogModelControl = lazy(() => import('../../ask-ai/ui/research/CatalogModelControl'));

/** The first screen: one question, six results that look like themselves, or one sentence. A person who has workflows sees
 * those first. */
const RESULTS: { kind: ResultKind; title: string; text: string }[] = [
  { kind: 'report', title: 'Report', text: 'A written page with its sources' },
  { kind: 'alert', title: 'Alert', text: 'A note on the screen when it happens' },
  { kind: 'timeline', title: 'Timeline', text: 'What happened, in order of time' },
  { kind: 'stocks', title: 'Table of stocks', text: 'Prices, and what moved' },
  { kind: 'map', title: 'Places on a map', text: 'Where it happened' },
  { kind: 'memory', title: 'Items in Memory', text: 'Kept in the app, for every feature to find' },
];
type StartPick = 'hand' | Exclude<StartKind, 'every'>;
const STARTS: { value: StartPick; label: string }[] = [
  { value: 'hand', label: 'When I press Run' }, { value: 'daily', label: 'At a time' }, { value: 'story', label: 'When a story comes in' }, { value: 'alert', label: 'After an alert' }, { value: 'open', label: 'When the app opens' },
];
/** The steps that give this result. A story or an alert that starts it is already the first thing to work on. */
export function flowFor(result: ResultKind, when: FlowWhen): Flow {
  const starts = when.kind === 'story' || when.kind === 'alert', news = (): FlowStep[] => starts ? [] : [makeStep('find-news', when.kind === 'daily' || when.kind === 'open' ? { hours: 24 } : {})];
  switch (result) {
    case 'alert': return when.kind === 'hand' ? makeFlow({ when: newWhen('story'), steps: [makeStep('tell-me')] }) : makeFlow({ when, steps: [...news(), makeStep('tell-me')] });
    case 'timeline': return makeFlow({ when, steps: [...news(), makeStep('timeline')] });
    case 'stocks': return makeFlow({ when, steps: [makeStep('check-stocks'), makeStep('save-file', { format: 'csv' })] });
    case 'map': return makeFlow({ when, steps: [...news(), makeStep('show-map')] });
    case 'memory': return makeFlow({ when, steps: [...news(), makeStep('save-memory')] });
    default: return makeFlow({ when, steps: [...news(), makeStep('report')] });
  }
}

export function Start({ first, flows, listState, slot, onOpen }: { first?: 'workflow' | 'automation'; flows: FlowListItem[]; listState: 'loading' | 'ready' | 'error'; slot: HTMLElement | null; onOpen(opened: Opened): void }) {
  const stories = useNewestStories(), symbols = watchlist(), [start, setStart] = useState<StartPick>(first === 'automation' ? 'daily' : 'hand'), make = useRef<HTMLElement>(null);
  // What waits for the person stands first in its group.
  const waitFirst = (list: FlowListItem[]) => [...list].sort((a, b) => Number(b.waiting.length > 0) - Number(a.waiting.length > 0));
  const groups = [{ title: 'Starts by itself', flows: waitFirst(flows.filter(flow => flow.when.kind !== 'hand')) }, { title: 'You start it', flows: waitFirst(flows.filter(flow => flow.when.kind === 'hand')) }], own = flows.length > 0;
  if (first === 'workflow') groups.reverse();
  const toNew = () => { make.current?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); make.current?.querySelector('input')?.focus({ preventScroll: true }); };
  return (
    <div className="flow-start"><div className="flow-start-in" data-own={own || undefined}>
      {own && slot && createPortal(<button type="button" className="ge-btn ge-btn-small" title="New workflow" onClick={toNew}><Plus aria-hidden="true" /><span>New workflow</span></button>, slot)}
      {groups.map(group => group.flows.length > 0 && <Yours key={group.title} title={group.title} flows={group.flows} onOpen={onOpen} />)}
      <section className="flow-new" aria-label="New workflow" ref={make}>
        <header><h1>What do you want to have at the end?</h1>
          <div className="flow-starts"><span aria-hidden="true">It starts</span><Toggles label="It starts" options={STARTS} chosen={[start]} onToggle={value => setStart(value)} /></div>
        </header>
        <ul className="flow-results" data-low={own || undefined}>{RESULTS.map(result => <Choice key={result.kind} title={result.title} text={result.text} onPick={() => onOpen({ flow: flowFor(result.kind, start === 'hand' ? { kind: 'hand' } : newWhen(start)), saved: false })}><ResultPicture kind={result.kind} stories={stories} symbols={symbols} /></Choice>)}</ul>
        <Say onMake={opened => onOpen(start !== 'hand' && opened.flow.when.kind === 'hand' ? { ...opened, flow: { ...opened.flow, when: newWhen(start) } } : opened)} />
      </section>
      {listState === 'error' && !own && <p className="flow-note">Your saved workflows did not load. They are still there. <button type="button" className="flow-quiet" onClick={() => void refreshFlows()}>Try again</button></p>}
    </div></div>
  );
}
function Choice({ title, text, onPick, children }: { title: string; text: string; onPick(): void; children: ReactNode }) {
  return <li><button type="button" className="ge-card" onClick={onPick}>{children}<span><strong>{title}</strong><small>{text}</small></span></button></li>;
}

/** One sentence becomes a draft on this computer. What the words mean shows while the person types. The words stay when
 * the person looks at another feature, and are gone when they became a workflow. */
let typed = '';
function Say({ onMake }: { onMake(opened: Opened): void }) {
  const [text, setText] = useState(typed), [draft, setDraft] = useState<FlowDraft | null>(null), [note, setNote] = useState(''), [busy, setBusy] = useState(false), [stocks, setStocks] = useState<Record<string, string>>({}), [settled, setSettled] = useState(typed), owner = useRef<AbortController | null>(null), field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (text.trim().length < 3) { setDraft(null); return; }
    let here = true;
    void draftFromSentence(text).then(found => { if (here) setDraft(found); });
    return () => { here = false; };
  }, [text]);
  // A question about half a word would only disturb: it comes when the person pauses, or presses Enter.
  useEffect(() => { typed = text; const timer = setTimeout(() => setSettled(text), 600); return () => clearTimeout(timer); }, [text]);
  useEffect(() => () => owner.current?.abort(), []);
  const ready = withStocks(draft, stocks), missing = ready ? stillMissing(ready.flow) : null, paused = settled === text, unknown = paused ? unusedWords(ready) : [], lost = Boolean(note || unknown.length || paused && missing), model = useModelChoice('ge.flows.model', lost);
  // The offer stands under the field, which is the last thing of the page: it comes into view by itself.
  const reader = useRef<HTMLDivElement>(null), offered = lost && Boolean(model.choice);
  useEffect(() => { if (offered) reader.current?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }, [offered]);
  const write = (next: string) => { setText(next); setSettled(next); setNote(''); field.current?.focus({ preventScroll: true }); };
  const done = (opened: Opened) => { typed = ''; setText(''); onMake(opened); };
  // Enter right after the last letter counts too: the words are read here again, whatever the button shows.
  const make = async () => {
    if (text.trim().length < 3) return;
    const read = await draftFromSentence(text), found = withStocks(read, stocks)!, left = unusedWords(found);
    // Words that nothing uses are shown first; "Make it anyway" is the second press.
    if (stillMissing(found.flow) || left.length && !unknown.length) { setDraft(read); setSettled(text); return; }
    done({ flow: found.flow, saved: false, unused: left.join(' ') });
  };
  const withModel = async () => {
    if (!model.choice) return;
    owner.current?.abort(); owner.current = new AbortController(); setBusy(true); setNote('');
    try { done({ saved: false, flow: await draftWithModel(text, { engine: model.choice.engine as 'codex' | 'opencode', model: model.choice.model, effort: model.choice.effort, name: model.control.model?.name }, owner.current.signal) }); }
    catch (error) { if (!owner.current.signal.aborted) setNote(error instanceof Error ? error.message : 'The model did not answer. Try other words.'); }
    finally { setBusy(false); }
  };
  const parts = ready?.flow.steps.length ? [...(ready.flow.when.kind === 'hand' ? [] : [describeWhen(ready.flow.when)]), ...ready.flow.steps.map((_, index) => sayStep(ready.flow.steps, index))] : [], subjects = asksSubject(missing) ? newsSubjects().slice(0, 4) : [];
  return (
    <div className="flow-say">
      <form className="ge-composer ge-composer-line" onSubmit={event => { event.preventDefault(); void make(); }}>
        <input ref={field} type="text" autoComplete="off" aria-label="Say what you want" value={text} maxLength={2000} placeholder="Or say it: every morning, a short report about Panama ports" onChange={event => { setText(event.target.value); setNote(''); }} onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); void make(); } }} />
        <button type="submit" className={`ge-btn ${ready && !missing ? 'ge-btn-primary' : ''}`} disabled={!ready || Boolean(missing) || busy}>{unknown.length && !missing ? 'Make it anyway' : 'Make it'}</button>
      </form>
      {parts.length > 0 && !missing && <ol className="flow-reads" aria-label="This is what it makes">{parts.map((part, index) => <li key={index}>{part}</li>)}</ol>}
      {paused && missing && <div className="flow-asks" role="status"><span>{missing}{subjects.length ? '' : asksSubject(missing) ? ' Add a topic, a place or a company.' : ' For example: every morning a short report about Panama’s ports.'}</span>{subjects.map(item => <button key={item.words} type="button" className="ge-btn ge-btn-small" onClick={() => write(withSubject(text, item.words))}>{item.words}</button>)}</div>}
      {unknown.length > 0 && <Unknown words={unknown} flow={ready!.flow} onReword={(word, next) => write(reword(text, word, next))} onStock={(word, symbol) => setStocks(old => ({ ...old, [word.toLowerCase()]: symbol }))} />}
      {note && <p className="flow-note" role="alert">{note}</p>}
      {lost && (busy || model.choice) && <div ref={reader} className="flow-reader">{busy
        ? <><span className="flow-mark flow-spin" aria-hidden="true" /><span role="status">{model.control.model?.name || 'The model'} reads your words.</span><button key="stop" type="button" className="ge-btn ge-btn-small" onClick={() => owner.current?.abort()}>Stop</button></>
        : <><button key="read" type="button" className="ge-btn ge-btn-small" onClick={() => void withModel()}>Let a model read it</button><Suspense fallback={null}><CatalogModelControl label="Model that reads the sentence" {...model.control} disabled={false} /></Suspense></>}</div>}
    </div>
  );
}
/** The companies that the person pointed out for words of the sentence go into the stock step. */
function withStocks(draft: FlowDraft | null, stocks: Record<string, string>): FlowDraft | null {
  const words = unusedWords(draft).filter(word => stocks[word.toLowerCase()]);
  if (!draft || !words.length) return draft;
  const add = (step: FlowStep): FlowStep => stepKind(step.kind).controls.symbols ? { ...step, settings: { ...step.settings, symbols: [...new Set([...String(step.settings.symbols || '').split(/[\s,]+/).filter(Boolean), ...words.map(word => stocks[word.toLowerCase()])])].join(', ') } } : step;
  return { ...draft, flow: { ...draft.flow, steps: draft.flow.steps.map(add) }, unused: unusedWords(draft).filter(word => !words.includes(word)).join(' ') };
}
/** Words that no rule knows, each with the nearest thing that a workflow can do, or with its company. */
function Unknown({ words, flow, onReword, onStock }: { words: string[]; flow: Flow; onReword(word: string, next: string): void; onStock(word: string, symbol: string): void }) {
  const [companies, setCompanies] = useState<Record<string, Company[]>>({}), asksStocks = flow.steps.some(step => stepKind(step.kind).controls.symbols), names = asksStocks ? words.filter(word => word.length > 3 && !nearestWords(word).length) : [];
  useEffect(() => {
    if (!names.length) return;
    const owner = new AbortController(), timer = setTimeout(() => { for (const word of names.slice(0, 3)) void findCompanies(word, owner.signal).then(found => { if (!owner.signal.aborted) setCompanies(old => ({ ...old, [word]: found.filter(item => item.name.toLowerCase().split(/\s+/).includes(word.toLowerCase())).slice(0, 2) })); }, () => undefined); }, 400);
    return () => { clearTimeout(timer); owner.abort(); };
  }, [names.join(' ')]);
  const offers = words.map(word => ({ word, near: nearestWords(word), companies: names.includes(word) ? companies[word] || [] : [] })), some = offers.filter(item => item.near.length || item.companies.length).slice(0, 2);
  return <div className="flow-asks" role="status">
    <span data-tone="warm">Not understood: {words.map(word => `“${word}”`).join(', ')}.</span>
    {some.length > 0 && <span>Did you mean</span>}
    {some.flatMap(({ word, near, companies }) => [...companies.map(item => <button key={item.symbol} type="button" className="ge-btn ge-btn-small" onClick={() => onStock(word, item.symbol)}>{item.name} ({item.symbol})</button>), ...near.map(next => <button key={word + next} type="button" className="ge-btn ge-btn-small" onClick={() => onReword(word, next)}>{next}</button>)])}
    <button type="button" className="flow-quiet" onClick={() => onReword(words[0], '')}>{words.length > 1 ? `Leave out “${words[0]}”` : 'Leave it out'}</button>
  </div>;
}
