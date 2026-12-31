/** A source's date as a reader says it: the local day and time for an instant, the day alone for a day, and anything else
 * as the source wrote it. */
export function citationDate(value: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) { const day = new Date(`${value}T00:00:00Z`); return Number.isFinite(day.getTime()) ? day.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }) : value; }
  if (!/^\d{4}-\d{2}-\d{2}T/.test(value)) return value;
  const at = new Date(value);
  return Number.isFinite(at.getTime()) ? at.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : value;
}
