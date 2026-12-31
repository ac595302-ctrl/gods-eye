/** Quote timestamps are epoch milliseconds. Provider observation time, receipt
 * time and the paper ledger's execution time are intentionally distinct. */
import { isTradingDay } from "./marketCalendar";

export const QUOTE_RETRIEVAL_FRESHNESS_MS = 180_000;
const DAY = 86_400_000;
const clock = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

export function marketClock(at: number) {
  const parts = Object.fromEntries(clock.formatToParts(at).map(p => [p.type, Number(p.value)]));
  const day = Date.UTC(parts.year, parts.month - 1, parts.day);
  return { day, minute: parts.hour * 60 + parts.minute, weekday: weekday(day) };
}
const openDay = (day: number) => isTradingDay(new Date(day).toISOString().slice(0, 10));
function weekday(day: number) { const n = new Date(day).getUTCDay(); return n > 0 && n < 6; }

/** Exact interval intersection, including the 04:00 reopening edge. Assume
 * possible trading on a weekday holiday until the exchange confirms a close. */
export function usMarketMayHaveTraded(from: number, to: number) {
  if (!(to > from)) return false;
  if (to - from > 4 * DAY) return true;
  const start = marketClock(from), end = marketClock(to);
  for (let day = start.day; day <= end.day; day += DAY) {
    if (weekday(day) && (day !== start.day || start.minute < 1200) && (day !== end.day || end.minute >= 240)) return true;
  }
  return false;
}

export function sessionReopened(receivedAt: number, now: number) {
  if (now <= receivedAt) return false;
  const receipt = marketClock(receivedAt);
  return (!receipt.weekday || receipt.minute < 240 || receipt.minute >= 1200) && usMarketMayHaveTraded(receivedAt, now);
}

/** Only accept a recent last sale from the named trading session. A fresh
 * network receipt cannot make an old trade current. */
export function currentTrade(at: number | undefined, now: number, session?: string) {
  if (!Number.isSafeInteger(at) || !(at! > 0) || at! > now || now - at! > QUOTE_RETRIEVAL_FRESHNESS_MS) return false;
  if (session === 'continuous') return true;
  if (session !== 'regular') return false;
  const trade = marketClock(at!), read = marketClock(now);
  return openDay(trade.day) && trade.day === read.day && trade.minute >= 570 && read.minute < 960;
}

/** A venue-confirmed close must be dated, on a weekday, no later than
 * its receipt and consistent with the venue's session. */
export function plausibleClose(at: number | undefined, now: number, session?: string) {
  if (!Number.isSafeInteger(at) || !(at! > 0) || at! > now || now - at! > 4 * DAY) return false;
  const trade = marketClock(at!), read = marketClock(now);
  if (!openDay(trade.day) || trade.minute < 570 || trade.minute > 960) return false;
  if (session === 'post' && trade.day !== read.day) return false;
  if (session === 'pre' && trade.day === read.day) return false;
  if (session === 'closed' && trade.day === read.day && read.minute < 780) return false;
  // An earlier weekday close must not silently survive a completed later
  // session. A confirmed holiday or early close still carries its actual date.
  for (let day = trade.day + DAY; day < read.day; day += DAY) if (openDay(day)) return false;
  return trade.day === read.day || !openDay(read.day) || read.minute < 570;
}
