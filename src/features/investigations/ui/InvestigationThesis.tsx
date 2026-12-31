import WaitButton from '../../../shared/ui/WaitButton';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, ChevronDown, Copy, Download, FileText, History, Minus, Plus, Search, Undo2, X } from 'lucide-react';
import type { InvestigationDetail, KeptInvestigationItem } from '../../../shared/investigationRecord';
import {
  CLAIM_GROUPS, CLAIM_KINDS, CLAIM_WORDS, EFFECT_WORDS, EFFECTS, SOURCING_WORDS, compareViews, computeCalc, itemAvailableAt, itemsKnownBy, pointsKnownBy, sinceLastVisit,
  seriesSourceText, thesisBrief, thesisMemoContext, thesisResearchContext, thesisTimeline, THESIS_LIMITS, type ClaimKind, type ThesisClaim, type ThesisExposure, type ThesisMeasure, type ThesisView,
} from '../../../shared/investigationThesis';
import { investigations } from '../runtime/investigationsClient';
import { useAppStore } from '../../../store/useAppStore';
import ThesisSeriesList from './ThesisSeriesImport';
import ThesisExposureSuggestions from './ThesisExposureSuggestions';
import './investigationThesis.css';

/** When the operator last opened each investigation, kept on this device: it decides what "since you were here" lists. */
const SEEN = 'gods-eye:investigation-seen:v1';
const seenMap = (): Record<string, string> => { try { const value = JSON.parse(localStorage.getItem(SEEN) || '{}'); return value && typeof value === 'object' ? value : {}; } catch { return {}; } };
function markSeen(id: string) { try { const map = seenMap(); map[id] = new Date().toISOString(); const entries = Object.entries(map).sort((a, b) => b[1].localeCompare(a[1])).slice(0, 300); localStorage.setItem(SEEN, JSON.stringify(Object.fromEntries(entries))); } catch { /* private or full storage */ } }

const at = (iso: string) => { const value = new Date(iso); return value.getUTCHours() === 23 && value.getUTCMinutes() === 59 ? value.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : value.toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }); };
const short = (iso: string) => { const value = new Date(iso); return value.getUTCHours() === 23 && value.getUTCMinutes() === 59 ? value.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : value.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }); };

/** The thesis of an investigation: its dated views, what each one knew, what changed and why. Choosing a view shows the
 * investigation as of that date; the collected items below follow it. Nothing here runs a model. */
