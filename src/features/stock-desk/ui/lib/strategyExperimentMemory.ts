import {consistentSources} from '../../shared/strategyReceipt';
import type { AppMemoryContract } from '../../../../platform/memory/adapter/appDataAdapter';
import { listRetainedAppRecords, receiveAppRecord, type ReceivedAppRecord, type RetainedAppRecordRef } from '../../../../platform/memory/adapter/appDataReceiver';
import { normalizeInstrumentSymbol } from '../../shared/instrumentKey';
import { describePortfolio, describeStrategyRules } from '../../shared/strategyRecipes';
import type { StrategyRun } from './strategyRuns';

/** Strategy Lab's saved experiments in Unified Memory (gap 7, 18 Dec 2026). A saved run is one record per run ID that
 * holds the complete run: its inputs, months, thesis, data fingerprint, every curve point and its closed trades. The Lab
 * reads its saved runs back from Memory; the device list is a cache. Earlier records kept a thinned curve and no trades;
 * they stay readable in Unified Files. A local run can still be saved explicitly. A deleted run is withdrawn
 * from Memory (restorable from Trash), so it does not come back on the next read. */
export const STRATEGY_EXPERIMENTS_FEATURE = 'strategy-experiments';
export const STRATEGY_EXPERIMENT_TYPE = 'strategy_experiment';
export const STRATEGY_EXPERIMENT_SCHEMA = 'gods-eye.strategy-experiment/v2';
/** The record's bound. The app's local copy refuses records over 1 MiB, and then nothing reaches Memory. */
export const STRATEGY_EXPERIMENT_BYTES = 900_000;
/** How many saved experiments the Lab reads back from Memory when it opens. */
export const STRATEGY_EXPERIMENT_READ_LIMIT = 24;
/** Runs this device has seen complete in Memory (sent from here or read back), by run ID. They are not read again. */
export const STRATEGY_RUNS_SENT_KEY = 'gods-eye:stock-desk:strategy-runs-sent:v2';
export const strategyExperimentMemory = (): AppMemoryContract => ({ record: 'calculation_receipt', labels: ['Stock Desk', 'Strategy experiment'], titleFields: ['content.title'] });

const SYMBOL = /^[A-Z0-9.\-^=]{1,24}$/;
const record = (value: unknown): Record<string, any> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : {};
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).byteLength;
const pct = (n: number) => `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`;
const ownId = (ref: Pick<RetainedAppRecordRef, 'sourceId'>) => ref.sourceId.slice(`wm_app_data_${STRATEGY_EXPERIMENTS_FEATURE}_`.length);

function content(run: StrategyRun, trades: StrategyRun['result']['trades'], omitted: number) {
  const thesis = run.thesis?.trim(), left = (run.tradesOmitted || 0) + omitted;
  const kept: StrategyRun = { ...run, ...(thesis ? { thesis } : {}), result: { ...run.result, trades }, ...(left ? { tradesOmitted: left } : {}) };
  if (!thesis) delete kept.thesis;
  if (!left) delete kept.tradesOmitted;
  return {
    schema: STRATEGY_EXPERIMENT_SCHEMA,
    title: `Strategy experiment: ${run.symbols.join(', ')}`,
    summary: `${thesis ? `Thesis: ${thesis}${/[.!?]$/.test(thesis) ? '' : '.'} ` : ''}Rules: ${run.portfolio ? describePortfolio(run.portfolio) : describeStrategyRules(run.rules)}. Measured ${pct(run.result.returnPct)} against ${pct(run.result.benchmarkPct)} for buy and hold, with a ${run.result.maxDrawdownPct.toFixed(1)}% maximum drawdown. Measured history, not a forecast.`,
    symbols: run.symbols,
    // A calendar and provider symbol do not certify an exchange listing.
    instruments: run.symbols.map((symbol,i) => ({ symbol: normalizeInstrumentSymbol(symbol), providerNamespace: 'provider:yahoo-finance', listing: 'unresolved',
      ...(run.history?{currency:run.history[i].currency,instrumentType:run.history[i].instrumentType}:{}) })),
    rules: run.portfolio ?? run.rules,
    createdAt: run.createdAt,
    source: run.source,
    dataHash: run.dataHash,
    inputHash: run.inputHash,
    ...(finite(run.months) ? { months: run.months } : {}),
    window: { startTime: run.result.startTime, endTime: run.result.endTime, observations: run.result.observations },
    metrics: { returnPct: run.result.returnPct, benchmarkPct: run.result.benchmarkPct, maxDrawdownPct: run.result.maxDrawdownPct, costs: run.result.costs, closedTrades: run.result.trades.length + (run.tradesOmitted || 0) },
    checks: run.report,
    assumptions: run.result.assumptions,
    ...(left ? { omitted: `The oldest ${left} closed ${left === 1 ? 'trade was' : 'trades were'} left out to keep this record under ${STRATEGY_EXPERIMENT_BYTES.toLocaleString('en-US')} bytes. The measured totals include ${left === 1 ? 'it' : 'them'}.` } : {}),
    run: kept,
  };
}

