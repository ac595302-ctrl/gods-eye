import { MAX_VERIFIED_ITEMS, verifiedItem, situationMarks } from '../contracts/situationChecks';
export { MAX_VERIFIED_ITEMS } from '../contracts/situationChecks';
import { z } from 'zod';
import { situationCardsSchema } from './situationCards';
import { inWatchArea, validWatchPlaces, watchAreaDescription, watchPlaceFields } from '../contracts/situationPlace';
import { matchesSituationWords, publicSituationUrl, situationAreaLabel, situationAreaSchema as area } from '../contracts/situationFilter';
import type { NewsGeoPoint } from '../runtime/geographic-data/newsGeoExtraction';
import { newsPointRecordedDate, recordedNewsDate } from '../runtime/recordedNewsDate';
import { newsMapIsApproximate } from './newsPresentation';
export { inSituationArea, matchesSituationWords, publicSituationUrl, publicViewReference, situationAreaLabel } from '../contracts/situationFilter';

/** A situation (owner, 27 Dec 2026: SITREPs for any world event, story or region, inside the app and connected to the
 * Live Geo Feed and the data layers). It is a saved World Map view with a watch: the area, the words to watch, an
 * optional headline question with the operator's own answer, and the items the operator marked verified. It is kept in
 * the saved view's canonical Unified Memory record (worldViewsMemory.ts), so it has one stable ID, is withdrawn and
 * restored with the view, and research reads it like any other view. Nothing here runs a model or asks a provider. */
const latitude = z.number().finite().min(-90).max(90);
const longitude = z.number().finite().min(-180).max(180);
const identity = z.string().min(1).max(256).refine(value => !!value.trim() && value === value.trim());
export const situationWatchSchema = z.object({
  cards: situationCardsSchema.optional(),
  question: z.string().trim().max(200).optional(),
  /** The operator's answer to the question and when they checked it. The app never sets it by itself. */
  answer: z.enum(['no', 'yes', 'unclear']).optional(),
  checkedAt: z.string().datetime().optional(),
  words: z.array(z.string().trim().min(1).max(40)).max(12),
  area,
  /** A chosen gazetteer entry describes the operator's focus, never an inferred event location.
   * Store it on the existing watched scene so a second window or a rehydrate can run the same projection. */
  ...watchPlaceFields,
  startedFrom: z.object({ kind: z.enum(['view', 'story', 'search', 'place']), title: z.string().trim().min(1).max(300), id: identity.optional() }).strict().optional(),
  verified: situationMarks,
  createdAt: z.string().datetime(),
  /** Older situations lack this. Clearing a mark or answer must still advance the source revision. */
  revisedAt: z.string().datetime().optional(),
}).strict().refine(value => Boolean(value.answer) === Boolean(value.checkedAt) && (!value.answer || !!value.question),
  'A checked answer needs its question and time.').refine(validWatchPlaces, 'Choose distinct places and use the primary area for this watch.');
export type SituationWatch = z.infer<typeof situationWatchSchema>;
export type SituationArea = SituationWatch['area'];
export type SituationStatus = 'verified' | 'tracked' | 'reported';

export const SITUATION_ANSWER_LABEL: Record<NonNullable<SituationWatch['answer']>, string> = { no: 'No', yes: 'Yes', unclear: 'Not clear' };

/** The words typed in one field, split on commas or new lines, without repeats (case does not count). */
export function situationWords(text: string): string[] {
  const seen = new Set<string>(), words: string[] = [];
  for (const part of text.split(/[,\n]/)) {
    const word = part.trim().replace(/\s+/g, ' '), key = word.normalize('NFC').toLowerCase();
    if (!word || seen.has(key)) continue;
    if (!/[\p{L}\p{N}]/u.test(word)) throw Error('Each watch term needs a letter or number.');
    if (word.length > 40) throw Error('Keep each watch term within 40 characters.');
    if (words.length === 12) throw Error('Choose up to 12 words or phrases to watch.');
    seen.add(key);
    words.push(word);
  }
  return words;
}

/** The part of the globe the camera shows, as a box. The camera's range is its distance in metres; at the map's field
 * of view the visible half-width is a little over half of it. A box that crosses the date line has west > east. */
