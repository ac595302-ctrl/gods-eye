import type { WorldMemoryObject } from '../../../../types/worldMemory';
import { marketToday, validDay, validInstant, type UpcomingObservation, type UpcomingRead } from '../../shared/timeline/upcoming';

type RecordRead = {
  object: WorldMemoryObject;
  selectedSource: string | null;
  selectedSourceRecord?: { sensitivity?: string } | null;
  sourceDataAvailable?: boolean;
  sourceData?: unknown;
} | null;
export type UpcomingMemoryReads = {
  list(type: 'market_workspace_snapshot' | 'sports_match', limit: number, signal: AbortSignal): Promise<WorldMemoryObject[]>;
  listBound(ids: string[], sourceId: string, signal: AbortSignal): Promise<WorldMemoryObject[]>;
  record(id: string, sourceId: string, namespace: string | undefined, signal: AbortSignal): Promise<RecordRead>;
};

const LIMIT = 120;
const str = (value: unknown, max = 500) => typeof value === 'string' && value.trim().length <= max ? value.trim() : '';
const obj = (value: unknown): Record<string, any> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : {};
const endpoint = (record: WorldMemoryObject) => str(obj(record.metadata.marketSnapshot).endpoint, 120);
const currentEndpoint = new Set(['/calendar/earnings', '/calendar/ipo', '/alt/economic-calendar']);

/** The exact retained response, read through the same record/source binding as Unified Files. */
export function marketObservations(record: WorldMemoryObject, sourceId: string, packet: unknown, now: number): UpcomingObservation[] {
  const snapshot = obj(record.metadata.marketSnapshot), path = endpoint(record), data = obj(packet);
  if (!currentEndpoint.has(path) || str(data.id, 180) !== str(snapshot.marketPacketId, 180)
    || String(obj(data.provenance).endpoint || '').split('?')[0] !== path) return [];
  const base = { sourceId, recordId: record.id }, knownAt = str(data.createdAt, 80) || undefined;
  const today = marketToday(now);
  if (path === '/alt/economic-calendar') {
    const body = obj(data.payload);
    if (!Array.isArray(body.releases)) return [];
    const source = str(body.source, 300);
    if (!source) return [];
    return body.releases.slice(0, LIMIT).flatMap((value: unknown): UpcomingObservation[] => {
      const row = obj(value), name = str(row.name, 300), at = row.at;
      if (row.status !== 'upcoming' || !name || !validInstant(at) || Date.parse(at) <= now) return [];
      return [{ ...base, id: `${record.id}:release:${name}:${at}`, kind: 'economic-release', title: name, source,
        scheduledAt: at, precision: 'instant', status: 'official-schedule', knownAt: str(body.retrievedAt, 80) || knownAt,
        sourceUrl: 'https://www.bls.gov/schedule/news_release/' }];
    });
  }
  if (!Array.isArray(data.payload)) return [];
  return data.payload.slice(0, LIMIT).flatMap((value: unknown): UpcomingObservation[] => {
    const row = obj(value), symbol = str(row.symbol, 30), name = str(row.name, 300), source = str(row.source, 300);
    if (row.isFallback || (!symbol && !name) || !source || !validDay(row.isoDate) || row.isoDate < today) return [];
    if (path === '/calendar/ipo' && String(row.status || '').toLowerCase() !== 'upcoming') return [];
    const isIpo = path === '/calendar/ipo';
    const reportTime = str(row.time, 80).replace(/^time[- ]/i, '').replace(/-/g, ' ');
    const basis = str(row.dateBasis, 100);
    return [{ ...base, id: `${record.id}:${path}:${symbol || name}:${row.isoDate}`, kind: isIpo ? 'ipo' : 'earnings',
      title: isIpo ? `${name || symbol} · IPO` : `${name || symbol} · earnings`, source, scheduledAt: row.isoDate,
      precision: 'day', status: 'provider-estimate', knownAt: str(row.retrievedAt, 80) || knownAt,
      detail: [symbol && symbol !== name ? symbol : '', isIpo ? (basis || 'Provider IPO date') : reportTime].filter(Boolean).join(' · ') || undefined }];
  });
}