/** The record for one run: the whole run, or, over the bound, the run with its newest closed trades that fit and a note
 * naming how many older ones were left out. Null when even the run without trades is over the bound. */
export function strategyExperimentItem(run: StrategyRun) {
  if(run.history!==undefined&&!consistentSources(run.history,run.symbols,run.result,run.createdAt))return null;
  const trades = run.result.trades, item = (kept: typeof trades, omitted: number) => ({ id: run.id, type: STRATEGY_EXPERIMENT_TYPE, scope: 'strategy-run:' + run.id, content: content(run, kept, omitted) });
  const whole = item(trades, 0);
  if (bytes(whole) <= STRATEGY_EXPERIMENT_BYTES) return whole;
  // The largest number of newest trades that fits.
  let low = 0, high = trades.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (bytes(item(trades.slice(trades.length - middle), trades.length - middle)) <= STRATEGY_EXPERIMENT_BYTES) low = middle; else high = middle - 1;
  }
  const bounded = item(trades.slice(trades.length - low), trades.length - low);
  return bytes(bounded) <= STRATEGY_EXPERIMENT_BYTES ? bounded : null;
}

const validCurve = (value: unknown) => Array.isArray(value) && value.length > 0 && value.every((point) => finite(record(point).time) && finite(record(point).equity) && finite(record(point).benchmark));
const validTrades = (value: unknown) => Array.isArray(value) && value.every((trade) => typeof record(trade).symbol === 'string' && ['entryTime', 'exitTime', 'entryPrice', 'exitPrice', 'netPnl'].every((key) => finite(record(trade)[key])));
/** The saved run in a retained record, checked field by field. Earlier records (a summary and a thinned curve) and any
 * other format answer null: they are not turned into a run with invented trades. */
export function decodeStrategyExperiment(payload: unknown, expectedSourceId?:string): StrategyRun | null {
  const root = record(payload), saved = record(root.content);
  if (saved.schema !== STRATEGY_EXPERIMENT_SCHEMA) return null;
  const run = record(saved.run), result = record(run.result);
  if (typeof run.id !== 'string' || run.id !== root.id || !finite(run.createdAt)) return null;
  if (!Array.isArray(run.symbols) || !run.symbols.length || run.symbols.length > 8 || !run.symbols.every((symbol: unknown) => typeof symbol === 'string' && SYMBOL.test(symbol))) return null;
  if (!Object.keys(record(run.rules)).length || (run.portfolio !== undefined && !Object.keys(record(run.portfolio)).length)) return null;
  if (!['dataHash', 'inputHash', 'source'].every((key) => typeof run[key] === 'string')) return null;
  if ((run.months !== undefined && !finite(run.months)) || (run.thesis !== undefined && (typeof run.thesis !== 'string' || run.thesis.length > 1500))) return null;
  if (run.tradesOmitted !== undefined && !(Number.isSafeInteger(run.tradesOmitted) && run.tradesOmitted > 0)) return null;
  if (run.report !== undefined && !Object.keys(record(run.report)).length) return null;
  if (!validCurve(result.curve) || !validTrades(result.trades) || !Array.isArray(result.assumptions)) return null;
  if (!['returnPct', 'benchmarkPct', 'maxDrawdownPct', 'costs', 'openPositions', 'initialCapital', 'startTime', 'endTime', 'observations'].every((key) => finite(result[key]))) return null;
  if (result.winRatePct !== null && !finite(result.winRatePct)) return null;
  if(expectedSourceId!==undefined&&expectedSourceId!=='wm_app_data_'+STRATEGY_EXPERIMENTS_FEATURE+'_'+run.id)return null;
  if(run.history!==undefined&&!consistentSources(run.history,run.symbols,result as StrategyRun['result'],run.createdAt))return null;
  return run as StrategyRun;
}

