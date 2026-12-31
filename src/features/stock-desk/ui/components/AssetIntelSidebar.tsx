import React, { memo, useMemo } from 'react';

import type { NewsArticle, Quote, TickerAltData } from '../lib/api';
import { getQuoteDisplayStatus } from '../lib/quoteStatus';
import type { MarketFlowSnapshot } from '../lib/marketFlow';
import type { MarketAnalysisSnapshot } from '../lib/marketAnalysis';
import { buildAlcoDataSourceManifest, ALCO_MARKET_FALLBACK_CHAINS, openSecretsRecordCount, sourceStateLabel, summarizeAlcoSourceReadiness } from '../lib/marketDataSources';

export const AssetIntelSidebar = memo(function AssetIntelSidebar({
  symbol,
  quote,
  news,
  flow,
  hasChart,
  hasOrderFlow,
  analysis,
  altData,
}: {
  symbol: string;
  quote: Quote;
  news: NewsArticle[];
  flow?: MarketFlowSnapshot | null;
  hasChart: boolean;
  hasOrderFlow?: boolean;
  analysis?: MarketAnalysisSnapshot | null;
  altData?: TickerAltData | null;
}) {
  const sourceManifest = useMemo(() => buildAlcoDataSourceManifest({
    symbol,
    hasQuote: Boolean(quote?.c),
    hasChart,
    hasFlow: Boolean(flow?.latest),
    hasOrderFlow: Boolean(hasOrderFlow),
    hasAnalysis: Boolean(analysis),
    hasNews: news.length > 0,
    hasAltData: Boolean(altData && (altData.wsb.length || altData.congress.length || altData.apps.length || altData.wikipedia.length || altData.patents.length)),
    hasOpenSecrets: openSecretsRecordCount(altData?.openSecrets) > 0,
    hasAutomationDataset: true,
  }), [analysis, altData, flow, hasChart, hasOrderFlow, news.length, quote?.c, symbol]);
  const readiness = summarizeAlcoSourceReadiness(sourceManifest);
  const openSecretsCount = openSecretsRecordCount(altData?.openSecrets);
  const checked = [
    [news.length, 'headlines'],
    [altData?.wsb.length || 0, 'Reddit posts'],
    [altData?.patents.length || 0, 'patents'],
    [altData?.congress.length || 0, 'contracts'],
    [openSecretsCount, 'OpenSecrets records'],
  ] as const;
  const found = checked.filter(([count]) => count > 0);
  const quoteStatus = getQuoteDisplayStatus(quote);
  const sourceRows = sourceManifest.map(source => {
    const quality = source.id === 'realtime-quote' ? quoteStatus.quality : source.state;
    const status = source.id === 'realtime-quote' ? quoteStatus.label : source.state === 'live' ? 'Received' : sourceStateLabel(source.state);
    return (
    <li key={source.id} data-state={quality === 'live' && source.id !== 'realtime-quote' ? 'received' : quality}>
      <span><strong>{source.label}</strong><small>{source.provider.replace(/\$?ALCO\s*/g, '')}</small></span>
      <em>{status}</em>
    </li>
    );
  });

  return (
    <section className="liquid-glass stock-data-sources rounded-3xl">
      <header>
        <h3>Where this data comes from</h3>
        <p>{readiness.liveOrReady} of {readiness.total} sources are ready for {symbol}.</p>
      </header>
      <ul aria-label="Primary sources">{sourceRows.slice(0, 7)}</ul>
      {sourceRows.length > 7 && (
        <details>
          <summary>{sourceRows.length - 7} more sources</summary>
          <ul aria-label="Additional sources">{sourceRows.slice(7)}</ul>
        </details>
      )}
      {found.length > 0 && <p className="stock-data-sources-note">Found {found.map(([count, label]) => `${count} ${label}`).join(', ')}.</p>}
      <details>
        <summary>Which source comes first</summary>
        <p>Daily price and volume do not identify who traded. Order-book depth requires an observed source.</p>
        {ALCO_MARKET_FALLBACK_CHAINS.map((entry) => <p key={entry.id}><strong>{entry.label}:</strong> {entry.chain.join(' then ')}</p>)}
      </details>
    </section>
  );
});
