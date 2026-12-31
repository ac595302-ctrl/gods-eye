import LoadingSkeleton from '../../../../shared/ui/LoadingSkeleton';
import { useEffect, useState } from 'react';
import { Download, RefreshCw } from 'lucide-react';
import { readFxReference, type FxReference } from '../lib/officialMacro';
import { fxCross } from '../../shared/fxReference';
import { refusalNotice } from '../../shared/provenanceCsv';
import { fxReferenceCsv } from '../lib/macroExport';
import { downloadCsv } from '../lib/downloadCsv';
import './yieldCurve.css';

const dateLabel = (iso: string) => new Date(iso + 'T12:00:00Z').toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const digits = (value: number) => value >= 100 ? 2 : value >= 10 ? 3 : value >= 0.1 ? 4 : 6;

// A change that rounds to zero reads as unchanged: no sign and no colour (found natively 24 Nov 2026, where tiny
// moves showed as a green "+0.00%" or a red "-0.00%").
function DailyChange({ pct }: { pct: number }) {
  const shown = Number(pct.toFixed(2));
  if (shown === 0) return <small data-tone="flat">0.00%</small>;
  return <small data-tone={shown > 0 ? 'up' : 'down'}>{shown > 0 ? '+' : ''}{shown.toFixed(2)}%</small>;
}

/** FX cross matrix (adaptation plan §4 #15): units of the column currency per one of the row currency, from the ECB's
 * daily reference rates, with the change since the previous published day. Reference rates, not tradable quotes. */
export function FxReferencePanel() {
  const [fx, setFx] = useState<FxReference | null>(null), [error, setError] = useState(''), [exportNotice, setExportNotice] = useState(''), [loading, setLoading] = useState(false), [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let active = true; setLoading(true);
    readFxReference({ refresh: refresh > 0 }).then((value) => { if (active) { setFx(value); setError(''); } })
      .catch((reason) => { if (active) setError(reason instanceof Error ? reason.message : 'The reference-rate source is unavailable.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [refresh]);
  return (
    <section className="stock-curve stock-fx" aria-label="Currency reference rates">
      <header>
        <div><h4>Currency cross rates</h4><small>{fx ? `ECB reference rates, ${dateLabel(fx.date)}${fx.previousDate ? ` · change since ${dateLabel(fx.previousDate)}` : ''}` : 'Daily reference rates'}</small></div>
        <span className="stock-fx-actions">
          <button type="button" disabled={!fx} onClick={() => { if (!fx) return; const file = fxReferenceCsv(fx); if (file.written) downloadCsv(`ecb-reference-rates-${fx.date}.csv`, file.csv); setExportNotice(refusalNotice(file.refused)); }}
            aria-label="Save these reference rates as CSV" title="Save as CSV, with source, licence, delay and dates on every row"><Download size={13} aria-hidden="true" /></button>
          <button type="button" onClick={() => setRefresh((value) => value + 1)} disabled={loading} aria-label="Read the reference rates again"><RefreshCw size={13} aria-hidden="true" /></button>
        </span>
      </header>
      {exportNotice && <p className="stock-curve-quiet" role="status">{exportNotice}</p>}
      {error && <p className="stock-curve-quiet" role="alert">{error}</p>}
      {!fx && !error && <LoadingSkeleton label="Reading the reference rates" shape="block" height={140} />}
      {fx && <div className="stock-fx-scroll"><table>
        <caption className="sr-only">Units of the column currency per one unit of the row currency</caption>
        <thead><tr><th scope="col"><span className="sr-only">Base</span></th>{fx.currencies.map((code) => <th key={code} scope="col">{code}</th>)}</tr></thead>
        <tbody>{fx.currencies.map((base) => <tr key={base}><th scope="row">1 {base}</th>{fx.currencies.map((quote) => {
          if (base === quote) return <td key={quote} className="is-self" aria-label="Same currency">—</td>;
          const { rate, changePct } = fxCross(fx, base, quote);
          return <td key={quote}>{rate === undefined ? '—' : rate.toFixed(digits(rate))}{changePct !== undefined && <DailyChange pct={changePct} />}</td>;
        })}</tr>)}</tbody>
      </table></div>}
      {fx && <p className="stock-curve-quiet stock-fx-note">{fx.note} Crosses are calculated from each currency's rate against the US dollar. Source: {fx.source}.</p>}
    </section>
  );
}