export function areaAroundCamera(camera: { lat: number; lng: number; range?: number } | null | undefined): SituationArea | null {
  if (!camera || !latitude.safeParse(camera.lat).success || !longitude.safeParse(camera.lng).success
    || (camera.range !== undefined && (!Number.isFinite(camera.range) || camera.range < 0))) return null;
  const halfKm = Math.max(25, Math.min(6_000, ((camera.range ?? 2_000_000) / 1000) * 0.6));
  const dLat = halfKm / 111;
  const dLng = dLat / Math.cos(camera.lat * Math.PI / 180);
  const allLongitudes = Math.abs(camera.lat) + dLat >= 90 || dLng >= 180;
  const wrap = (lng: number) => ((lng + 540) % 360) - 180;
  const round = (value: number) => Math.round(value * 1000) / 1000;
  return {
    west: allLongitudes ? -180 : round(wrap(camera.lng - dLng)),
    east: allLongitudes ? 180 : round(wrap(camera.lng + dLng)),
    south: round(Math.max(-90, camera.lat - dLat)),
    north: round(Math.min(90, camera.lat + dLat)),
  };
}


type Story = Pick<NewsGeoPoint, 'id' | 'title'> & Partial<NewsGeoPoint>;
type Marks = Pick<SituationWatch, 'verified'>;

/** A private message, globe cluster or empty layer pin is not a public article. A real story pinned to a layer
 * can still be cited at its public source. Its location remains an operator selection. */
export function isSituationStory(point: Story): boolean {
  if (typeof point.id !== 'string' || !point.id.trim() || typeof point.title !== 'string' || !point.title.trim()) return false;
  if (point.privateSourceType || point.modelGenerated || point.synthetic || point.clusterMembers || point.clusterCount) return false;
  if (point.pinned || point.geoMethod === 'manual-pin') return Boolean(publicSituationUrl(point.url));
  return true;
}

/** A phrase must occur in a single field. Joining the end of a headline to the start of its summary creates
 * matches that do not occur anywhere in the publication. */
export function matchesSituationStory(point: NewsGeoPoint, watch: Pick<SituationWatch, 'area' | 'words' | 'place' | 'additionalPlaces'>) {
  return isSituationStory(point) && inWatchArea(point, watch)
    && (!watch.words.length || [point.title, point.summary, point.locationName].some(text => text && matchesSituationWords(text, watch.words)));
}

/** The extractor can repoint a marker to a different article or edition. Its URL/title fallback key is not
 * a canonical ID unless the source bundle names the article as canonical or also supplies a revision. */
export function situationArticleIdentity(point: Story) {
  const { canonicalArticleId, canonicalArticleIds, canonicalRevisionId } = point;
  return {
    ...(canonicalArticleId && (canonicalRevisionId || canonicalArticleIds?.includes(canonicalArticleId)) ? { canonicalArticleId } : {}),
    ...(canonicalRevisionId ? { canonicalRevisionId } : {}),
  };
}

export function isVerifiableSituationStory(point: Story): boolean {
  if (!isSituationStory(point)) return false;
  if (point.url) return !!publicSituationUrl(point.url);
  const { canonicalArticleId, canonicalRevisionId } = situationArticleIdentity(point);
  return !!canonicalArticleId && !!canonicalRevisionId;
}

function verifiedEdition(point: Story, watch: Marks) {
  const article = situationArticleIdentity(point);
  return watch.verified.find(mark => {
    if (mark.canonicalRevisionId !== article.canonicalRevisionId || mark.canonicalArticleId !== article.canonicalArticleId) return false;
    if (mark.canonicalRevisionId && mark.canonicalArticleId) return true;
    if (mark.id !== point.id || mark.title !== point.title.trim()) return false;
    const url = publicSituationUrl(point.url);
    return (!point.url || !!url) && publicSituationUrl(mark.url) === url;
  });
}

export function isSituationVerified(point: Story, watch: Marks): boolean {
  return isSituationStory(point) && !!verifiedEdition(point, watch);
}

/** How sure an item is, said plainly: the operator verified it, a sensor layer tracks it (aircraft, ships, quakes), or a
 * publication reported it. A publisher's rating is never treated as verification of an article. */
