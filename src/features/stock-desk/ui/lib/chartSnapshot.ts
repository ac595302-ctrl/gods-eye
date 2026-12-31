import { describeDrawing, trendPriceAt, type ChartDrawing } from '../../shared/chartDrawings';
import { priceCalendar, type PriceEvidence } from '../../shared/priceComparison';
import type { ComparedLine } from '../components/MarketChart';
import type { IndicatorReading } from './chartIndicatorLayer';
import type { ChartRange } from './chartSetup';
import type { ChartState } from './chartState';

const finite = (value: number) => Number.isFinite(value) ? value : null;

/** What Ask AI receives about the chart on screen: its range and source, the last bar, each indicator with its latest
 * value, the comparison and the operator's drawings. Values that could not be calculated say why. */
export function chartSnapshot(symbol: string, range: ChartRange|'pinned', state: ChartState, readings: IndicatorReading[], compared: ComparedLine[], drawings: ChartDrawing[], context:{peerKey:string;prior?:PriceEvidence;priorBars:number}) {
  const day=priceCalendar(state.evidence.zone);
  const iso=(n:number)=>new Date(n*1000).toISOString();
  const first = state.rows[0], last = state.rows[state.rows.length - 1];
  const issue = state.measurementIssue ?? (state.evidence.conflicts || state.evidence.rejected ? 'Incomplete price history' : undefined);
  const lines = issue ? [] : compared.filter(line => !line.evidence.conflicts && !line.evidence.rejected &&
    [line.percent, line.drawdown, line.start, line.end].every(Number.isFinite));
  return {
    // An ephemeral reference to the exact already-painted response. Strip it from passive research and workspace snapshots.
    sourceRead: issue ? undefined : state.sourceRead,
    symbol, range, bars: state.daily ? 'daily' : 'five-minute', from: day(first.time), to: day(last.time), source: state.source,
    requested: {from:iso(state.from),to:iso(state.to)}, observed:{from:iso(first.time),to:iso(last.time),count:state.rows.length},
    evidence:state.evidence, warmUp: {bars:context.priorBars,evidence:context.prior},
    omittedPeers:context.peerKey.split(' ').filter(s=>s&&!lines.some(c=>c.symbol===s)),
    last: { day: day(last.time), timestamp:iso(last.time), open: last.open, high: last.high, low: last.low, close: last.close, volume: last.volume ?? null },
    changePercent: !issue && first.close > 0 && state.rows.length > 1 ? finite((last.close / first.close - 1) * 100) : null,
    indicators: readings.map(item => issue || item.note || item.value == null || !Number.isFinite(item.value)
      ? { name: item.name, missing: issue || item.note || 'No qualified value on latest bar' }
      : { name: item.name, latest: item.value }),
    compared: lines.map((line) => ({ symbol: line.symbol, changePercent: finite(line.percent), since: line.since,
      through:line.through, matchedDates:line.shared, available:line.available,
      firstPrice:line.start, lastPrice:line.end, drawdownPercent:finite(line.drawdown), evidence:line.evidence })),
    operatorDrawings: drawings.slice(-24).map((item) => {
      const now = item.kind === 'trend' ? trendPriceAt(item.points[0], item.points[1], last.time) : null;
      return { drawing: describeDrawing(item), drawnOn: item.createdAt.slice(0, 10), ...(now !== null && Number.isFinite(now) ? { lineAtLastBar: finite(now) } : {}) };
    }),
    note: issue ? issue + '. Only valid observations are shown. Changes and indicators are withheld.' :
      'Changes use provider prices in the source currency. The latest bar may be incomplete. Comparisons use shared local dates only. Indicators may include earlier bars. Annotations belong to the operator.',
  };
}
export type ChartSnapshot = ReturnType<typeof chartSnapshot>;

/** Only an explicit Terminal selection can send personal annotations. */
export function withoutAnnotations({ operatorDrawings: _private, sourceRead: _receiptInput, ...prices }:ChartSnapshot) {
  return prices;
}
