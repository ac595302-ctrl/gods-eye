import LoadingSkeleton from '../../../../shared/ui/LoadingSkeleton';
import { SectionHead } from '../../../../shared/ui/hubParts';
import type { PortfolioRiskReport } from '../../shared/portfolioRisk';
import { money, names, percent } from '../lib/portfolioWords';
import { shortDay } from './LinePicture';

/** What the last year of daily closes says about today's holdings: size of the moves, the bad days, and which holdings
 * move together. Measures of the past, each with its common name in finance. */
export function PortfolioRisk({ report, loading, limit }: { report: PortfolioRiskReport | undefined; loading: boolean; limit: number }) {
  const history = report?.history;
  return <section aria-label="Risk">
    <SectionHead title="Risk" note={history ? `${shortDay(history.from, true)} to ${shortDay(history.to, true)}` : undefined} />
    <div className="ge-card desk-risk">
      {loading && <LoadingSkeleton label="Reading a year of daily closes" shape="block" height={140} />}
      {report && !history && <p>{report.historyGap}</p>}
      {report && <p className="desk-risk-words"><strong>Largest {percent(report.largestWeight, 1)}{report.largestWeight > 0.25 ? ', concentrated' : ''}.</strong> The money is spread as if you had {report.effectivePositions.toFixed(1)} equal holdings.</p>}
      {history && <>
        <dl className="desk-risk-figures">
          <div><dt>Volatility</dt><dd>{percent(history.annualVolatility, 1)}</dd><small>of daily moves, for a year</small></div>
          <div><dt>1-day VaR 95%</dt><dd>{money(history.var95Value, 0)}</dd><small>{percent(history.var95)}. One day in 20 lost more</small></div>
          <div><dt>Expected shortfall</dt><dd>{money(history.es95Value, 0)}</dd><small>{percent(history.es95)}. The average of those days</small></div>
          <div><dt>Max drawdown</dt><dd>{percent(history.maxDrawdown, 1)}</dd><small>the deepest fall from a high</small></div>
          <div><dt>Beta to {history.beta?.benchmark || 'SPY'}</dt><dd>{history.beta ? history.beta.value.toFixed(2) : '—'}</dd><small>{history.beta ? `${history.beta.days} shared days` : 'not enough shared days'}</small></div>
        </dl>
        {history.correlation.symbols.length > 1 && <figure aria-label="Correlation of daily returns">
          <div className="desk-risk-grid" style={{ gridTemplateColumns: `minmax(44px, auto) repeat(${history.correlation.symbols.length}, minmax(0, 1fr))` }}>
            <span />{history.correlation.symbols.map((symbol) => <b key={symbol}>{symbol}</b>)}
            {history.correlation.matrix.map((row, at) => [<b key={`l${at}`}>{history.correlation.symbols[at]}</b>, ...row.map((value, column) => <span key={`${at}:${column}`} data-side={value >= 0 ? 'with' : 'against'} title={`${history.correlation.symbols[at]} and ${history.correlation.symbols[column]}: ${value.toFixed(2)}`} style={{ '--much': `${Math.round(8 + 60 * Math.abs(value))}%` } as never}>{at === column ? '' : value.toFixed(2)}</span>)])}
          </div>
          <figcaption>How much two holdings moved together: 1 is always, 0 is not at all, −1 is opposite</figcaption>
        </figure>}
        <p>Today’s shares of the portfolio on {history.days} shared daily returns. Price only: dividends and costs are not in it. It is not a forecast.{history.excluded.length ? ` Left out, with too short a history: ${names(history.excluded)}.` : ''}{report.weights.length >= limit ? ` The ${limit} largest holdings are measured.` : ''}</p>
      </>}
    </div>
  </section>;
}
