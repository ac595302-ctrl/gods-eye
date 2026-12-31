/** US equity and options market holidays (NYSE and Nasdaq schedule), computed from their rules rather than listed, so
 * any year works. Unscheduled closures (for example a national day of mourning) cannot be known in advance and are not
 * predicted. The confirmed exceptional closure on 9 Jan 2025 is included. Dates are New York calendar days as YYYY-MM-DD. */
const iso = (year: number, month: number, day: number) => new Date(Date.UTC(year, month, day)).toISOString().slice(0, 10);
const weekday = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay();
/** The nth weekday (0 = Sunday) of a month; n = -1 is the last one. */
function nthWeekday(year: number, month: number, day: number, n: number) {
  if (n > 0) { const first = new Date(Date.UTC(year, month, 1)).getUTCDay(); return iso(year, month, 1 + ((day - first + 7) % 7) + (n - 1) * 7); }
  const lastDate = new Date(Date.UTC(year, month + 1, 0)), last = lastDate.getUTCDay();
  return iso(year, month, lastDate.getUTCDate() - ((last - day + 7) % 7));
}
/** Easter Sunday (Gregorian; the anonymous algorithm in Meeus, Astronomical Algorithms). */
function easter(year: number) {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return iso(year, month - 1, day);
}
/** A fixed-date holiday on a weekend is observed on Friday (Saturday) or Monday (Sunday). New Year's Day on a Saturday is
 * not observed on the Friday before, because that Friday ends the previous year's last trading week. */
function observed(year: number, month: number, day: number, saturdayToFriday = true) {
  const date = iso(year, month, day), dow = weekday(date);
  if (dow === 6) return saturdayToFriday ? iso(year, month, day - 1) : null;
  if (dow === 0) return iso(year, month, day + 1);
  return date;
}

const cache = new Map<number, Set<string>>();
export function marketHolidays(year: number): Set<string> {
  const known = cache.get(year);
  if (known) return known;
  const goodFriday = new Date(`${easter(year)}T12:00:00Z`); goodFriday.setUTCDate(goodFriday.getUTCDate() - 2);
  const days = [
    observed(year, 0, 1, false),
    year === 2025 ? '2025-01-09' : null, // Nasdaq equity trader alert ETA2025-1
    nthWeekday(year, 0, 1, 3), // Martin Luther King Jr. Day
    nthWeekday(year, 1, 1, 3), // Washington's Birthday
    goodFriday.toISOString().slice(0, 10),
    nthWeekday(year, 4, 1, -1), // Memorial Day
    ...(year >= 2022 ? [observed(year, 5, 19)] : []), // Juneteenth, a market holiday since 2022
    observed(year, 6, 4),
    nthWeekday(year, 8, 1, 1), // Labor Day
    nthWeekday(year, 10, 4, 4), // Thanksgiving
    observed(year, 11, 25),
  ].filter((day): day is string => Boolean(day));
  const set = new Set(days);
  cache.set(year, set);
  return set;
}
export const isMarketHoliday = (date: string) => marketHolidays(Number(date.slice(0, 4))).has(date);
export const isTradingDay = (date: string) => { const dow = weekday(date); return dow !== 0 && dow !== 6 && !isMarketHoliday(date); };
/** The date itself when it is a trading day, otherwise the trading day before it. */
export function onOrBeforeTradingDay(date: string) {
  let day = date;
  for (let step = 0; step < 10 && !isTradingDay(day); step += 1) { const at = new Date(`${day}T12:00:00Z`); at.setUTCDate(at.getUTCDate() - 1); day = at.toISOString().slice(0, 10); }
  return day;
}