export default function InvestigationThesis({ detail, stageId, onStage, onOpenItem }: { detail: InvestigationDetail; stageId: string; onStage(id: string): void; onOpenItem(kept: KeptInvestigationItem): void }) {
  const timeline = useMemo(() => thesisTimeline(detail.thesis), [detail.thesis]);
  const [composing, setComposing] = useState(false), [problem, setProblem] = useState('');
  const [previousVisit] = useState(() => seenMap()[detail.id]);
  useEffect(() => { markSeen(detail.id); }, [detail.id]);
  useEffect(() => { setComposing(false); setProblem(''); }, [detail.id]);
  // A view that is not in the list any more (withdrawn here or in another window) gives way to the latest one.
  const found = stageId ? timeline.findIndex(view => view.id === stageId) : -1, index = found < 0 ? timeline.length - 1 : found, lost = Boolean(stageId) && found < 0;
  const [notice, setNotice] = useState('');
  useEffect(() => { if (lost) onStage(''); }, [lost]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setNotice(''); }, [detail.id]);
  const view = timeline[index], before = index > 0 ? timeline[index - 1] : undefined;
  const since = useMemo(() => sinceLastVisit(detail.items, detail.thesis, previousVisit), [detail.items, detail.thesis, previousVisit]);
  if (detail.thesisUnreadable) return <section className="thesis" aria-label="Thesis"><p className="inv-problem" role="alert">The saved thesis could not be read. It is kept as it is, and nothing will overwrite it.</p></section>;
  if (composing) return <section className="thesis" aria-label="Thesis"><ThesisComposer detail={detail} latest={timeline.at(-1)} onDone={() => { setComposing(false); onStage(''); }}/></section>;
  if (!view) return <section className="thesis thesis-empty" aria-label="Thesis">
    <div><h3>Thesis</h3><p>Record what you believe now: the view, the facts behind it, what is still open and what would change it. Each view is dated, so you can return later and see what changed.</p></div>
    <button type="button" className="ge-btn ge-btn-small" onClick={() => setComposing(true)}><Plus size={14} aria-hidden="true"/>Record a view</button>
  </section>;
  const news = !since.first && (since.views.length > 0 || since.added.length > 0);
  return <section className="thesis" aria-label="Thesis">
    {news && <p className="thesis-since" role="status"><History size={14} aria-hidden="true"/><span>Since you were here on {short(previousVisit!)}: {[since.views.length && `${since.views.length} new view${since.views.length === 1 ? '' : 's'}`, since.added.length && `${since.added.length} source${since.added.length === 1 ? '' : 's'} added`, since.unavailable.length && `${since.unavailable.length} no longer available`].filter(Boolean).join(' · ')}</span></p>}
    <header className="thesis-head">
      <h3>Thesis</h3>
      <nav className="thesis-stops" aria-label="Views by date">{timeline.map((item, number) => <button key={item.id} type="button" aria-pressed={item.id === view.id} onClick={() => onStage(number === timeline.length - 1 ? '' : item.id)}><small>{number + 1}</small>{short(item.asOf)}</button>)}</nav>
      <div className="thesis-actions">
        <BriefMenu detail={detail} view={view}/>
        <button type="button" className="ge-btn ge-btn-small" onClick={() => setComposing(true)}><Plus size={14} aria-hidden="true"/>Record a view</button>
      </div>
    </header>
    {problem && <p className="inv-problem" role="alert">{problem}</p>}
    {notice && <p className="thesis-notice" role="status">{notice}</p>}
    <ThesisStage detail={detail} view={view} before={before} timeline={timeline} latest={index === timeline.length - 1} unreflected={since.unreflected} onOpenItem={onOpenItem} onProblem={setProblem} onNotice={setNotice}/>
  </section>;
}

