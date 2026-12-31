import React from 'react';
import type { StrategyDiagnostics as Diagnostics } from '../../shared/strategyDiagnostics';

const percent = (value: number) => `${value >= 0 ? '+' : ''}${value.toFixed(2)}%`;
const cost = (bps: number) => `${Number((bps / 100).toFixed(2))}%`;

/** Three checks of a finished run, made from the prices that it already has. */
export default function StrategyDiagnostics({ report, baseReturn }: { report: Diagnostics; baseReturn: number }) {
  const most = Math.max(1, ...report.perAsset.map(item => Math.abs(item.returnPct)));
  return (
    <section className="stock-strategy-checks" aria-label="Three checks of this result">
      <h3>Three checks of this result</h3>
      <div className="stock-check-grid">
        <article>
          <h4>In the first part and in the last part</h4>
          {report.earlier && report.recent ? <>
            <dl>
              <div><dt>First 70% of the time</dt><dd>{percent(report.earlier.returnPct)}</dd></div>
              <div><dt>Last 30%</dt><dd>{percent(report.recent.returnPct)}</dd></div>
            </dl>
            <p>Each part starts with cash. If you change the rules until both look good, this is no longer a test.</p>
          </> : <p>This needs 30 daily prices or more.</p>}
        </article>
        <article>
          <h4>With higher costs</h4>
          <dl>
            <div><dt>Your costs</dt><dd>{percent(baseReturn)}</dd></div>
            <div><dt>Higher costs</dt><dd>{percent(report.costStress.returnPct)}</dd></div>
          </dl>
          <p>Higher means a {cost(report.stressFeeBps)} fee and {cost(report.stressSlippageBps)} for a worse price, on each trade.</p>
        </article>
        <article>
          <h4>By asset</h4>
          <div className="stock-check-assets">
            {report.perAsset.map(item => (
              <div key={item.symbol}>
                <strong>{item.symbol}</strong>
                <span><i data-negative={item.returnPct < 0} style={{ width: `${Math.abs(item.returnPct) / most * 100}%` }} /></span>
                <b>{percent(item.returnPct)}</b>
              </div>
            ))}
          </div>
          <p>Each asset starts with the same amount.</p>
        </article>
      </div>
    </section>
  );
}