export interface StrategyExperimentReadDeps {
  list(input: { limit: number; topic: string; signal?: AbortSignal }): Promise<RetainedAppRecordRef[]>;
  receive<T>(ref: RetainedAppRecordRef, decode: (payload: unknown) => T | null, signal?: AbortSignal): Promise<ReceivedAppRecord<T>>;
}
const readDefaults: StrategyExperimentReadDeps = { list: (input) => listRetainedAppRecords(STRATEGY_EXPERIMENTS_FEATURE, input), receive: receiveAppRecord };

/** The newest saved experiments in Memory (at most 24). Runs in `known` are not read again: a run's measured content does
 * not change. Three reads at a time; no provider or model call. */
export async function readRetainedStrategyRuns(known: ReadonlySet<string>, deps: StrategyExperimentReadDeps = readDefaults, signal?: AbortSignal) {
  const refs = await deps.list({ limit: STRATEGY_EXPERIMENT_READ_LIMIT, topic: STRATEGY_EXPERIMENT_TYPE, signal });
  const runs: StrategyRun[] = [], summaryOnly: string[] = [], unavailable: string[] = [];
  const wanted = refs.filter((ref) => !known.has(ownId(ref)));
  for (let at = 0; at < wanted.length; at += 3) {
    for (const received of await Promise.all(wanted.slice(at, at + 3).map((ref) => deps.receive(ref, payload=>decodeStrategyExperiment(payload,ref.sourceId), signal)))) {
      signal?.throwIfAborted();
      if (received.status === 'received') runs.push(received.value);
      else (received.status === 'unsupported' ? summaryOnly : unavailable).push(ownId(received.ref));
    }
  }
  return { runs, summaryOnly, unavailable, retainedIds: refs.map(ownId), more: refs.length >= STRATEGY_EXPERIMENT_READ_LIMIT };
}

/** One list: the device's runs in their order, then the runs read from Memory that the device does not hold, newest
 * first. Each run appears once. */
export function mergeStrategyRuns(local: readonly StrategyRun[], retained: readonly StrategyRun[]) {
  const here = new Set(local.map((run) => run.id)), more = new Map<string, StrategyRun>();
  for (const run of retained) if (!here.has(run.id) && !more.has(run.id)) more.set(run.id, run);
  return [...local, ...[...more.values()].sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id))];
}

type SentStorage = Pick<Storage, 'getItem' | 'setItem'>;
const readSent = (storage: SentStorage): Record<string, number> => { try { const value = JSON.parse(storage.getItem(STRATEGY_RUNS_SENT_KEY) || '{}'); return value && typeof value === 'object' && !Array.isArray(value) ? value : {}; } catch { return {}; } };
/** Notes a run as complete in Memory. At most 200 are remembered, the most recent kept. */
export function markStrategyRunSent(storage: SentStorage, id: string, at: number) {
  const next = Object.entries({ ...readSent(storage), [id]: at }).sort((a, b) => b[1] - a[1]).slice(0, 200);
  try { storage.setItem(STRATEGY_RUNS_SENT_KEY, JSON.stringify(Object.fromEntries(next))); } catch { /* the note only saves a read */ }
}
export const strategyRunsSent = (storage: SentStorage) => new Set(Object.keys(readSent(storage)));