/** Historic sports records did not retain timeSet; their time stays explicitly uncertain. */
export function sportsObservation(record: WorldMemoryObject, now: number): UpcomingObservation | null {
  const metadata = obj(record.metadata), sourceId = str(metadata.originSourceId, 256), at = metadata.startTime;
  const source = str(metadata.provider, 300), title = str(record.displayLabel, 400);
  if (record.sensitivity !== 'public' || metadata.state !== 'pre' || !sourceId.startsWith('sports-desk:') || !source || !title
    || /postponed|cancelled|canceled|suspended/i.test(String(metadata.status || '') + ' ' + String(metadata.statusDetail || ''))
    || !validInstant(at) || Date.parse(at) <= now) return null;
  const detail = [str(metadata.league, 120), str(metadata.venue, 200), str(metadata.statusDetail, 120)].filter(Boolean).join(' · ');
  return { id: record.id, kind: 'sports', title, source, sourceId, recordId: record.id, scheduledAt: at, precision: 'instant',
    status: metadata.timeSet === true ? 'provider-schedule' : 'needs-review', detail: detail || undefined,
    knownAt: str(metadata.knownAt, 80) || undefined };
}

/** No provider calls, persistence, or broad payload transfer. Limit source records, check each exact source binding,
 * and return only public schedule fields. Latest source per market endpoint is authoritative for this projection. */
export async function readUpcomingMemory(reads: UpcomingMemoryReads, category: string, signal: AbortSignal, now = Date.now()): Promise<UpcomingRead> {
  const finance = category === 'ALL' || category === 'FINANCE', sports = category === 'ALL' || category === 'SPORTS';
  const incomplete: string[] = [], observations: UpcomingObservation[] = [];
  const [marketResult, sportsResult] = await Promise.allSettled([
    finance ? reads.list('market_workspace_snapshot', LIMIT, signal) : Promise.resolve([]),
    sports ? reads.list('sports_match', LIMIT, signal) : Promise.resolve([]),
  ]);
  if (marketResult.status === 'rejected') incomplete.push('Retained market calendars could not be read.');
  if (sportsResult.status === 'rejected') incomplete.push('Retained sports schedules could not be read.');
  const market = marketResult.status === 'fulfilled' ? marketResult.value : [];
  const games = sportsResult.status === 'fulfilled' ? sportsResult.value : [];
  if (market.length >= LIMIT) incomplete.push(`Market calendar search is limited to ${LIMIT} recent retained records.`);
  if (games.length >= LIMIT) incomplete.push(`Sports schedule search is limited to ${LIMIT} recent retained records.`);
  const latest = new Map<string, WorldMemoryObject>();
  for (const record of market) if (currentEndpoint.has(endpoint(record)) && !latest.has(endpoint(record))) latest.set(endpoint(record), record);
  for (const [path, record] of latest) {
    if (signal.aborted) break;
    const snapshot = obj(record.metadata.marketSnapshot), packetId = str(snapshot.marketPacketId, 180), namespace = str(record.metadata.payloadNamespace, 80);
    if (!packetId || !['market-packet', 'large-market-packet'].includes(namespace)) { incomplete.push(`${path} has no complete retained source.`); continue; }
    const sourceId = `market-source:${packetId}`;
    try {
      const read = await reads.record(record.id, sourceId, namespace, signal);
      if (!read?.sourceDataAvailable || read.selectedSource !== sourceId || obj(read.object.metadata.marketSnapshot).marketPacketId !== packetId) {
        incomplete.push(`${path} source is unavailable or changed.`); continue;
      }
      const payload = obj(read.sourceData).payload, rows = Array.isArray(payload) ? payload : obj(payload).releases;
      if (Array.isArray(rows) && rows.length > LIMIT) incomplete.push(`${path} is limited to ${LIMIT} retained entries.`);
      observations.push(...marketObservations(read.object, sourceId, read.sourceData, now));
    } catch { if (!signal.aborted) incomplete.push(`${path} source could not be read.`); }
  }
  // Matches from one scoreboard share one source. Check that source once, then resolve all of its exact bindings in
  // one bounded catalog read; this avoids issuing a full record-detail read for every game in a busy schedule.
  const grouped = new Map<string, WorldMemoryObject[]>();
  for (const record of games) {
    const event = sportsObservation(record, now);
    if (event) grouped.set(event.sourceId, [...(grouped.get(event.sourceId) || []), record]);
  }
  const groups = [...grouped.entries()];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(2, groups.length) }, async () => {
    while (!signal.aborted && next < groups.length) {
      const [sourceId, candidates] = groups[next++];
      try {
        const read = await reads.record(candidates[0].id, sourceId, undefined, signal);
        if (read?.selectedSource !== sourceId || read.selectedSourceRecord?.sensitivity !== 'public') continue;
        const bound = await reads.listBound(candidates.map(candidate => candidate.id), sourceId, signal);
        for (const record of bound) {
          const current = sportsObservation(record, now);
          if (current?.sourceId === sourceId) observations.push(current);
        }
      } catch { if (!signal.aborted && !incomplete.includes('Some retained sports sources could not be read.')) incomplete.push('Some retained sports sources could not be read.'); }
    }
  }));
  return { observations, incomplete };
}
