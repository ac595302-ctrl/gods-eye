import type { FeedIndexRow } from '../../../../platform/memory/server/feedIndexReads';
import type { CanonicalFeedReference, FeedReferenceInput } from '../../../../platform/memory/server/canonicalFeedReferences';
import type { WorldMemoryObject } from '../../../../types/worldMemory';
import { normalizeCanonicalNewsUrl } from '../../../global-feed/runtime/canonical-news/canonicalNewsIdentity';
import { publicSituationUrl } from '../../contracts/situationFilter';
import type { RegionalActivity, RegionalActivityRegion, RegionalArea, RegionalPlace, RegionalSource } from '../../contracts/regionalActivity';
import { isCurrentArticlePlace } from '../../runtime/geographic-data/articlePlace';

/** These are adapters over the existing read worker, not a new database or a provider fetch.
 * `index` calls feedIndex with read:'published', params:[from,to,limit,0] and the existing Feed index path.
 * `catalog` calls catalog with exact objectIds, compactMetadata:true, includeTotal:false and limit:objectIds.length.
 * `objects` calls objectsByIds; `references` calls feedReferences; `places` calls articlePlaces. */
export type RegionalActivityReads = {
  index(from: number, to: number, limit: number, signal: AbortSignal): Promise<FeedIndexRow[]>;
  references(inputs: FeedReferenceInput[], signal: AbortSignal): Promise<CanonicalFeedReference[]>;
  catalog(ids: string[], signal: AbortSignal): Promise<WorldMemoryObject[]>;
  objects(ids: string[], signal: AbortSignal): Promise<WorldMemoryObject[]>;
  places(revisionIds: string[], signal: AbortSignal): Promise<Map<string, unknown>>;
};

const DAY = 24 * 60 * 60_000, SIX_HOURS = DAY / 4, SAMPLE_LIMIT = 120, BATCH = 200;
const LABELS: Record<RegionalArea, string> = {
  'north-america': 'North America', 'latin-america': 'Latin America', europe: 'Europe',
  'middle-east': 'Middle East', africa: 'Africa', 'asia-pacific': 'Asia-Pacific',
};
const area = (value: unknown): value is RegionalArea => typeof value === 'string' && Object.hasOwn(LABELS, value);
const text = (value: unknown, max: number) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';
const publisher = (value: unknown) => { const name = text(value, 160); return /^unknown(?:[- ]publisher)?$/i.test(name) ? '' : name; };

