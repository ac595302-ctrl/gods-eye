import { createHash } from 'node:crypto';
import type { IntelRuntimeStore } from '../../../../platform/memory/server/intelRuntimeStore';
import type { WorldMemoryPromotionObjectInput, WorldMemoryPromotionRelationInput } from '../../../../types/worldMemory';
import type { VideoItem } from '../../shared/videoFeed';
import { isYoutubeRss, youtubeReference, YOUTUBE_REFERENCE_SOURCE } from '../../shared/youtubeRetention';
import { sentencesWithin } from '../../../../shared/wordLines';
import type { ArticlePlaceResult } from '../../../world-map/runtime/geographic-data/articlePlace';

/** A video's title with its channel when both fit; a long title is kept whole (sentences that fit) and never cut. */
export function videoLabel(item: Pick<VideoItem, 'title'> & { channel: { name: string } }) {
  const both = `${item.title} · ${item.channel.name}`;
  if (both.length <= 220) return both;
  return sentencesWithin(item.title, 220) || `Video from ${item.channel.name}`;
}

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 24);
const count = (value?: number) => value === undefined ? '' : value.toLocaleString('en-US');

const platformName = (item: VideoItem) => item.platform === 'youtube' ? 'YouTube' : item.platform === 'x' ? 'X' : 'Reddit';
const clock = (seconds: number) => `${Math.floor(seconds / 3600) ? Math.floor(seconds / 3600) + ':' : ''}${String(Math.floor(seconds / 60) % 60).padStart(Math.floor(seconds / 3600) ? 2 : 1, '0')}:${String(seconds % 60).padStart(2, '0')}`;
/** What a reader (or Codex) needs to understand the video without playing it: who, when, its state, the publisher's
 * description and chapters, and what viewers said, each labelled as what it is. */
export function videoDescription(item: VideoItem) {
  const state = item.live === 'live' ? `Live stream${item.liveDetails?.actualStart ? ` since ${item.liveDetails.actualStart}` : ''}${item.liveDetails?.concurrentViewers !== undefined ? `, ${count(item.liveDetails.concurrentViewers)} watching when read` : ''}`
    : item.live === 'upcoming' ? `Scheduled live stream${item.liveDetails?.scheduledStart ? ` for ${item.liveDetails.scheduledStart}` : ''}` : item.live === 'ended' ? 'Ended live stream' : 'Video';
  const parts = [`${state} published by ${item.channel.name} on ${platformName(item)} at ${item.publishedAt}.`];
  if (item.description) parts.push(`Publisher's description: ${item.description.slice(0, 1500)}`);
  if (item.chapters?.length) parts.push(`Publisher's chapters: ${item.chapters.map((chapter) => `${clock(chapter.at)} ${chapter.title}`).join('; ').slice(0, 1200)}`);
  if (item.comments?.items.length) parts.push(`Viewer comments (public sample of ${item.comments.items.length}, read ${item.comments.readAt}; opinions, not verified): ${item.comments.items.slice(0, 8).map((comment) => `${comment.author}: ${comment.text.slice(0, 160)}`).join(' | ')}`);
  return parts.join('\n').slice(0, 4000);
}

/** Videos into Unified Memory: one public source per set of new videos (and at most one a day for refreshed counts),
 * one canonical record per video (`video:{platform}:{id}`, revised in place when its counts change) and one record per
 * channel, linked by `produced_by`. The record keeps the title, description, hashtags, publish time, live state,
 * counts with their read time, and the link, so Ask Feed and Intel Search can reason about a video. */
