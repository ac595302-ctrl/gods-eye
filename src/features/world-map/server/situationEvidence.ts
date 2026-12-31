import { z } from 'zod';
import { canonicalObjectId } from '../../../platform/memory/server/identity/canonicalObjectId';
import { situationCardsSchema, sourceKind } from '../contracts/situationCards';
import { sourcePolicyExpiry } from '../../../platform/memory/adapter/sourcePolicy';
import type { WorldMemoryPolicyEnvelope } from '../../../types/worldMemory';
import type { FeedResearchSource } from '../../ask-ai/server/research/feedSources';
import { retainedFeedArticle } from '../../global-feed/server/retainedFeedArticle';
import type { MapSituationPin } from '../../../shared/mapResearch';
import type { CanonicalFeedReference, FeedReferenceInput } from '../../../platform/memory/server/canonicalFeedReferences';
import type { ReviewEvidenceQuery, ReviewEvidenceSnapshot } from '../../../platform/memory/server/reviewEvidenceSnapshot';
import type { MemoryRecord } from '../../../platform/memory/server/recordDetail';
import type { WorldMemoryObject } from '../../../types/worldMemory';
import { matchesSituationWords, publicSituationUrl, situationAreaSchema } from '../contracts/situationFilter';
import { inWatchArea, watchPlaces, validWatchPlaces, watchPlaceFields } from '../contracts/situationPlace';
import { situationPlaceTerms } from './situationPlaces';
import { isCurrentArticlePlace, type ArticlePlaceResult } from '../runtime/geographic-data/articlePlace';
import type { ArticlePlaceRequestItem } from '../runtime/geographic-data/articlePlaceRequest';
import type { SituationCoverage, SituationMedium, PinnedMedium } from '../contracts/situationCoverage';

export type SituationReads = {
  source(pin: MapSituationPin, signal: AbortSignal): Promise<MemoryRecord | null>;
  candidates(query: string, signal: AbortSignal): Promise<FeedResearchSource[]>;
  references(ids: FeedReferenceInput[], signal: AbortSignal): Promise<CanonicalFeedReference[]>;
  places(items: ArticlePlaceRequestItem[], signal: AbortSignal): Promise<Record<string, ArticlePlaceResult>>;
  review(input: ReviewEvidenceQuery, signal: AbortSignal): Promise<ReviewEvidenceSnapshot>;
  media(query: string, signal: AbortSignal): Promise<WorldMemoryObject[]>;
};

// Read a narrow subset directly from the retained payload, never a watch sent by the caller.
// The local operator can inspect their own records. No publisher lookup or model is invoked.
const watchSchema = z.object({
  area: situationAreaSchema,
  cards: situationCardsSchema.optional(),
  words: z.array(z.string().trim().min(1).max(40)).max(12),
  ...watchPlaceFields,
}).refine(validWatchPlaces);
const selectedSchema = z.object({
  schema: z.literal('gods-eye.world-map-view.v1'),
  scene: z.object({ id: z.string().uuid(), version: z.literal(2), watch: watchSchema }),
});

export function readCoverageWatch(pin: MapSituationPin, read: MemoryRecord | null) {
  const source = read?.selectedSourceRecord, object = read?.object, namespace = 'saved-file-' + pin.version;
  if (!source || !object || !read?.sourceDataAvailable || read.selectedSource !== pin.sourceId ||
      source.id !== pin.sourceId || source.sourceApp !== 'world-map-views' || source.sourceKind !== 'app_data' ||
      source.deletedAt || source.quarantineStatus !== 'clear' || source.contentHash !== pin.version ||
      !source.metadata || source.metadata.recordType !== 'app_snapshot' || source.metadata.parentRecords !== undefined ||
      read.sourceHasMore !== false || read.sources?.length !== 1 || read.sources[0].source?.id !== source.id ||
      source.metadata.privateTurn === true || !['public', 'internal'].includes(source.sensitivity) ||
      object.id !== pin.objectId || object.canonicalKey !== 'source-record:' + pin.sourceId ||
      object.deletedAt || object.quarantineStatus !== 'clear' || object.subtype !== 'app_snapshot' ||
      !['unreviewed', 'verified'].includes(object.reviewStatus) || !['public', 'internal'].includes(object.sensitivity) ||
      !object.metadata || object.metadata.parentRecords !== undefined || object.metadata.sourceApp !== 'world-map-views' || object.metadata.originSourceId !== pin.sourceId ||
      object.metadata.librarySourceRevision !== pin.version || object.metadata.privateTurn === true ||
      object.metadata.payloadNamespace !== namespace || !Array.isArray(object.metadata.labels) ||
      !object.metadata.labels.includes('Situation')) return null;
  // An ID and a version alone never grant access, even to a retained projection.
  const policy = source.metadata.policyEnvelope as WorldMemoryPolicyEnvelope | undefined;
  if (!policy || policy.version !== 1 || policy.approvedBy !== 'server_policy_v1' ||
      !Number.isFinite(Date.parse(policy.approvedAt)) || !['public', 'internal'].includes(policy.sensitivity) ||
      !['allowed', 'restricted'].includes(policy.exportPolicy) || !['indefinite', '1_year', '30_days'].includes(policy.retention) ||
      !Array.isArray(policy.allowedApplications) || !policy.allowedApplications.some(app => app === 'world-map-views' || app === 'world-map') ||
      (policy.expiresAt != null && !Number.isFinite(Date.parse(policy.expiresAt)))) return null;
  const expiry = sourcePolicyExpiry(policy);
  if (expiry && Date.parse(expiry) <= Date.now()) return null;
  const envelope = read.sourceData as { content?: { data?: unknown }; data?: { content?: { data?: unknown } } } | null;
  const parsed = selectedSchema.safeParse(envelope?.content?.data ?? envelope?.data?.content?.data ?? envelope?.data);
  if (!parsed.success || 'wm_app_data_world-map-views_' + parsed.data.scene.id !== pin.sourceId) return null;
  const { watch } = parsed.data.scene;
  return watch;
}

