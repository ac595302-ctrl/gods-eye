/** Where the operator was in Stock Desk, for this window only: a reload or a visit to another section returns there. A link,
 * a handoff or a linked desk starts where it was asked to. Saved views are the durable ones. */
import { isStockDeskView, type StockDeskView } from './deskViews';
const KEY = 'gods-eye:stock-place:v1';
export interface DeskPlace { view: StockDeskView; symbol?: string; overview?: string }
const SYMBOL = /^[A-Z0-9.\-^=]{1,24}$/;
export function readDeskPlace(storage: Pick<Storage, 'getItem'> | undefined = typeof sessionStorage === 'undefined' ? undefined : sessionStorage): DeskPlace | null {
  try {
    const value = JSON.parse(storage?.getItem(KEY) || 'null');
    if (!value || !isStockDeskView(value.view)) return null;
    const symbol = SYMBOL.test(value.symbol || '') ? value.symbol : undefined, overview = SYMBOL.test(value.overview || '') ? value.overview : undefined;
    // An asset page without its symbol is the overview.
    return { view: value.view === 'asset' && !symbol ? 'dashboard' : value.view, ...(symbol ? { symbol } : {}), ...(overview ? { overview } : {}) };
  } catch { return null; }
}
/** Another part of the app names a section (a finished screen, a notification): an open desk turns to it, and one that
 * opens now starts there. */
export const DESK_SECTION_EVENT = 'gods-eye:desk-section';
export function askDeskSection(view: unknown) {
  if (!isStockDeskView(view)) return;
  writeDeskPlace({ ...readDeskPlace(), view });
  window.dispatchEvent(new CustomEvent<StockDeskView>(DESK_SECTION_EVENT, { detail: view }));
}
export function writeDeskPlace(place: DeskPlace, storage: Pick<Storage, 'setItem'> | undefined = typeof sessionStorage === 'undefined' ? undefined : sessionStorage) {
  try { storage?.setItem(KEY, JSON.stringify(place)); } catch { /* a private window forgets its place */ }
}
