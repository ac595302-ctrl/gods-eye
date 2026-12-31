/** The time a publisher means (22 Dec 2026). Some feeds write a date without a time zone, which was read in the zone of
 * this computer, and some write their own local time and call it UTC: a Manila report was eight hours in the future and
 * stayed on top of the feed all day. `zone` is the publisher's own time zone, set for publishers seen to do this;
 * `labelledUtc` says that its "+0000" is really that local time; `dayFirst` that
 * 03-12-2026 is the third of December. */
export type PublisherClock = { zone: string; labelledUtc?: boolean; dayFirst?: boolean };
const ZONE = /(?:[zZ]|[+-]\d{2}:?\d{2}|\b(?:GMT|UTC|UT|[ECMP][SD]T))\s*$/, UTC = /(?:[zZ]|[+-]00:?00|\b(?:GMT|UTC|UT))\s*$/;
const DAY = /^\s*\d{4}-\d{2}-\d{2}\s*$/;

/** How far the zone is ahead of UTC at that moment, in ms. */
function ahead(zone: string, at: number) {
  const part = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(at).map(({ type, value }) => [type, Number(value)]));
  return Date.UTC(part.year, part.month - 1, part.day, part.hour, part.minute, part.second) - Math.floor(at / 1000) * 1000;
}

/** The publisher's date as an ISO time, or '' when it is not a date. A date without a zone is UTC unless the publisher's
 * zone is known, so that every computer reads the same time. */
export function publisherDate(raw: unknown, clock?: PublisherClock): string {
  const given = typeof raw === 'string' ? raw.trim() : '', text = clock?.dayFirst ? given.replace(/^(\d{1,2})[-./](\d{1,2})[-./](20\d\d)\b/, (_, day, month, year) => `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`) : given;
  if (!text) return '';
  const local = !ZONE.test(text) || Boolean(clock?.labelledUtc && UTC.test(text)), plain = text.replace(ZONE, '').trim();
  const at = Date.parse(local ? (/^\d{4}-\d{2}-\d{2}[T ]\d/.test(plain) ? plain.replace(' ', 'T') + 'Z' : DAY.test(plain) ? plain : plain + ' UTC') : text);
  if (!Number.isFinite(at)) { const other = Date.parse(text); return Number.isFinite(other) ? new Date(other).toISOString() : ''; }
  if (!local || !clock || DAY.test(plain)) return new Date(at).toISOString();
  try { const first = at - ahead(clock.zone, at); return new Date(at - ahead(clock.zone, first)).toISOString(); } catch { return new Date(at).toISOString(); }
}