type Watch = z.infer<typeof watchSchema>;
const string = (v: unknown, max: number) => typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '';
const matches = (terms: string[], ...fields: string[]) => fields.some(field => matchesSituationWords(field, terms));

/** A station is a listening option, never the location of an event. Public posts and videos
 * require words in their content or a retained place mention. Avoid using publisher location. */
export function situationMedia(objects: WorldMemoryObject[], watch: Watch, terms: string[], pinned?: ReadonlySet<string>): SituationMedium[] {
  const rows = new Map<string, SituationMedium>();
  for (const item of objects) {
    const m = item.metadata, kind = item.subtype;
    if ((kind !== 'radio_station' && kind !== 'video' && kind !== 'social_post') || item.deletedAt ||
      item.sensitivity !== 'public' || item.quarantineStatus !== 'clear' || !['unreviewed','verified'].includes(item.reviewStatus)
      || m?.privateTurn === true || m?.sourceApp !== 'global-feed' || !m.originSourceId || !/^wmobj_[a-f\d]{24}$/.test(item.id)) continue;
    const title = kind === 'social_post' ? string(item.description?.split('\n')[1], 320) || string(item.displayLabel, 300) : string(item.displayLabel, 300);
    const articlePlace = isCurrentArticlePlace(m.articlePlace) ? m.articlePlace.place : undefined;
    const country = m.sourceArea as { basis?: string; label?: string; countryCode?: string } | undefined;
    const name = string(articlePlace?.label, 120);
    if (pinned) {
      // An explicit selection may be from elsewhere. Only return the exact retained item.
      const key = item.canonicalKey;
      if (!title || !pinned.has(key) || item.id !== canonicalObjectId(key) ||
          key.split(':')[1] !== m.platform || (sourceKind(key) === 'radio' ? kind !== 'radio_station'
            : sourceKind(key) === 'watch' ? kind !== 'video' : kind !== 'social_post')) continue;
    } else if (kind === 'radio_station') {
      if (!title || country?.basis !== 'station-country' ||
          !watchPlaces(watch).some(place => place.kind === 'country' && country.countryCode === place.countryCode) || watch.words.length) continue;
    } else if (!title || !matches(watch.words, title, name) ||
          !(articlePlace && inWatchArea(articlePlace, watch)) && !matches(terms, title, name)) continue;
    const author = m.author as {displayName?: string} | undefined, channel = m.channel as {name?: string} | undefined;
    const preview = (m.images as {thumb?: string}[] | undefined)?.[0]?.thumb;
    const selection = !pinned ? {} : {
      key: item.canonicalKey, url: publicSituationUrl(m.url),
      ...(kind === 'radio_station' ? { language: string(m.language, 64), codec: string(m.codec, 16),
        countryCode: string(m.countryCode, 2) } : kind === 'video' ? { live: m.live === 'live' } : {}),
    };
    rows.set(item.id, { id: item.id, kind, title, ...selection, revision: item.revision,
      sourceId: typeof m.originSourceId === 'string' ? m.originSourceId : undefined,
      publisher: string(author?.displayName || channel?.name, 100) || undefined,
      image: publicSituationUrl(m.thumbnail || preview || m.image), date: string(m.publishedAt, 48) || undefined,
      place: (kind === 'radio_station' ? string(country?.label, 120) : name) || undefined });
    if (rows.size === 18) break;
  }
  return [...rows.values()];
}

