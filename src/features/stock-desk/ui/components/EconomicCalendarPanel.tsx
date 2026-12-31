import LoadingSkeleton from '../../../../shared/ui/LoadingSkeleton';
import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { readEconomicCalendar, type EconomicCalendar, type EconomicRelease, type ReleaseFigure } from '../lib/officialMacro';
import './yieldCurve.css';

const when = (iso: string) => `${new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} ET`;
const month = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const sign = (value: number) => (value > 0 ? '+' : value < 0 ? '−' : '');
/** "+64K", "−0.1%", "4.4%", "7.21M": a figure in the unit its release reports it in. */
function figureText(figure: ReleaseFigure, value: number) {
  if (figure.display === 'pctChange') return `${sign(value)}${Math.abs(value).toFixed(1)}%`;
  if (figure.display === 'change') return `${sign(value)}${Math.abs(value).toLocaleString('en-US', { maximumFractionDigits: 0 })}K`;
  if (figure.unit === 'percent') return `${value.toFixed(1)}%`;
  return value >= 1000 ? `${(value / 1000).toFixed(2)}M` : `${value.toLocaleString('en-US')}K`;
}

function Release({ release }: { release: EconomicRelease }) {
  return <li data-status={release.status}>
    <time dateTime={release.at}>{when(release.at)}</time>
    <strong>{release.name}</strong>
    {release.figures.map((figure) => <p key={figure.series}>
      <span>{figure.label}, {month(figure.period)}</span><b>{figureText(figure, figure.actual)}</b>
      <small>prior {figureText(figure, figure.prior)}{figure.priorFirst !== undefined ? `, first published ${figureText(figure, figure.priorFirst)}` : ''}</small>
    </p>)}
    {release.note && <small>{release.note}</small>}
    {release.status === 'upcoming' && <small>Scheduled</small>}
  </li>;
}

/** Economic calendar (adaptation plan §4 #14): the BLS release schedule. Released headline figures show the actual, the
 * prior month as revised that day and, when it changed, as first published (ALFRED vintages). No consensus: forecasts
 * are paid data. Retained in Memory as an official read. */
export function EconomicCalendarPanel() {
  const [calendar, setCalendar] = useState<EconomicCalendar | null>(null), [error, setError] = useState(''), [loading, setLoading] = useState(false), [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let active = true; setLoading(true);
    readEconomicCalendar({ refresh: refresh > 0 }).then((value) => { if (active) { setCalendar(value); setError(''); } })
      .catch((reason) => { if (active) setError(reason instanceof Error ? reason.message : 'The BLS release schedule is unavailable.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [refresh]);
  const released = (calendar?.releases || []).filter((release) => release.status === 'released').reverse();
  const upcoming = (calendar?.releases || []).filter((release) => release.status === 'upcoming');
  return (
    <section className="stock-curve stock-econ" aria-label="Economic calendar">
      <header>
        <div><h4>Economic calendar</h4><small>BLS releases · actual and prior, no consensus</small></div>
        <button type="button" className="stock-action" disabled={loading} onClick={() => setRefresh((value) => value + 1)}><RefreshCw size={14} />{loading ? 'Checking…' : 'Check source'}</button>
      </header>
      {error && <p role="alert" className="stock-curve-quiet">{error}{calendar ? ' Showing the previous schedule.' : ''}</p>}
      {!calendar && !error && <LoadingSkeleton label="Reading the BLS release schedule" count={4} height={36} />}
      {calendar && <>
        <h5>Released, last two weeks</h5>
        {released.length ? <ol className="stock-econ-list">{released.map((release) => <Release key={release.at + release.name} release={release} />)}</ol>
          : <p className="stock-curve-quiet">No headline BLS release in the last two weeks.</p>}
        <h5>Coming up, next five weeks</h5>
        {upcoming.length ? <ol className="stock-econ-list">{upcoming.map((release) => <Release key={release.at + release.name} release={release} />)}</ol>
          : <p className="stock-curve-quiet">No headline BLS release scheduled in the next five weeks.</p>}
        <p className="stock-curve-quiet stock-fx-note">{calendar.note} Source: {calendar.source}.</p>
      </>}
    </section>
  );
}