export function retainVideos(memory: IntelRuntimeStore, items: VideoItem[], scope: string, places: Readonly<Record<string, ArticlePlaceResult>> = {}) {
  const existingIds = new Map<string, string>();
  items = items.flatMap(item => {
    if (item.platform !== 'youtube') return [item];
    const reference = item.source === YOUTUBE_REFERENCE_SOURCE && /^[\w-]{11}$/.test(item.platformId);
    if (!reference && !isYoutubeRss(item)) return [];
    // Rebuild explicit link saves from the locator alone. A preview cannot leak fields through the writer.
    const clean = reference ? youtubeReference(item.platformId) : item;
    const existing = findRetainedVideo(memory, clean.key, true);
    if (!existing) return [clean];
    if (existing.deletedAt || existing.reviewStatus === 'rejected' || existing.quarantineStatus !== 'clear') return [];
    if (reference || !['rss', 'link'].includes(String(existing.metadata.videoRetention))) {
      // Historical mixed records and richer originals are left intact. They require a separate retention review.
      existingIds.set(clean.key, existing.id);
      return [];
    }
    return [clean];
  });
  if (!items.length) return { sourceId: null as string | null, ids: existingIds, written: new Set<string>() };
  const day = new Date().toISOString().slice(0, 10);
  // A record revises when what it says changes (a stream goes live or ends, comments are read, the API adds its
  // counts), and at most once a day for counts alone, so a ten-minute refresh never piles up sources.
  const hash = digest(['retention-v2', items.map((item) => [item.key, item.live, item.stats?.source || '', item.comments?.items.map((comment) => comment.id).join(',') || '', item.platform === 'youtube' ? [item.title, item.description, item.updatedAt, item.channel, item.url] : null]).sort(), day]);
  const lines = items.flatMap((item) => item.source === YOUTUBE_REFERENCE_SOURCE ? [`Saved YouTube video link · ${item.url}`] : [`${item.publishedAt.slice(0, 16).replace('T', ' ')} · ${item.channel.name} · ${item.title}${item.live === 'live' ? ' · LIVE' : item.live === 'upcoming' ? ' · UPCOMING' : ''}${item.stats?.views !== undefined ? ` · ${count(item.stats.views)} views` : ''} · ${item.url}`,
    ...(item.comments?.items || []).map((comment) => `    comment · ${comment.author} · ${comment.publishedAt.slice(0, 10)}${comment.likes ? ` · ${count(comment.likes)} likes` : ''}: ${comment.text.replace(/\s+/g, ' ').slice(0, 300)}`)]);
  const ingress = memory.ingestWorldMemoryEnvelopeV2({
    schemaVersion: 2, idempotencyKey: `global-feed-video:${scope}:${hash}`, producerId: 'global-feed-video-intake', originClass: 'raw_observation',
    packet: { id: `global-feed-video:${scope}:${hash}`, title: `Videos · ${scope}`, sourceApp: 'global-feed', sourceKind: 'feed_item', scopeKey: 'global-feed',
      sensitivity: 'public', text: `Video listings and saved links for Global Feed (${scope}). Publisher information is from original listings.\n\n${lines.join('\n')}`,
      tags: ['global-feed', 'video'], labels: ['Video', 'Source observation'],
      metadata: { schemaVersion: 1, basis: 'video_feed', scope, keys: items.map((item) => item.key), ...(items[0].publishedAt ? { publishedAt: items[0].publishedAt } : {}),
        provenance: { source: [...new Set(items.map((item) => item.source))].join(', '), licence: 'platform-terms' } },
      policy: { retention: 'indefinite', exportPolicy: 'allowed', modelProcessing: 'allowed', piiClassification: 'possible' } },
  }, { clientSubmission: false });
  const sourceId = ingress.receipt.sourceId || ingress.receipt.sourceIds[0];
  if (!sourceId) throw Error('Videos did not receive a Memory source receipt.');
  const objects: WorldMemoryPromotionObjectInput[] = [], relations: WorldMemoryPromotionRelationInput[] = [], channels = new Set<string>();
  for (const item of items) {
    const ref = 'video:' + item.key, channelRef = `channel:${item.platform}:${item.channel.id}`;
    const reference = item.platform === 'youtube' && item.source === YOUTUBE_REFERENCE_SOURCE;
    objects.push({ clientRef: ref, object: {
      canonicalKey: item.key, kind: 'evidence', subtype: 'video',
      displayLabel: reference ? item.title : videoLabel(item),
      description: reference ? '' : videoDescription(item),
      identifiers: { [`${item.platform}VideoId`]: item.platformId }, epistemicClass: 'source_observation', sensitivity: 'public',
      metadata: reference ? { sourceApp: 'global-feed', originSourceId: sourceId, schema: item.schema, platform: item.platform, url: item.url, videoRetention: 'link', knownAt: new Date().toISOString(), provenance: { source: YOUTUBE_REFERENCE_SOURCE, licence: item.licence } } : { sourceApp: 'global-feed', originSourceId: sourceId, schema: item.schema, platform: item.platform, url: item.url, ...(item.platform === 'youtube' ? { videoRetention: 'rss' } : {}), thumbnail: item.thumbnail, hashtags: item.hashtags,
        publishedAt: item.publishedAt, knownAt: item.stats?.observedAt || new Date().toISOString(), live: item.live, duration: item.duration, stats: item.stats, categories: item.categories,
        channel: item.channel, liveDetails: item.liveDetails, chapters: item.chapters, comments: item.comments, provenance: { source: item.source, licence: item.licence },
        // The place the video's own words name (the universal geolocator, 17 Dec 2026); unresolved is kept as checked.
        ...(item.sourceArea ? { sourceArea: item.sourceArea } : {}),
        ...(places[item.key] ? { articlePlace: places[item.key] } : {}) } } });
    if (reference) continue;
    if (!channels.has(channelRef)) {
      channels.add(channelRef);
      objects.push({ clientRef: channelRef, object: { canonicalKey: `video-channel:${item.platform}:${item.channel.id}`, kind: 'entity', subtype: 'organization',
        displayLabel: item.channel.name.slice(0, 220), description: `${item.channel.name}, a video channel on ${item.platform === 'youtube' ? 'YouTube' : item.platform === 'x' ? 'X' : 'Reddit'} (${item.channel.url}).`,
        epistemicClass: 'source_observation', sensitivity: 'public', metadata: { sourceApp: 'global-feed', originSourceId: sourceId, platform: item.platform, url: item.channel.url } } });
    }
    relations.push({ clientRef: 'produced:' + item.key, sourceRef: ref, targetRef: channelRef, relation: { relationType: 'produced_by',
      description: `${item.channel.name} published this video.`, evidence: [{ text: `${item.source}: ${item.url}` }], metadata: { basis: 'platform_listing', sourceApp: 'global-feed' } } });
  }
  const promoted = memory.commitWorldMemoryPromotionBatch({ producerId: 'global-feed-video-project', originSourceId: sourceId, idempotencyKey: `global-feed-video-project:${scope}:${hash}`.slice(0, 180), objects, relations }, { clientSubmission: false });
  return { sourceId, written: new Set(items.map(item => item.key)), ids: new Map([...existingIds, ...promoted.objects.filter((entry) => entry.clientRef.startsWith('video:')).map((entry): [string, string] => [entry.clientRef.slice(6), entry.object.id])]) };
}