// Day-only values cannot establish a six-hour bucket. Do not treat a date-only value,
// local timezone, malformed date or an observation timestamp as publication time.
function publicationTime(value: unknown): number | null {
  if (typeof value !== 'string' || !/(?:T|\s)\d{1,2}:\d{2}/i.test(value) || !/(?:Z|[+-]\d{2}:?\d{2}|\b(?:UT|UTC|GMT))$/i.test(value.trim())) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

function eligibleObject(object: WorldMemoryObject | undefined, ref: Available): boolean {
  return Boolean(object && object.id === ref.objectId && object.kind === 'evidence' && object.subtype === 'news_article' &&
    object.canonicalKey === 'upstream:evidence:canonical-news-article:' + ref.articleId.trim().toLowerCase() &&
    !object.deletedAt && object.quarantineStatus === 'clear' && ['public', 'internal'].includes(object.sensitivity) &&
    ['unreviewed', 'verified'].includes(object.reviewStatus) &&
    object.metadata?.privateTurn !== true && object.metadata?.canonicalArticleId === ref.articleId && object.metadata?.canonicalRevisionId === ref.revisionId);
}

type Available = Extract<CanonicalFeedReference, { status: 'available' }>;
type Candidate = { ref: Available; at: number; day: number; url: string; place?: RegionalPlace; area: RegionalArea };

function precisePlace(value: unknown): { area: RegionalArea; point?: RegionalPlace } | null {
  if (!isCurrentArticlePlace(value) || value.status !== 'resolved' || !value.place || !text(value.place.label, 120) || !area(value.place.region) ||
      !['city', 'coordinates', 'region'].includes(value.place.precision) || !value.place.spans.length) return null;
  const place = value.place;
  if (place.precision === 'region') return { area: place.region as RegionalArea };
  return { area: place.region as RegionalArea, point: { label: text(place.label, 120), lat: place.lat, lng: place.lng,
    precision: place.precision, basis: 'source-supported-place-mention' } };
}

function chunks<T>(rows: T[], size = BATCH): T[][] {
  const result: T[][] = [];
  for (let i = 0; i < rows.length; i += size) result.push(rows.slice(i, i + size));
  return result;
}

/** One bounded sample per 24h window. The index is only a locator. All displayed
 * articles are checked against current canonical references, an admitted Memory
 * object, its exact head revision, its retained publication date and retained place.
 * Never infer a place from a publisher or turn reporting volume into a risk score. */
export async function regionalActivity(reads: RegionalActivityReads, signal: AbortSignal, now = Date.now()): Promise<RegionalActivity> {
  if (!Number.isFinite(now)) throw new Error('A valid sample time is required.');
  now = Math.trunc(now);
  signal.throwIfAborted();
  const sample: Array<{ id: string; url: string; date: number; day: number }> = [];
  const truncated = Array<boolean>(8).fill(false);
  // Read oldest and newest windows separately so a busy current day cannot consume
  // the historical budget. The extra row discloses when the page was capped.
  for (let day = 0; day < 8; day++) {
    const to = now - day * DAY, from = to - DAY;
    const rows = await reads.index(from, to, SAMPLE_LIMIT + 1, signal);
    signal.throwIfAborted();
    truncated[day] = rows.length > SAMPLE_LIMIT;
    // A seven-day comparison needs a complete sample on *every* day. As soon as a
    // window disqualifies it, avoid six more worker reads and all historical joins.
    // Preserve today's checked observations and the actual reason the comparison is absent.
    if (day && (truncated[day] || !rows.length)) {
      const prior = sample.findIndex(item => item.day > 0);
      if (prior >= 0) sample.length = prior;
      break;
    }
    for (const row of rows.slice(0, SAMPLE_LIMIT)) {
      const id = text(row.id, 256), url = publicSituationUrl(row.url), date = publicationTime(row.date);
      if (id && url && date !== null && date >= from && date < to) sample.push({ id, url, date, day });
    }
    if (day === 0 && (truncated[day] || !sample.length)) break;
  }

  // Feed references return current revisions, including withdrawals; an index row is
  // admitted only when its indexed time still agrees with the current publication.
  const proposed: Array<{ ref: Available; at: number; day: number; url: string }> = [];
  for (const batch of chunks(sample)) {
    const refs = await reads.references(batch.map(({ id, url }) => ({ id, url })), signal);
    signal.throwIfAborted();
    batch.forEach((row, i) => {
      const ref = refs[i];
      if (ref?.status !== 'available' || !ref.objectId || !ref.articleId || !ref.revisionId ||
          publicationTime(ref.date) !== row.date || !text(ref.title, 400)) return;
      const url = publicSituationUrl(ref.url);
      if (url) proposed.push({ ref, at: row.date, day: row.day, url });
    });
  }
  const ids = [...new Set(proposed.map(row => row.ref.objectId!))];
  const compact = new Map<string, WorldMemoryObject>(), raw = new Map<string, WorldMemoryObject>();
  for (const batch of chunks(ids)) {
    const [catalog, objects] = await Promise.all([reads.catalog(batch, signal), reads.objects(batch, signal)]);
    signal.throwIfAborted();
    for (const object of catalog) compact.set(object.id, object);
    for (const object of objects) raw.set(object.id, object);
  }
  const checked = proposed.filter(({ ref, at }) => {
    const original = raw.get(ref.objectId!), projection = compact.get(ref.objectId!);
    // The compact catalog normally projects r.published_at from the exact revision,
    // but an object field can override it. In that case its provenance is unknown.
    return eligibleObject(original, ref) && eligibleObject(projection, ref) && original!.metadata?.publishedAt == null &&
      publicationTime(projection!.metadata?.publishedAt) === at;
  });
  const retainedPlaces = new Map<string, unknown>();
  for (const batch of chunks([...new Set(checked.map(row => row.ref.revisionId))])) {
    for (const [id, value] of await reads.places(batch, signal)) retainedPlaces.set(id, value);
    signal.throwIfAborted();
  }

  // An operator can change a record's sensitivity or review state while the
  // places are being read; recheck the exact objects as well as the references.
  const finalCompact = new Map<string, WorldMemoryObject>(), finalRaw = new Map<string, WorldMemoryObject>();
  for (const batch of chunks([...new Set(checked.map(row => row.ref.objectId!))])) {
    const [catalog, objects] = await Promise.all([reads.catalog(batch, signal), reads.objects(batch, signal)]);
    signal.throwIfAborted();
    for (const object of catalog) finalCompact.set(object.id, object);
    for (const object of objects) finalRaw.set(object.id, object);
  }
  const stillEligible = checked.filter(({ ref, at }) => {
    const original = finalRaw.get(ref.objectId!), projection = finalCompact.get(ref.objectId!);
    return eligibleObject(original, ref) && eligibleObject(projection, ref) && original!.metadata?.publishedAt == null &&
      publicationTime(projection!.metadata?.publishedAt) === at;
  });

  // Recheck after asynchronous reads so a withdrawn or superseded headline never
  // survives merely because it was live when the first read started.
  const current = new Set<string>();
  for (const batch of chunks(stillEligible)) {
    const refs = await reads.references(batch.map(({ ref, url }) => ({ id: ref.articleId, url })), signal);
    signal.throwIfAborted();
    batch.forEach(({ ref, at }, i) => {
      const next = refs[i];
      if (next?.status === 'available' && next.articleId === ref.articleId && next.revisionId === ref.revisionId &&
          next.objectId === ref.objectId && publicationTime(next.date) === at && next.url === ref.url && next.title === ref.title &&
          next.publisher === ref.publisher) current.add(ref.articleId + '\0' + ref.revisionId);
    });
  }
  const seenIds = new Set<string>(), seenUrls = new Set<string>(), candidates: Candidate[] = [];
  for (const row of stillEligible) {
    if (!current.has(row.ref.articleId + '\0' + row.ref.revisionId)) continue;
    const found = precisePlace(retainedPlaces.get(row.ref.revisionId));
    const urlKey = normalizeCanonicalNewsUrl(row.url);
    if (!found || !urlKey || seenIds.has(row.ref.articleId) || seenUrls.has(urlKey)) continue;
    seenIds.add(row.ref.articleId); seenUrls.add(urlKey);
    candidates.push({ ...row, area: found.area, place: found.point });
  }
  candidates.sort((a, b) => b.at - a.at || a.ref.articleId.localeCompare(b.ref.articleId));
  const today = candidates.filter(row => row.day === 0);
  const groups = new Map<RegionalArea, Candidate[]>();
  for (const row of today) { const list = groups.get(row.area) || []; list.push(row); groups.set(row.area, list); }
  const regions: RegionalActivityRegion[] = [];
  for (const [id, rows] of groups) {
    const publishers = new Map<string, string>();
    for (const row of rows) { const name = publisher(row.ref.publisher); if (name) publishers.set(name.toLowerCase(), name); }
    const history = candidates.filter(row => row.day > 0 && row.area === id);
    const daysCovered = new Set(history.map(row => row.day)).size;
    // This is an adequacy rule for the local sample, not a claim of complete coverage.
    const baseline = !truncated.some(Boolean) && history.length >= 14 && daysCovered === 7
      ? { average24h: history.length / 7, days: 7 as const, articles: history.length } : null;
    const latest: RegionalSource[] = rows.slice(0, 5).map(({ ref, at, url, place }) => ({
      articleId: ref.articleId, revisionId: ref.revisionId, recordId: ref.objectId!, title: text(ref.title, 400),
      publisher: publisher(ref.publisher), url, publishedAt: new Date(at).toISOString(), ...(place ? { place } : {}),
    }));
    const top = rows.find(row => row.place);
    regions.push({ id, label: LABELS[id], articles: rows.length, publishers: [...publishers.values()],
      publisherCount: publishers.size, share: rows.length / today.length,
      trend: Array.from({ length: 4 }, (_, i) => {
        const start = now - DAY + i * SIX_HOURS, end = start + SIX_HOURS;
        return { start: new Date(start).toISOString(), end: new Date(end).toISOString(), count: rows.filter(row => row.at >= start && row.at < end).length };
      }), baseline, changePercent: baseline ? (rows.length / baseline.average24h - 1) * 100 : null, latest,
      ...(top?.place ? { topPlace: { ...top.place, articleId: top.ref.articleId, revisionId: top.ref.revisionId } } : {}),
    });
  }
  regions.sort((a, b) => b.articles - a.articles || a.id.localeCompare(b.id));
  signal.throwIfAborted();
  return { version: 1, asOf: new Date(now).toISOString(), windowStart: new Date(now - DAY).toISOString(),
    scope: { sampleLimit: SAMPLE_LIMIT, dayTruncated: truncated[0], historicalTruncated: truncated.slice(1).some(Boolean),
      locatedArticles: today.length, note: 'Bounded sample of retained, current publications with supported place mentions. Shares and changes describe this sample, not all reporting or events. Publication time is not event time; undated, unlocated and uncertain records are excluded.' }, regions };
}
