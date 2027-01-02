import { z } from 'zod';
import { canonicalObjectId } from '../../../../platform/memory/server/identity/canonicalObjectId';
import type { WorldMemoryObject } from '../../../../types/worldMemory';
import { matchesSituationWords, publicSituationUrl, situationAreaSchema } from '../../../world-map/contracts/situationFilter';
import { inWatchArea, watchPlaces, validWatchPlaces, watchPlaceFields } from '../../../world-map/contracts/situationPlace';
import { situationPlaceTerms } from '../../../world-map/server/situationPlaces';
import { isCurrentArticlePlace, type ArticlePlaceResult } from '../../../world-map/runtime/geographic-data/articlePlace';
import { socialPostPlaceKey } from '../../../world-map/runtime/geographic-data/mediaPlaces';
import type { BlueskyPost } from './blueskyFeed';

export const situationSocialWatchSchema = z.object({
  area: situationAreaSchema,
  words: z.array(z.string().trim().min(1).max(40)).max(12),
  ...watchPlaceFields,
}).strict().refine(validWatchPlaces);
type Watch = z.infer<typeof situationSocialWatchSchema>;
export type SituationSocialPost = BlueskyPost & { articlePlace?: ArticlePlaceResult };
export const SITUATION_SOCIAL_LIMIT = 80;

/** Terms are local candidate selection only; no saved watch is sent to a social provider. */
function placeTerms(watch: Watch) {
  const groups = watchPlaces(watch).map(situationPlaceTerms);
  return [...new Set([0, 1, 2, 3].flatMap(i => groups.map(group => group[i]).filter(Boolean)))];
}

export function situationSocialQueries(watch: Watch) {
  return [...new Set([...placeTerms(watch), ...watch.words])].slice(0, 4);
}

const sourceFields = (post: SituationSocialPost) => [post.text, post.link?.title || '', post.link?.description || ''];
/** Discover across the entire collected pool, before the display rows are bounded.
 * Leave room for the resolver to find geographic mentions beyond the candidate terms. */
export function situationSocialCandidates(posts: readonly SituationSocialPost[], watch: Watch): SituationSocialPost[] {
  const terms = [...placeTerms(watch), ...watch.words], matching: SituationSocialPost[] = [], recent: SituationSocialPost[] = [];
  const sorted = [...posts].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const seen = new Set<string>();
  for (const post of sorted) {
    if (seen.has(post.id)) continue;
    seen.add(post.id);
    const place = post.articlePlace?.place;
    if ((terms.length && sourceFields(post).some(text => matchesSituationWords(text, terms))) ||
        (place && inWatchArea(place, watch))) matching.push(post);
    else if (!watch.words.length || sourceFields(post).some(text => matchesSituationWords(text, watch.words))) recent.push(post);
  }
  return [...matching, ...recent].slice(0, SITUATION_SOCIAL_LIMIT);
}

const text = (value: unknown, max: number) => typeof value === 'string' ? value.slice(0, max) : '';
/** Legacy records have the post in the canonical description. New records also keep its exact source field. */
function postText(object: WorldMemoryObject) {
  const exact = text(object.metadata.postText, 3000);
  if (exact) return exact;
  const lines = (object.description || '').split('\n').slice(1);
  while (lines.length && /^(Linked:|Images:|Video(?:[:.]|$)|Quotes @|\d+ likes?, \d+ reposts?, \d+ repl)/.test(lines.at(-1)!)) lines.pop();
  return lines.join('\n').slice(0, 3000);
}

/** Only public, current, admitted objects from the existing intake owner are displayed.
 * Preserve the exact ID and the retained source-supported place (including unresolved). */
export function situationPostFromMemory(object: WorldMemoryObject): SituationSocialPost | null {
  const m = object.metadata || {};
  if (object.subtype !== 'social_post' || object.deletedAt || object.sensitivity !== 'public' ||
      object.quarantineStatus !== 'clear' || !['unreviewed', 'verified'].includes(object.reviewStatus) ||
      m.privateTurn === true || m.sourceApp !== 'global-feed' || !m.originSourceId) return null;
  const id = object.identifiers?.xPostId ? 'x:' + object.identifiers.xPostId : object.identifiers?.blueskyUri;
  const url = publicSituationUrl(m.url), createdAt = text(m.publishedAt, 48);
  if (!id || object.canonicalKey !== socialPostPlaceKey({ id }) || object.id !== canonicalObjectId(object.canonicalKey) || !url || !Number.isFinite(Date.parse(createdAt))) return null;
  const author = m.author as BlueskyPost['author'], rating = m.publisherRating as { lean?: BlueskyPost['lean']; bias?: string } | undefined;
  const stats = m.stats as { likes?: number; reposts?: number; replies?: number; source?: string } | undefined;
  const link = m.link as BlueskyPost['link'];
  const body = postText(object);
  if (!body.trim() && !link?.title) return null;
  const publisher = text(m.publisher, 120) || text(author?.displayName, 120) || text(author?.handle, 120) || (id.startsWith('x:') ? 'X' : 'Bluesky');
  return {
    id, url, publisher, text: body, createdAt, ...(id.startsWith('x:') ? { platform: 'x', ...(stats?.source === 'X public API · recent search' ? { readVia: 'x-api' } : {}) } : {}),
    handle: text(author?.handle, 120), lean: rating?.lean || 'center', bias: rating?.bias || 'not rated',
    likes: stats?.likes || 0, reposts: stats?.reposts || 0, replies: stats?.replies || 0,
    image: publicSituationUrl((m.images as { thumb?: string }[] | undefined)?.[0]?.thumb || m.image),
    link: link && publicSituationUrl(link.url) ? { url: link.url, title: text(link.title, 200), description: text(link.description, 400), thumb: publicSituationUrl(link.thumb) } : undefined,
    objectId: object.id, articlePlace: isCurrentArticlePlace(m.articlePlace) ? m.articlePlace : undefined,
  };
}
