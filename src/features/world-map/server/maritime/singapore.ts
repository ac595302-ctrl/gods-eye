import { createHash } from 'node:crypto';
import {
  singaporeMaritimeSnapshotSchema, type SingaporeMaritimeSeries, type SingaporeMaritimeSnapshot, type SingaporeMaritimeSource,
} from '../../contracts/singapore';
import type { ProxiedFeedCache, ProxiedFeedPolicy } from '../proxiedFeedCache';

const BASE = 'https://data.gov.sg/api/action/datastore_search';
const TERMS = 'https://data.gov.sg/open-data-licence';
const TOTAL_ID = 'd_d48c5a038904f6da3c603cd854b6c191';
const BREAKDOWN_ID = 'd_8f264219109e61fffa87ac64dd5a9a65';
const MONTHS = 14;
export const SINGAPORE_MARITIME_MAX_BYTES = 300_000;
export const SINGAPORE_MARITIME_TIMEOUT_MS = 8_000;

/** Two monthly tables, one batched request per table. The public Datastore Search limit is four calls per ten seconds;
 * this policy is deliberately much slower and is a local budget, not a claimed provider quota. */
export const SINGAPORE_MARITIME_POLICY: ProxiedFeedPolicy = {
  host: 'data.gov.sg', label: 'Singapore MPA maritime statistics', minIntervalMs: 12 * 3_600_000,
  maxPer24h: 4, maxStaleMs: 31 * 86_400_000,
  basis: 'Two monthly datasets, refreshed at most twice daily; public Datastore Search allows four calls per ten seconds.',
};

type Kind = 'total' | 'breakdown';
type SourceDefinition = { kind: Kind; resourceId: string; id: SingaporeMaritimeSource['id']; name: string; limit: number };
const SOURCES: Record<Kind, SourceDefinition> = {
  total: { kind: 'total', resourceId: TOTAL_ID, id: 'sg-mpa-arrivals-total', name: 'Vessel Arrivals (>75 GT) Total, Monthly', limit: 15 },
  breakdown: { kind: 'breakdown', resourceId: BREAKDOWN_ID, id: 'sg-mpa-arrivals-breakdown', name: 'Vessel Arrivals (>75 GT) Breakdown, Monthly', limit: 200 },
};

/** Last 14 calendar months are projected from each sorted answer. One extra total row, and extra breakdown rows,
 * reveal a possibly truncated boundary without paging the provider or assuming a fixed number of ship classes. */
export function singaporeMaritimeUrl(kind: Kind): string {
  const definition = SOURCES[kind], url = new URL(BASE);
  url.searchParams.set('resource_id', definition.resourceId);
  url.searchParams.set('limit', String(definition.limit));
  url.searchParams.set('sort', 'month desc');
  return url.toString();
}

type JsonRecord = Record<string, unknown>;
function object(value: unknown): JsonRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Singapore MPA returned an invalid dataset.');
  return value as JsonRecord;
}
function sourceText(value: unknown, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw Error('Singapore MPA returned invalid text.');
  return value.trim();
}
function monthIndex(value: string): number {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value) || Number(value.slice(0, 4)) < 1000) throw Error('Singapore MPA returned an invalid month.');
  return Number(value.slice(0, 4)) * 12 + Number(value.slice(5)) - 1;
}
function indexMonth(value: number): string {
  const year = Math.floor(value / 12), month = value % 12 + 1;
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
}
type Observation = { value: number | null; status: string | null };
function observation(value: unknown): Observation {
  if (value == null || value === '') return { value: null, status: null };
  if (typeof value !== 'string' && typeof value !== 'number') throw Error('Singapore MPA returned an invalid vessel count.');
  const written = String(value).trim();
  if (!written) return { value: null, status: null };
  if (/^(?:-|:|n\/?a|\.{1,3})$/i.test(written)) return { value: null, status: written };
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(written)) throw Error('Singapore MPA returned an invalid vessel count.');
  const number = Number(written.replace(/,/g, ''));
  if (!Number.isSafeInteger(number) || number < 0) throw Error('Singapore MPA returned an invalid vessel count.');
  return { value: number, status: null };
}