export function situationStatus(item: { id: string; kind?: 'news' | 'sensor' } & Partial<Story>, watch: Marks): SituationStatus {
  if (item.kind === 'sensor') return 'tracked';
  const verified = item.title !== undefined ? isSituationVerified({ ...item, title: item.title }, watch)
    : watch.verified.some(entry => entry.id === item.id && !entry.canonicalArticleId && !entry.canonicalRevisionId);
  return verified ? 'verified' : 'reported';
}

export const SITUATION_STATUS_LABEL: Record<SituationStatus, string> = { verified: 'Verified', tracked: 'Tracked', reported: 'Reported' };

/** Explicit removal also works after a story leaves the feed. */
export function clearVerified(watch: SituationWatch, id: string): SituationWatch {
  return situationWatchSchema.parse({ ...watch, verified: watch.verified.filter(entry => entry.id !== id) });
}

/** The bounded draft keeps the newest marks first. Refuse to displace an existing decision. */
export function toggleVerified(watch: SituationWatch, item: Story, now = new Date()): SituationWatch {
  if (!isSituationStory(item)) throw Error('Choose a public story to verify.');
  const exact = verifiedEdition(item, watch);
  if (exact) return clearVerified(watch, exact.id);
  const previous = watch.verified.find(entry => entry.id === item.id);
  if (previous) throw Error('This story changed. Clear its earlier mark in What we know before verifying the new edition.');
  if (watch.verified.length >= MAX_VERIFIED_ITEMS) throw Error(`This situation holds ${MAX_VERIFIED_ITEMS} verified items. Clear a mark before adding another.`);
  const article = situationArticleIdentity(item);
  const url = publicSituationUrl(item.url);
  if (item.url && !url) throw Error('This story has no safe public link to retain.');
  const publishedAt = recordedNewsDate(newsPointRecordedDate({ ...item, timestamp: item.timestamp ?? NaN }, now.getTime()));
  const source = (item.sourceNames?.[0] || item.source || '').trim(), place = item.locationName?.trim();
  const pinned = !!item.pinned || item.geoMethod === 'manual-pin';
  const mark = verifiedItem.safeParse({
    id: item.id, title: item.title, at: now.toISOString(), ...article, ...(url ? { url } : {}),
    ...(source ? { source } : {}), ...(publishedAt ? { publishedAt } : {}),
    ...(place ? { locationName: place, pinned, approximate: !pinned && newsMapIsApproximate(item) } : {}),
    ...(item.geoPrecision ? { geoPrecision: item.geoPrecision } : {}),
  });
  if (!mark.success) throw Error('The full story title or source ID cannot fit in this situation. No mark was added.');
  if (!url && !(article.canonicalArticleId && article.canonicalRevisionId)) throw Error('This story needs a public link or an exact article revision before it can be verified.');
  return situationWatchSchema.parse({ ...watch, verified: [mark.data, ...watch.verified] });
}

/** The operator answers the headline question; the time is when they checked. */
export function answerSituation(watch: SituationWatch, answer: SituationWatch['answer'], now = new Date()): SituationWatch {
  if (answer && !watch.question) throw Error('Set a headline question before answering it.');
  return situationWatchSchema.parse({ ...watch, answer, checkedAt: answer ? now.toISOString() : undefined });
}

/** The sentence research and Unified Files show for a situation. */
export function situationSummary(name: string, watch: SituationWatch): string {
  const place = watch.place ? `${watchAreaDescription(watch)} (primary area ${situationAreaLabel(watch.area)})` : situationAreaLabel(watch.area);
  const question = watch.question ? ` Question: "${watch.question}"${watch.answer ? `, answered ${SITUATION_ANSWER_LABEL[watch.answer]} by the operator${watch.checkedAt ? ` on ${new Date(watch.checkedAt).toUTCString()}` : ''}` : ', not answered yet'}.` : '';
  return `Situation "${name}" watches ${place}${watch.words.length ? ` for ${watch.words.join(', ')}` : ''}.${question} ${watch.verified.length} item${watch.verified.length === 1 ? '' : 's'} marked verified by the operator.`;
}
