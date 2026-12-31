/** A read-only view of a source-bound Memory observation, never a new retained event. */
export type UpcomingKind = 'earnings' | 'ipo' | 'economic-release' | 'sports';
export type UpcomingObservation = {
  id: string;
  kind: UpcomingKind;
  title: string;
  source: string;
  sourceId: string;
  recordId: string;
  /** The provider's value. Date-only values remain date-only. */
  scheduledAt: string;
  precision: 'day' | 'instant';
  status: 'official-schedule' | 'provider-estimate' | 'provider-schedule' | 'needs-review';
  detail?: string;
  knownAt?: string;
  sourceUrl?: string;
};
export type UpcomingRead = {
  observations: UpcomingObservation[];
  /** Coverage is bounded to recently retained observations; it is not a global calendar. */
  incomplete: string[];
};

/** Strict calendar-day validation, including leap days; Date.parse alone normalizes impossible dates. */
export function validDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const at = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(at) && new Date(at).toISOString().slice(0, 10) === value;
}

/** Only timestamps with an explicit offset represent instants; never guess a time zone. */
export function validInstant(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/i.test(value)) return false;
  return validDay(value.slice(0, 10)) && Number.isFinite(Date.parse(value));
}

/** Market dates are provider calendar days, not instants in the viewer's time zone. */
export function marketToday(now: number) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(now));
  const part = (name: string) => parts.find((item) => item.type === name)?.value || '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}
