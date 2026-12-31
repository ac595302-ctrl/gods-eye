import { noJson } from '../../../../shared/noJson';
import LoadingSkeleton from '../../../../shared/ui/LoadingSkeleton';
import { useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, FileText } from 'lucide-react';
import UniversalHandoffMenu from '../../../unified-memory/ui/UniversalHandoffMenuLazy';
import { filingsProvenance } from '../lib/provenance';
import { ProvenanceChip } from './ProvenanceChip';
import './filingsTimeline.css';

type FilingItem = { code: string; label: string };
type Filing = { accession: string; form: string; formLabel: string; filedDate: string; acceptedAt: string; reportDate?: string; items: FilingItem[]; url: string; objectId: string; eventIds: string[] };
type Filings = { symbol: string; cik: string; registrantName: string; issuerObjectId: string; retrievedAt: string; source: string; filings: Filing[] };
type State = { state: 'loading' } | { state: 'ready'; value: Filings } | { state: 'absent'; reason: string };

/** What a filing's own date means depends on the form: a transaction, an event, a holdings date or a period end. */
const reportDateLabel = (form: string) => /^(4|144)(\/A)?$/.test(form) ? 'Transaction on' : form.startsWith('8-K') || form.startsWith('6-K') ? 'Event on' : form.startsWith('13F') ? 'Holdings as of' : 'Period ending';
const dateLabel = (iso: string) => new Date(iso + 'T12:00:00Z').toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const FIRST_ROWS = 8;
const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'reports', label: 'Reports', forms: /^(10-K|10-Q|20-F|6-K)/ },
  { id: 'events', label: 'Events', forms: /^8-K/ },
  { id: 'insiders', label: 'Insiders', forms: /^(4|144)(\/A)?$/ },
] as const;

/** SEC filings and the events they report, from canonical Memory records (adaptation plan §3.3, 24 Nov 2026). Opening
 * the asset retains the issuer's recent filings once (idempotent); every row links to the filing as filed, and the set
 * hands on to Neural Map, World Map, Intel Search and Report Studio by canonical ID. */
export function FilingsTimeline({ symbol }: { symbol: string }) {
  const [data, setData] = useState<State>({ state: 'loading' }), [filter, setFilter] = useState<(typeof FILTERS)[number]['id']>('all'), [expanded, setExpanded] = useState(false);
  useEffect(() => {
    const owner = new AbortController();
    setData({ state: 'loading' }); setExpanded(false);
    fetch('/api/market/issuer/filings', { method: 'POST', credentials: 'same-origin', signal: owner.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ symbol }) })
      .then(async (response) => { const body = await response.json().catch(noJson); if (!response.ok) throw Error(body?.error || `Filings unavailable (${response.status}).`);
        // A reply without its filings list is shown as unavailable; reading it crashed Global Feed (26 Nov 2026).
        if (!Array.isArray(body?.filings)) throw Error('Filings unavailable: the reply was incomplete.');
        return body as Filings; })
      .then((value) => { if (!owner.signal.aborted) { setData({ state: 'ready', value }); window.dispatchEvent(new Event('world-memory:invalidated')); } })
      .catch((error) => { if (!owner.signal.aborted) setData({ state: 'absent', reason: error instanceof Error ? error.message : 'Filings unavailable.' }); });
    return () => owner.abort();
  }, [symbol]);
  const rows = useMemo(() => {
    if (data.state !== 'ready') return [];
    const active = FILTERS.find((item) => item.id === filter)!;
    return data.value.filings.filter((filing) => !('forms' in active) || active.forms.test(filing.form));
  }, [data, filter]);
  const records = data.state === 'ready' ? data.value.filings.slice(0, 24).flatMap((filing) => [
    { id: filing.objectId, displayLabel: `${filing.form} · ${filing.filedDate}`, kind: 'evidence', subtype: 'sec_filing' },
    ...filing.eventIds.map((id, index) => ({ id, displayLabel: filing.items.filter((item) => item.code !== '7.01')[index]?.label || 'Reported event', kind: 'event' })),
  ]) : [];
  return (
    <section className="stock-filings" aria-label={`${symbol} SEC filings and events`}>
      <header>
        <div><FileText size={14} aria-hidden="true" /><h3>Filings and events</h3></div>
        {data.state === 'ready' && <nav aria-label="Filter filings">{FILTERS.map((item) => <button key={item.id} type="button" aria-pressed={filter === item.id} onClick={() => setFilter(item.id)}>{item.label}</button>)}</nav>}
        {records.length > 0 && <UniversalHandoffMenu origin="alco" className="stock-filings-handoff" records={records} label="Handoff" />}
      </header>
      {data.state === 'loading' && <LoadingSkeleton label="Reading SEC filings" count={4} height={34} />}
      {data.state === 'absent' && <p className="stock-filings-quiet">{data.reason}</p>}
      {data.state === 'ready' && (rows.length ? <ol>
        {(expanded ? rows : rows.slice(0, FIRST_ROWS)).map((filing) => (
          <li key={filing.accession} data-earnings={filing.items.some((item) => item.code === '2.02') || undefined}>
            <time dateTime={filing.acceptedAt} title={`Accepted by the SEC ${new Date(filing.acceptedAt).toLocaleString()}`}>{dateLabel(filing.filedDate)}</time>
            <span className="stock-filings-form">{filing.form}</span>
            <div className="stock-filings-body">
              <strong>{filing.formLabel}</strong>
              {filing.reportDate && <small>{reportDateLabel(filing.form)} {dateLabel(filing.reportDate)}</small>}
              {filing.items.length > 0 && <ul aria-label="Reported items">{filing.items.map((item) => <li key={item.code} title={`8-K item ${item.code}`}>{item.label}</li>)}</ul>}
            </div>
            <a href={filing.url} target="_blank" rel="noreferrer" aria-label={`Open the ${filing.form} filed ${dateLabel(filing.filedDate)} on SEC EDGAR`}>Filing<ArrowUpRight size={12} aria-hidden="true" /></a>
          </li>
        ))}
      </ol> : <p className="stock-filings-quiet">No {FILTERS.find((item) => item.id === filter)!.label.toLowerCase()} filings in the last 18 months.</p>)}
      {data.state === 'ready' && rows.length > FIRST_ROWS && <button type="button" className="stock-filings-more" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}>{expanded ? 'Show fewer' : `Show ${rows.length - FIRST_ROWS} more`}</button>}
      {data.state === 'ready' && <p className="stock-filings-source"><ProvenanceChip provenance={filingsProvenance(data.value)} /> {data.value.registrantName} (CIK {data.value.cik}) · dates as filed · saved to Memory as filing and event records</p>}
    </section>
  );
}
