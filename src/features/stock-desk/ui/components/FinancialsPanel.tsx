import { noJson } from '../../../../shared/noJson';
import { Suspense, useEffect, useMemo, useState } from 'react';
import {lazy} from '../../../../platform/lazyView';
import type {FilingPin} from '../../../../shared/deskDocument';
const DeskReview=lazy(()=>import('../../../unified-memory/ui/graph-consumer/DeskReferenceReview'));
import { ArrowUpRight, Download, Landmark } from 'lucide-react';
import { financialsCsv, financialsFileName } from '../lib/financialsExport';
import { downloadCsv } from '../lib/downloadCsv';
import { splitKind, splitRatio } from '../../shared/splits';

/** How to compare a value filed before a split with later ones: forward splits raise share counts and lower per-share
 * values; reverse splits do the opposite. Values are never rescaled here; the mark says what to do. */
const splitSize = (factor: number) => Math.round(factor >= 1 ? factor : 1 / factor);
const scalesUp = (factor: number, unit: string) => (unit === 'shares') === (factor >= 1);
const splitMark = (factor: number, unit: string) => `${scalesUp(factor, unit) ? '×' : '÷'}${splitSize(factor)}`;
const splitAdvice = (factor: number, unit: string) =>
  `Filed before a ${splitRatio(factor)} ${splitKind(factor)} and not restated for it: ${scalesUp(factor, unit) ? 'multiply' : 'divide'} by ${splitSize(factor)} to compare with later periods`;
import { financialsProvenance } from '../lib/provenance';
import { ProvenanceChip } from './ProvenanceChip';
import { useAppStore } from '../../../../store/useAppStore';
import './financialsPanel.css';
import DateField from '../../../../components/ui/DateField';

type Cell = { value: number; accession: string; form: string; filed: string; revised?: { first: number; firstFiled: string }; derived?: string; beforeSplit?: number } | null;
type Line = { id: string; label: string; statement: 'income' | 'balance' | 'cash'; unit: 'USD' | 'USD/shares' | 'shares'; cells: Cell[]; derived?: string };
type Period = { key: string; start?: string; end: string; label: string; basis: 'quarter' | 'year' | 'q4-derived' };
type Financials = { symbol: string; cik: string; entityName: string; view: 'annual' | 'quarterly'; asOf: string; retrievedAt: string; source: string; periods: Period[]; lines: Line[];
  memory?: { sourceId: string; objectId: string | null; newestAccession: string; deskPin?: FilingPin } };
function FiledReference({value,lines,pin}:{value:Financials;lines:Line[];pin:FilingPin}){
  const [id,choose]=useState(''),[open,review]=useState(false);
  const choices=lines.flatMap(line=>line.cells.flatMap((cell,index)=>{
    const period=value.periods[index];
    if(!cell||!period||cell.derived||line.derived||period.basis==='q4-derived'||
      (line.statement==='cash'&&value.view==='quarterly')||(line.statement!=='balance'&&!period.start))return [];
    return [{id:JSON.stringify([line.id,period.end]),cell,line,period}];
  }));
  if(!choices.length)return null;
  const chosen=choices.find(item=>item.id===id);
  return <div className="stock-financials-actions" style={{display:'flex',flexWrap:'wrap',gap:8}}>
    <select aria-label="Direct SEC filing value" className="ge-field" value={id} style={{minWidth:0,maxWidth:'100%'}} onChange={event=>choose(event.target.value)}>
      <option value="">Choose a filed value for a document</option>
      {choices.map(({id,line,period,cell})=><option key={id} value={id}>{line.label} · {period.end} · {cell.value} {line.unit}</option>)}
    </select>
    <button className="ge-btn ge-btn-small" type="button" disabled={!chosen} onClick={()=>review(true)}>Review reference</button>
    {chosen&&open&&<Suspense fallback={<span role="status">Opening review…</span>}>
      <DeskReview selection={{profile:'sec-filed-facts-v1',pin,view:value.view,metric:chosen.line.id,end:chosen.period.end}}
        expected={{value:chosen.cell.value,unit:chosen.line.unit,accession:chosen.cell.accession,filed:chosen.cell.filed}}
        close={()=>review(false)}/>
    </Suspense>}
  </div>;
}
type State = { state: 'loading' } | { state: 'ready'; value: Financials } | { state: 'absent'; reason: string };