async function storyCandidates(reads: SituationReads, signal: AbortSignal, indexed: string[], terms: string[], widgets: string[]) {
  let incomplete = false;
  const seen = new Map<string, FeedReferenceInput>();
  for (const id of widgets) if (sourceKind(id) === 'story') seen.set(id, { id, url: '' });
  // Only the registry creates an indexed query. Never turn free text into a
  // place selector. Candidate order is interleaved so one busy city can't
  // displace every other city before the single revision check.
  const batches: FeedReferenceInput[][] = [];
  for (const [query, byId] of [...indexed.map(q => [q, true] as const), ...terms.map(q => [q, false] as const)]) {
    signal.throwIfAborted();
    if (!byId && /^place(?:-exact)?:/.test(query)) continue;
    try {
      const rows = await reads.candidates(query, signal);
      batches.push(rows.slice(0, 32).flatMap(row =>
        row.retention === 'canonical-news' && row.canonicalArticleId && row.canonicalRevisionId &&
        publicSituationUrl(row.url) && (byId || matches(terms, row.title, row.summary))
          ? [{ id: row.canonicalArticleId, url: row.url }] : []));
    } catch { signal.throwIfAborted(); incomplete = true; }
  }
  for (let i = 0; i < 32; i++) for (const batch of batches) {
    const row = batch[i];
    if (!row || seen.has(row.id)) continue;
    if (seen.size >= 80) { incomplete = true; break; }
    seen.set(row.id, row);
  }
  return { seen, incomplete };
}

async function mediaCandidates(reads: SituationReads, signal: AbortSignal, queries: string[]) {
  let incomplete = false;
  const batches: WorldMemoryObject[][] = [];
  for (const query of queries) {
    signal.throwIfAborted();
    try { batches.push(await reads.media(query, signal)); }
    catch { signal.throwIfAborted(); incomplete = true; }
  }
  const rows: WorldMemoryObject[] = [];
  const longest = Math.max(0, ...batches.map(batch => batch.length));
  for (let i = 0; i < longest; i++) {
    for (const batch of batches) if (batch[i]) rows.push(batch[i]);
  }
  return { rows, incomplete };
}

/** Keep geographic discovery small even on a large vault. The feed index proposes IDs. A
 * second batched Memory read makes withdrawals, edits, media and source IDs authoritative.
 * No per-result provider traffic, new database, persistent response cache or auto-verification. */
