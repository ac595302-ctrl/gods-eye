import React, { useMemo } from 'react';
import { useAppStore } from '../../../store/useAppStore';
import type { FeatureWidgetProps } from '../../../platform/widgets/types';
import { useReportEmpty, useWidgetRead, widgetJsonReceipt } from '../../../platform/widgets/widgetRead';
import { WidgetHead, WidgetProblem, WidgetWaiting } from '../../../platform/widgets/WidgetParts';
import { useWidgetWatchlist, watchlistCacheKey } from '../../stock-desk/widgets/watchlist';
import { planDays, planWords, type PlanSources } from './dayPlan';

/** The days ahead (22 Dec 2026): company reports, official releases, automations and predictions with a date, from the
 * features that own them. Free reads the app already keeps; a source that does not answer is left out and named. */
const SOURCES = { watched: 'your watchlist’s report dates', earnings: 'company reports', economy: 'official releases', flows: 'automations', predictions: 'predictions' } as const;
type Answer = { sources: PlanSources; missing: Array<keyof typeof SOURCES>; prior: Array<keyof typeof SOURCES>; partial: Array<keyof typeof SOURCES> };
async function readPlan(symbols: string[], signal: AbortSignal, refresh: boolean): Promise<Answer> {
  const reads: Array<[keyof typeof SOURCES, string]> = [
    ...(symbols.length ? [['watched', `/api/calendar/earnings/watched?symbols=${encodeURIComponent(symbols.slice(0, 24).join(','))}${refresh ? '&refresh=1' : ''}`] as [keyof typeof SOURCES, string]] : []),
    ['earnings', '/api/calendar/earnings' + (refresh ? '?refresh=1&wait=1' : '')], ['economy', '/api/alt/economic-calendar'], ['flows', '/api/tools/flows'], ['predictions', '/api/predictions'],
  ];
  const answers = await Promise.allSettled(reads.map(([, url]) => (async () => {
    const previous = await widgetJsonReceipt<unknown>(url, signal, 'No answer.');
    if (previous.calendarStatus !== 'refreshing') return previous;
    try { return await widgetJsonReceipt<unknown>(url + (url.includes('?') ? '&' : '?') + 'wait=1', signal, 'No answer.'); }
    catch (error) { signal.throwIfAborted(); return { ...previous, calendarStatus: 'cached-on-outage' }; }
  })()));
  if (answers.every(answer => answer.status === 'rejected')) throw new Error('The calendars did not answer.');
  const sources: Record<string, unknown> = {}, missing: Answer['missing'] = [], prior: Answer['prior'] = [], partial: Answer['partial'] = [], soon = Date.now() + 8 * 86_400_000;
  answers.forEach((answer, index) => {
    const source = reads[index][0];
    if (answer.status === 'fulfilled') {
      sources[source] = answer.value.value;
      if (answer.value.calendarStatus === 'cached-on-outage' || answer.value.calendarStatus === 'refreshing') prior.push(source);
      if (source === 'watched' && Array.isArray((answer.value.value as { unavailable?: unknown[] })?.unavailable) && (answer.value.value as { unavailable: unknown[] }).unavailable.length) partial.push(source);
    } else missing.push(source);
  });
  // Only what the coming week needs is kept: the full week of company reports is long.
  const plan = sources as PlanSources;
  if (Array.isArray(plan.earnings)) plan.earnings = plan.earnings.map(({ symbol, name, isoDate, epsEst, time, marketCap, retrievedAt, source, estimated,
    epsForecast, epsCurrency, forecastConflict, isFallback, epsBasis, fiscalQuarterEnding }) =>
  ({     symbol, name, isoDate, epsEst, time, marketCap, retrievedAt, source, estimated,
    epsForecast, epsCurrency, forecastConflict, isFallback, epsBasis, fiscalQuarterEnding   }));
  if (plan.flows?.flows) plan.flows = { flows: plan.flows.flows.filter(flow => flow.nextRunAt && flow.nextRunAt < soon).map(({ id, name, nextRunAt }) => ({ id, name, nextRunAt })) };
  if (plan.predictions?.predictions) plan.predictions = { predictions: plan.predictions.predictions.filter(item => Date.parse(item.horizon || '') < soon).map(({ predictionId, question, horizon, status, resolved, supersededBy, answers: chances }) => ({ predictionId, question, horizon, status, resolved, supersededBy, answers: chances })) };
  return { sources: plan, missing, prior, partial };
}

export default React.memo(function TodayWidget({ variant, refreshKey = 0, onEmpty, beside = [] }: FeatureWidgetProps) {
  const openWindow = useAppStore(state => state.openWindow);
  const symbols = useWidgetWatchlist().slice(0, 24);
  const read = useWidgetRead<Answer>(watchlistCacheKey('today', symbols), (signal, refresh) => readPlan(symbols, signal, refresh), { refreshKey, freshMs: 10 * 60_000, refreshWhileVisible: true });
  const days = useMemo(() => read.value ? planDays(beside.includes('predictions') ? { ...read.value.sources, predictions: undefined } : read.value.sources) : [], [read.value, beside]);
  useReportEmpty(read.state === 'failed' ? false : read.value ? !days.length && !read.value.missing.length && !read.value.prior?.length && !read.value.partial?.length : null, onEmpty);
  let room = variant === 'detail' ? 14 : 5;
  return <section className="cw-card cw-today" aria-label="Today widget">
    <WidgetHead title="The week ahead" onOpen={() => openWindow('alco', 'Stock Desk')} openLabel="Open the calendar in Stock Desk" />
    {!read.value ? read.state === 'failed' ? <WidgetProblem onRetry={read.retry}>{read.problem}</WidgetProblem> : <WidgetWaiting label="Reading the calendars" rows={5} height={48} />
      : days.length ? days.map(day => {
        const items = day.items.slice(0, Math.max(0, room)); room -= items.length;
        return items.length ? <div key={day.day} className="cw-day"><h3>{day.label}</h3><ul>{items.map(item => <li key={item.key}><button type="button" onClick={() => openWindow(item.open.app, item.open.title, item.open.data)}>
          <strong>{item.title}</strong><small>{planWords(item)}</small></button></li>)}</ul></div> : null;
      }) : <p className="cw-quiet">No dated items in the available calendars for the next seven days.</p>}
    {read.value && read.state === 'failed' && <p className="cw-quiet">Calendar refresh failed. Showing the previous schedules. <button type="button" className="cw-inline" onClick={read.retry}>Try again</button></p>}
    {read.value && read.refreshing && <p className="cw-quiet">Checking the calendars…</p>}
    {read.value && !!read.value.prior?.length && <p className="cw-quiet">Previous schedules for {read.value.prior.map(name => SOURCES[name]).join(', ')}. <button type="button" className="cw-inline" onClick={read.retry}>Check again</button></p>}
    {read.value && !!read.value.partial?.length && <p className="cw-quiet">Some watched companies could not be checked.</p>}
    {read.value && read.value.missing.length > 0 && <p className="cw-quiet">No answer for {read.value.missing.map(name => SOURCES[name]).join(', ')}. <button type="button" className="cw-inline" onClick={read.retry}>Try again</button></p>}
  </section>;
});