const STATEMENTS = [{ id: 'income', label: 'Income' }, { id: 'balance', label: 'Balance sheet' }, { id: 'cash', label: 'Cash flow' }] as const;
const HEADLINE: Record<Line['statement'], string> = { income: 'revenue', balance: 'assets', cash: 'freeCashFlow' };
/** The operator's calendar date (not UTC): the date field and its limit follow the local day. */
const today = () => { const now = new Date(); return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10); };
const filingUrl = (cik: string, accession: string) => `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accession.replace(/-/g, '')}/`;
/** "$96.2B", "−$1.4B", "$2.46", "24.29B" (shares). */
export function formatFinancial(value: number, unit: Line['unit']) {
  const sign = value < 0 ? '−' : '', abs = Math.abs(value);
  if (unit === 'USD/shares') return `${sign}$${abs.toFixed(2)}`;
  const scaled = abs >= 1e12 ? `${(abs / 1e12).toFixed(2)}T` : abs >= 1e9 ? `${(abs / 1e9).toFixed(abs >= 1e11 ? 0 : 1)}B` : abs >= 1e6 ? `${(abs / 1e6).toFixed(abs >= 1e8 ? 0 : 1)}M` : abs.toLocaleString('en-US');
  return unit === 'shares' ? `${sign}${scaled}` : `${sign}$${scaled}`;
}
const dateLabel = (iso: string) => new Date(iso + 'T12:00:00Z').toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/** The current view (all three statements) as CSV, downloaded by the operator's click. */
function exportCsv(value: Financials) {
  downloadCsv(financialsFileName(value), financialsCsv(value));
}

/** Financial statements as filed with the SEC (XBRL company facts). Every value links to its filing; an as-of date shows
 * what was known then. Revised, pre-split and calculated values say so. The current view is saved to Memory on the issuer. */