export async function situationEvidence(pin: MapSituationPin, reads: SituationReads, signal: AbortSignal, visible: readonly string[] = []): Promise<SituationCoverage | null> {
  signal.throwIfAborted();
  const watch = readCoverageWatch(pin, await reads.source(pin, signal));
  signal.throwIfAborted();
  if (!watch) return null;
  const selected = watchPlaces(watch);
  const groups = selected.map(situationPlaceTerms);
  // First give every focus a turn. Slots left over go to local names and aliases.
  const terms = selected.length ? [...new Set([0,1,2,3].flatMap(i => groups.map(group => group[i]).filter(Boolean)))].slice(0,4)
    : watch.words.slice(0, 4);
  const indexed = selected.flatMap(place => place.placePath?.length ? ['place:' + place.placePath[0].id] : []);
  const result: SituationCoverage = { version: 1, pin, terms, articles: [], places: {}, media: [], incomplete: false };
  const widgets = (watch.cards || []).flatMap(card => card.source ? [card.source] : []);
  if (!terms.length && !indexed.length && !visible.length && !widgets.length) return result;
  // Feed search and the media catalog have separate Memory readers. Start the
  // Feed first and issue only one request per reader at a time. A slow search
  // must not serialize all the aliases and all the media behind each other.
  const [stories, sources] = await Promise.all([
    storyCandidates(reads, signal, indexed, terms, widgets),
    mediaCandidates(reads, signal, terms.slice(0, Math.max(1, selected.length))),
  ]);
  signal.throwIfAborted();
  const { seen } = stories;
  result.incomplete = stories.incomplete || sources.incomplete;
  result.media = situationMedia(sources.rows, watch, terms);
  const screen = [...new Set(visible)].slice(0, 120);
  if (screen.length !== visible.length) result.incomplete = true;
  const accepted = new Map<string, Extract<CanonicalFeedReference, { status: 'available' }>>();
  const eligible = (ref: CanonicalFeedReference | undefined, id: string): ref is Extract<CanonicalFeedReference, { status: 'available' }> =>
    ref?.status === 'available' && ref.articleId === id && !!ref.revisionId &&
    !!publicSituationUrl(ref.url) && Date.parse(ref.date) <= Date.now();
  const placements = new Map<string, { key: string; record: ArticlePlaceResult }>();
  if (seen.size) {
    const [{ newsArticlePlaceItem }, { fromCanonicalReference }] = await Promise.all([
      import('../runtime/geographic-data/newsGeoExtraction'),
      import('../../ask-ai/server/research/feedSources'),
    ]);
    signal.throwIfAborted();
    const input = [...seen.values()].map(row => ({ ...row, includeMemorySource: true }));
    const refs = await reads.references(input, signal);
    signal.throwIfAborted();
    for (const [i, row] of input.entries()) {
      const ref = refs[i];
      if (!eligible(ref, row.id)) continue;
      accepted.set(ref.articleId, ref);
      const article = retainedFeedArticle(fromCanonicalReference(ref));
      result.articles.push({ article, recordId: ref.objectId, sourceId: ref.worldMemorySourceId || undefined });
    }
    if (result.articles.length) {
      const requests = result.articles.map(row => newsArticlePlaceItem(row.article));
      const resolved = await reads.places(requests, signal);
      // Resolve the current edition again. A historical index hit, or a broadened
      // reference on a different continent, is not itself supporting evidence.
      result.articles = result.articles.filter(({article}, i) => {
        const key = requests[i].key, record = resolved[key];
        const point = isCurrentArticlePlace(record) ? record.place : undefined;
        if ((!terms.length || !matches(terms, article.title, article.contentSnippet || '')) &&
            !(point && inWatchArea(point, watch))) return false;
        if (record) placements.set(article.canonicalArticleId!, { key, record });
        return true;
      });
    }
  }
  signal.throwIfAborted();
  const mediaKeys = widgets.filter(id => sourceKind(id) !== 'story');
  // A new edition, withdrawal, grant or watch can land while geocoding is
  // under way. Keep only candidates belonging to the same final reader snapshot.
  const articles = [...new Set([...screen, ...accepted.keys()])];
  const media = [...new Set([...mediaKeys.map(canonicalObjectId), ...result.media.map(row => row.id)])];
  const final = await reads.review({
    record: { id: pin.objectId, sourceId: pin.sourceId, payloadNamespace: 'saved-file-' + pin.version },
    articles, media, mapPins:true,
  }, signal);
  signal.throwIfAborted();
  if (!final || !readCoverageWatch(pin, final.record)) return null;
  const current = new Map(articles.map((id, i) => [id, final.articles[i]]));
  if (screen.length) result.checked = screen.map(id => {
    const ref = current.get(id);
    if (!eligible(ref, id)) return { id, revision: null };
    return { id, revision: ref.revisionId, recordId: ref.objectId, sourceId: ref.worldMemorySourceId || undefined };
  });
  result.articles = result.articles.filter(({ article }) => {
    const id = article.canonicalArticleId!;
    const before = accepted.get(id), ref = current.get(id);
    if (!before || !eligible(ref, id) || before.revisionId !== ref.revisionId ||
        before.worldMemorySourceId !== ref.worldMemorySourceId || before.objectId !== ref.objectId ||
        before.url !== ref.url || before.title !== ref.title || before.date !== ref.date) {
      result.incomplete = true;
      return false;
    }
    const placement = placements.get(id);
    if (placement) result.places[placement.key] = placement.record;
    return true;
  });
  const mediaById = new Map(final.media.map(item => [item.id, item]));
  const currentMedia = result.media.flatMap(row => {
    const item = mediaById.get(row.id);
    return item && row.revision === item.revision && row.sourceId === item.metadata?.originSourceId ? [item] : [];
  });
  const kept = situationMedia(currentMedia, watch, terms);
  if (kept.length !== result.media.length) result.incomplete = true;
  result.media = kept;
  if (mediaKeys.length) result.pinnedMedia = situationMedia(final.media, watch, terms, new Set(mediaKeys))
    .filter((row): row is PinnedMedium => 'key' in row);
  const approved=new Set([pin.objectId,...result.articles.map(r=>r.recordId),
    ...(result.checked||[]).map(r=>r.recordId),...result.media.map(r=>r.id)]);
  result.graphPins=final.graphPins?.filter(r=>approved.has(r.objectId));
  return result;
}
