import { useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import { alertLane, alertTotal, DIGEST_AT, INTERRUPT_AT, type AlertSignal, type AlertSignalId, type AlertTier } from '../shared/alertRanking';
import type { Alert, AlertMonth } from '../shared/alertTypes';
import { useBoxWidth } from '../../../platform/windows/useBoxWidth';
import { isPost } from '../shared/firstReports';
import { alertOrigin, clockTime, inboxTier } from './alertFormat';

/** Alerts' charts (18 Dec 2026, the repaint). Each draws figures the app already holds: the alerts opened in the last 30
 * days as one dot each, what opened them, how one alert's score adds up against the tier lines, and when its reports
 * arrived. Hand-drawn SVG; every colour is a class in alerts.css, so both looks draw it: an Interrupt mark is warm, a
 * Digest mark is bright ink, a Log mark is quiet ink. Values show on hover and with the arrow keys, and as a table behind
 * "Show values". Nothing here asks the server for more than the window already read. */

const TIERS_TOP_DOWN: AlertTier[] = ['interrupt', 'digest', 'log'];

const SIGNAL_LABEL: Record<AlertSignalId, string> = {
  corroboration: 'Independent publishers', velocity: 'Several in the last hour', primary: 'Primary document', 'new-story': 'A new story',
  'title-hit': 'Keyword in the headline', 'all-terms': 'Every keyword matched', 'several-terms': 'Several keywords matched', filing: 'Filing item',
  'urgent-words': 'Urgent word in the headline', factuality: 'Rated factuality', correction: 'Correction or update', 'data-rule': 'Data rule',
  'one-sided': 'Only one side so far', 'first-report': 'Public social reports', 'breaking-report': 'Breaking public reporting',
  'you-follow': 'You follow it', 'you-hold': 'You hold it', 'you-watch': 'On your watchlist', 'you-investigate': 'In your investigation',
  'like-before': 'Like one you marked important', 'unlike-before': 'Like one you marked not important',
};

const localDay = (time: number) => { const date = new Date(time); return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`; };
const alertsWord = (count: number) => `${count} alert${count === 1 ? '' : 's'}`;
const longDay = (date: Date) => date.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
const shortDay = (date: Date) => date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

export type AlertDay = { key: string; date: Date; counts: Record<AlertTier, number>; total: number };
/** Each of the last `days` local days, oldest first, with the alerts opened on it by the tier they opened at. */
export function alertDays(month: Pick<AlertMonth, 'days' | 'opened'>, now = Date.now()): AlertDay[] {
  const days: AlertDay[] = Array.from({ length: month.days }, (_, index) => {
    const date = new Date(now); date.setHours(12, 0, 0, 0); date.setDate(date.getDate() - (month.days - 1 - index));
    return { key: localDay(date.getTime()), date, counts: { interrupt: 0, digest: 0, log: 0 }, total: 0 };
  });
  const byKey = new Map(days.map(day => [day.key, day]));
  for (const [at, tier] of month.opened) {
    const day = byKey.get(localDay(at));
    if (day && tier in day.counts) { day.counts[tier] += 1; day.total += 1; }
  }
  return days;
}

/** How the dots of the fullest day fit the plot: the space between dot centres, the dots side by side in one day, and
 * how many alerts one dot stands for. That is 1 unless one day opened more alerts than the plot can hold. */
export function unitLayout(most: number, slot: number, height: number): { pitch: number; columns: number; per: number } {
  for (const pitch of [10.5, 9, 7.5, 6]) {
    const widest = Math.max(1, Math.floor((slot - 5) / pitch)), rows = Math.max(1, Math.floor(height / pitch));
    for (let columns = Math.min(2, widest); columns <= widest; columns += 1) if (columns * rows >= most) return { pitch, columns, per: 1 };
  }
  const pitch = 6, columns = Math.max(1, Math.floor((slot - 5) / pitch)), room = Math.max(1, columns * Math.floor(height / pitch) - 2);
  return { pitch, columns, per: [2, 5, 10, 20, 50, 100, 200, 500, 1000].find(step => Math.ceil(most / step) <= room) ?? Math.ceil(most / room) };
}
/** One closed circle as a path piece, so a day's dots of one tier are one element. */
const dot = (x: number, y: number, r: number) => `M${(x - r).toFixed(1)} ${y.toFixed(1)}a${r.toFixed(2)} ${r.toFixed(2)} 0 1 0 ${(r * 2).toFixed(2)} 0a${r.toFixed(2)} ${r.toFixed(2)} 0 1 0 ${(-r * 2).toFixed(2)} 0`;

/** The month and its three opening tiers, as a compact activity summary. */
export function AlertsMonthCount({ month }: { month: AlertMonth }) {
  const counts = useMemo(() => { const sum: Record<AlertTier, number> = { interrupt: 0, digest: 0, log: 0 }; for (const [, tier] of month.opened) if (tier in sum) sum[tier] += 1; return sum; }, [month]);
  return <div className="alerts-hero-count">
    <p className="alerts-hero-figure"><b className="ge-figure">{month.total.toLocaleString()}</b><span>{month.total === 1 ? 'alert' : 'alerts'} opened in {month.days} days</span></p>
    <ul className="alerts-legend" aria-label="By the level they opened at">{TIERS_TOP_DOWN.map(tier => <li key={tier}><i data-tier={tier} aria-hidden="true" /><span>{inboxTier[tier]}</span><b className="ge-figure">{counts[tier].toLocaleString()}</b></li>)}</ul>
  </div>;
}

/** Alerts opened each day of the last 30: one dot per alert, stacked from the day's line, Interrupt first. */
export function AlertsByDay({ month, watching = true }: { month: AlertMonth; /** False while the developing-story watch is off. */ watching?: boolean }) {
  const [box, width] = useBoxWidth(640, 260);
  const [over, setOver] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const days = useMemo(() => alertDays(month), [month]);
  const most = Math.max(...days.map(day => day.total));
  // Sparse history needs only a short plotting lane. A high-volume day gets
  // more vertical room, with the existing unit-layout scaling above its bounds.
  const slot = width / days.length;
  const columnsAtMinPitch = Math.max(1, Math.floor((slot - 5) / 6));
  const height = Math.max(96, Math.min(176, 54 + Math.ceil(most / columnsAtMinPitch) * 6));
  const top = 22, bottom = 24, plotHeight = height - top - bottom, base = top + plotHeight;
  const { pitch, columns, per } = unitLayout(most, slot, plotHeight - 8);
  const radius = pitch * 0.31;
  const marks = (day: AlertDay) => TIERS_TOP_DOWN.reduce((sum, tier) => sum + Math.ceil(day.counts[tier] / per), 0);
  // Day names counted back from today, as many as fit without touching.
  const labelEvery = Math.max(1, Math.ceil(days.length / Math.max(2, Math.floor(width / 70))));
  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') { setOver(null); return; }
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    setOver(current => current === null ? days.length - 1 : Math.max(0, Math.min(days.length - 1, current + (event.key === 'ArrowLeft' ? -1 : 1))));
  };
  /** One day's dots, a path per tier: filled from the line up, left to right. */
  const stack = (day: AlertDay, index: number) => {
    const x0 = slot * index + (slot - (columns - 1) * pitch) / 2, paths: Record<AlertTier, string> = { interrupt: '', digest: '', log: '' };
    let place = 0;
    for (const tier of TIERS_TOP_DOWN) for (let count = Math.ceil(day.counts[tier] / per); count > 0; count -= 1, place += 1)
      paths[tier] += dot(x0 + (place % columns) * pitch, base - 4 - radius - Math.floor(place / columns) * pitch, tier === 'log' ? radius * 0.86 : radius);
    return TIERS_TOP_DOWN.map(tier => paths[tier] ? <path key={tier} data-tier={tier} d={paths[tier]} /> : null);
  };
  const shown = over === null ? null : days[over];
  const tipLeft = over === null ? 0 : Math.min(Math.max(slot * over + slot + 6, 4), Math.max(4, width - 176));
  // The fullest day is named above its own dots, with its counts (the latest one when several are equal).
  const peak = most > 0 && width >= 420 ? days.reduce((best, day, index) => day.total >= days[best].total ? index : best, 0) : -1;
  const peakLate = peak >= 0 && slot * (peak + 0.5) > width * 0.5;
  const peakEdge = ((columns - 1) * pitch) / 2 + radius;
  if (month.total === 0) return <p className="alerts-note">No alert opened in the last {month.days} days.{!watching && ' The developing-story watch is off.'}</p>;
  return <figure className="alerts-unit">
    <figcaption className="sr-only">Alerts opened each day, one dot for {per === 1 ? 'each alert' : `every ${per} alerts`}, by the level they opened at</figcaption>
    <div ref={box} className="alerts-plot" tabIndex={0} role="group" aria-label={`Alerts opened each day, last ${month.days} days: ${alertsWord(month.total)}. Use the arrow keys to read each day.`} onKeyDown={keys} onBlur={() => setOver(null)}>
      <svg viewBox={`0 0 ${width} ${height}`} width="100%" height={height} aria-hidden="true">
        <line className="alerts-baseline" x1={0} x2={width} y1={base + 0.5} y2={base + 0.5} />
        {days.map((day, index) => (days.length - 1 - index) % labelEvery === 0 && (index >= labelEvery / 2 || index === days.length - 1)
          && <text key={day.key} className={index === days.length - 1 ? 'is-today' : undefined} x={index === days.length - 1 ? width : slot * (index + 0.5)} y={height - 6} textAnchor={index === days.length - 1 ? 'end' : 'middle'}>{index === days.length - 1 ? 'Today' : shortDay(day.date)}</text>)}
        {days.map((day, index) => day.total > 0 && <g key={day.key} className="alerts-unit-day" opacity={over === null || over === index ? 1 : 0.4}>{stack(day, index)}</g>)}
        {peak >= 0 && over === null && <text className="alerts-unit-note" x={slot * (peak + 0.5) + (peakLate ? peakEdge : -peakEdge)} y={base - 4 - Math.ceil(marks(days[peak]) / columns) * pitch - 7} textAnchor={peakLate ? 'end' : 'start'}>
          {shortDay(days[peak].date)} · {days[peak].total} opened{days[peak].counts.interrupt ? `, ${days[peak].counts.interrupt} high-priority alert${days[peak].counts.interrupt === 1 ? '' : 's'}` : ''}</text>}
        {days.map((day, index) => <rect key={day.key} x={slot * index} y={0} width={slot} height={base} fill="transparent" onPointerEnter={() => setOver(index)} onPointerLeave={() => setOver(null)} />)}
      </svg>
      {shown && <div className="alerts-tip" style={{ left: tipLeft }} role="status">
        <strong>{longDay(shown.date)}</strong>
        <span>{shown.total ? alertsWord(shown.total) : 'No alert opened'}</span>
        {TIERS_TOP_DOWN.map(tier => shown.counts[tier] ? <span key={tier}><i data-tier={tier} aria-hidden="true" />{shown.counts[tier]} {inboxTier[tier]}</span> : null)}
      </div>}
    </div>
    {month.total > 0 && <div className="alerts-unit-foot">
      <p className="alerts-note">One dot is {per === 1 ? 'one alert, at the level it opened at' : `${per} alerts, counted up for each level`}.{month.tierNow ? ` ${month.tierNow === 1 ? 'One upgraded alert is' : `${month.tierNow} upgraded alerts are`} shown at ${month.tierNow === 1 ? 'its' : 'their'} tier now: the record of ${month.tierNow === 1 ? 'its' : 'their'} first upgrade is no longer kept.` : ''}</p>
      <button type="button" className="alerts-text-button" aria-expanded={table} onClick={() => setTable(value => !value)}>{table ? 'Hide values' : 'Show values'}</button>
    </div>}
    {table && <table className="alerts-chart-table">
      <thead><tr><th scope="col">Day</th>{TIERS_TOP_DOWN.map(tier => <th key={tier} scope="col">{inboxTier[tier]}</th>)}<th scope="col">All</th></tr></thead>
      <tbody>{[...days].reverse().filter(day => day.total).map(day => <tr key={day.key}><th scope="row">{longDay(day.date)}</th>{TIERS_TOP_DOWN.map(tier => <td key={tier}>{day.counts[tier]}</td>)}<td>{day.total}</td></tr>)}</tbody>
    </table>}
  </figure>;
}

/** A short ranked list: the name and its count on one line, a thin bar under them. The name wraps in full. */
function RankBars({ title, rows, note, small }: { title: string; rows: Array<{ name: string; count: number }>; note: string; small?: string }) {
  const max = Math.max(1, ...rows.map(row => row.count)), shown = rows.slice(0, 6);
  return <section className="alerts-rank" aria-label={title}>
    <h3>{title}{small && <small className="ge-figure">{small}</small>}</h3>
    {shown.length > 0 && <ol>{shown.map(row => <li key={row.name}>
      <span className="alerts-rank-name">{row.name}</span>
      <b className="ge-figure">{row.count.toLocaleString()}</b>
      <span className="alerts-rank-bar" aria-hidden="true"><i style={{ width: `${Math.max(2, row.count / max * 100)}%` }} /></span>
    </li>)}</ol>}
    <p className="alerts-note">{note}{rows.length > shown.length ? ` ${rows.length - shown.length} more are not shown.` : ''}</p>
  </section>;
}

/** What opened the month's alerts: each rule (or the developing-story watch, a filing, a data rule), and each signal. */
export function AlertsByCause({ month }: { month: AlertMonth }) {
  const origins = month.byOrigin.map(row => ({ name: alertOrigin(row), count: row.count }));
  const signals = month.bySignal.map(row => ({ name: SIGNAL_LABEL[row.id as AlertSignalId] || row.id, count: row.count }));
  return <>
    <RankBars title="What opened them" small={`${month.days} days`} rows={origins} note={origins.length ? 'Alerts each rule opened; the developing-story watch, first reports and filings open their own.' : 'Nothing opened an alert yet.'} />
    {signals.length > 0 && <RankBars title="Signals that raised them" rows={signals} note="Alerts in which each fixed signal counted; one alert can have several. A keyword alone never interrupts." />}
  </>;
}

/** The score as the sum it is (25 Dec 2026: "I don't know what numbers are used"): one bar on the 0 to 100 line, a part for
 * each reason in the order of the list under it, with the two lines where Digest and Interrupt start. A reason that takes
 * points away fades the end of the bar. The same shade marks the reason in the list. */
export const scoreParts = (alert: Alert): AlertSignal[] => [...alert.signals, ...(alert.personal?.signals || [])].filter(signal => signal.points !== 0);
const shade = (index: number) => Math.max(0.24, 1 - index * 0.17);
export function ScoreLine({ alert }: { alert: Alert }) {
  if (alert.dataset || !alert.rankingVersion.startsWith('alert-ranking-')) return null;
  const score = alertTotal(alert), lane = inboxTier[alert.tier], parts = scoreParts(alert).filter(signal => signal.points > 0);
  // The person's records or the judge put it in another lane than the fixed rules: name the cause.
  const cause = alert.ruleTier && alert.ruleTier !== alert.tier ? alertLane(alert.ruleTier, alert).why : '';
  const why = alert.ruleTier && alert.ruleTier !== alert.tier ? `The fixed rules alone put it in ${inboxTier[alert.ruleTier]}. ${cause || `It stays in ${lane} because you have read it there.`}`
    : alert.laneVersion && (alert.tier === 'interrupt' ? score < INTERRUPT_AT : alert.tier === 'digest' && (score < DIGEST_AT || score >= INTERRUPT_AT)) ? `An earlier version of the scoring put it in ${lane}. It stays there, where you have seen it.`
    : alert.tier !== 'interrupt' && score >= INTERRUPT_AT ? `The score passes ${INTERRUPT_AT}, but high priority also needs evidence beyond words: three independent publishers, a primary document or a material filing item.`
    : alert.tier === 'interrupt' && score < INTERRUPT_AT ? `It reached high priority earlier. Later reports cannot lower it.`
    : alert.tier === 'digest' && score < DIGEST_AT ? 'It reached Digest earlier. Later reports cannot lower it.' : '';
  let from = 0;
  return <figure className="alerts-score" aria-label={`Score ${score} of 100, tier ${lane}. Digest starts at ${DIGEST_AT}, high priority at ${INTERRUPT_AT}.`}>
    <p className="alerts-score-value" aria-hidden="true"><span>Score</span><b className="ge-figure">{score}</b><small>of 100</small></p>
    <div className="alerts-score-box" aria-hidden="true">
      <div className="alerts-score-track" data-tier={alert.tier}>
        {parts.map((signal, index) => { const left = from, wide = Math.min(signal.points, 100 - left); from += signal.points; return wide > 0 && <i key={signal.id + signal.text} style={{ left: `${left}%`, width: `calc(${wide}% - 2px)`, opacity: left >= score ? 0.12 : shade(index) }} />; })}
        <span className="alerts-score-line" style={{ left: `${DIGEST_AT}%` }} />
        <span className="alerts-score-line" style={{ left: `${INTERRUPT_AT}%` }} />
      </div>
      <div className="alerts-score-scale">
        <span style={{ left: `${DIGEST_AT}%` }}>Digest from <span className="ge-figure">{DIGEST_AT}</span></span>
        <span style={{ left: `${INTERRUPT_AT}%` }}>High priority from <span className="ge-figure">{INTERRUPT_AT}</span></span>
      </div>
    </div>
    {why && <figcaption className="alerts-note">{why}</figcaption>}
  </figure>;
}

/** One reason of the score: its shade in the bar, its words, its points. */
export function ScoreReason({ alert, signal, children }: { alert: Alert; signal: AlertSignal; children: ReactNode }) {
  const index = scoreParts(alert).filter(item => item.points > 0).indexOf(signal);
  return <li className="alerts-reason" data-tier={alert.tier}>
    <i aria-hidden="true" data-none={index < 0 || undefined} style={index < 0 ? undefined : { opacity: shade(index) }} />
    <span>{children}</span>
    {!alert.dataset && !alert.sources.some(isPost) && signal.points !== 0 && <b className="ge-figure">{signal.points > 0 ? `+${signal.points}` : `−${Math.abs(signal.points)}`}<span className="sr-only"> points</span></b>}
  </li>;
}

const spanText = (ms: number) => {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 48 * 60) { const hours = Math.floor(minutes / 60), rest = minutes % 60; return rest ? `${hours} h ${rest} min` : `${hours} h`; }
  return `${Math.round(minutes / 1440)} days`;
};
/** How the story spread: the line rises by one at each report, from the first to the newest. A dot is a report; a press
 * opens it. A report with no publication time stands at the time the app received it, and says so. */
export function ReportArrivals({ alert, onOpen }: { alert: Alert; onOpen(source: Alert['sources'][number]): void }) {
  const [over, setOver] = useState<string | null>(null);
  const all = useMemo(() => alert.sources.map(source => {
    const published = source.publishedAt ? Date.parse(source.publishedAt) : NaN;
    return { source, time: Number.isFinite(published) ? published : Date.parse(source.addedAt), received: !Number.isFinite(published) };
  }).filter(report => Number.isFinite(report.time)).sort((a, b) => a.time - b.time), [alert.sources]);
  if (all.length < 3 || all[all.length - 1].time === all[0].time) return null;
  const first = all[0].time, span = all[all.length - 1].time - first, publishers = new Set(all.map(report => report.source.publisher)).size;
  const iso = (time: number) => new Date(time).toISOString(), left = (time: number) => (time - first) / span * 100, top = (index: number) => 100 - (index + 1) / all.length * 100;
  const posts = all.some(report => isPost(report.source));
  let line = '';
  all.forEach((report, index) => { line += index ? `H${left(report.time).toFixed(2)}V${top(index).toFixed(2)}` : `M0 100V${top(0).toFixed(2)}`; });
  return <figure className="alerts-arrivals" aria-label="When the reports came out">
    <figcaption><b className="ge-figure">{all.length}</b><span>{posts ? `posts and reports from ${publishers} accounts and publishers` : `reports from ${publishers} publisher${publishers === 1 ? '' : 's'}`} in {spanText(span)}</span></figcaption>
    <div className="alerts-arrivals-plot">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path className="is-area" d={`${line}V100Z`} /><path className="is-line" d={line} vectorEffect="non-scaling-stroke" /></svg>
      {all.map((report, index) => { const key = report.source.articleId, at = left(report.time);
        return <button key={key} type="button" style={{ left: `${at}%`, top: `${top(index)}%` }} aria-label={`${report.source.title}: ${report.received ? 'received' : 'published'} ${clockTime(iso(report.time))}. ${isPost(report.source) ? 'Open source post.' : 'Open in Article Reader.'}`}
          onPointerEnter={() => setOver(key)} onPointerLeave={() => setOver(null)} onFocus={() => setOver(key)} onBlur={() => setOver(null)} onClick={() => onOpen(report.source)}>
          {over === key && <span className="alerts-arrivals-tip" data-side={at > 55 ? 'left' : 'right'} role="status"><strong>{report.source.publisher}</strong>{clockTime(iso(report.time))}{report.received ? ', received' : ''}</span>}
        </button>; })}
    </div>
    <div className="alerts-arrivals-axis ge-figure" aria-hidden="true"><span>{clockTime(iso(first))}</span><span>{clockTime(iso(first + span))}</span></div>
    {alert.sourceCount > alert.sources.length && <p className="alerts-note">The newest {alert.sources.length} of {alert.sourceCount} reports are kept and drawn.</p>}
  </figure>;
}
