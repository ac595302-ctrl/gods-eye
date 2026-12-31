const localIcons: Record<string, string> = { AAPL: 'aapl.ico', NVDA: 'nvda.ico', TSLA: 'tsla.ico', MSFT: 'msft.ico', AMZN: 'amzn.ico', NFLX: 'nflx.ico',
  AMD: 'amd.ico', META: 'meta.ico', QQQ: 'qqq.ico', GOOGL: 'googl.bmp', SPY: 'spy.gif', GOOG: 'googl.bmp', DIA: 'spy.gif' };

/** A compiled issuer mark, with its provenance in public/asset-identities/provenance.json. No profile or network read. */
export function bundledAssetIdentityUrl(symbol: string): string {
  const local = localIcons[String(symbol || '').trim().toUpperCase()];
  return local ? `/asset-identities/${local}` : '';
}
