import type { CompanyProfile, Quote } from './api';
import type { MacroSeries, YieldCurve } from './officialMacro';
import { getQuoteDisplayStatus } from './quoteStatus';

/** The five provenance fields every Stock Desk number carries (adaptation plan §3.2, 24 Nov 2026): who published it, under
 * what licence, how late it can be, when the observed event happened and when this desk received it. Every field comes
 * from the read itself; a field the source does not give stays "not stated", never guessed. */
export type Provenance = {
  source: string;
  licence: string;
  delay: string;
  /** ISO date (a dated observation) or date-time (a trade or quote). */
  eventTime?: string;
  /** ISO date-time the desk received the value, or the filing date for SEC data. */
  knownTime?: string;
  quality: 'live' | 'final' | 'stale' | 'unavailable' | 'official' | 'filed' | 'provider';
  /** The chip's own text: short enough for one line beside the number. */
  short: string;
  note?: string;
  url?: string;
};

const LICENCES: Record<string, string> = {
  'personal-use': 'Personal use only; not for redistribution',
  'public-domain': 'Public domain (US government work)',
};
export const licenceLabel = (licence: string) => LICENCES[licence] || licence || 'Not stated by the source';

/** Seconds or milliseconds since the epoch, as sources send them, to an ISO date-time. */
const isoFromEpoch = (value?: number) => {
  if (!value || !Number.isFinite(value) || value <= 0) return undefined;
  return new Date(value < 10_000_000_000 ? value * 1000 : value).toISOString();
};
const clock = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const shortDay = (iso: string) => new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(iso.length === 10 ? { timeZone: 'UTC' } : {}) });

/** "Fri, Nov 21, 2026" for a dated observation; "Nov 21, 2026, 3:59:58 PM EST" for a timestamp. */
export function provenanceTime(iso?: string) {
  if (!iso) return '';
  if (iso.length === 10) return new Date(`${iso}T12:00:00Z`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  return new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit', timeZoneName: 'short' });
}

const QUOTE_DELAY: Record<string, string> = {
  live: 'Real-time: the latest trade the source reports',
  final: 'Final value of the last session; the market is closed',
  stale: 'Stale: no fresh read for more than three minutes',
  unavailable: 'No current value',
};
/** A quote's price, change, range and volume: one source and one read, so one provenance for all of them. */
export function quoteProvenance(quote: Quote | null | undefined, now = Date.now()): Provenance | null {
  if (!quote) return null;
  const status = getQuoteDisplayStatus(quote, now);
  const eventTime = isoFromEpoch(quote.marketTimestamp);
  return {
    source: quote.source || status.provider,
    licence: quote.licence || '',
    delay: QUOTE_DELAY[status.quality],
    eventTime,
    knownTime: isoFromEpoch(quote.receivedAt),
    quality: status.quality,
    short: [status.label, status.provider, eventTime ? clock(eventTime) : ''].filter(Boolean).join(' · '),
    note: status.detail,
  };
}

/** One published macro series (FRED and the agency behind it): dated observations, subject to revision. */
export function macroProvenance(row: MacroSeries & { licence?: string; retrievedAt?: string }): Provenance {
  const daily = /daily/i.test(row.frequency);
  return {
    source: `${row.source} via FRED (series ${row.id})`,
    licence: row.licence || '',
    delay: daily ? 'Published once a business day, for the previous day' : 'Published monthly, for the previous month; revised later',
    eventTime: row.latest?.date,
    knownTime: row.retrievedAt,
    quality: 'official',
    short: row.latest ? `${row.source} · ${shortDay(row.latest.date)}` : row.source,
    note: 'The event time is the observation period the agency reports, not a trade time. Values are revised by the publisher.',
    url: row.sourceUrl,
  };
}

/** The Treasury curve: eight H.15 maturities observed on the same date. */
export function curveProvenance(curve: YieldCurve & { licence?: string }): Provenance {
  const latest = curve.curves[0]?.date;
  return {
    source: curve.source,
    licence: curve.licence || 'public-domain',
    delay: 'Published once a business day, for the previous day',
    eventTime: latest,
    knownTime: curve.retrievedAt,
    quality: 'official',
    short: latest ? `Treasury H.15 · ${shortDay(latest)}` : 'Treasury H.15',
    note: 'Only dates on which every maturity was published are used; the earlier curves are the nearest such dates.',
    url: curve.sourceUrl,
  };
}

type FiledCell = { filed: string } | null;
/** SEC statements as filed: the event is the newest period shown, known on the newest filing among its values. */
export function financialsProvenance(table: { source: string; asOf: string; retrievedAt: string; periods: Array<{ end: string }>; lines: Array<{ cells: FiledCell[] }> }): Provenance {
  const newestPeriod = table.periods.at(-1)?.end;
  const newestFiling = table.lines.flatMap((line) => line.cells).reduce<string>((latest, cell) => cell && cell.filed > latest ? cell.filed : latest, '');
  return {
    source: table.source,
    licence: 'public-domain',
    delay: 'As filed: each value is dated by its filing; hover a value for its form and accession',
    eventTime: newestPeriod,
    knownTime: newestFiling || undefined,
    quality: 'filed',
    short: newestFiling ? `SEC XBRL · filed ${shortDay(newestFiling)}` : 'SEC XBRL',
    note: `Read from SEC on ${provenanceTime(table.retrievedAt)}. Known time is the newest filing date among the values shown (known on ${table.asOf}).`,
  };
}

/** The SEC filings list: each filing is dated by EDGAR; the list is as of the read. */
export function filingsProvenance(filings: { source: string; retrievedAt: string; filings: Array<{ filedDate: string }> }): Provenance {
  const newest = filings.filings[0]?.filedDate;
  return {
    source: filings.source,
    licence: 'public-domain',
    delay: 'Published by EDGAR minutes after the SEC accepts a filing',
    eventTime: newest,
    knownTime: filings.retrievedAt,
    quality: 'filed',
    short: newest ? `SEC EDGAR · newest ${shortDay(newest)}` : 'SEC EDGAR',
    note: 'Event time is the newest filing date; each row shows its own.',
  };
}

/** Company facts from the provider profile (market capitalisation, share count, listing). */
export function profileProvenance(profile: CompanyProfile & { source?: string; retrievedAt?: string }): Provenance {
  return {
    source: profile.source || 'Provider company profile',
    licence: 'personal-use',
    delay: 'Read when the asset opened; market capitalisation uses the provider’s price at that time',
    knownTime: profile.retrievedAt,
    quality: 'provider',
    short: profile.source ? profile.source.replace(/ company profile$/i, '') : 'Company profile',
    note: 'The provider does not date its share count; the event time is not stated.',
  };
}
