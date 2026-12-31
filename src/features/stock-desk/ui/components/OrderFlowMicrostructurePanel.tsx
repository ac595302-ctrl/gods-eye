import { memo, useEffect, useMemo, useState } from 'react';
import { compactFlowNumber, marketFlowForEvidence, type MarketFlowSnapshot } from '../lib/marketFlow';
import { observedLevel2, type Level2DepthSnapshot, type OrderFlowMicrostructureSnapshot } from '../lib/orderFlowMicrostructure';
import { getLevel2Snapshot, type Level2Snapshot } from '../lib/api';
import { Card, CardContent } from './ui/card';

/** The proxy returns observed levels; no synthetic fallback is mixed into missing fields. */
function observedBook(live: Level2Snapshot): Level2DepthSnapshot {
  return { symbol: live.symbol, generatedAt: live.generatedAt, sourceQuality: live.sourceQuality, provider: live.provider, evidenceBasis: 'provider-depth/v1',
    bestBid: live.bestBid, bestAsk: live.bestAsk, midpoint: live.midpoint, spread: live.spread, spreadPct: live.spreadPct,
    totalBidSize: live.totalBidSize, totalAskSize: live.totalAskSize, imbalancePct: live.imbalancePct,
    levels: live.levels, caveat: live.caveat || 'Observed depth; venue coverage and timing depend on the source.' };
}
const price = (value: number | null) => value !== null && Number.isFinite(value) && value > 0 ? value.toFixed(2) : '—';

export const OrderFlowMicrostructurePanel = memo(function OrderFlowMicrostructurePanel({ snapshot, flow, symbol, onDepthChange }: {
  snapshot?: OrderFlowMicrostructureSnapshot | null; flow?: MarketFlowSnapshot | null; symbol: string;
  onDepthChange?(depth: Level2DepthSnapshot | null): void;
}) {
  const [live, setLive] = useState<Level2DepthSnapshot | null>(null);
  const [depthState, setDepthState] = useState<'loading' | 'unavailable' | 'ready'>('loading');
  const activity = useMemo(() => flow ? marketFlowForEvidence(flow) : null, [flow]);
  const rows = useMemo(() => activity?.days.slice(-10).reverse() || [], [activity]);
  useEffect(() => {
    if (!snapshot || !symbol) return;
    const controller = new AbortController();
    setLive(null); setDepthState('loading'); onDepthChange?.(null);
    getLevel2Snapshot(symbol, 10, controller.signal).then(value => {
      if (controller.signal.aborted) return;
      if (value.symbol.toUpperCase() !== symbol.toUpperCase() || value.sourceQuality !== 'observed' || !value.levels?.length) {
        setDepthState('unavailable'); onDepthChange?.(null); return;
      }
      const book = observedLevel2({ level2: observedBook(value) });
      if (!book) { setDepthState('unavailable'); onDepthChange?.(null); return; }
      setLive(book); setDepthState('ready'); onDepthChange?.(book);
    }).catch(() => { if (!controller.signal.aborted) { setDepthState('unavailable'); onDepthChange?.(null); } });
    return () => controller.abort();
  }, [snapshot?.symbol, symbol, onDepthChange]);
  const book = observedLevel2({ level2: live?.symbol.toUpperCase() === symbol.toUpperCase() ? live : snapshot?.level2 || null });
  const latest = activity?.latest;
  const largest = book ? Math.max(1, ...book.levels.flatMap(level => [level.bidSize, level.askSize])) : 1;
  return <Card className="liquid-glass stock-flow overflow-hidden rounded-3xl">
    <header className="stock-flow-head"><div><h3>Volume and order book</h3>
      <p>{latest ? <>{latest.date}: {compactFlowNumber(latest.volume)} shares traded
        {latest.volumeVsAverage !== undefined && <> · {latest.volumeVsAverage.toFixed(2)}× the average of {latest.volumeBaselineSessions} prior sessions</>}.</>
        : 'Daily price and volume are unavailable.'}</p></div>
      <small>Daily bars do not identify buyers, sellers or order sizes.</small>
    </header>
    <CardContent className="p-4">
      {book ? <section className="stock-book" aria-label="Observed order book">
        <h4>Displayed order book</h4>
        <p className="stock-flow-note">{book.provider} · {book.bestBid !== null && book.bestAsk !== null && book.spreadPct !== null
          ? 'Best bid ' + price(book.bestBid) + ', ask ' + price(book.bestAsk) + ' · calculated spread ' + book.spreadPct.toFixed(3) + '%.'
          : 'Best bid or ask unavailable.'} {book.caveat}</p>
        <table><thead><tr><th scope="col">Bid size</th><th scope="col">Bid</th><th scope="col">Ask</th><th scope="col">Ask size</th></tr></thead>
          <tbody>{book.levels.map(level => <tr key={level.level}><td><i style={{ width: (level.bidSize / largest * 100) + '%' }} aria-hidden="true" />{level.bidSize > 0 ? compactFlowNumber(level.bidSize) : '—'}</td>
            <td>{price(level.bidPrice)}</td><td>{price(level.askPrice)}</td><td><i style={{ width: (level.askSize / largest * 100) + '%' }} aria-hidden="true" />{level.askSize > 0 ? compactFlowNumber(level.askSize) : '—'}</td></tr>)}</tbody>
        </table>
      </section> : <p className="stock-flow-note">{depthState === 'loading' && snapshot ? 'Reading order-book depth…' : 'No observed order book is available.'}</p>}
      {rows.length > 0 && <details className="stock-flow-days"><summary>Daily price and volume · {rows.length} days</summary>
        <div className="stock-flow-table"><table><thead><tr><th scope="col">Day</th><th scope="col">Close</th><th scope="col">Volume</th><th scope="col">Volume vs prior sessions</th><th scope="col">FINRA short-sale volume</th></tr></thead>
          <tbody>{rows.map(day => <tr key={day.timestamp}><th scope="row">{day.date}</th><td>{price(day.close)}</td><td>{compactFlowNumber(day.volume)}</td>
            <td>{day.volumeVsAverage === undefined ? '—' : day.volumeVsAverage.toFixed(2) + '× (' + day.volumeBaselineSessions + ')'}</td>
            <td>{day.shortVolumeRatioPct === undefined ? '—' : day.shortVolumeRatioPct.toFixed(1) + '% of FINRA-reported volume'}</td></tr>)}</tbody></table></div>
        <p className="stock-flow-note">FINRA figures cover reporting facilities and are not short interest. Volume comparisons use up to 20 prior available sessions.</p>
      </details>}
    </CardContent>
  </Card>;
});
