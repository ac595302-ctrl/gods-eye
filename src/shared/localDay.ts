/** The reader's own calendar day, YYYY-MM-DD. `toISOString()` gives the day in UTC, which is tomorrow from the evening on
 * in the Americas: at 23:00 in Chicago the Calls list named the next day "Today" (19 Dec 2026). */
export const localDay = (date = new Date()) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

/** The local day a number of days away. Noon avoids the hour that a clock change adds or takes away. */
export const localDayIn = (days: number, from = new Date()) => localDay(new Date(from.getFullYear(), from.getMonth(), from.getDate() + days, 12));