function source(definition: SourceDefinition, retrievedAt: string | null, state: SingaporeMaritimeSource['state'], body: string | null,
  notice: string | null, error: string | null): SingaporeMaritimeSource {
  const access = retrievedAt ? `, accessed ${retrievedAt.slice(0, 10)},` : ',';
  return {
    id: definition.id, name: `Singapore MPA · ${definition.name}`,
    url: `https://data.gov.sg/datasets/${definition.resourceId}/view`, queryUrl: singaporeMaritimeUrl(definition.kind), termsUrl: TERMS,
    attribution: `Contains information from ${definition.name}${access} from data.gov.sg (Maritime and Port Authority of Singapore), made available under the Singapore Open Data Licence 1.0.`,
    modification: definition.kind === 'total' ? 'Selected the latest 14 months; same-month-last-year difference calculated by God’s Eye.'
      : 'Selected the latest 14 months and presented MPA’s vessel types separately.',
    coverage: 'Monthly Singapore vessel arrivals over 75 gross tonnage; smaller vessels are excluded.', cadence: 'monthly',
    retrievedAt, original: body === null ? null : { bytes: Buffer.byteLength(body), sha256: createHash('sha256').update(body).digest('hex') },
    state, notice: notice ? notice.slice(0, 300) : null, error: error ? error.slice(0, 200) : null,
    limitations: ['The latest month is a preliminary estimate; historical values may be revised.',
      'Monthly arrivals are not current vessel positions, daily traffic, or unique ships.',
      'The dataset column legend does not state the gross-tonnage scale, so that measure is not displayed.',
      ...(definition.kind === 'breakdown' ? ['Vessel types use the publisher’s own labels; no total is calculated by summing them.'] : [])],
  };
}

/** Parse one dataset independently. A later same-month row beyond the bounded result could make its oldest retained
 * month incomplete; that month is labelled partial and its figures are withheld. Other months remain usable. */
export function parseSingaporeMaritime(kind: Kind, body: string, retrievedAt: string,
  state: 'fresh' | 'cached' | 'stale' = 'fresh', notice: string | null = null): SingaporeMaritimeSeries {
  const definition = SOURCES[kind], bytes = Buffer.byteLength(body), fetchedAt = Date.parse(retrievedAt);
  if (bytes > SINGAPORE_MARITIME_MAX_BYTES) throw Error('Singapore MPA response exceeded the size limit.');
  if (!Number.isFinite(fetchedAt)) throw Error('A valid retrieval time is required.');
  const json = object(JSON.parse(body)), result = object(json.result), records = result.records, totalRecords = result.total;
  if (json.success !== true || result.resource_id !== definition.resourceId || !Array.isArray(records)
    || typeof totalRecords !== 'number' || !Number.isSafeInteger(totalRecords) || totalRecords < records.length
    || records.length > definition.limit) throw Error('Singapore MPA returned an unexpected dataset.');
  const rows = records.map(object);
  let previous = Number.POSITIVE_INFINITY;
  const grouped = new Map<string, Array<{ label: string | null; value: Observation }>>();
  const singaporeNow = new Date(fetchedAt + 8 * 3_600_000).toISOString().slice(0, 7);
  for (const row of rows) {
    const month = sourceText(row.month, 7), index = monthIndex(month);
    if (index > previous) throw Error('Singapore MPA response was not sorted by newest month.');
    if (month > singaporeNow) throw Error('Singapore MPA returned a future observation month.');
    previous = index;
    const label = kind === 'breakdown' ? sourceText(row.vessel_type, 80) : null;
    const group = grouped.get(month) || [];
    if (group.some(item => item.label === label)) throw Error('Singapore MPA returned duplicate monthly observations.');
    group.push({ label, value: observation(row.number_of_vessels) });
    grouped.set(month, group);
  }
  const latest = rows.length ? sourceText(rows[0].month, 7) : null;
  const latestIndex = latest ? monthIndex(latest) : null, last = rows.length ? sourceText(rows[rows.length - 1].month, 7) : null;
  const partialMonth = latestIndex !== null && last && totalRecords > rows.length && monthIndex(last) >= latestIndex - (MONTHS - 1) ? last : null;
  const periods = latestIndex === null ? [] : Array.from({ length: MONTHS }, (_, index) => {
    const month = indexMonth(latestIndex - index), entries = grouped.get(month), partial = month === partialMonth;
    return {
      month, preliminary: month === latest, coverage: partial ? 'partial' as const : entries ? 'reported' as const : 'missing' as const,
      // A breakdown does not itself report a total; the independent total table owns that measure.
      arrivals: !partial && kind === 'total' && entries?.[0] ? entries[0].value : { value: null, status: null },
      vesselClasses: !partial && kind === 'breakdown' && entries
        ? entries.map(item => ({ code: item.label!, label: item.label!, observation: item.value })) : [],
    };
  });
  const current = periods[0], year = latest ? `${Number(latest.slice(0, 4)) - 1}${latest.slice(4)}` : null;
  const prior = periods.find(period => period.month === year), currentValue = current?.arrivals.value, priorValue = prior?.arrivals.value;
  const yearOverYear = kind === 'total' && latest && current && prior && currentValue != null && priorValue != null ? {
    currentMonth: latest, priorMonth: prior.month, difference: currentValue - priorValue,
    percent: priorValue === 0 ? null : (currentValue - priorValue) * 100 / priorValue,
  } : null;
  return {
    source: source(definition, new Date(fetchedAt).toISOString(), state, body, notice, null), periods, latestMonth: latest, yearOverYear,
  };
}

