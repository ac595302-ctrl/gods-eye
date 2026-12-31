import { useMemo, useSyncExternalStore } from 'react';

/** The watchlist of Stock Desk, as it keeps it on this device; its own first list when nothing was chosen yet. */
export function readWatchlist(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem('alco_watchlist') || 'null');
    const symbols = Array.isArray(saved) ? saved.filter((symbol): symbol is string => typeof symbol === 'string' && /^[A-Z0-9.\-^=]{1,24}$/i.test(symbol)).map(symbol => symbol.toUpperCase()) : [];
    if (Array.isArray(saved)) return [...new Set(symbols)].slice(0, 400);
  } catch { /* the first list */ }
  return ['AAPL', 'MSFT', 'NVDA', 'TSLA'];
}

export const WATCHLIST_CHANGED = 'alco:watchlist-changed';
const snapshot = () => JSON.stringify(readWatchlist());
const subscribe = (notify: () => void) => {
  const storage = (event: StorageEvent) => { if (!event.key || event.key === 'alco_watchlist') notify(); };
  window.addEventListener('storage', storage); window.addEventListener(WATCHLIST_CHANGED, notify);
  return () => { window.removeEventListener('storage', storage); window.removeEventListener(WATCHLIST_CHANGED, notify); };
};
export function useWidgetWatchlist(): string[] {
  const selected = useSyncExternalStore(subscribe, snapshot, () => JSON.stringify(['AAPL', 'MSFT', 'NVDA', 'TSLA']));
  return useMemo(() => JSON.parse(selected) as string[], [selected]);
}
export const watchlistCacheKey = (owner: string, symbols: readonly string[]) => owner + ':v2:' + JSON.stringify(symbols);
export function scopedWatchlistRows<T extends { symbol: string; c: number; dp?: number }>(asked: readonly string[], value: Record<string, T> | null): T[] {
  return asked.flatMap(symbol => { const row = value?.[symbol]; return row?.symbol === symbol && Number.isFinite(row.c) && row.c > 0 ? [row] : []; })
    .sort((a, b) => (Number.isFinite(b.dp) ? Math.abs(b.dp!) : -1) - (Number.isFinite(a.dp) ? Math.abs(a.dp!) : -1));
}
