/** The US Treasury yield curve from official daily H.15 series via FRED (24 Nov 2026): eight maturities, one
 * series per request, about 400 days of observations. Dated observations, never quotes. A curve uses only dates on which all
 * eight maturities were published; comparisons are the nearest such dates on or before one month and one year earlier. */
export const CURVE_TENORS = [
  { id: 'DGS1MO', tenor: '1M', years: 1 / 12 }, { id: 'DGS3MO', tenor: '3M', years: 0.25 }, { id: 'DGS6MO', tenor: '6M', years: 0.5 },
  { id: 'DGS1', tenor: '1Y', years: 1 }, { id: 'DGS2', tenor: '2Y', years: 2 }, { id: 'DGS5', tenor: '5Y', years: 5 },
  { id: 'DGS10', tenor: '10Y', years: 10 }, { id: 'DGS30', tenor: '30Y', years: 30 },
] as const;
export type CurvePoint = { tenor: string; years: number; value: number };
export type Curve = { label: string; date: string; points: CurvePoint[] };
export type YieldCurve = { curves: Curve[]; spreads: Array<{ id: string; label: string; value: number; inverted: boolean }>; source: string; sourceUrl: string; note: string };

/** Dates on which every maturity was published, from one observation list per series (FRED's own missing-value
 * markers are already dropped by the series reader, so a gap is simply an absent date). */
export function curveRowsFromSeries(series: Record<string, Array<{ date: string; value: number }>>) {
  const byTenor = CURVE_TENORS.map((tenor) => new Map((series[tenor.id] || []).filter((point) => Number.isFinite(point.value)).map((point) => [point.date, point.value])));
  if (byTenor.some((points) => !points.size)) throw Error('FRED did not return every Treasury maturity.');
  return [...byTenor[0].keys()].filter((date) => byTenor.every((points) => points.has(date))).sort()
    .map((date) => ({ date, points: CURVE_TENORS.map((tenor, index) => ({ tenor: tenor.tenor, years: tenor.years, value: byTenor[index].get(date)! })) }));
}

const daysBefore = (date: string, days: number) => new Date(Date.parse(date + 'T12:00:00Z') - days * 86_400_000).toISOString().slice(0, 10);
/** Latest, about one month earlier and about one year earlier, with the 10Y−2Y and 10Y−3M spreads of the latest curve. */
export function yieldCurveSnapshot(rows: Array<{ date: string; points: CurvePoint[] }>): YieldCurve {
  const sorted = [...rows].sort((a, b) => a.date.localeCompare(b.date)), latest = sorted.at(-1);
  if (!latest) throw Error('No complete Treasury curve was published in the window.');
  const onOrBefore = (date: string) => [...sorted].reverse().find((row) => row.date <= date);
  const month = onOrBefore(daysBefore(latest.date, 30)), year = onOrBefore(daysBefore(latest.date, 365));
  const at = (tenor: string) => latest.points.find((point) => point.tenor === tenor)!.value;
  const spread = (id: string, long: string, short: string) => { const value = Math.round((at(long) - at(short)) * 100) / 100; return { id, label: `${long} − ${short}`, value, inverted: value < 0 }; };
  return {
    curves: [{ label: 'Latest', ...latest }, ...(month ? [{ label: 'One month earlier', ...month }] : []), ...(year ? [{ label: 'One year earlier', ...year }] : [])],
    spreads: [spread('10y2y', '10Y', '2Y'), spread('10y3m', '10Y', '3M')],
    source: 'Federal Reserve H.15 via FRED', sourceUrl: 'https://fred.stlouisfed.org/series/DGS10',
    note: 'Market yields on Treasury securities at constant maturity, daily, in percent. Published observations, not live quotes; the latest date is the last business day reported.',
  };
}