type Captured = { series: SingaporeMaritimeSeries; body: string | null };
async function readSource(cache: Pick<ProxiedFeedCache, 'read'>, kind: Kind, signal?: AbortSignal): Promise<Captured> {
  const definition = SOURCES[kind];
  try {
    const result = await cache.read(singaporeMaritimeUrl(kind), { timeoutMs: SINGAPORE_MARITIME_TIMEOUT_MS, maxBytes: SINGAPORE_MARITIME_MAX_BYTES, json: true }, signal);
    if (result.state === 'refused') throw Error(result.notice);
    if (result.state === 'upstream_error') throw Error(`Singapore MPA returned HTTP ${result.answer.status}.`);
    const body = result.answer.body;
    return { series: parseSingaporeMaritime(kind, body, new Date(result.answer.fetchedAt).toISOString(), result.state, result.notice || null), body };
  } catch (error) {
    signal?.throwIfAborted();
    const message = error instanceof Error ? error.message : 'The source did not answer.';
    return { series: { source: source(definition, null, 'unavailable', null, null, message), periods: [], latestMonth: null, yearOverYear: null }, body: null };
  }
}

/** Caller adds SINGAPORE_MARITIME_POLICY to the existing cache. The two answers remain independent, are each fetched
 * at most once per cache interval, and are never mixed by observation month or class. Raw bodies stay server-side for
 * source retention in Unified Memory. A cancelled caller does not turn cancellation into a source failure. */
export async function readSingaporeMaritimeWithOriginal(cache: Pick<ProxiedFeedCache, 'read'>, signal?: AbortSignal): Promise<{ snapshot: SingaporeMaritimeSnapshot; originalBody: string }> {
  signal?.throwIfAborted();
  const [total, breakdown] = await Promise.all([readSource(cache, 'total', signal), readSource(cache, 'breakdown', signal)]);
  signal?.throwIfAborted();
  const snapshot = singaporeMaritimeSnapshotSchema.parse({
    version: 1, port: { id: 'maritime:singapore-mpa:port:singapore', name: 'Singapore', position: null },
    total: total.series, breakdown: breakdown.series,
  });
  const originalBody = [total.body === null ? null : `=== Singapore MPA monthly arrivals: total ===\n${total.body}`,
    breakdown.body === null ? null : `=== Singapore MPA monthly arrivals: breakdown ===\n${breakdown.body}`].filter((part): part is string => part !== null).join('\n\n');
  return { snapshot, originalBody };
}
