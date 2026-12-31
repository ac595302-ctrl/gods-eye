import LoadingSkeleton from '../../../../shared/ui/LoadingSkeleton';
import { useEffect, useMemo, useState } from 'react';
import { Download, RefreshCw } from 'lucide-react';
import { yieldCurveCsv } from '../lib/macroExport';
import { downloadCsv } from '../lib/downloadCsv';
import { refusalNotice } from '../../shared/provenanceCsv';
import { readYieldCurve, type YieldCurve } from '../lib/officialMacro';
import { curveProvenance } from '../lib/provenance';
import { ProvenanceChip } from './ProvenanceChip';
import './yieldCurve.css';

const W = 640, H = 230, LEFT = 46, RIGHT = 18, TOP = 26, BOTTOM = 30;
const MIN_YEARS = 1 / 12, MAX_YEARS = 30;
// Maturities on a log scale, inset from the axes so the 1M and 30Y points and their labels clear them.
const INSET = 18;
const x = (years: number) => LEFT + INSET + (Math.log(years) - Math.log(MIN_YEARS)) / (Math.log(MAX_YEARS) - Math.log(MIN_YEARS)) * (W - LEFT - RIGHT - 2 * INSET);
const dateLabel = (iso: string) => new Date(iso + 'T12:00:00Z').toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const STYLE = ['is-latest', 'is-month', 'is-year'];

/** The Treasury yield curve with its month and year comparisons, maturities on a log scale so the short end is legible.
 * Published daily observations (H.15 via FRED), each curve dated; the spreads are the latest curve's. */
export function YieldCurvePanel() {
  const [curve, setCurve] = useState<YieldCurve | null>(null), [error, setError] = useState(''), [loading, setLoading] = useState(false), [refresh, setRefresh] = useState(0);
  const [exportNotice, setExportNotice] = useState('');
  useEffect(() => {
    let active = true; setLoading(true);
    readYieldCurve({ refresh: refresh > 0 }).then((value) => { if (active) { setCurve(value); setError(''); } })
      .catch((reason) => { if (active) setError(reason instanceof Error ? reason.message : 'The Treasury curve source is unavailable.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [refresh]);
  const scale = useMemo(() => {
    const values = curve?.curves.flatMap((entry) => entry.points.map((point) => point.value)) || [0, 1];
    const step = Math.max(...values) - Math.min(...values) > 2 ? 1 : 0.5;
    const min = Math.floor((Math.min(...values) - 0.1) / step) * step, max = Math.ceil((Math.max(...values) + 0.1) / step) * step;
    const y = (value: number) => TOP + (max - value) / (max - min || 1) * (H - TOP - BOTTOM);
    const ticks: number[] = []; for (let value = min; value <= max + 1e-9; value += step) ticks.push(Math.round(value * 100) / 100);
    return { y, ticks };
  }, [curve]);
  const latest = curve?.curves[0];
  return (
    <section className="stock-curve" aria-label="Treasury yield curve">
      <header>
        <div><h4>Treasury yield curve</h4><small>{latest ? `Latest ${dateLabel(latest.date)}` : 'Daily, in percent'}</small></div>
        {curve && <ul className="stock-curve-spreads" aria-label="Curve spreads">{curve.spreads.map((spread) => (
          <li key={spread.id} data-inverted={spread.inverted || undefined} title={spread.inverted ? 'Inverted: the shorter maturity yields more than the longer one.' : 'The longer maturity yields more than the shorter one.'}>
            <span>{spread.label}</span><strong>{spread.value > 0 ? '+' : spread.value < 0 ? '−' : ''}{Math.abs(spread.value).toFixed(2)} pp</strong>{spread.inverted && <em>inverted</em>}
          </li>))}</ul>}
        <button type="button" className="stock-action" disabled={!curve} onClick={() => { if (!curve) return; const file = yieldCurveCsv(curve); if (file.written) downloadCsv(`treasury-yield-curve-${curve.curves[0]?.date || 'latest'}.csv`, file.csv); setExportNotice(refusalNotice(file.refused)); }}
          title="Save the curves as CSV, with source, licence, delay and dates on every row"><Download size={14} />CSV</button>
        <button type="button" className="stock-action" disabled={loading} onClick={() => setRefresh((value) => value + 1)}><RefreshCw size={14} />{loading ? 'Checking…' : 'Check source'}</button>
      </header>
      {exportNotice && <p role="status" className="stock-curve-quiet">{exportNotice}</p>}
      {error && <p role="alert" className="stock-curve-quiet">{error}{curve ? ' Showing the previous curve.' : ''}</p>}
      {!curve && !error && <LoadingSkeleton label="Reading the Treasury curve" shape="block" height={140} />}
      {curve && <figure>
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Treasury yields by maturity on ${curve.curves.map((entry) => `${entry.label.toLowerCase()} (${entry.date})`).join(', ')}`}>
          {scale.ticks.map((tick) => <g key={tick} className="stock-curve-grid"><line x1={LEFT} x2={W - RIGHT} y1={scale.y(tick)} y2={scale.y(tick)} /><text x={LEFT - 8} y={scale.y(tick) + 3.5}>{tick.toFixed(tick % 1 ? 2 : 0)}%</text></g>)}
          {latest!.points.map((point) => <text key={point.tenor} className="stock-curve-tenor" x={x(point.years)} y={H - 10}>{point.tenor}</text>)}
          {[...curve.curves].reverse().map((entry, reversed) => {
            const index = curve.curves.length - 1 - reversed;
            return <polyline key={entry.label} className={STYLE[index]} points={entry.points.map((point) => `${x(point.years)},${scale.y(point.value)}`).join(' ')} />;
          })}
          {latest!.points.map((point) => <g key={point.tenor} className="stock-curve-point">
            <circle cx={x(point.years)} cy={scale.y(point.value)} r={3.2} />
            <text x={x(point.years)} y={scale.y(point.value) - 9}>{point.value.toFixed(2)}</text>
          </g>)}
        </svg>
        <figcaption>
          <ul className="stock-curve-legend">{curve.curves.map((entry, index) => <li key={entry.label} className={STYLE[index]}><i aria-hidden="true" />{entry.label} · {dateLabel(entry.date)}</li>)}</ul>
          <span>{curve.note} <ProvenanceChip provenance={curveProvenance(curve)} /></span>
        </figcaption>
      </figure>}
    </section>
  );
}