/** Canonical video IDs follow Unified Memory's normal deterministic identity. Follow existing identity redirects. */
export function findRetainedVideo(memory: IntelRuntimeStore, key: string, includeDeleted = false) {
  const id = `wmobj_${createHash('sha256').update(key).digest('hex').slice(0, 24)}`;
  return includeDeleted ? memory.getWorldMemoryObject(id, true) : memory.getWorldMemoryObjectIdentity(id);
}

export function retainYoutubeLink(memory: IntelRuntimeStore, id: string) {
  if (!/^[\w-]{11}$/.test(id)) throw Error('Not a YouTube video ID.');
  return retainVideos(memory, [youtubeReference(id)], 'saved-link');
}

/** A same-publisher video on a story the app holds is linked to that publisher's article record (owner, 24 Nov 2026:
 * "if there's a video about that ... from that same provider, then save that as well"). The link is a title match,
 * labelled as such, never a claim that both describe the same event. Only articles already in Memory are linked. */
export function linkVideosToArticles(memory: IntelRuntimeStore, originSourceId: string, links: Array<{ videoObjectId: string; articleUrl: string; reason: string }>) {
  const urls = [...new Set(links.map((link) => link.articleUrl))].slice(0, 200);
  if (!urls.length) return 0;
  const articles = new Map<string, string>();
  memory.resolveCanonicalFeedReferences(urls.map((url) => ({ id: '', url }))).forEach((record, index) => { if (record.status === 'available' && record.objectId) articles.set(urls[index], record.objectId); });
  const relations = links.flatMap((link) => { const target = articles.get(link.articleUrl);
    return target && target !== link.videoObjectId ? [{ clientRef: `story-video:${link.videoObjectId}:${target}`, sourceRef: link.videoObjectId, targetRef: target, relation: { relationType: 'linked_to',
      description: link.reason, evidence: [{ text: link.reason }], metadata: { basis: 'same_publisher_title_match', sourceApp: 'global-feed' } } }] : []; });
  if (!relations.length) return 0;
  memory.commitWorldMemoryPromotionBatch({ producerId: 'global-feed-video-project', originSourceId, idempotencyKey: `story-video-links:${digest(relations.map((relation) => relation.clientRef).sort())}`.slice(0, 180), objects: [], relations }, { clientSubmission: false });
  return relations.length;
}
