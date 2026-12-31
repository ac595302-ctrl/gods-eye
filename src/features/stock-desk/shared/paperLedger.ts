import { marketClock } from './quoteTiming';
import { onOrBeforeTradingDay } from './marketCalendar';

/** Paper trading (adaptation plan, 24 Nov 2026): a simulated account that never routes an order. An order fills only at
 * a real-time price the desk has read, and records that price, its source and both times. While the market is closed, or
 * outside regular trading hours for equities, it waits as pending and fills at the first real-time regular-session price
 * the Portfolio view reads. Long only, no margin: a buy needs
 * the cash and a sell needs the shares. Positions use average cost including buy fees. Fees are what the operator enters. */
/** `basis` is the quote's change basis when the order filled (the previous close, or the 24-hour open for crypto). */
export type PaperFill = { price: number; at: number; source: string; marketTimestamp?: number; receivedAt?: number; basis?: number };
export type PaperTrade = {
  id: string; symbol: string; side: 'buy' | 'sell'; quantity: number; fee: number; placedAt: number;
  status: 'filled' | 'pending' | 'cancelled'; fill?: PaperFill; reason?: string;
};
export type PaperAccount = { startingCash: number; createdAt: number; trades: PaperTrade[] };
export type PaperPosition = { symbol: string; quantity: number; averageCost: number; realized: number };
export type LiveQuote = { price: number; live: boolean; at: number; source: string; marketTimestamp?: number; receivedAt?: number; basis?: number };

export const MAX_PAPER_TRADES = 2000;
const SYMBOL = /^[A-Z0-9.\-^=]{1,24}$/;
const EPSILON = 1e-9;
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

/** An order fills only when the exchange says the regular session is open, or the market never closes. A session that
 * was not reported (a status word this app does not know) is not open: the order waits. */
export const paperSessionOpen = (session: string | undefined) => session === 'regular' || session === 'continuous';

/** Cash, open positions and realized P&L from the filled trades, in fill order. */
export function paperBook(account: PaperAccount) {
  let cash = account.startingCash, realized = 0, fees = 0;
  const positions = new Map<string, PaperPosition>();
  const filled = account.trades.filter((trade) => trade.status === 'filled' && trade.fill).sort((a, b) => a.fill!.at - b.fill!.at || a.placedAt - b.placedAt);
  for (const trade of filled) {
    const { price } = trade.fill!, position = positions.get(trade.symbol) || { symbol: trade.symbol, quantity: 0, averageCost: 0, realized: 0 };
    fees += trade.fee;
    if (trade.side === 'buy') {
      // Average cost includes the buy fee, so realized and unrealized P&L both count every fee once.
      position.averageCost = (position.averageCost * position.quantity + price * trade.quantity + trade.fee) / (position.quantity + trade.quantity);
      position.quantity += trade.quantity;
      cash -= price * trade.quantity + trade.fee;
    } else {
      const gain = (price - position.averageCost) * trade.quantity - trade.fee;
      position.quantity -= trade.quantity; position.realized += gain; realized += gain;
      cash += price * trade.quantity - trade.fee;
      if (position.quantity <= EPSILON) { position.quantity = 0; position.averageCost = 0; }
    }
    positions.set(trade.symbol, position);
  }
  return { cash, realized, fees, positions: [...positions.values()].filter((position) => position.quantity > EPSILON), closed: [...positions.values()].filter((position) => position.quantity <= EPSILON) };
}

/** Why an order cannot be accepted now (null when it can). Pending sells reserve shares; pending buys are checked again
 * at their fill price. */
export function orderProblem(account: PaperAccount, order: { symbol: string; side: 'buy' | 'sell'; quantity: number; fee: number }, price?: number) {
  if (!SYMBOL.test(order.symbol)) return 'Enter a market symbol.';
  if (!(order.quantity > 0) || order.quantity > 1e9) return 'Enter a quantity above zero.';
  if (!(order.fee >= 0) || order.fee > 1e6) return 'The fee must be zero or more.';
  if (account.trades.length >= MAX_PAPER_TRADES) return `This paper account holds its maximum of ${MAX_PAPER_TRADES} orders; start a new account.`;
  const book = paperBook(account);
  if (order.side === 'sell') {
    const held = book.positions.find((position) => position.symbol === order.symbol)?.quantity || 0;
    const reserved = account.trades.filter((trade) => trade.status === 'pending' && trade.side === 'sell' && trade.symbol === order.symbol).reduce((sum, trade) => sum + trade.quantity, 0);
    if (order.quantity > held - reserved + EPSILON) return `You hold ${Number((held - reserved).toFixed(6))} ${order.symbol} available to sell; paper accounts do not sell short.`;
  } else if (price !== undefined && price * order.quantity + order.fee > book.cash + EPSILON) return `That costs ${dollars.format(price * order.quantity + order.fee)}; the account has ${dollars.format(book.cash)} in cash (no margin).`;
  return null;
}

