import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { InvestigationDetail } from '../../../shared/investigationRecord';
import { THESIS_LIMITS, seriesSourceText, type ThesisMeasure, type ThesisSeriesImport } from '../../../shared/investigationThesis';
import { investigations } from '../runtime/investigationsClient';

type Table = { id: string; name: string; headers: string[] };
const day = (date: string) => new Date(date + 'T12:00:00Z').toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const failure = (reason: unknown, fallback: string) => reason instanceof Error ? reason.message : fallback;

/** The thesis' data series: what each one is, where it came from, and how to add one. A series comes from Stock Desk's
 * daily price history or from two columns of a table already in Analytics. Nothing here runs a model; Analytics tables are
 * listed only when the operator chooses that source. */
export default function ThesisSeriesList({ detail }: { detail: InvestigationDetail }) {
  const measures = detail.thesis?.measures || [];
  const [adding, setAdding] = useState(false), [busy, setBusy] = useState(''), [problem, setProblem] = useState(''), [done, setDone] = useState('');
  const refresh = async (measure: ThesisMeasure) => {
    setBusy(measure.id); setProblem(''); setDone('');
    try {
      const next = await investigations.refreshSeries(detail.id, measure.id), after = next.thesis?.measures.find(item => item.id === measure.id);
      const added = (after?.points.length || 0) - measure.points.length;
      const kept = measure.points.length - 1, corrected = after && after.points[kept]?.[1] !== measure.points[kept]?.[1];
      setDone(`${measure.label}: ${added > 0 ? `${added} newer value${added === 1 ? '' : 's'} added` : corrected ? 'no newer values yet' : 'no newer values yet; the price of today counts after the market day ends'}.${corrected ? ' The last kept value was read while the market was open; it is now the close.' : ''}`);
    } catch (reason) { setProblem(failure(reason, 'Newer values were not added.')); }
    finally { setBusy(''); }
  };
  return <fieldset className="thesis-field thesis-series-field"><legend>Data series</legend>
    {measures.length > 0 && <ul className="thesis-series-list" aria-label="Data series in this thesis">{measures.map(measure => <li key={measure.id}>
      <span><strong>{measure.label}</strong><small>{measure.unit} · {measure.points.length} value{measure.points.length === 1 ? '' : 's'}, {day(measure.points[0][0])} to {day(measure.points.at(-1)![0])} · {measure.source.publisher}</small></span>
      {measure.source.ref?.kind === 'market' && <button type="button" className="thesis-quiet" disabled={Boolean(busy)} onClick={() => void refresh(measure)}><RefreshCw size={13} aria-hidden="true"/>{busy === measure.id ? 'Reading…' : 'Add newer values'}</button>}
      {measure.source.ref?.kind === 'analytics' && <small className="thesis-series-origin">{seriesSourceText(measure)}</small>}
    </li>)}</ul>}
    {done && <small role="status">{done}</small>}
    {problem && <p className="inv-problem" role="alert">{problem}</p>}
    {adding ? <SeriesImportForm detailId={detail.id} onDone={() => setAdding(false)}/> : measures.length < THESIS_LIMITS.measures
      ? <button type="button" className="thesis-add" onClick={() => setAdding(true)}>Add a data series</button>
      : <small>A thesis keeps {THESIS_LIMITS.measures} data series.</small>}
  </fieldset>;
}

