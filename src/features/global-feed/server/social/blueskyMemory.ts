import { groundReportKind, safePublicSocialReport } from '../../../../shared/groundReports';
import { createHash } from 'node:crypto';
import type { IntelRuntimeStore } from '../../../../platform/memory/server/intelRuntimeStore';
import type { WorldMemoryPromotionObjectInput, WorldMemoryPromotionRelationInput } from '../../../../types/worldMemory';
import { BLUESKY_ACCOUNTS, type BlueskyPost } from './blueskyFeed';
import { sentencesWithin } from '../../../../shared/wordLines';
import { biasWords } from '../../../../shared/sourceRatingWords';
import type { ArticlePlaceResult } from '../../../world-map/runtime/geographic-data/articlePlace';
import { socialPostPlaceKey } from '../../../world-map/runtime/geographic-data/mediaPlaces';
import { X_PUBLISHERS } from './xFeed';

/** What differs between the networks. An X post read without an account keeps how it came here (xFeed.ts). */
const NETWORKS = {
  bluesky: { name: 'Bluesky', account: (handle: string) => `https://bsky.app/profile/${handle}`, source: 'Bluesky public API', provenance: 'Bluesky public API (public.api.bsky.app)',
    ids: (post: BlueskyPost) => ({ blueskyUri: post.id }), accountIds: (handle: string) => ({ blueskyHandle: handle }), accountKey: (post: BlueskyPost) => post.author?.did || post.handle, publishes: (handle: string) => BLUESKY_ACCOUNTS.some((account) => account.handle === handle) },
  x: { name: 'X', account: (handle: string) => `https://x.com/${handle}`, source: 'X public post, read through FxEmbed', provenance: 'X public posts, read without an account through FxEmbed (api.fxtwitter.com)',
    ids: (post: BlueskyPost) => ({ xPostId: post.id.slice(2) }), accountIds: (handle: string) => ({ xHandle: handle }), accountKey: (post: BlueskyPost) => post.handle.toLowerCase(), publishes: (handle: string) => X_PUBLISHERS.some((account) => account.handle === handle) },
} as const;

/** A post's title: its whole first sentences that fit, then the publisher. A post whose first sentence is longer is
 * named by its publisher instead of being cut mid-word (the whole text stays in the description). */
export function blueskyPostLabel(post: Pick<BlueskyPost, 'text' | 'publisher' | 'platform'>) {
  // A bare address at the end of the words is not a name; the record keeps the link.
  const opening = sentencesWithin(post.text.replace(/\s*https?:\/\/\S+/g, '').trim() || post.text, 160);
  return opening ? `${opening} · ${post.publisher}` : `Post by ${post.publisher} on ${NETWORKS[post.platform || 'bluesky'].name}`;
}

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 24);
const counted = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** What a reader (or Codex) needs without opening Bluesky: who posted, when, the words, what is attached, and the
 * public counts with their read time. */
export function blueskyPostDescription(post: BlueskyPost) {
  const parts = [`${NETWORKS[post.platform || 'bluesky'].name} post by ${post.publisher} (@${post.handle}) at ${post.createdAt}.`, post.text];
  if (post.link?.url) parts.push(`Linked: ${post.link.title || post.link.url} (${post.link.url})`);
  if (post.images?.length) parts.push(`Images: ${post.images.map((image) => image.alt || 'no description').join('; ').slice(0, 600)}`);
  if (post.video) parts.push(`Video${post.video.alt ? `: ${post.video.alt}` : ''}.`);
  if (post.quote) parts.push(`Quotes @${post.quote.author.handle}: ${post.quote.text.slice(0, 400)}`);
  parts.push(`${counted(post.likes, 'like')}, ${counted(post.reposts, 'repost')}, ${counted(post.replies, 'reply', 'replies')} when read.`);
  return parts.join('\n').slice(0, 4000);
}