function ThesisStage({ detail, view, before, timeline, latest, unreflected, onOpenItem, onProblem, onNotice }: { onNotice(text: string): void;  detail: InvestigationDetail; view: ThesisView; before?: ThesisView; timeline: ThesisView[]; latest: boolean; unreflected: KeptInvestigationItem[]; onOpenItem(kept: KeptInvestigationItem): void; onProblem(text: string): void }) {
  const measures = detail.thesis?.measures || [];
  const { known, later } = useMemo(() => itemsKnownBy(detail.items, view.asOf), [detail.items, view.asOf]);
  const numbers = useMemo(() => new Map(known.map((kept, index) => [kept.key, index + 1])), [known]), byKey = useMemo(() => new Map(detail.items.map(kept => [kept.key, kept])), [detail.items]);
  const change = useMemo(() => before ? compareViews(before, view, detail.items) : undefined, [before, view, detail.items]);
  // Every series of the thesis is drawn as known by this view's date, the ones its calculations use first. A series imported
  // for a view whose claims are facts was saved but shown nowhere (tester run, 7 Dec 2026).
  const used = [...measures].sort((a, b) => Number(view.claims.some(claim => claim.calc?.measure === b.id)) - Number(view.claims.some(claim => claim.calc?.measure === a.id)));
  const cited = known.filter(kept => view.claims.some(claim => claim.sources.includes(kept.key)));
  const [armed, setArmed] = useState(false);
  const withdraw = async () => { try { onProblem(''); onNotice(''); await investigations.withdrawView(detail.id, view.id); onNotice(`The view of ${at(view.asOf)} is withdrawn. It stays in the history, marked.${timeline.length > 1 ? ' The latest view is shown.' : ''}`); } catch (reason) { onProblem(reason instanceof Error ? reason.message : 'The view was not withdrawn.'); } };
  return <article className="thesis-stage" aria-label={`View as of ${at(view.asOf)}`}>
    <p className="thesis-asof"><strong>As of {at(view.asOf)}</strong><span>{view.author === 'sample' ? 'Sample view, written from the sources public at that time' : 'Recorded ' + at(view.recordedAt)}</span><span>{known.length} source{known.length === 1 ? '' : 's'} known{later.length ? ` · ${later.length} later hidden` : ''}</span></p>
    <p className="thesis-view">{view.view}</p>
    {change && <ThesisChanges change={change} since={before!} onOpenItem={onOpenItem}/>}
    {latest && unreflected.length > 0 && <div className="thesis-unreflected" role="note"><strong>After this view</strong><ul>{unreflected.map(kept => <li key={kept.key}><button type="button" onClick={() => onOpenItem(kept)}>{kept.item.title}</button><small>{short(new Date(itemAvailableAt(kept)).toISOString())}</small></li>)}</ul><small>Not yet reflected in a view. Read {unreflected.length === 1 ? 'it' : 'them'}, then record a new view.</small></div>}
    <div className="thesis-claims">{CLAIM_KINDS.map(kind => { const claims = view.claims.filter(claim => claim.kind === kind); return claims.length ? <section key={kind} aria-label={CLAIM_GROUPS[kind]} data-kind={kind}><h4>{CLAIM_GROUPS[kind]}</h4><ul>{claims.map(claim => <ClaimRow key={claim.id} claim={claim} measures={measures} asOf={view.asOf} numbers={numbers} byKey={byKey} onOpenItem={onOpenItem}/>)}</ul></section> : null; })}</div>
    {used.map(measure => <ThesisSeries key={measure.id} measure={measure} asOf={view.asOf} timeline={timeline}/>)}
    {/* The claims cite sources by number; this list says what each number is, without a hover (tester run, 7 Dec 2026). */}
    {cited.length > 0 && <section className="thesis-cited" aria-label="Sources cited"><h4>Sources cited</h4><ol>{cited.map(kept => <li key={kept.key}><small>{numbers.get(kept.key)}</small><button type="button" onClick={() => onOpenItem(kept)}>{kept.item.title}</button></li>)}</ol></section>}
    {view.exposures.length > 0 && <section className="thesis-exposure" aria-label="Exposure"><h4>Who is exposed</h4><table><thead><tr><th scope="col">Subject</th><th scope="col">Effect</th><th scope="col">Materiality</th><th scope="col">Why</th></tr></thead><tbody>{view.exposures.map(item => <tr key={item.subject}><th scope="row">{item.subject}</th><td data-effect={item.effect}>{EFFECT_WORDS[item.effect]}</td><td>{item.materiality ? item.materiality[0].toUpperCase() + item.materiality.slice(1) : 'Not stated'}</td><td>{item.reason}</td></tr>)}</tbody></table></section>}
    {(view.changeMind.length > 0 || view.next.length > 0) && <div className="thesis-watch">
      {view.changeMind.length > 0 && <section aria-label="What would change this view"><h4>What would change this view</h4><ul>{view.changeMind.map(text => <li key={text}>{text}</li>)}</ul></section>}
      {view.next.length > 0 && <section aria-label="Next steps"><h4>Next steps</h4><ul>{view.next.map(text => <li key={text}>{text}</li>)}</ul></section>}
    </div>}
    <footer className="thesis-stage-foot"><WaitButton className="thesis-quiet" data-armed={armed} onBlur={() => setArmed(false)} waiting="Withdrawing…" onPress={() => armed ? withdraw() : setArmed(true)} icon={<Undo2 size={13} aria-hidden="true"/>}>{armed ? 'Withdraw this view (kept in the history, marked)' : 'Withdraw this view'}</WaitButton></footer>
  </article>;
}