export function FinancialsPanel({ symbol }: { symbol: string }) {
  const [statement, setStatement] = useState<Line['statement']>('income'), [view, setView] = useState<'annual' | 'quarterly'>('annual'), [asOf, setAsOf] = useState('');
  const [data, setData] = useState<State>({ state: 'loading' }), [draft, setDraft] = useState('');
  const openWindow = useAppStore((state) => state.openWindow);
  useEffect(() => { setAsOf(''); setDraft(''); }, [symbol]);
  // Typing a date passes through partial values (year 0002, 0020, 0202…): only a complete date between 2009 and today,
  // held for a moment, becomes the as-of date.
  useEffect(() => {
    if (!draft) return;
    const timer = window.setTimeout(() => { if (/^\d{4}-\d{2}-\d{2}$/.test(draft) && draft >= '2009-01-01' && draft <= today()) setAsOf(draft === today() ? '' : draft); }, 600);
    return () => window.clearTimeout(timer);
  }, [draft]);
  useEffect(() => {
    const owner = new AbortController();
    // A new symbol, view or date retires the shown table at once: earlier rows are never shown under the new choice.
    setData({ state: 'loading' });
    fetch('/api/market/issuer/financials', { method: 'POST', credentials: 'same-origin', signal: owner.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ symbol, view, ...(asOf ? { asOf } : {}) }) })
      .then(async (response) => { const body = await response.json().catch(noJson); if (!response.ok) throw Error(body?.error || `Financials unavailable (${response.status}).`);
        // A reply without its statement lines or periods is shown as unavailable; reading it crashed Global Feed (26 Nov 2026).
        if (!Array.isArray(body?.lines) || !Array.isArray(body?.periods)) throw Error('Financials unavailable: the reply was incomplete.');
        return body as Financials; })
      .then((value) => { if (!owner.signal.aborted) { setData({ state: 'ready', value }); if (value.memory) window.dispatchEvent(new Event('world-memory:invalidated')); } })
      .catch((error) => { if (!owner.signal.aborted) setData({ state: 'absent', reason: error instanceof Error ? error.message : 'Financials unavailable.' }); });
    return () => owner.abort();
  }, [symbol, view, asOf]);
  const value = data.state === 'ready' ? data.value : null;
  const lines = useMemo(() => value?.lines.filter((line) => line.statement === statement) || [], [value, statement]);
  const headline = lines.find((line) => line.id === HEADLINE[statement]);
  const max = Math.max(1, ...(headline?.cells || []).map((cell) => Math.abs(cell?.value || 0)));
  const ytd = statement === 'cash' && view === 'quarterly';
  return (
    <section className="stock-financials" aria-label={`${symbol} financial statements as filed`}>
      <header>
        <div><Landmark size={14} aria-hidden="true" /><h3>Financial statements</h3><small>as filed with the SEC</small></div>
        <nav aria-label="Statement">{STATEMENTS.map((item) => <button key={item.id} type="button" aria-pressed={statement === item.id} onClick={() => setStatement(item.id)}>{item.label}</button>)}</nav>
        <nav aria-label="Period">{(['annual', 'quarterly'] as const).map((item) => <button key={item} type="button" aria-pressed={view === item} onClick={() => setView(item)}>{item === 'annual' ? 'Annual' : 'Quarterly'}</button>)}</nav>
      </header>
      <div className="stock-financials-asof">
        <label><span>Known on</span><DateField aria-label="Known on" value={draft || asOf || today()} max={today()} min="2009-01-01" onValueChange={setDraft} /></label>
        <p>{asOf ? `Point in time: only filings filed by ${dateLabel(asOf)}, as they were then.` : 'Latest filings. Choose an earlier date to see what was known then.'}</p>
        {asOf && <button type="button" onClick={() => { setAsOf(''); setDraft(''); }}>Back to today</button>}
      </div>
      {data.state === 'loading' && <p className="stock-financials-quiet stock-financials-reading" role="status">Reading {view} statements{asOf ? ` known on ${dateLabel(asOf)}` : ''} from SEC filings…</p>}
      {data.state === 'absent' && <p className="stock-financials-quiet">{data.reason}</p>}
      {value && headline && <figure className="stock-financials-bars" aria-label={`${headline.label}${ytd ? ' year to date' : ''} by period`}>
        {value.periods.map((period, index) => {
          const cell = headline.cells[index], height = cell ? Math.max(2, Math.round(64 * Math.abs(cell.value) / max)) : 0;
          return <div key={period.key} title={cell ? `${period.label}: ${formatFinancial(cell.value, headline.unit)}` : `${period.label}: not reported`}>
            <span>{cell ? formatFinancial(cell.value, headline.unit) : '—'}</span>
            <i style={{ height }} data-negative={cell && cell.value < 0 ? '' : undefined} data-derived={cell?.derived ? '' : undefined} />
          </div>;
        })}
        <figcaption>{headline.label}{ytd ? ' · year to date' : ''}</figcaption>
      </figure>}
      {value && <div className="stock-financials-scroll">
        <table>
          <thead><tr><th scope="col"><span className="sr-only">Line</span></th>{value.periods.map((period) => <th key={period.key} scope="col" title={`${period.start ? period.start + ' to ' : ''}${period.end}${period.basis === 'q4-derived' ? ' · derived: the annual report less Q1–Q3' : ''}`}>
            {period.label}{period.basis === 'q4-derived' && <sup aria-label="derived">*</sup>}{ytd && <small>YTD</small>}</th>)}</tr></thead>
          <tbody>{lines.map((line) => <tr key={line.id}>
            <th scope="row" title={line.derived}>{line.label}{line.derived && <small> calculated</small>}</th>
            {line.cells.map((cell, index) => <td key={value.periods[index].key}>{cell
              ? <a href={filingUrl(value.cik, cell.accession)} target="_blank" rel="noreferrer" data-derived={cell.derived ? '' : undefined}
                  title={[cell.derived || `${cell.form} filed ${cell.filed} · accession ${cell.accession}`, cell.revised && `Revised: first filed ${cell.revised.firstFiled} as ${formatFinancial(cell.revised.first, line.unit)}`,
                    cell.beforeSplit && splitAdvice(cell.beforeSplit, line.unit)].filter(Boolean).join('\n')}>
                  {formatFinancial(cell.value, line.unit)}{cell.revised && <sup className="is-revised" aria-label="revised">r</sup>}{cell.beforeSplit && <sup className="is-split" aria-label={`before a ${splitRatio(cell.beforeSplit)} split`}>{splitMark(cell.beforeSplit, line.unit)}</sup>}
                </a>
              : <span className="stock-financials-missing" title="Not reported for this period">—</span>}</td>)}
          </tr>)}</tbody>
        </table>
      </div>}
      {value?.memory?.deskPin && !asOf && value.view===view && value.symbol===symbol &&
        <FiledReference key={JSON.stringify([value.memory.deskPin,view,statement])} value={value} lines={lines} pin={value.memory.deskPin}/>}
      {value && <footer>
        <span><ProvenanceChip provenance={financialsProvenance(value)} /> {value.entityName} (CIK {value.cik}) · each value links to its filing{value.periods.some((period) => period.basis === 'q4-derived') ? ' · * Q4 = annual less Q1–Q3' : ''} · <sup>r</sup> revised by a later filing</span>
        <div className="stock-financials-actions">
          <button type="button" onClick={() => exportCsv(value)} title="Every value with its filing, revision and calculation notes">
            <Download size={12} aria-hidden="true" />Export CSV</button>
          {value.memory?.objectId && <button type="button" onClick={() => openWindow('files', 'Unified Files', { objectId: value.memory!.objectId })}>Saved to Memory<ArrowUpRight size={12} aria-hidden="true" /></button>}
        </div>
      </footer>}
    </section>
  );
}
