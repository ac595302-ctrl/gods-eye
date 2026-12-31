import type { AutoscaleInfo, IPrimitivePaneView, ISeriesApi, ISeriesPrimitive, ISeriesPrimitiveAxisView, LineData, SeriesAttachedParameter, Time, UTCTimestamp, WhitespaceData } from 'lightweight-charts';
import { bollingerBands, exponentialAverage, lastKnown, macd, relativeStrength, sessionDay, simpleAverage, volumeWeightedPrice, type IndicatorBar, type Maybe } from '../../shared/chartIndicators';
import { lookColour } from '../../../../platform/theme/appLook';
import type { ThemeName } from '../../../../platform/theme/themeColour';
import { isRetired, type ChartState } from './chartState';
import { BOLLINGER_PERIOD, BOLLINGER_WIDTH, MACD_PERIODS, RSI_PERIOD, type ChartSetup } from './chartSetup';

/** One indicator as the legend, Ask AI and "Why it moved" read it: its name, colour and the latest value. */
export interface IndicatorReading { id: string; name: string; colour: string; value: Maybe; unit: 'price' | 'index'; note?: string }
const AVERAGE_COLOURS = ['#8cc6ff', '#f0b56e', '#e58fb8', '#9fdc9a', '#d8d0a6'];
const RSI_COLOUR = '#b9a4ff', BAND_COLOUR = '#a9bfd8', VWAP_COLOUR = '#f2a38c', MACD_COLOUR = '#8cc6ff', SIGNAL_COLOUR = '#f0b56e';

type Plan = { id: string; name: string; colour: string; unit: 'price' | 'index'; note?: string; lines: Array<{ values: Maybe[]; colour: string; width?: 1 | 2 }>; pane?: 'rsi' | 'macd'; histogram?: Maybe[] };

/** Every chosen indicator from the chart's own bars and the earlier bars before them. Pure: no drawing here. */
export function planIndicators(rows: readonly IndicatorBar[], history: readonly IndicatorBar[], setup: ChartSetup, daily: boolean, paint: (colour: string) => string, dayOf?:(time:number)=>string, issue?: string): Plan[] {
  if (!rows.length) return [];
  const before = daily ? history.filter((bar) => bar.time < rows[0].time) : [], bars = [...before, ...rows], closes = bars.map((bar) => bar.close);
  const shown = (values: Maybe[]) => values.slice(before.length), unit = daily ? 'day' : 'bar', plans: Plan[] = [];
  let next = 0;
  const colour = () => paint(AVERAGE_COLOURS[next++ % AVERAGE_COLOURS.length]);
  const short = (values: Maybe[], period: number) => lastKnown(values) === null ? `needs ${period} ${unit}s` : undefined;
  for (const [kind, periods] of [['simple', setup.simple], ['exponential', setup.exponential]] as const) for (const period of periods) {
    const values = shown(kind === 'simple' ? simpleAverage(closes, period) : exponentialAverage(closes, period)), tint = colour();
    plans.push({ id: `${kind}-${period}`, name: `${period}-${unit} ${kind === 'exponential' ? 'exponential ' : ''}average`, colour: tint, unit: 'price', note: short(values, period), lines: [{ values, colour: tint, width: 2 }] });
  }
  if (setup.bollinger) {
    const bands = bollingerBands(closes, BOLLINGER_PERIOD, BOLLINGER_WIDTH), tint = paint(BAND_COLOUR);
    plans.push({ id: 'bollinger', name: `Bollinger bands, ${BOLLINGER_PERIOD} ${unit}s`, colour: tint, unit: 'price', note: short(shown(bands.upper), BOLLINGER_PERIOD), lines: [{ values: shown(bands.upper), colour: tint, width: 1 }, { values: shown(bands.lower), colour: tint, width: 1 }] });
  }
  if (setup.vwap) {
    const tint = paint(VWAP_COLOUR), values = daily ? [] : volumeWeightedPrice(rows, dayOf);
    // Missing volume is not a zero-volume observation. After a gap the running
    // session total cannot be reconstructed until the next day's reset.
    const session = dayOf ?? sessionDay;
    let missingDay: string | undefined;
    values.forEach((_, index) => {
      const row = rows[index], date = session(row.time);
      if (!Number.isFinite(row.volume)) missingDay = date;
      if (date === missingDay) values[index] = null;
    });
    plans.push({ id: 'vwap', name: 'Volume-weighted price', colour: tint, unit: 'price', note: daily ? 'shows on 1D' : values.at(-1) == null ? rows.some(row => Number.isFinite(row.volume)) ? 'incomplete session volume' : 'this source has no volume' : undefined, lines: daily ? [] : [{ values, colour: tint, width: 2 }] });
  }
  if (setup.rsi) {
    const tint = paint(RSI_COLOUR), values = shown(relativeStrength(closes, RSI_PERIOD));
    plans.push({ id: 'rsi', name: `RSI, ${RSI_PERIOD} ${unit}s`, colour: tint, unit: 'index', note: short(values, RSI_PERIOD + 1), lines: [{ values, colour: tint, width: 2 }], pane: 'rsi' });
  }
  if (setup.macd) {
    const result = macd(closes, ...MACD_PERIODS), tint = paint(MACD_COLOUR);
    plans.push({ id: 'macd', name: `MACD ${MACD_PERIODS.join(', ')}`, colour: tint, unit: 'price', note: short(shown(result.signal), MACD_PERIODS[1] + MACD_PERIODS[2] - 1), pane: 'macd', histogram: shown(result.histogram),
      lines: [{ values: shown(result.line), colour: tint, width: 2 }, { values: shown(result.signal), colour: paint(SIGNAL_COLOUR), width: 1 }] });
  }
  return plans.map(plan => {
    const overflow = [...plan.lines.map(line => line.values), plan.histogram ?? []]
      .some(values => values.some(value => value != null && !Number.isFinite(value)));
    if (!issue && !overflow) return plan;
    return {...plan, lines: [], histogram: undefined, pane: undefined, note: issue ?? 'Outside numeric range'};
  });
}