function ClaimRow({ claim, measures, asOf, numbers, byKey, onOpenItem }: { claim: ThesisClaim; measures: ThesisMeasure[]; asOf: string; numbers: Map<string, number>; byKey: Map<string, KeptInvestigationItem>; onOpenItem(kept: KeptInvestigationItem): void }) {
  const calc = claim.calc ? computeCalc(claim.calc, measures, asOf) : undefined;
  return <li className="thesis-claim">
    <span>{claim.text}</span>
    {calc && <span className="thesis-calc" data-ok={calc.ok}>{calc.text}</span>}
    {(claim.sources.length > 0 || claim.sourcing === 'reported') && <span className="thesis-cites">
      {claim.sources.map(key => { const kept = byKey.get(key), number = numbers.get(key); return kept && number ? <button key={key} type="button" aria-label={`Source ${number}: ${kept.item.title}`} title={kept.item.title} onClick={() => onOpenItem(kept)}>{number}</button> : null; })}
      {claim.sourcing === 'reported' && <small>{SOURCING_WORDS.reported}</small>}
    </span>}
  </li>;
}

function ThesisChanges({ change, since, onOpenItem }: { change: ReturnType<typeof compareViews>; since: ThesisView; onOpenItem(kept: KeptInvestigationItem): void }) {
  const empty = !change.added.length && !change.revised.length && !change.dropped.length && !change.exposures.length && !change.evidence.length;
  return <section className="thesis-changes" aria-label={`What changed since ${short(since.asOf)}`}>
    <h4>What changed since {short(since.asOf)}</h4>
    {change.because && <p>{change.because}</p>}
    {empty ? <p className="thesis-muted">No claim, exposure or source changed.</p> : <ul>
      {change.evidence.length > 0 && <li data-change="evidence"><small>New sources</small><span>{change.evidence.map((kept, index) => <button key={kept.key} type="button" onClick={() => onOpenItem(kept)}>{kept.item.title}{index < change.evidence.length - 1 ? ';' : ''}</button>)}</span></li>}
      {change.added.map(claim => <li key={'a' + claim.id} data-change="added"><small><Plus size={11} aria-hidden="true"/>New {claim.kind === 'question' ? 'question' : CLAIM_WORDS[claim.kind].toLocaleLowerCase()}</small><span>{claim.text}</span></li>)}
      {change.revised.map(({ before, after }) => <li key={'r' + after.id} data-change="revised"><small><ArrowRight size={11} aria-hidden="true"/>Revised</small><span><s>{before.text}</s> {after.text}{before.sourcing === 'reported' && after.sourcing === 'original' ? <em> Now from the original source.</em> : null}</span></li>)}
      {change.dropped.map(claim => <li key={'d' + claim.id} data-change="dropped"><small><Minus size={11} aria-hidden="true"/>Dropped</small><span>{claim.text}</span></li>)}
      {change.exposures.map(item => <li key={'e' + item.subject} data-change="exposure"><small>Exposure</small><span>{item.subject}: {exposureWords(item.before)} → {exposureWords(item.after)}</span></li>)}
    </ul>}
  </section>;
}
const exposureWords = (item?: ThesisExposure) => item ? `${EFFECT_WORDS[item.effect]}${item.materiality ? ', ' + item.materiality : ''}` : 'none';

