import React from 'react';
import GlobalFeed from '../../global-feed/ui';

/**
 * Compatibility host for persisted windows, shortcuts, and model launches that
 * still target the historical `market-terminal` / `alco` feature id. The
 * canonical market workspace now lives inside Global Feed's Finance topic as
 * Stock Desk.
 */
export default function MarketTerminalGlobalFeedCompatibility({marketContext}:{marketContext?:import('../../../shared/investigationContext').InvestigationMarketContext}) {
  return <GlobalFeed initialTopic="FINANCE" initialView="stock-desk" initialMarketContext={marketContext} />;
}
