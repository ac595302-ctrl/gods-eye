import { createHash } from 'node:crypto';
import { maritimeSnapshotSchema, type MaritimeSnapshot } from '../../contracts/maritime';
import type { ProxiedFeedCache, ProxiedFeedPolicy } from '../proxiedFeedCache';

/** The publisher's own reporting-port IDs and names were checked in the dataset's dimension metadata. They are not
 * used as aliases for another registry. This deliberately small, fixed selection makes one predictable upstream read. */
export const EUROSTAT_MARITIME_PORTS = [
  'NL_0NLRTM', // Rotterdam
  'BE_0BE003', // Antwerp-Bruges
  'DE_1DEHAM', // Hamburg
  'EL_0GRPIR', // Piraeus
  'ES_2ESBCN', // Barcelona
  'FI_0FIHEL', // Helsinki
] as const;

const BASE = 'https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/mar_tf_qm';
export const EUROSTAT_MARITIME_MAX_BYTES = 1_000_000;
export const EUROSTAT_MARITIME_TIMEOUT_MS = 8_000;
export const EUROSTAT_MARITIME_POLICY: ProxiedFeedPolicy = {
  host: 'ec.europa.eu', label: 'Eurostat maritime statistics', minIntervalMs: 12 * 3_600_000,
  maxPer24h: 2, maxStaleMs: 7 * 86_400_000,
  basis: 'Eurostat updates its database at most twice daily; one fixed batch covers the selected ports.',
};

export function eurostatMaritimeUrl(): string {
  const url = new URL(BASE);
  url.searchParams.set('lang', 'EN');
  url.searchParams.set('freq', 'Q');
  url.searchParams.set('unit', 'NR');
  url.searchParams.set('tonnage', 'TOTAL');
  // All published vessel classes in a single request. TOTAL is kept separate and never added to its components.
  for (const port of EUROSTAT_MARITIME_PORTS) url.searchParams.append('rep_mar', port);
  url.searchParams.set('lastTimePeriod', '12');
  return url.toString();
}

type JsonRecord = Record<string, unknown>;
function object(value: unknown): JsonRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Eurostat returned an invalid statistical dataset.');
  return value as JsonRecord;
}
function text(value: unknown, maximum: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > maximum) throw Error('Eurostat returned invalid metadata.');
  return value.trim();
}
type Axis = { codes: string[]; labels: Record<string, string>; positions: Map<string, number> };
function axis(value: unknown, size: number, maxSize: number): Axis {
  if (!Number.isInteger(size) || size < 0 || size > maxSize) throw Error('Eurostat returned an unsupported dimension size.');
  const category = object(object(value).category), index = object(category.index), labels = object(category.label);
  const entries = Object.entries(index);
  if (entries.length !== size) throw Error('Eurostat returned an incomplete dimension index.');
  const positions = new Map<string, number>();
  const used = new Set<number>();
  const codes = new Array<string>(size);
  for (const [code, rawPosition] of entries) {
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(code) || typeof rawPosition !== 'number' || !Number.isInteger(rawPosition)
      || rawPosition < 0 || rawPosition >= size || used.has(rawPosition)) throw Error('Eurostat returned an invalid dimension index.');
    used.add(rawPosition); positions.set(code, rawPosition); codes[rawPosition] = code;
  }
  return { codes, positions, labels: Object.fromEntries(codes.map(code => [code, text(labels[code], 160)])) };
}

/** Decode the provider's JSON-stat cube using its declared dimension order, not a presumed offset. Absent cells stay
 * null even for class totals and previously reported quarters. Provider flags remain attached to their own cells. */
