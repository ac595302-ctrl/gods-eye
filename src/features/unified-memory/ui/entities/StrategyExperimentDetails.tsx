import {historyLabel} from '../../../stock-desk/shared/strategyReceipt';
import React, { useEffect, useState } from 'react';
import { receiveAppRecord } from '../../../../platform/memory/adapter/appDataReceiver';
import { decodeStrategyExperiment } from '../../../stock-desk/ui/lib/strategyExperimentMemory';
import type { StrategyRun } from '../../../stock-desk/ui/lib/strategyRuns';
import { describePortfolio, describeStrategyRules } from '../../../stock-desk/shared/strategyRecipes';
import { EquityCurve } from '../../../stock-desk/ui/components/StrategyEquityCurve';
import '../../../stock-desk/ui/strategyEquity.css';

/** A saved Strategy Lab run in Unified Files (18 Dec 2026): the run as measured, read from its own record with no
 * recalculation, provider or model call. Before this, the record view tried to read it as an Analytics receipt and said
 * the format could not be opened. A record saved before complete runs were kept (a summary and a thinned curve) shows
 * its summary and says so; it is never turned into a run with invented trades. */

/** How many closed trades the view lists; the record keeps them all and the source data download below has every one. */
const TRADES_SHOWN = 100;
const percent = (value: number) => `${value >= 0 ? '+' : ''}${value.toFixed(2)}%`;
const money = (value: number) => value.toLocaleString(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const day = (seconds: number) => new Date(seconds * 1000).toLocaleDateString();
/** The Lab's own words for its rules (its DECIDE step). */
function ruleText(run: StrategyRun) {
  return run.portfolio ? describePortfolio(run.portfolio) : describeStrategyRules(run.rules);
}

export default function StrategyExperimentDetails({ recordId, sourceId, namespace, summary }: { recordId: string; sourceId: string; namespace: string; summary: string }) {
  const [run, setRun] = useState<StrategyRun | null>(null);
  const [state, setState] = useState<'reading' | 'received' | 'older' | 'unavailable'>('reading');

  useEffect(() => {
    const owner = new AbortController();
    setRun(null);
    setState('reading');
    void receiveAppRecord({ recordId, sourceId, namespace, title: '' }, payload=>decodeStrategyExperiment(payload,sourceId), owner.signal)
      .then((received) => {
        if (owner.signal.aborted) return;
        if (received.status === 'received') { setRun(received.value); setState('received'); }
        else setState(received.status === 'unsupported' ? 'older' : 'unavailable');
      })
      .catch(() => { if (!owner.signal.aborted) setState('unavailable'); });
    return () => owner.abort();
  }, [recordId, sourceId, namespace]);

  if (state !== 'received' || !run) {
    return (
      <section aria-label="Saved strategy experiment">
        <h4>Strategy experiment</h4>
        {summary && state !== 'reading' && <p className="canonical-record-description">{summary}</p>}
        <p role={state === 'unavailable' ? 'alert' : 'status'}>
          {state === 'reading' ? 'Reading the saved run…'
            : state === 'older' ? 'This experiment was saved before complete runs were kept. Its summary and measured results are above; its trades were not kept.'
              : 'This saved run is unavailable. Its source may have been withdrawn.'}
        </p>
      </section>
    );
  }

  const { result } = run;
  const closed = result.trades.length + (run.tradesOmitted || 0);
  const newest = [...result.trades].sort((a, b) => b.exitTime - a.exitTime).slice(0, TRADES_SHOWN);
  const checks = run.report;
  return (
    <section className="canonical-construct canonical-strategy-run" aria-label="Saved strategy experiment">
      <h4>Strategy experiment</h4>
      {run.thesis && <p><strong>Thesis.</strong> {run.thesis}</p>}
      <EquityCurve result={result} />
      <dl>
        <dt>Rules</dt><dd>{ruleText(run)}</dd>
        <dt>Instruments</dt><dd>{run.symbols.join(', ')}</dd>
        <dt>Measured</dt><dd>{percent(result.returnPct)} against {percent(result.benchmarkPct)} for equal-weight buy and hold</dd>
        <dt>Largest fall</dt><dd>{percent(-Math.abs(result.maxDrawdownPct))} from a high</dd>
        <dt>Costs modelled</dt><dd>{money(result.costs)} on {money(result.initialCapital)} starting capital</dd>
        <dt>Closed trades</dt><dd>{closed.toLocaleString()}{result.winRatePct === null ? '' : ` · ${result.winRatePct.toFixed(0)}% closed with a gain`}{result.openPositions ? ` · ${result.openPositions} still open at the end` : ''}</dd>
        <dt>Window</dt><dd>{day(result.startTime)} to {day(result.endTime)} · {result.observations.toLocaleString()} daily observations{typeof run.months === 'number' ? ` · ${run.months} months asked` : ''}</dd>
        <dt>Data</dt><dd>{run.source} · data fingerprint {run.dataHash}</dd>
        <dt>Price history</dt><dd>{historyLabel(run.history)}</dd>
        <dt>Saved</dt><dd>{new Date(run.createdAt).toLocaleString()}</dd>
      </dl>
      {checks && (
        <details>
          <summary>Second-look checks on the same bars</summary>
          <dl>
            {checks.earlier && checks.recent && <><dt>Time split</dt><dd>{percent(checks.earlier.returnPct)} before {checks.splitTime ? day(checks.splitTime) : 'the split'}, {percent(checks.recent.returnPct)} after</dd></>}
            <dt>Higher costs</dt><dd>{percent(checks.costStress.returnPct)} with {checks.stressFeeBps} bps fees and {checks.stressSlippageBps} bps slippage</dd>
            {checks.perAsset.length > 1 && <><dt>Each instrument</dt><dd>{checks.perAsset.map((item) => `${item.symbol} ${percent(item.returnPct)}`).join(' · ')}</dd></>}
          </dl>
        </details>
      )}
      {newest.length > 0 && (
        <details>
          <summary>{newest.length < closed ? `The newest ${newest.length} of ${closed.toLocaleString()} closed trades` : `${closed.toLocaleString()} closed ${closed === 1 ? 'trade' : 'trades'}`}</summary>
          {run.tradesOmitted ? <p>The oldest {run.tradesOmitted.toLocaleString()} closed {run.tradesOmitted === 1 ? 'trade was' : 'trades were'} left out of this record to keep it within its size. The measured totals include {run.tradesOmitted === 1 ? 'it' : 'them'}.</p> : null}
          <ul>
            {newest.map((trade, index) => (
              <li key={`${trade.symbol}-${trade.entryTime}-${index}`}>
                <strong>{trade.symbol}</strong> · {day(trade.entryTime)} at {trade.entryPrice.toFixed(2)} to {day(trade.exitTime)} at {trade.exitPrice.toFixed(2)} · {trade.netPnl >= 0 ? 'gain' : 'loss'} {money(Math.abs(trade.netPnl))}
              </li>
            ))}
          </ul>
        </details>
      )}
      {result.assumptions.length > 0 && (
        <details>
          <summary>Assumptions</summary>
          <ul>{result.assumptions.map((item) => <li key={item}>{item}</li>)}</ul>
        </details>
      )}
    </section>
  );
}
