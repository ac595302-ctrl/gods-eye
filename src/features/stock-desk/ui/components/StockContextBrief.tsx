import React from 'react';
import type { MarketResearchRequest } from '../lib/marketResearchRequest';
import { strategySentence } from '../../shared/strategyRecipes';
import './stockContextBrief.css';

const record = (value: unknown): Record<string, any> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : {};
const plain = (value: unknown) => String(value ?? '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_]/g, ' ').toLowerCase();
const label = (value: unknown) => plain(value).replace(/^./, letter => letter.toUpperCase());
const num = (value: unknown, suffix = '', signed = false) => typeof value === 'number' && Number.isFinite(value) ? `${signed && value > 0 ? '+' : ''}${value.toFixed(2)}${suffix}` : '—';
/** Hundredths of a percent, as a person says them. */
const cost = (bps: unknown) => `${Number(((Number(bps) || 0) / 100).toFixed(2))}%`;

const starters = (assets: string[]) => {
  const universe = assets.join(', ') || 'my research universe';
  return [
    ['Explore an approach', 'It asks for your goal and your limits first', `Build a simple investment strategy for ${universe}. Ask me about my goal, horizon and risk tolerance before proposing allocations.`],
    ['Challenge a thesis', 'Dated evidence for and against', `Challenge the investment case for ${universe}. Find dated evidence, counterarguments and conditions that would invalidate a thesis.`],
    ['Plan a historical test', 'With costs, beside buy and hold', `Help me define and measure a simple trend strategy for ${assets.join(', ') || 'SPY'}. Clarify the dates and costs, then use market_strategy for supported source-history results. Compare buy & hold and explain limitations.`],
  ];
};

/** What the Ask dock knows of the open Stock Desk page: the assets and their numbers, or the rules and what they measured. */
export default function StockContextBrief({ request, view, onDraft }: { request: MarketResearchRequest; view?: string; onDraft?(question: string): void }) {
  const data = record(request.snapshot), run = record(data.run), rules = record(data.rules), metrics = record(run.metrics), assets = request.symbols;
  if (request.privatePositions && Array.isArray(data.positions)) {
    return <section className="stock-context-brief" aria-label="Current Stock Desk brief">
      <h2>{request.title}</h2>
      <p>Private snapshot · {data.positions.length} included{data.omittedRows ? ` · ${data.omittedRows} omitted` : ''}</p>
      <ul className="stock-brief-market">{data.positions.map((item: any) => <li key={item.symbol}>
        <strong>{item.symbol}</strong><span>{item.quantity} {item.symbol.endsWith('-USD') ? 'units' : 'shares'}</span>
        <b>{Number.isFinite(item.price) ? '$' + item.price.toLocaleString() : 'Unpriced'}</b>
        {Number.isFinite(item.observedAtMs) && <small style={{gridColumn:'1/-1'}}>{item.source} · {new Date(item.observedAtMs).toLocaleString()}</small>}
      </li>)}</ul>
      <details><summary>Preview what will be sent</summary>
        <pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',fontSize:12}}>{request.context}</pre>
      </details>
    </section>;
  }
  if (view === 'strategies' && !data.rules) return <section className="stock-context-brief" aria-label="Current Stock Desk brief">
    <h2>What would you like to test?</h2>
    <ul className="stock-brief-starters">{starters(assets).map(([title, detail, question]) => <li key={title}><button type="button" onClick={() => onDraft?.(question)}><strong>{title}</strong><span>{detail}</span></button></li>)}</ul>
  </section>;

  if (data.rules) {
    const exposure = Number.isFinite(rules.exposurePct) ? Math.max(0, Math.min(100, rules.exposurePct)) : 100;
    const points = (Array.isArray(run.curve) ? run.curve : []).filter((point: any) => Number.isFinite(point.equity) && Number.isFinite(point.benchmark));
    const values = points.flatMap((point: any) => [point.equity, point.benchmark]), low = Math.min(...values), span = Math.max(1, Math.max(...values) - low);
    const path = (field: string) => points.map((point: any, index: number) => `${index ? 'L' : 'M'}${8 + index / (points.length - 1) * 384},${100 - (point[field] - low) / span * 84}`).join(' ');
    return <section className="stock-context-brief" aria-label="Current Stock Desk brief">
      <h2>{request.title}</h2>
      {data.thesis && <p>{data.thesis}</p>}
      <p className="stock-brief-logic">{strategySentence(rules)}</p>
      <dl>
        <div><dt>Assets</dt><dd>{assets.join(', ')}</dd></div>
        <div><dt>Money at work</dt><dd>Up to {exposure}%, the same amount in each asset</dd></div>
        <div><dt>Costs of a trade</dt><dd>{cost(rules.feeBps)} fee and {cost(rules.slippageBps)} for a worse price</dd></div>
        <div><dt>Prices</dt><dd>{data.months} months of daily prices; a signal at one close is traded at the next open</dd></div>
      </dl>
      {Object.keys(metrics).length > 0 && <section className="stock-brief-measured">
        <h3>The last finished run</h3>
        <dl>{[['Return', num(metrics.returnPct, '%', true)], ['Buy and hold', num(metrics.benchmarkPct, '%', true)], ['Largest fall', num(metrics.maxDrawdownPct, '%')], ['Costs', num(metrics.costs, ' USD')]].map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
        {points.length > 1 && <figure>
          <svg viewBox="0 0 400 112" role="img" aria-label="Measured value of the strategy and of buy and hold">
            <path d={path('benchmark')} stroke="var(--ge-ink-3)" fill="none" strokeWidth="1.7" strokeDasharray="4 4" />
            <path d={path('equity')} stroke="var(--ge-ink)" fill="none" strokeWidth="2" />
          </svg>
          <figcaption>Full line: the strategy. Broken line: buy and hold. This is measured history, not a forecast.</figcaption>
        </figure>}
        <p>Run it again after you change a rule.</p>
      </section>}
    </section>;
  }

  const selection = [data.quotes, data.selection, data.results].find(Array.isArray) || [], focus = data.symbol || data.focus;
  const candidates: any[] = data.quote && typeof focus === 'string' ? [{ symbol: focus, quote: data.quote }, ...selection] : selection;
  const rows = candidates.filter((value, index, all) => value.symbol && all.findIndex(item => item.symbol === value.symbol) === index).slice(0, 8)
    .map(value => ({ symbol: String(value.symbol), price: record(value.quote).c ?? value.price, change: record(value.quote).dp ?? value.change }));
  const conditions = Object.entries(record(data.filters)).filter(([key, value]) => !['limit', 'sortDir', 'sortBy'].includes(key) && value !== undefined && !['any', 'broad', ''].includes(String(value))).slice(0, 16);
  return <section className="stock-context-brief" aria-label="Current Stock Desk brief">
    <h2>{request.title}</h2>
    {conditions.length > 0 && <dl aria-label="The rules of this screen">{conditions.map(([key, value]) => <div key={key}><dt>{label(key)}</dt><dd>{plain(value)}</dd></div>)}</dl>}
    {rows.length > 0 ? <ul className="stock-brief-market">{rows.map(row => <li key={row.symbol}><strong>{row.symbol}</strong><span>{num(row.price)}</span><b data-tone={row.change > 0 ? 'up' : row.change < 0 ? 'down' : 'neutral'}>{num(row.change, '%', true)}</b></li>)}</ul>
      : assets.length > 0 && <p>{assets.join(', ')}</p>}
    <p>These numbers go with your next question. They can be some minutes old.</p>
  </section>;
}
