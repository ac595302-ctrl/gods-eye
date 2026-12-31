/** A source's date as a person reads it. A date with less than a day (2026-10, or words) stays as the source gave it. */
export function sourceDay(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}(T|$)/.test(value)) return value;
  const day = /^\d{4}-\d{2}-\d{2}$/.test(value), at = Date.parse(day ? value + 'T12:00:00Z' : value);
  return Number.isFinite(at) ? new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric', ...(day ? { timeZone: 'UTC' } : {}) }) : value;
}
