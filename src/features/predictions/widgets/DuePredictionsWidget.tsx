import React, { useMemo } from 'react';
import type { FeatureWidgetProps } from '../../../platform/widgets/types';
import { useReportEmpty, useWidgetRead } from '../../../platform/widgets/widgetRead';
import { WidgetHead, WidgetProblem, WidgetWaiting } from '../../../platform/widgets/WidgetParts';
import { predictionsClient, type Summary } from '../ui/client';

/** Open predictions, the nearest date first (22 Dec 2026): the question, the answer it gives the best chance, and when it
 * settles. A press opens that prediction. Reads the saved list only. */
type Row = Pick<Summary, 'predictionId' | 'question' | 'horizon' | 'answers' | 'attention' | 'newEvidence'>;
const DAY = 86_400_000;
export function settles(horizon: string, now = Date.now()) {
  const days = Math.round((new Date(horizon).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / DAY);
  if (days < 0) return `The date passed ${days === -1 ? 'yesterday' : `${-days} days ago`}: settle it`;
  return days === 0 ? 'Settles today' : days === 1 ? 'Settles tomorrow' : days < 31 ? `Settles in ${days} days` : `Settles ${new Date(horizon).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`;
}
const open = (item: Summary) => !item.resolved && !item.supersededBy && Number.isFinite(Date.parse(item.horizon || '')) && Boolean(item.answers?.length);

export default React.memo(function DuePredictionsWidget({ variant, onOpen, onEmpty, refreshKey = 0 }: FeatureWidgetProps) {
  const read = useWidgetRead<Row[]>('predictions', async signal => (await predictionsClient.list(signal)).predictions.filter(open).sort((a, b) => Date.parse(a.horizon!) - Date.parse(b.horizon!)).slice(0, 8)
    .map(({ predictionId, question, horizon, answers, attention, newEvidence }) => ({ predictionId, question, horizon, answers, attention, newEvidence })), { refreshKey });
  const rows = useMemo(() => read.value || [], [read.value]);
  useReportEmpty(read.value ? !rows.length : null, onEmpty);
  return <section className="cw-card cw-predictions" aria-label="Predictions widget">
    <WidgetHead title="Predictions" onOpen={() => onOpen()} openLabel="Open Predictions" />
    {!read.value ? read.state === 'failed' ? <WidgetProblem onRetry={read.retry}>{read.problem}</WidgetProblem> : <WidgetWaiting label="Reading your predictions" rows={3} height={64} />
      : rows.length ? <div className="cw-rows">{rows.slice(0, variant === 'detail' ? 8 : 4).map(item => {
        const best = [...item.answers!].sort((a, b) => b.value - a.value)[0];
        return <button type="button" key={item.predictionId} onClick={() => onOpen({ predictionId: item.predictionId })}>
          <strong>{item.question}</strong>
          <span>{best.label}, {Math.round(best.value * 100)}%. {settles(item.horizon!)}{item.newEvidence ? `. ${item.newEvidence} new ${item.newEvidence === 1 ? 'report' : 'reports'} since` : ''}</span>
        </button>;
      })}</div> : <p className="cw-quiet">No open prediction. <button type="button" className="cw-inline" onClick={() => onOpen()}>Ask one</button></p>}
  </section>;
});
