export type StockDeskView = 'dashboard' | 'asset' | 'screener' | 'strategies' | 'watchlist' | 'terminal' | 'portfolio' | 'calls';
const STOCK_DESK_VIEWS: StockDeskView[] = ['dashboard', 'asset', 'screener', 'strategies', 'watchlist', 'terminal', 'portfolio', 'calls'];
export const isStockDeskView = (value: unknown): value is StockDeskView => STOCK_DESK_VIEWS.includes(value as StockDeskView);