export function parseEurostatMaritime(body: string, retrievedAt: string, state: 'fresh' | 'cached' | 'stale' = 'fresh', notice: string | null = null): MaritimeSnapshot {
  const bytes = Buffer.byteLength(body);
  if (bytes > EUROSTAT_MARITIME_MAX_BYTES) throw Error('Eurostat response exceeded the size limit.');
  if (!Number.isFinite(Date.parse(retrievedAt))) throw Error('A valid retrieval time is required.');
  const json = object(JSON.parse(body));
  if (json.class !== 'dataset' || json.source !== 'ESTAT' || object(json.extension).id !== 'MAR_TF_QM'
    || !Array.isArray(json.id) || !Array.isArray(json.size)) {
    throw Error('Eurostat returned an unexpected statistical dataset.');
  }
  const ids = json.id as unknown[], sizes = json.size as unknown[], required = ['freq', 'tonnage', 'vessel', 'unit', 'rep_mar', 'time'];
  if (ids.length !== required.length || sizes.length !== ids.length || new Set(ids).size !== ids.length
    || ids.some(id => typeof id !== 'string' || !required.includes(id))) throw Error('Eurostat returned unsupported dimensions.');
  const dimensions = object(json.dimension), indexes = new Map<string, Axis>();
  const max: Record<string, number> = { freq: 1, tonnage: 1, vessel: 20, unit: 1, rep_mar: 12, time: 12 };
  ids.forEach((id, i) => indexes.set(id as string, axis(dimensions[id as string], sizes[i] as number, max[id as string])));
  const getAxis = (id: string) => indexes.get(id)!;
  if (getAxis('freq').codes.join() !== 'Q' || getAxis('tonnage').codes.join() !== 'TOTAL'
    || getAxis('unit').codes.join() !== 'NR' || !getAxis('vessel').positions.has('TOTAL')) {
    throw Error('Eurostat returned different measures than requested.');
  }
  if (getAxis('rep_mar').codes.some(code => !EUROSTAT_MARITIME_PORTS.includes(code as typeof EUROSTAT_MARITIME_PORTS[number]))
    || getAxis('time').codes.some(code => !/^\d{4}-Q[1-4]$/.test(code))) throw Error('Eurostat returned an unexpected port or period.');
  const cellCount = (sizes as number[]).reduce((a, b) => a * b, 1);
  if (cellCount > 3_000) throw Error('Eurostat response contained too many cells.');
  const values = json.value == null ? {} : object(json.value), statuses = json.status == null ? {} : object(json.status);
  for (const key of [...Object.keys(values), ...Object.keys(statuses)]) {
    if (!/^(0|[1-9]\d*)$/.test(key) || Number(key) >= cellCount) throw Error('Eurostat returned an invalid observation index.');
  }
  const readCell = (port: string, vessel: string, time: string): { value: number | null; status: string | null } => {
    const selected: Record<string, string> = { freq: 'Q', tonnage: 'TOTAL', vessel, unit: 'NR', rep_mar: port, time };
    let offset = 0;
    ids.forEach((id, i) => { offset = offset * (sizes[i] as number) + getAxis(id as string).positions.get(selected[id as string])!; });
    const rawValue = values[String(offset)], rawStatus = statuses[String(offset)];
    if (rawValue != null && (typeof rawValue !== 'number' || !Number.isSafeInteger(rawValue) || rawValue < 0)) throw Error('Eurostat returned an invalid vessel count.');
    if (rawStatus != null && (typeof rawStatus !== 'string' || rawStatus.length > 40)) throw Error('Eurostat returned an invalid observation status.');
    return { value: typeof rawValue === 'number' ? rawValue : null, status: typeof rawStatus === 'string' ? rawStatus : null };
  };

  const periods = [...getAxis('time').codes].sort();
  const classes = getAxis('vessel').codes.filter(code => code !== 'TOTAL');
  const ports = getAxis('rep_mar').codes.map(code => {
    const series = periods.map(quarter => ({ quarter, arrivals: readCell(code, 'TOTAL', quarter),
      vesselClasses: classes.map(vessel => ({ code: vessel, label: getAxis('vessel').labels[vessel], observation: readCell(code, vessel, quarter) })) }));
    const latest = [...series].reverse().find(row => row.arrivals.value !== null);
    const priorQuarter = latest ? `${Number(latest.quarter.slice(0, 4)) - 1}${latest.quarter.slice(4)}` : null;
    const prior = series.find(row => row.quarter === priorQuarter);
    const currentValue = latest?.arrivals.value, priorValue = prior?.arrivals.value;
    const yearOverYear = latest && prior && currentValue != null && priorValue != null ? {
      currentQuarter: latest.quarter, priorQuarter: prior.quarter, difference: currentValue - priorValue,
      percent: priorValue === 0 ? null : (currentValue - priorValue) * 100 / priorValue,
    } : null;
    return { id: `maritime:eurostat:mar_tf_qm:port:${code}`, sourceCode: code, name: getAxis('rep_mar').labels[code],
      position: null, periods: series, latestQuarter: latest?.quarter || null, yearOverYear };
  });
  const publisherUpdatedAt = text(json.updated, 60);
  if (!Number.isFinite(Date.parse(publisherUpdatedAt)) || !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(publisherUpdatedAt)) {
    throw Error('Eurostat returned an invalid publisher update time.');
  }
  return maritimeSnapshotSchema.parse({
    version: 1,
    source: {
      id: 'eurostat-mar-tf-qm', name: 'Eurostat · vessels arriving in main ports',
      url: 'https://ec.europa.eu/eurostat/databrowser/view/mar_tf_qm/default/table', queryUrl: eurostatMaritimeUrl(),
      termsUrl: 'https://ec.europa.eu/eurostat/help/copyright-notice', attribution: 'Source: Eurostat, mar_tf_qm',
      modification: 'Selected ports and recent quarters; same-quarter-last-year differences calculated by God’s Eye.',
      coverage: 'Selected European reporting ports; Eurostat source codes, not a worldwide port census.', cadence: 'quarterly',
      limitations: ['Quarterly arrivals, not daily traffic or current vessel positions.',
        'Published figures can be delayed or revised; missing values are not zero.',
        'A vessel making multiple calls can be counted more than once. Reported vessel classes and totals are not additive rows.',
        'No port coordinates or chokepoint transits are supplied by this table.'],
      publisherUpdatedAt, retrievedAt: new Date(retrievedAt).toISOString(),
      original: { bytes, sha256: createHash('sha256').update(body).digest('hex') }, state,
      notice: notice ? notice.slice(0, 300) : null,
    }, ports,
    unreturnedPortCodes: EUROSTAT_MARITIME_PORTS.filter(code => !getAxis('rep_mar').positions.has(code)),
    unavailable: ['Daily port activity', 'Chokepoint transits', 'Port coordinates', 'Ports outside this selected European coverage'],
  });
}

