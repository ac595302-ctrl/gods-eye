import { noJson } from '../../../../shared/noJson';
import { useEffect, useState } from 'react';
import { retainMarketRead } from './retainMarketReads';

/** Official daily and monthly series (FRED and its sources). These are dated observations, never quotes: indexes,
 * yields, the dollar and oil have no free real-time source, so Stock Desk shows their published values with dates. */
export type MacroObservation = { date: string; value: number };
export type MacroSeries = {
  id: string; label: string; unit: string; frequency: string; why: string; source: string; sourceUrl: string;
  status: string; refreshFailed?: boolean; latest?: MacroObservation; previous?: MacroObservation; observations: MacroObservation[];
  /** The publisher's licence and when the desk read the series. */
  licence?: string; retrievedAt?: string;
};

const FRESH_MS = 15 * 60_000;
let cached: { at: number; rows: MacroSeries[] } | null = null;
let inflight: Promise<MacroSeries[]> | null = null;
const listeners = new Set<(rows: MacroSeries[]) => void>();

/** One read shared by the macro cards, the Terminal and automation, bounded by its own 40 s timeout so that one
 * closing view never cancels another's read. A refresh keeps a series' previous observation when the source fails. */
export function readOfficialMacro(options: { refresh?: boolean } = {}): Promise<MacroSeries[]> {
  if (!options.refresh && cached && Date.now() - cached.at < FRESH_MS) return Promise.resolve(cached.rows);
  if (inflight && !options.refresh) return inflight;
  const previous = cached?.rows || [];
  const request = fetch('/api/alt/macro' + (options.refresh ? '?refresh=1' : ''), { signal: AbortSignal.timeout(40_000), credentials: 'same-origin' })
    .then(async (response) => {
      if (!response.ok) throw Error('Macro sources unavailable.');
      const data = await response.json();
      if (!Array.isArray(data?.rows)) throw Error('Macro source response was not a series list.');
      const rows = (data.rows as MacroSeries[]).map((row) => {
        const prior = previous.find((candidate) => candidate.id === row.id);
        return row.status === 'unavailable' && prior?.latest ? { ...prior, refreshFailed: true } : row;
      });
      cached = { at: Date.now(), rows };
      retainMarketRead('/alt/macro', data);
      listeners.forEach((listener) => listener(rows));
      return rows;
    })
    .finally(() => { if (inflight === request) inflight = null; });
  inflight = request;
  return request;
}

export function macroSeries(rows: MacroSeries[] | undefined, id: string) {
  const row = rows?.find((candidate) => candidate.id === id);
  return row?.latest ? row : undefined;
}

/** The latest shared macro rows; reads once on mount and follows later refreshes. */
export function useOfficialMacro() {
  const [rows, setRows] = useState<MacroSeries[]>(() => cached?.rows || []);
  useEffect(() => {
    let active = true;
    listeners.add(setRows);
    readOfficialMacro().then((rows) => { if (active) setRows(rows); }).catch(() => undefined);
    return () => { active = false; listeners.delete(setRows); };
  }, []);
  return rows;
}

/** The Treasury yield curve (H.15 via FRED): latest, one month and one year earlier, with the 10Y−2Y and 10Y−3M spreads. */
export type CurvePoint = { tenor: string; years: number; value: number };
export type YieldCurve = { curves: Array<{ label: string; date: string; points: CurvePoint[] }>; spreads: Array<{ id: string; label: string; value: number; inverted: boolean }>;
  source: string; sourceUrl: string; note: string; retrievedAt: string; licence?: string };
let curveCache: { at: number; value: YieldCurve } | null = null;
export async function readYieldCurve(options: { refresh?: boolean } = {}): Promise<YieldCurve> {
  if (!options.refresh && curveCache && Date.now() - curveCache.at < FRESH_MS) return curveCache.value;
  const response = await fetch('/api/alt/yield-curve' + (options.refresh ? '?refresh=1' : ''), { signal: AbortSignal.timeout(30_000), credentials: 'same-origin' });
  const data = await response.json().catch(noJson);
  if (!response.ok || !Array.isArray(data?.curves)) throw Error(data?.error || 'The Treasury curve source is unavailable.');
  curveCache = { at: Date.now(), value: data as YieldCurve };
  retainMarketRead('/alt/yield-curve', data);
  return data as YieldCurve;
}

/** ECB reference rates for the cross matrix (adaptation plan §4 #15); retained as a market read like the curve. */
export type FxReference = { date: string; previousDate: string | null; currencies: string[]; perUsd: Record<string, number>; previousPerUsd: Record<string, number> | null;
  source: string; licence: string; note: string; retrievedAt: string };
let fxCache: { at: number; value: FxReference } | null = null;
export async function readFxReference(options: { refresh?: boolean } = {}): Promise<FxReference> {
  if (!options.refresh && fxCache && Date.now() - fxCache.at < FRESH_MS) return fxCache.value;
  const response = await fetch('/api/alt/fx-reference' + (options.refresh ? '?refresh=1' : ''), { signal: AbortSignal.timeout(30_000), credentials: 'same-origin' });
  const data = await response.json().catch(noJson);
  if (!response.ok || !Array.isArray(data?.currencies) || !data?.perUsd) throw Error(data?.error || 'The reference-rate source is unavailable.');
  fxCache = { at: Date.now(), value: data as FxReference };
  retainMarketRead('/alt/fx-reference', data);
  return data as FxReference;
}

/** The economic calendar (§4 #14): BLS releases with actual, prior and the prior month's revision; no consensus. */
export type FigureDisplay = 'change' | 'level' | 'pctChange';
export type ReleaseFigure = { series: string; label: string; unit: string; display: FigureDisplay; period: string; actual: number; prior: number; priorFirst?: number };
export type EconomicRelease = { name: string; at: string; day: string; status: 'released' | 'upcoming'; figures: ReleaseFigure[]; note?: string };
export type EconomicCalendar = { releases: EconomicRelease[]; source: string; licence: string; note: string; retrievedAt: string };
let calendarCache: { at: number; value: EconomicCalendar } | null = null;
export async function readEconomicCalendar(options: { refresh?: boolean } = {}): Promise<EconomicCalendar> {
  if (!options.refresh && calendarCache && Date.now() - calendarCache.at < FRESH_MS) return calendarCache.value;
  const response = await fetch('/api/alt/economic-calendar' + (options.refresh ? '?refresh=1' : ''), { signal: AbortSignal.timeout(60_000), credentials: 'same-origin' });
  const data = await response.json().catch(noJson);
  if (!response.ok || !Array.isArray(data?.releases)) throw Error(data?.error || 'The BLS release schedule is unavailable.');
  calendarCache = { at: Date.now(), value: data as EconomicCalendar };
  retainMarketRead('/alt/economic-calendar', data);
  return data as EconomicCalendar;
}
