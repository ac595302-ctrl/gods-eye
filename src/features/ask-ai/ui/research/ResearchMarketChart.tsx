import { lazy, Suspense, useMemo, useState } from 'react';
import { parseResearchMarketChart, type ResearchMarketChart as MarketBlock } from '../../../../shared/researchMarketChart';
import { useAppStore } from '../../../../store/useAppStore';
import LoadingSkeleton from '../../../../shared/ui/LoadingSkeleton';

// The Stock Desk chart itself (one chart owner): real candles from /api/chart, its range controls and source status.
const MarketChart = lazy(() => import('../../../stock-desk/ui/components/MarketChart'));

/** A godseye-market block in a research answer or report (news program pass 4). An invalid block stays visible as
 * text; it is never turned into a chart. A v1 block has no pinned series. Only a deliberate request may load rolling prices. */
export default function ResearchMarketChart({ code }: { code: string }) {
  const parsed = useMemo(() => { try { return { chart: parseResearchMarketChart(code) }; } catch (error) { return { error: error instanceof Error ? error.message : 'Invalid market chart block.' }; } }, [code]);
  if (!('chart' in parsed) || !parsed.chart) return <p className="research-market-invalid">A market chart block could not be read, so no chart is shown ({parsed.error}).</p>;
  return <CurrentChart key={code} {...parsed.chart} />;
}

// Tie the reveal to this instance of the block. A → B → A requires a fresh choice.
function CurrentChart({symbol, range, note}: MarketBlock) {
  const [active, setActive] = useState(false);
  return <figure className="research-market-chart" aria-label={`${symbol} price chart`}>
    <figcaption>
      <span>{note&&<><span>{note}</span><br/></>}This answer references {symbol} over {range}. It has no saved prices. Current prices may differ.</span>
      <button type="button" aria-expanded={active} onClick={() => setActive(value => !value)}>{active?'Close current chart':'Load current '+symbol+' chart'}</button>
      <button type="button" onClick={() => useAppStore.getState().openWindow('alco', 'Stock Desk', { investigationContext: { kind: 'market', title: symbol, symbol } })}>Open in Stock Desk</button>
    </figcaption>
    {active&&<Suspense fallback={<LoadingSkeleton label="Opening the chart" shape="chart" height={180} />}><MarketChart symbol={symbol} initialRange={range} /></Suspense>}
  </figure>;
}