/** The series as known by the view's date, with the views' dates marked. Later values are not drawn. */
function ThesisSeries({ measure, asOf, timeline }: { measure: ThesisMeasure; asOf: string; timeline: ThesisView[] }) {
  const known = pointsKnownBy(measure, asOf), hidden = measure.points.length - known.length;
  const [hover, setHover] = useState<number | null>(null), box = useRef<SVGSVGElement>(null);
  if (known.length < 2) return null;
  const W = 640, H = 140, L = 44, R = 12, T = 12, B = 24, times = known.map(([date]) => Date.parse(date + 'T00:00:00Z')), values = known.map(([, value]) => value);
  const t0 = times[0], t1 = times[times.length - 1], low = Math.min(...values), high = Math.max(...values), pad = (high - low) * 0.12 || 1;
  const x = (time: number) => L + (time - t0) / (t1 - t0 || 1) * (W - L - R), y = (value: number) => T + (high + pad - value) / (high - low + 2 * pad) * (H - T - B);
  const path = known.map(([, value], index) => `${index ? 'L' : 'M'}${x(times[index]).toFixed(1)},${y(value).toFixed(1)}`).join('');
  const marks = timeline.map((view, index) => ({ index, time: Date.parse(view.asOf) })).filter(mark => mark.time >= t0 && mark.time <= Date.parse(asOf));
  const unit = measure.unit, fmt = (value: number) => unit.startsWith('$') ? '$' + value.toFixed(2) : value.toLocaleString();
  const pick = (event: React.PointerEvent<SVGSVGElement>) => { const rect = box.current!.getBoundingClientRect(), px = (event.clientX - rect.left) / rect.width * W; let best = 0; for (let index = 1; index < times.length; index++) if (Math.abs(x(times[index]) - px) < Math.abs(x(times[best]) - px)) best = index; setHover(best); };
  const day = (date: string) => new Date(date + 'T12:00:00Z').toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  return <figure className="thesis-series">
    <div className="thesis-series-plot">
      <svg ref={box} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${measure.label} in ${unit}, ${known.length} values from ${day(known[0][0])} to ${day(known.at(-1)![0])}`} onPointerMove={pick} onPointerLeave={() => setHover(null)}>
        <line x1={L} x2={W - R} y1={H - B} y2={H - B} className="thesis-axis"/>
        <text x={L - 6} y={y(high) + 4} textAnchor="end">{fmt(high)}</text><text x={L - 6} y={y(low) + 4} textAnchor="end">{fmt(low)}</text>
        <text x={L} y={H - 6}>{day(known[0][0])}</text><text x={W - R} y={H - 6} textAnchor="end">{day(known.at(-1)![0])}</text>
        {marks.map(mark => <g key={mark.index} className="thesis-mark"><line x1={x(mark.time)} x2={x(mark.time)} y1={T} y2={H - B}/><text x={x(mark.time) + 4} y={T + 9}>{mark.index + 1}</text></g>)}
        <path d={path} className="thesis-line"/>
        {hover !== null && <g className="thesis-hover"><line x1={x(times[hover])} x2={x(times[hover])} y1={T} y2={H - B}/><circle cx={x(times[hover])} cy={y(values[hover])} r={4}/></g>}
      </svg>
      {hover !== null && <span className="thesis-tip" style={{ left: `${x(times[hover]) / W * 100}%`, top: `${y(values[hover]) / H * 100}%` }}>{day(known[hover][0])} · {fmt(values[hover])}{unit.startsWith('$') ? unit.slice(1) : ' ' + unit}</span>}
    </div>
    <figcaption>{measure.label} ({unit}), {measure.source.url ? <a href={measure.source.url} target="_blank" rel="noreferrer">{measure.source.publisher}</a> : seriesSourceText(measure)}. Values known by this view{hidden ? `; ${hidden} later value${hidden === 1 ? ' is' : 's are'} hidden` : ''}. A day's value counts from the next day. Numbered lines mark the views.</figcaption>
  </figure>;
}

function BriefMenu({ detail, view }: { detail: InvestigationDetail; view: ThesisView }) {
  const root = useRef<HTMLDetailsElement>(null), [done, setDone] = useState('');
  useEffect(() => { const close = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) root.current?.removeAttribute('open'); }; const doc = root.current?.ownerDocument ?? document; doc.addEventListener('pointerdown', close); return () => doc.removeEventListener('pointerdown', close); }, []);
  const text = () => thesisBrief({ name: detail.name, brief: detail.brief, items: detail.items, thesis: detail.thesis!, viewId: view.id });
  const copy = async () => { root.current?.removeAttribute('open'); try { await navigator.clipboard.writeText(text()); setDone('Brief copied'); } catch { setDone('The brief could not be copied'); } };
  const save = () => { root.current?.removeAttribute('open'); const owner = root.current?.ownerDocument ?? document, url = URL.createObjectURL(new Blob([text()], { type: 'text/markdown' })), link = owner.createElement('a'); link.href = url; link.download = `${detail.name.replace(/[^\w\- ]+/g, '').trim() || 'brief'} ${view.asOf.slice(0, 10)}.md`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); setDone('Brief downloaded'); };
  // Report Studio opens with this view and the Decision memo format; nothing runs until the operator generates.
  const memo = () => { root.current?.removeAttribute('open'); useAppStore.getState().openWindow('report-studio', 'Report Studio', thesisMemoContext({ name: detail.name, brief: detail.brief, items: detail.items, thesis: detail.thesis!, viewId: view.id }), { width: 1240, height: 780 }); };
  // Intel Search opens with this view as context and its date as the research date; nothing runs until the operator sends.
  const research = () => { root.current?.removeAttribute('open'); useAppStore.getState().openWindow('intel-search', 'Intel Search', { createdAt: Date.now(), ...thesisResearchContext({ name: detail.name, brief: detail.brief, items: detail.items, thesis: detail.thesis!, viewId: view.id }) }); };
  useEffect(() => { if (!done) return; const timer = setTimeout(() => setDone(''), 2400); return () => clearTimeout(timer); }, [done]);
  return <details ref={root} className="thesis-brief-menu" onKeyDown={event => { if (event.key === 'Escape' && root.current?.open) { event.preventDefault(); event.stopPropagation(); root.current.removeAttribute('open'); } }}>
    <summary className="ge-btn ge-btn-small"><FileText size={14} aria-hidden="true"/>{done || 'Brief'}<ChevronDown size={12} aria-hidden="true"/></summary>
    <div className="thesis-brief-options">
      <button type="button" onClick={() => void copy()}><Copy size={14} aria-hidden="true"/><span>Copy as Markdown<small>This view, what changed, claims with numbered sources</small></span></button>
      <button type="button" onClick={save}><Download size={14} aria-hidden="true"/><span>Download Markdown</span></button>
      <button type="button" onClick={memo}><ArrowRight size={14} aria-hidden="true"/><span>Open as a decision memo<small>In Report Studio, with these sources; nothing runs until you generate</small></span></button>
      <button type="button" onClick={research}><Search size={14} aria-hidden="true"/><span>Research as of this view<small>In Intel Search; its searches stop at this view’s date. Nothing runs until you send</small></span></button>
    </div>
  </details>;
}

type DraftClaim = { id: string; kind: ClaimKind; text: string; sources: string[]; sourcing?: 'original' | 'reported'; calc?: ThesisClaim['calc'] };
const localInput = (date: Date) => new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
const newId = () => 'c' + Math.random().toString(36).slice(2, 9);

/** Writes the next view, starting from the latest one: keep what still holds, revise what changed, say why. */
function ThesisComposer({ detail, latest, onDone }: { detail: InvestigationDetail; latest?: ThesisView; onDone(): void }) {
  const measures = detail.thesis?.measures || [];
  const [asOf, setAsOf] = useState(() => localInput(new Date())), [view, setView] = useState(latest?.view || ''), [because, setBecause] = useState('');
  const [claims, setClaims] = useState<DraftClaim[]>(() => (latest?.claims || []).map(claim => ({ ...claim, sources: [...claim.sources] })));
  const [exposures, setExposures] = useState<ThesisExposure[]>(() => latest?.exposures.map(item => ({ ...item })) || []);
  const [changeMind, setChangeMind] = useState((latest?.changeMind || []).join('\n')), [next, setNext] = useState((latest?.next || []).join('\n'));
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState(''), [picking, setPicking] = useState('');
  // The field holds whole minutes: a view as of 10:56 knows what was collected during 10:56, up to now. Without this, an
  // item collected earlier in the current minute counted as later than the view.
  const picked = Date.parse(asOf), asOfIso = Number.isFinite(picked) ? new Date(Math.min(picked + 59_999, Date.now())).toISOString() : '';
  const known = asOfIso ? itemsKnownBy(detail.items, asOfIso).known : detail.items;
  const patch = (id: string, change: Partial<DraftClaim>) => setClaims(list => list.map(claim => claim.id === id ? { ...claim, ...change } : claim));
  const save = async () => {
    if (!view.trim() || !asOfIso || busy) return;
    setBusy(true); setProblem('');
    try {
      await investigations.addView(detail.id, {
        asOf: asOfIso, view: view.trim(), ...(because.trim() ? { because: because.trim() } : {}),
        claims: claims.filter(claim => claim.text.trim()).map(({ calc, sourcing, ...claim }) => ({ ...claim, text: claim.text.trim(), ...(claim.kind === 'calculation' && calc ? { calc } : {}), ...(claim.kind === 'fact' && sourcing ? { sourcing } : {}) })),
        exposures: exposures.filter(item => item.subject.trim() && item.reason.trim()).map(item => ({ ...item, subject: item.subject.trim(), reason: item.reason.trim() })),
        changeMind: changeMind.split('\n').map(text => text.trim()).filter(Boolean), next: next.split('\n').map(text => text.trim()).filter(Boolean),
      });
      onDone();
    } catch (reason) { setProblem(reason instanceof Error ? reason.message : 'The view was not saved.'); }
    finally { setBusy(false); }
  };
  return <form className="thesis-compose" aria-label="Record a view" onSubmit={event => { event.preventDefault(); void save(); }}>
    <header><h3>{latest ? 'Record the next view' : 'Record a view'}</h3><button type="button" className="inv-icon" aria-label="Close without saving" onClick={onDone}><X size={16}/></button></header>
    <label className="thesis-field"><span>As of</span><input type="datetime-local" value={asOf} max={localInput(new Date())} onChange={event => setAsOf(event.target.value)}/><small>Only sources public by this time can be cited. {known.length} of {detail.items.length} collected items qualify.</small></label>
    <label className="thesis-field"><span>View</span><textarea rows={4} maxLength={3000} value={view} placeholder="What you believe now, in a few sentences." onChange={event => setView(event.target.value)}/></label>
    {latest && <label className="thesis-field"><span>Why it changed</span><input maxLength={1500} value={because} placeholder="The new evidence or reasoning, in one sentence." onChange={event => setBecause(event.target.value)}/></label>}
    <ThesisSeriesList detail={detail}/>
    <fieldset className="thesis-field"><legend>Claims</legend>
      {claims.map(claim => <div key={claim.id} className="thesis-draft-claim">
        <select aria-label="Kind of claim" value={claim.kind} onChange={event => patch(claim.id, { kind: event.target.value as ClaimKind, ...(event.target.value === 'calculation' && !claim.calc && measures[0] ? { calc: { measure: measures[0].id, op: 'change' } } : {}) })}>{CLAIM_KINDS.map(kind => <option key={kind} value={kind} disabled={kind === 'calculation' && !measures.length}>{CLAIM_WORDS[kind]}</option>)}</select>
        <textarea aria-label="Claim" rows={1} maxLength={1200} value={claim.text} onChange={event => patch(claim.id, { text: event.target.value })}/>
        <button type="button" className="thesis-quiet" aria-expanded={picking === claim.id} onClick={() => setPicking(picking === claim.id ? '' : claim.id)}>{claim.sources.length ? `${claim.sources.length} source${claim.sources.length === 1 ? '' : 's'}` : 'Sources'}</button>
        <button type="button" className="inv-icon" aria-label="Remove claim" onClick={() => setClaims(list => list.filter(item => item.id !== claim.id))}><X size={14}/></button>
        {claim.kind === 'calculation' && claim.calc && <div className="thesis-draft-calc">
          <select aria-label="Data series" value={claim.calc.measure} onChange={event => patch(claim.id, { calc: { ...claim.calc!, measure: event.target.value } })}>{measures.map(measure => <option key={measure.id} value={measure.id}>{measure.label}</option>)}</select>
          <select aria-label="Calculation" value={claim.calc.op} onChange={event => patch(claim.id, { calc: { ...claim.calc!, op: event.target.value as 'change' } })}><option value="change">Change</option><option value="last">Last value</option><option value="low">Lowest</option><option value="high">Highest</option></select>
          <input type="date" aria-label="From" value={claim.calc.from || ''} onChange={event => patch(claim.id, { calc: { ...claim.calc!, ...(event.target.value ? { from: event.target.value } : { from: undefined }) } })}/>
          {asOfIso && <small>{computeCalc(claim.calc, measures, asOfIso).text}</small>}
        </div>}
        {claim.kind === 'fact' && <label className="thesis-draft-sourcing"><input type="checkbox" checked={claim.sourcing === 'reported'} onChange={event => patch(claim.id, { sourcing: event.target.checked ? 'reported' : 'original' })}/>Reported by another source; the original is not collected</label>}
        {picking === claim.id && <ul className="thesis-draft-sources" aria-label="Sources for this claim">{known.map((kept, index) => <li key={kept.key}><label><input type="checkbox" checked={claim.sources.includes(kept.key)} onChange={event => patch(claim.id, { sources: event.target.checked ? [...claim.sources, kept.key].slice(0, 8) : claim.sources.filter(key => key !== kept.key) })}/><small>{index + 1}</small>{kept.item.title}</label></li>)}{!known.length && <li className="thesis-muted">No collected source was public by this time.</li>}</ul>}
      </div>)}
      <button type="button" className="thesis-add" onClick={() => setClaims(list => [...list, { id: newId(), kind: 'fact', text: '', sources: [] }])}><Plus size={13} aria-hidden="true"/>Add a claim</button>
    </fieldset>
    <fieldset className="thesis-field"><legend>Who is exposed</legend>
      {exposures.map((item, index) => <div key={index} className="thesis-draft-exposure">
        <textarea aria-label="Subject" rows={1} placeholder="Subject" maxLength={160} value={item.subject} onChange={event => setExposures(list => list.map((entry, at) => at === index ? { ...entry, subject: event.target.value } : entry))}/>
        <select aria-label="Effect" value={item.effect} onChange={event => setExposures(list => list.map((entry, at) => at === index ? { ...entry, effect: event.target.value as ThesisExposure['effect'] } : entry))}>{EFFECTS.map(effect => <option key={effect} value={effect}>{EFFECT_WORDS[effect]}</option>)}</select>
        <select aria-label="Materiality" value={item.materiality || ''} onChange={event => setExposures(list => list.map((entry, at) => at === index ? { ...entry, materiality: (event.target.value || undefined) as ThesisExposure['materiality'] } : entry))}><option value="">Materiality</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option></select>
        <textarea aria-label="Why" rows={1} placeholder="Why" maxLength={600} value={item.reason} onChange={event => setExposures(list => list.map((entry, at) => at === index ? { ...entry, reason: event.target.value } : entry))}/>
        <button type="button" className="inv-icon" aria-label="Remove exposure" onClick={() => setExposures(list => list.filter((_, at) => at !== index))}><X size={14}/></button>
      </div>)}
      <button type="button" className="thesis-add" onClick={() => setExposures(list => [...list, { subject: '', effect: 'unclear', reason: '' }])}><Plus size={13} aria-hidden="true"/>Add an exposure</button>
      <ThesisExposureSuggestions items={known} exposures={exposures} onAdd={exposure => setExposures(list => list.length >= THESIS_LIMITS.exposures ? list : [...list, exposure])}/>
    </fieldset>
    <div className="thesis-watch">
      <label className="thesis-field"><span>What would change this view</span><textarea rows={3} value={changeMind} placeholder="One per line" onChange={event => setChangeMind(event.target.value)}/></label>
      <label className="thesis-field"><span>Next steps</span><textarea rows={3} value={next} placeholder="One per line" onChange={event => setNext(event.target.value)}/></label>
    </div>
    {problem && <p className="inv-problem" role="alert">{problem}</p>}
    <footer><button type="submit" className="ge-btn ge-btn-small ge-btn-primary" disabled={busy || !view.trim() || !asOfIso}>{busy ? 'Saving…' : 'Save view'}</button><small>A view is kept as written. To correct it, record a new view or withdraw it.</small></footer>
  </form>;
}