function SeriesImportForm({ detailId, onDone }: { detailId: string; onDone(): void }) {
  const [from, setFrom] = useState<'market' | 'analytics'>('market');
  const [symbol, setSymbol] = useState(''), [years, setYears] = useState<1 | 3 | 5>(3), [label, setLabel] = useState('');
  const [tables, setTables] = useState<Table[] | null>(null), [tableId, setTableId] = useState(''), [dateColumn, setDateColumn] = useState(''), [valueColumn, setValueColumn] = useState('');
  const [unit, setUnit] = useState(''), [after, setAfter] = useState(1), [busy, setBusy] = useState(false), [problem, setProblem] = useState('');
  useEffect(() => {
    if (from !== 'analytics' || tables) return;
    const owner = new AbortController();
    fetch('/api/analytics/sources', { credentials: 'same-origin', signal: owner.signal })
      .then(async response => { if (!response.ok) throw Error('Analytics tables could not be listed.'); return response.json() as Promise<{ sources?: Array<Table & { format?: string }> }>; })
      .then(value => setTables((value.sources || []).filter(item => (item.format === 'csv' || item.format === 'tsv') && item.headers?.length >= 2).map(({ id, name, headers }) => ({ id, name, headers }))))
      .catch(reason => { if (!owner.signal.aborted) { setTables([]); setProblem(failure(reason, 'Analytics tables could not be listed.')); } });
    return () => owner.abort();
  }, [from, tables]);
  const table = tables?.find(item => item.id === tableId);
  const ready = from === 'market' ? Boolean(symbol.trim()) : Boolean(table && dateColumn && valueColumn && dateColumn !== valueColumn && unit.trim());
  const submit = async () => {
    if (!ready || busy) return;
    setBusy(true); setProblem('');
    const input: ThesisSeriesImport = from === 'market'
      ? { from, symbol: symbol.trim(), years, ...(label.trim() ? { label: label.trim() } : {}) }
      : { from, sourceId: tableId, dateColumn, valueColumn, unit: unit.trim(), availableAfterDays: after, ...(label.trim() ? { label: label.trim() } : {}) };
    try { await investigations.addSeries(detailId, input); onDone(); }
    catch (reason) { setProblem(failure(reason, 'The series was not imported.')); }
    finally { setBusy(false); }
  };
  return <div className="thesis-series-import" role="group" aria-label="Add a data series" onKeyDown={event => { if (event.key === 'Enter' && (event.target as HTMLElement).tagName === 'INPUT') { event.preventDefault(); void submit(); } }}>
    <label><span>From</span><select aria-label="From" value={from} onChange={event => { setFrom(event.target.value as 'market' | 'analytics'); setProblem(''); }}>
      <option value="market">Stock Desk price history</option><option value="analytics">Analytics table</option></select></label>
    {from === 'market' ? <>
      <label><span>Symbol</span><input aria-label="Symbol" value={symbol} maxLength={24} placeholder="For example XOM or ^GSPC" autoCapitalize="characters" spellCheck={false} onChange={event => setSymbol(event.target.value)}/></label>
      <label><span>Range</span><select aria-label="Range" value={years} onChange={event => setYears(Number(event.target.value) as 1 | 3 | 5)}><option value={1}>1 year</option><option value={3}>3 years</option><option value={5}>5 years</option></select></label>
      <p className="thesis-series-help">Daily closes in the currency the price source states. A close counts from the next day.</p>
    </> : <>
      <label className="thesis-series-table"><span>Table</span><select aria-label="Table" value={tableId} disabled={!tables?.length} onChange={event => { setTableId(event.target.value); setDateColumn(''); setValueColumn(''); }}>
        <option value="">{tables === null ? 'Reading Analytics tables…' : tables.length ? 'Choose a table' : 'No CSV or TSV table in Analytics'}</option>
        {tables?.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      {table && <>
        <label><span>Date column</span><select aria-label="Date column" value={dateColumn} onChange={event => setDateColumn(event.target.value)}><option value="">Choose</option>{table.headers.map(header => <option key={header} value={header}>{header}</option>)}</select></label>
        <label><span>Value column</span><select aria-label="Value column" value={valueColumn} onChange={event => setValueColumn(event.target.value)}><option value="">Choose</option>{table.headers.map(header => <option key={header} value={header} disabled={header === dateColumn}>{header}</option>)}</select></label>
        <label><span>Unit</span><input aria-label="Unit" value={unit} maxLength={40} placeholder="For example $/bbl, Bcf or %" onChange={event => setUnit(event.target.value)}/></label>
        <label><span>A value counts from</span><select aria-label="A value counts from" value={after} onChange={event => setAfter(Number(event.target.value))}><option value={0}>Its date</option><option value={1}>The next day</option><option value={7}>7 days later</option><option value={14}>14 days later</option><option value={30}>30 days later</option></select></label>
        <p className="thesis-series-help">State the unit once; cells with units or symbols are refused, and empty cells stay missing. Choose when each value was public, so earlier views do not read it too soon.</p>
      </>}
      {tables?.length === 0 && !problem && <p className="thesis-series-help">Add a CSV or TSV table in Analytics, then return here.</p>}
    </>}
    <label className="thesis-series-wide"><span>Name</span><input aria-label="Name" value={label} maxLength={160} placeholder={from === 'market' ? `${symbol.trim().toUpperCase() || 'Symbol'} daily close` : valueColumn || 'The value column'} onChange={event => setLabel(event.target.value)}/></label>
    {problem && <p className="inv-problem" role="alert">{problem}</p>}
    <footer><button type="button" className="ge-btn ge-btn-small ge-btn-primary" disabled={!ready || busy} onClick={() => void submit()}>{busy ? 'Importing…' : 'Import series'}</button><button type="button" className="thesis-quiet" onClick={onDone}>Cancel</button></footer>
  </div>;
}