const fillAt = (quote: LiveQuote, now: number): PaperFill => ({ price: quote.price, at: now, source: quote.source,
  ...(quote.receivedAt ? { receivedAt: quote.receivedAt } : {}),
  ...(quote.marketTimestamp ? { marketTimestamp: quote.marketTimestamp } : {}), ...(quote.basis && quote.basis > 0 ? { basis: quote.basis } : {}) });

/** Places an order: filled at a live price now, otherwise pending. */
export function placeOrder(account: PaperAccount, order: { symbol: string; side: 'buy' | 'sell'; quantity: number; fee: number }, quote: LiveQuote | undefined, now: number, id: string): { account: PaperAccount; trade: PaperTrade } | { error: string } {
  const problem = orderProblem(account, order, quote?.live ? quote.price : undefined);
  if (problem) return { error: problem };
  const trade: PaperTrade = quote?.live
    ? { id, ...order, placedAt: now, status: 'filled', fill: fillAt(quote, now) }
    : { id, ...order, placedAt: now, status: 'pending' };
  return { account: { ...account, trades: [...account.trades, trade] }, trade };
}

/** Fills pending orders at live prices, in the order they were placed; an order that no longer fits is cancelled with
 * its reason. Unchanged accounts are returned as they are. */
export function fillPending(account: PaperAccount, quotes: Record<string, LiveQuote | undefined>, now: number): PaperAccount {
  if (!account.trades.some((trade) => trade.status === 'pending' && quotes[trade.symbol]?.live)) return account;
  // Index balances once. Eligible trades consume cash and reserved shares in
  // placement order. A skipped sell still reserves its shares for a later pass.
  const book = paperBook(account);
  let cash = book.cash;
  const held = new Map(book.positions.map(position => [position.symbol, position.quantity]));
  const reserved = new Map<string, number>();
  const pending = account.trades.filter(item => item.status === 'pending').sort((a, b) => a.placedAt - b.placedAt);
  for (const trade of pending) if (trade.side === 'sell') {
    reserved.set(trade.symbol, (reserved.get(trade.symbol) || 0) + trade.quantity);
  }
  const updates = new Map<string, PaperTrade>();
  for (const trade of pending) {
    const {symbol, quantity, side, fee} = trade;
    const quote = quotes[symbol];
    if (!quote?.live || !Number.isFinite(quote.price) || quote.price <= 0 ||
        (quote.receivedAt !== undefined && (quote.receivedAt < trade.placedAt || quote.receivedAt > now)) ||
        trade.placedAt > now) continue;
    const owned = held.get(symbol) || 0;
    if (side === 'sell') reserved.set(symbol, (reserved.get(symbol) || 0) - quantity);
    const available = owned - (reserved.get(symbol) || 0);
    const gross = quantity * quote.price;
    let reason: string | undefined;
    if (!Number.isFinite(gross) || !Number.isFinite(fee) || fee > 1e6 || fee < 0) reason = 'Check this order’s value and fee.';
    else if (side === 'sell' && quantity > available + EPSILON)
      reason = `You hold ${Number(available.toFixed(6))} ${symbol} available to sell. Paper accounts do not sell short.`;
    else if (side === 'buy' && gross + fee > cash + EPSILON)
      reason = `That costs ${dollars.format(gross + fee)}. The account has ${dollars.format(cash)} in cash (no margin).`;
    if (reason) updates.set(trade.id, { ...trade, status: 'cancelled', reason });
    else {
      cash += (side === 'buy' ? -gross : gross) - fee;
      held.set(symbol, owned + (side === 'buy' ? quantity : -quantity));
      updates.set(trade.id, { ...trade, status:'filled', fill:fillAt(quote, now) });
    }
  }
  return updates.size ? {...account, trades: account.trades.map(trade => updates.get(trade.id) || trade)} : account;
}