export function indicatorReadings(plans: readonly Plan[]): IndicatorReading[] {
  return plans.map(({id, name, colour, unit, lines, note}) => {
    const latest = lines[0]?.values.at(-1);
    const value = !note && latest != null && Number.isFinite(latest) ? latest : null;
    return {id, name, colour, unit, value, note: note ?? (value === null ? 'No value on latest bar' : undefined)};
  });
}


/** The quiet zone between 30 and 70, with its two limits named on the axis. */
class RsiZone implements ISeriesPrimitive<Time> {
  private series: ISeriesApi<'Line'> | null = null;
  constructor(private readonly fill: string, private readonly ink: string) {}
  attached(param: SeriesAttachedParameter<Time>) { this.series = param.series as ISeriesApi<'Line'>; }
  detached() { this.series = null; }
  paneViews(): IPrimitivePaneView[] {
    return [{ zOrder: () => 'bottom', renderer: () => ({ draw: (target) => target.useBitmapCoordinateSpace(({ context, bitmapSize, verticalPixelRatio }) => {
      const top = this.series?.priceToCoordinate(70), foot = this.series?.priceToCoordinate(30);
      if (top == null || foot == null) return;
      context.fillStyle = this.fill; context.fillRect(0, top * verticalPixelRatio, bitmapSize.width, (foot - top) * verticalPixelRatio);
    }) }) }];
  }
  priceAxisViews(): ISeriesPrimitiveAxisView[] {
    return [70, 30].map((level) => ({ coordinate: () => this.series?.priceToCoordinate(level) ?? -100, text: () => String(level), textColor: () => this.ink, backColor: () => 'transparent', tickVisible: () => false }));
  }
}

const points = (times: readonly UTCTimestamp[], values: readonly Maybe[]): Array<LineData<Time> | WhitespaceData<Time>> => times.map((time, index) => !Number.isFinite(values[index]) ? { time } : { time, value: values[index]! });
/** Draws the plans on an open chart; `remove` takes exactly these lines away again. */
export function drawIndicators(state: ChartState, plans: Plan[], look: ThemeName): () => void {
  const { chart, library, times } = state, added: Array<ISeriesApi<'Line'> | ISeriesApi<'Histogram'>> = [], quiet = { lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false };
  const price = state.candles.options().priceFormat;
  for (const plan of plans) if (!plan.pane) for (const line of plan.lines) {
    const series = chart.addSeries(library.LineSeries, { ...quiet, color: line.colour, lineWidth: line.width || 2, priceFormat: price });
    series.setData(points(times, line.values)); added.push(series);
  }
  let pane = 1;
  for (const plan of plans) if (plan.pane) {
    const index = pane++;
    if (plan.histogram) {
      const bars = chart.addSeries(library.HistogramSeries, { lastValueVisible: false, priceLineVisible: false, priceFormat: price, base: 0 }, index);
      bars.setData(times.map((time, at) => !Number.isFinite(plan.histogram![at]) ? { time } : { time, value: plan.histogram![at]!, color: plan.histogram![at]! >= 0 ? '#6fd6a066' : '#f08a9b66' })); added.push(bars);
    }
    for (const line of plan.lines) {
      const series = chart.addSeries(library.LineSeries, { ...quiet, color: line.colour, lineWidth: line.width || 2,
        ...(plan.pane === 'rsi' ? { autoscaleInfoProvider: (): AutoscaleInfo => ({ priceRange: { minValue: 0, maxValue: 100 } }), priceFormat: { type: 'custom' as const, minMove: 0.01, formatter: (value: number) => value.toFixed(1), tickmarksFormatter: (values: number[]) => values.map(() => '') } } : { priceFormat: price }) }, index);
      series.setData(points(times, line.values)); added.push(series);
      if (plan.pane === 'rsi') series.attachPrimitive(new RsiZone(lookColour('#8cb4e612', 'surface', look), lookColour('#90a8be', 'ink', look)));
    }
    chart.panes()[index]?.setStretchFactor(0.24);
  }
  if (pane > 1) chart.panes()[0]?.setStretchFactor(1);
  return () => { if (isRetired(chart)) return; for (const series of added) chart.removeSeries(series); };
}