/** Bluesky posts into Unified Memory (owner, 24 Nov 2026: "yes def unified memory too"). One public source per set of
 * posts (revised at most once a day for counts alone), one canonical record per post (`social:bluesky:{post uri}`,
 * revised in place) and one record per account, linked by `produced_by`. The publisher's rating travels as the app's
 * catalogue rating, labelled as such; it is not a verdict on the post. */
export function retainBlueskyPosts(memory: IntelRuntimeStore, all: BlueskyPost[], places: Readonly<Record<string, ArticlePlaceResult>> = {}) {
  const ids = new Map<string, string>();
  for (const platform of ['bluesky', 'x'] as const) for (const [id, objectId] of retainOf(platform, memory, all.filter((post) => (post.platform || 'bluesky') === platform), places)) ids.set(id, objectId);
  return ids;
}
function retainOf(platform: keyof typeof NETWORKS, memory: IntelRuntimeStore, posts: BlueskyPost[], places: Readonly<Record<string, ArticlePlaceResult>>) {
  const ids = new Map<string, string>(), network = NETWORKS[platform];
  if (!posts.length) return ids;
  const day = new Date().toISOString().slice(0, 10);
  const hash = digest([posts.map((post) => [post.id, post.text, post.readVia, post.likes, post.reposts, post.replies, places[socialPostPlaceKey(post)]]).sort(), day]);
  const ingress = memory.ingestWorldMemoryEnvelopeV2({
    schemaVersion: 2, idempotencyKey: `global-feed-social:${platform}:${hash}`, producerId: 'global-feed-social-intake', originClass: 'raw_observation',
    packet: { id: `global-feed-social:${platform}:${hash}`, title: `${network.name} posts`, sourceApp: 'global-feed', sourceKind: 'feed_item', scopeKey: 'global-feed',
      sensitivity: 'public', text: `Public ${network.name} posts read for Global Feed, newest first. The words are the authors'.\n\n${posts.map((post) => `${post.createdAt.slice(0, 16).replace('T', ' ')} · ${post.publisher} (@${post.handle}) · ${post.text.replace(/\s+/g, ' ').slice(0, 400)}`).join('\n')}`,
      tags: ['global-feed', 'social', platform], labels: ['Social post', 'Source observation'],
      metadata: { schemaVersion: 1, basis: 'social_feed', platform, keys: posts.map((post) => post.id), provenance: { source: posts.some(post => post.readVia === 'x-api') ? 'X public publisher search and public reading · see each record' : network.provenance, licence: 'platform-terms' } },
      policy: { retention: 'indefinite', exportPolicy: 'allowed', modelProcessing: 'allowed', piiClassification: 'possible' } },
  }, { clientSubmission: false });
  const sourceId = ingress.receipt.sourceId || ingress.receipt.sourceIds[0];
  if (!sourceId) throw Error('Social posts did not receive a Memory source receipt.');
  const objects: WorldMemoryPromotionObjectInput[] = [], relations: WorldMemoryPromotionRelationInput[] = [], accounts = new Set<string>();
  // Shared article links resolved against canonical News once per batch (exact URL match only; no title guessing).
  const linked = [...new Set(posts.flatMap((post) => post.link?.url ? [post.link.url] : []))].slice(0, 200);
  const articles = new Map<string, string>();
  try { memory.resolveCanonicalFeedReferences(linked.map((url) => ({ id: '', url }))).forEach((record, index) => { if (record.status === 'available' && record.objectId) articles.set(linked[index], record.objectId); }); } catch { /* links stay on the post only */ }
  const articleFor = (url: string) => articles.get(url) || null;
  for (const post of posts) {
    const source = post.readVia === 'x-api' ? 'X public API · recent search' : network.source;
    const report = safePublicSocialReport(post.text) ? groundReportKind(post.text) : null;
    const ref = 'post:' + post.id, did = network.accountKey(post), accountRef = 'account:' + did;
    objects.push({ clientRef: ref, object: {
      canonicalKey: socialPostPlaceKey(post), kind: 'evidence', subtype: 'social_post',
      displayLabel: blueskyPostLabel(post),
      description: blueskyPostDescription(post), identifiers: network.ids(post), epistemicClass: 'source_observation', sensitivity: 'public',
      metadata: { sourceApp: 'global-feed', originSourceId: sourceId, platform, url: post.url, publishedAt: post.createdAt, knownAt: new Date().toISOString(),
        ...(report ? { groundReport: { kind: report, status: 'reported', basis: 'post wording' } } : {}),
        author: post.author, publisher: post.publisher, postText: post.text, publisherRating: { lean: post.lean, bias: post.bias, basis: 'app source catalogue' }, image: post.image, images: post.images, video: post.video, link: post.link, quote: post.quote,
        stats: { likes: post.likes, reposts: post.reposts, replies: post.replies, quotes: post.quotes, ...(post.views === undefined ? {} : { views: post.views }), observedAt: new Date().toISOString(), source },
        provenance: { source, licence: 'platform-terms' },
        ...(post.sourceArea ? { sourceArea: post.sourceArea } : {}),
        // The place the post's own words name (the universal geolocator, 17 Dec 2026); unresolved is kept as checked.
        ...(places[socialPostPlaceKey(post)] ? { articlePlace: places[socialPostPlaceKey(post)] } : {}) } } });
    if (!accounts.has(accountRef)) {
      accounts.add(accountRef);
      // A followed publisher is an organization with the app's rating; anyone else (a reply's author) is only an
      // account: whether it is a person or an organization is not known from the network.
      const publisher = network.publishes(post.handle);
      objects.push({ clientRef: accountRef, object: { canonicalKey: `social-account:${platform}:${did}`, kind: 'entity', subtype: publisher ? 'organization' : 'online_account',
        displayLabel: (publisher ? `${post.publisher} on ${network.name}` : `@${post.handle} on ${network.name}`).slice(0, 220),
        description: publisher ? `${post.publisher}'s ${network.name} account (@${post.handle}). The app's list of sources rates this publisher: ${biasWords(post.bias) || 'not rated'}.` : platform === 'x' ? `An X account (@${post.handle}) that you follow here, or that answered a post you opened.` : `A Bluesky account (@${post.handle}) that replied to a followed publisher's post.`,
        epistemicClass: 'source_observation', sensitivity: 'public', identifiers: network.accountIds(post.handle),
        metadata: { sourceApp: 'global-feed', originSourceId: sourceId, platform, url: network.account(post.handle), avatar: post.author?.avatar } } });
    }
    // A post that shares an article already in Memory joins that article's record instead of standing alone
    // (owner, 24 Nov 2026: "if something already exists with that, add it to that entity").
    const article = post.link?.url ? articleFor(post.link.url) : null;
    if (article) relations.push({ clientRef: 'links:' + post.id, sourceRef: ref, targetRef: article, relation: { relationType: 'cites',
      description: `This post links to the article (${post.link!.url}).`, evidence: [{ text: `${network.name} link card: ${post.link!.url}` }], metadata: { basis: 'link_card', sourceApp: 'global-feed' } } });
    relations.push({ clientRef: 'posted:' + post.id, sourceRef: ref, targetRef: accountRef, relation: { relationType: 'produced_by',
      description: `@${post.handle} posted this on ${network.name}.`, evidence: [{ text: `${source}: ${post.url}` }], metadata: { basis: 'platform_listing', sourceApp: 'global-feed' } } });
  }
  const promoted = memory.commitWorldMemoryPromotionBatch({ producerId: 'global-feed-social-project', originSourceId: sourceId, idempotencyKey: `global-feed-social-project:${hash}`.slice(0, 180), objects, relations }, { clientSubmission: false });
  for (const entry of promoted.objects) if (entry.clientRef.startsWith('post:')) ids.set(entry.clientRef.slice(5), entry.object.id);
  return ids;
}