const DAY_MS = 86_400_000;
type PaperMark = { price: number; basis: number; continuous: boolean; at: number };
const observationAt = (fill: PaperFill) => fill.marketTimestamp ?? fill.at;

/** Date the New York market could most recently have traded. Before the
 * opening bell this is the preceding exchange day, including holiday weekends. */
export function latestEquityDay(now: number) {
  const { day, minute } = marketClock(now);
  const date = new Date(day - (minute < 570 ? DAY_MS : 0)).toISOString().slice(0, 10);
  return Date.parse(onOrBeforeTradingDay(date) + 'T00:00:00Z');
}

/** Group fills once, including flat exits. Old closed names must not generate
 * quote requests for the lifetime of the ledger. */
export function paperActivity(account: PaperAccount, now = Date.now()) {
  const bySymbol = new Map<string, PaperTrade[]>();
  const needed = new Set<string>();
  const equityDay = latestEquityDay(now);
  for (const trade of account.trades) {
    if (trade.status !== 'filled' || !trade.fill) continue;
    const at = observationAt(trade.fill);
    if (at > now) continue;
    const entries = bySymbol.get(trade.symbol) || [];
    entries.push(trade);
    bySymbol.set(trade.symbol, entries);
    if (trade.symbol.endsWith('-USD') ? at >= now - DAY_MS : at >= equityDay && marketClock(at).day === equityDay)
      needed.add(trade.symbol);
  }
  return { bySymbol, needed: [...needed] };
}

/** Price P&L. Count a trade by session, never by comparing price levels.
 * Reconstruct opening shares from fills through this exact quote. A round trip
 * still contributes after all shares are sold. Realized P&L accounts for fees. */
export function paperWindowChange(fills: PaperTrade[], quote: PaperMark) {
  const day = quote.continuous ? 0 : marketClock(quote.at).day;
  let before = 0, inWindow = 0, flow = 0;
  for (const trade of fills) {
    if (trade.status !== 'filled' || !trade.fill) continue;
    const at = observationAt(trade.fill);
    if (at > quote.at) continue;
    const shares = (trade.side === 'buy' ? 1 : -1) * trade.quantity;
    if (quote.continuous ? at >= quote.at - DAY_MS : marketClock(at).day === day) {
      inWindow += shares;
      flow += shares * trade.fill.price;
    } else before += shares;
  }
  return (before + inWindow) * quote.price - before * quote.basis - flow;
}
export function paperDayChange(account: PaperAccount, symbol: string, quote: PaperMark) {
  return paperWindowChange(account.trades.filter(trade => trade.symbol === symbol), quote);
}

/** An account as Memory stores it: exact, bounded shapes; anything else is unsupported, never repaired. */
export function validPaperAccount(value: unknown): PaperAccount | null {
  const account = value as PaperAccount;
  if (!account || typeof account !== 'object' || !(account.startingCash > 0 && account.startingCash <= 1e10) || !Number.isFinite(account.createdAt) || !Array.isArray(account.trades) || account.trades.length > MAX_PAPER_TRADES) return null;
  if (new Set(account.trades.map(t => t?.id)).size !== account.trades.length) return null;
  const valid = account.trades.every((trade) => trade && typeof trade.id === 'string' && SYMBOL.test(trade.symbol) && ['buy', 'sell'].includes(trade.side)
    && Number.isFinite(trade.quantity) && trade.quantity > 0 && trade.quantity <= 1e9 && Number.isFinite(trade.fee) && trade.fee >= 0 && Number.isFinite(trade.placedAt) && ['filled', 'pending', 'cancelled'].includes(trade.status)
    && (trade.status !== 'filled' || (trade.fill && Number.isFinite(trade.fill.price) && trade.fill.price > 0 &&
      Number.isSafeInteger(trade.fill.at) && Math.abs(trade.fill.at) < 8.64e15 &&
      (trade.fill.marketTimestamp === undefined || (Number.isSafeInteger(trade.fill.marketTimestamp) && trade.fill.marketTimestamp > 0 && trade.fill.marketTimestamp < 8.64e15)) &&
      (trade.fill.receivedAt === undefined || (Number.isSafeInteger(trade.fill.receivedAt) && trade.fill.receivedAt > 0)) && typeof trade.fill.source === 'string' && (trade.fill.basis === undefined || (Number.isFinite(trade.fill.basis) && trade.fill.basis > 0)))));
  return valid ? account : null;
}