/** The caller owns the shared ProxiedFeedCache and its lifetime. Add EUROSTAT_MARITIME_POLICY to that owner's policy
 * list; it coalesces requests, enforces the interval, supplies cancellation and can serve a labelled stale answer.
 * Returning the exact answer with its projection avoids a race with cache replacement while retaining a source
 * revision. It stays server-side; the caller may write it through Unified Memory under the source's reuse terms. */
export async function readEurostatMaritimeWithOriginal(cache: Pick<ProxiedFeedCache, 'read'>, signal?: AbortSignal): Promise<{ snapshot: MaritimeSnapshot; originalBody: string }> {
  const result = await cache.read(eurostatMaritimeUrl(), { timeoutMs: EUROSTAT_MARITIME_TIMEOUT_MS, maxBytes: EUROSTAT_MARITIME_MAX_BYTES, json: true }, signal);
  if (result.state === 'refused') throw Error(result.notice);
  if (result.state === 'upstream_error') throw Error(`Eurostat returned HTTP ${result.answer.status}.`);
  return { snapshot: parseEurostatMaritime(result.answer.body, new Date(result.answer.fetchedAt).toISOString(), result.state, result.notice || null),
    originalBody: result.answer.body };
}

/** UI-only projection for callers that do not retain the source response. */
export async function readEurostatMaritime(cache: Pick<ProxiedFeedCache, 'read'>, signal?: AbortSignal): Promise<MaritimeSnapshot> {
  return (await readEurostatMaritimeWithOriginal(cache, signal)).snapshot;
}
