import React, { useEffect, useMemo, useState } from 'react';
import type { FeatureWidgetProps } from '../../../platform/widgets/types';
import { useWidgetRead, widgetJson } from '../../../platform/widgets/widgetRead';
import { WidgetHead, WidgetProblem } from '../../../platform/widgets/WidgetParts';
import { readAttention } from '../ui/attention/attentionClient';
import { openAlerts, useAlertCounts } from '../../alerts/runtime/alertSignals';

/** Memory in figures, as the Command Center showed it before 22 Dec 2026 (owner, 23 Dec: the earlier view stays available):
 * the new records of 30 days, what waits for review, the unread alerts, and the days in dots. Every figure is a count the
 * app already keeps; no model run. */
type Recent = { days: Array<{ day: string; created: number }>; created: number } | { checking: true };
const ROWS = 16, PITCH_X = 8.9, PITCH_Y = 6.4, RADIUS = 1.9;
/** The smallest round unit that keeps the tallest day within the chart's rows. One dot is that many records. */
export function dotUnit(most: number, rows = ROWS) {
  for (let scale = 1; ; scale *= 10) for (const step of [1, 2, 5]) { const unit = step * scale; if (most <= unit * rows) return unit; }
}
const dayLabel = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

export default React.memo(function MemoryDaysWidget({ onOpen, refreshKey = 0 }: FeatureWidgetProps) {
  const [changed, setChanged] = useState(0), [review, setReview] = useState<number | null>(null), alerts = useAlertCounts();
  const read = useWidgetRead<Recent>('memory-days', signal => widgetJson('/api/world-memory/recent', signal, 'Memory did not answer.'), { refreshKey: refreshKey + changed });
  const recent = read.value && 'days' in read.value ? read.value : null, counting = Boolean(read.value) && !recent;
  // The first count of a large Memory takes a while: ask again until it is there.
  useEffect(() => { if (!counting) return; const timer = setTimeout(() => setChanged(value => value + 1), 10_000); return () => clearTimeout(timer); }, [counting, changed]);
  useEffect(() => {
    const owner = new AbortController();
    void readAttention(owner.signal, undefined, 1).then(value => { if (!owner.signal.aborted) setReview(value.counts.review); }).catch(() => undefined);
    return () => owner.abort();
  }, [refreshKey]);
  const chart = useMemo(() => {
    if (!recent?.days.length) return null;
    const unit = dotUnit(Math.max(0, ...recent.days.map(day => day.created)));
    return { unit, peak: recent.days.reduce((best, day) => day.created > best.created ? day : best), columns: recent.days.map(day => ({ ...day, dots: day.created ? Math.max(1, Math.round(day.created / unit)) : 0 })) };
  }, [recent]);
  const figure = (value: number | null) => value === null ? '—' : value.toLocaleString();
  return <section className="cw-card cw-memory-days" aria-label="Memory in figures widget">
    <WidgetHead title="Memory" onOpen={() => onOpen()} openLabel="Open Memory in Unified Files"><span className="cw-note">30 days</span></WidgetHead>
    <div className="cw-figures">
      <button type="button" onClick={() => onOpen()} aria-label={`${figure(recent ? recent.created : null)} new records in 30 days. Open Unified Files`}><strong>{figure(recent ? recent.created : null)}</strong><span>new records</span></button>
      <button type="button" onClick={() => onOpen({ panel: 'attention' })} aria-label={`${figure(review)} to review. Show what needs attention`}><strong>{figure(review)}</strong><span>to review</span></button>
      <button type="button" onClick={() => openAlerts({ view: 'inbox' })} aria-label={`${alerts.unseen.toLocaleString()} unread alerts. Open Alerts`}><strong>{alerts.unseen.toLocaleString()}</strong><span>unread alerts</span></button>
    </div>
    {chart && recent ? <figure className="cw-days">
      <svg viewBox={`0 0 ${recent.days.length * PITCH_X} ${ROWS * PITCH_Y}`} role="img" preserveAspectRatio="xMidYMax meet"
        aria-label={recent.created ? `New records each day for 30 days. The most came on ${dayLabel(chart.peak.day)}: ${chart.peak.created.toLocaleString()}.` : 'No new records in the last 30 days.'}>
        {chart.columns.map((day, column) => <g key={day.day} className={column === chart.columns.length - 1 ? 'is-today' : undefined}>
          <title>{`${dayLabel(day.day)}: ${day.created.toLocaleString()} new ${day.created === 1 ? 'record' : 'records'}`}</title>
          <rect x={column * PITCH_X} y={0} width={PITCH_X} height={ROWS * PITCH_Y} fill="transparent" />
          {day.dots ? Array.from({ length: day.dots }, (_dot, row) => <circle key={row} cx={column * PITCH_X + PITCH_X / 2} cy={ROWS * PITCH_Y - PITCH_Y / 2 - row * PITCH_Y} r={RADIUS} />)
            : <circle className="is-empty" cx={column * PITCH_X + PITCH_X / 2} cy={ROWS * PITCH_Y - PITCH_Y / 2} r={0.8} />}
        </g>)}
      </svg>
      <figcaption><span>{dayLabel(recent.days[0].day)}</span><span>Today</span><small>{chart.unit === 1 ? 'One dot is one record.' : `One dot is about ${chart.unit.toLocaleString()} records.`}</small></figcaption>
    </figure> : read.state === 'failed' ? <WidgetProblem onRetry={read.retry}>{read.problem}</WidgetProblem>
      : <p className="cw-quiet" role="status">Counting the records. The first count of a large Memory takes a moment.</p>}
  </section>;
});
