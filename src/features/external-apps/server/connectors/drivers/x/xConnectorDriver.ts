import {
  arraySchema,
  booleanSchema,
  numberSchema,
  objectSchema,
  optionalSchema,
  SchemaValidationError,
  stringSchema,
  type RuntimeSchema,
} from '../../schema';
import { ConnectorError, type ConnectorDriver, type ConnectorOperation, type OperationContext } from '../../types';
import { FetchXReadTransport, XTransportError, type XReadTransport, type XTransportResponse } from './xTransport';

const X_READ_SCOPES = ['tweet.read', 'users.read'] as const;
const X_FOLLOWING_SCOPES = ['users.read', 'follows.read'] as const;
/** Spaces lookups need X's read-only Spaces permission, granted only when the operator opts in at connect time. */
const X_SPACES_SCOPES = ['tweet.read', 'users.read', 'space.read'] as const;
const TIMELINE_PAGE_MAX = 100;
const AGENT_TIMELINE_PAGE_MAX = 10;
const FOLLOWING_PAGE_MAX = 1_000;
const AGENT_FOLLOWING_PAGE_MAX = 20;
const X_TEXT_MAX = 2_800;
const AGENT_TEXT_MAX = 500;

export interface XAuthorizedConnection {
  accessToken: string;
  accountId: string;
  generation: string;
  scopes: readonly string[];
}

/** The host binds this resolver to the existing encrypted OAuth store and CAS refresh flow. */
export interface XAuthorizationResolver {
  resolve(context: OperationContext): Promise<XAuthorizedConnection>;
}

type XReferenceType = 'retweeted' | 'quoted' | 'replied_to' | 'unknown';
type XMediaType = 'photo' | 'video' | 'animated_gif' | 'unknown';
type XWarning = 'partial_results';

interface XPost {
  id: string;
  authorId?: string;
  conversationId?: string;
  text: string;
  textTruncated: boolean;
  url: string;
  author: { id?: string; username?: string; name?: string; verified?: boolean };
  createdAt?: string;
  language?: string;
  hashtags: string[];
  links: string[];
  /** `videoUrl`: the highest-bitrate MP4 variant X lists for a video (video.twimg.com), played by the app's own player. */
  media: Array<{ type: XMediaType; url?: string; previewImageUrl?: string; altText?: string; videoUrl?: string; durationMs?: number; viewCount?: number }>;
  references: Array<{ type: XReferenceType; id: string; authorUsername?: string; text?: string }>;
  publicMetrics?: { likeCount?: number; replyCount?: number; repostCount?: number; quoteCount?: number };
}

interface XPageInput { limit: number; paginationToken: string | undefined }
interface XSearchInput { query: string; limit: number; paginationToken: string | undefined }
interface XPostInput { postId: string }
interface XFollowingInput { limit: number; paginationToken: string | undefined }
interface XPagination { nextCursor?: string; resultCount?: number }
interface XRateLimitMetadata { limit: string | null; remaining: string | null; reset: string | null }
interface XPostsOutput { posts: XPost[]; pagination: XPagination; warnings: XWarning[]; rateLimit: XRateLimitMetadata }
interface XSinglePostOutput { post: XPost | null; warnings: XWarning[] }
interface XPublicUser {
  id: string;
  username?: string;
  name?: string;
  verified?: boolean;
  publicMetrics?: { followersCount?: number; followingCount?: number; postCount?: number };
}
interface XFollowingOutput { users: XPublicUser[]; pagination: XPagination; warnings: XWarning[]; rateLimit: XRateLimitMetadata }

const cursorSchema: RuntimeSchema<string> = {
  parse(value, path = '$') {
    if (typeof value !== 'string' || value.length < 1 || value.length > 512
      || !/^[A-Za-z0-9._~+/=-]+$/.test(value)) {
      throw new SchemaValidationError(path, 'must be a bounded X pagination token.');
    }
    return value;
  },
};

const timelineInputSchema = objectSchema({
  limit: numberSchema({ integer: true, min: 5, max: TIMELINE_PAGE_MAX }),
  paginationToken: optionalSchema(cursorSchema),
});
const followingInputSchema = objectSchema({
  limit: numberSchema({ integer: true, min: 1, max: FOLLOWING_PAGE_MAX }),
  paginationToken: optionalSchema(cursorSchema),
});
const searchInputSchema: RuntimeSchema<XSearchInput> = {
  parse(value, path = '$') {
    const parsed = objectSchema({
      query: stringSchema({ minLength: 1, maxLength: 500 }),
      limit: optionalSchema(numberSchema({ integer: true, min: 10, max: 100 })),
      paginationToken: optionalSchema(cursorSchema),
    }).parse(value, path);
    const query = parsed.query.trim();
    if (!query) throw new SchemaValidationError(`${path}.query`, 'must not be blank.');
    return { query, limit: parsed.limit ?? 10, paginationToken: parsed.paginationToken };
  },
};
const postInputSchema: RuntimeSchema<XPostInput> = {
  parse(value, path = '$') {
    const parsed = objectSchema({ postId: stringSchema({ minLength: 1, maxLength: 30 }) }).parse(value, path);
    if (!/^\d+$/.test(parsed.postId)) throw new SchemaValidationError(`${path}.postId`, 'must be a numeric X post ID.');
    return parsed;
  },
};

const optionalString = (maxLength: number) => optionalSchema(stringSchema({ maxLength }));
const nonnegativeInteger = numberSchema({ integer: true, min: 0, max: Number.MAX_SAFE_INTEGER });
const rateLimitValueSchema: RuntimeSchema<string | null> = {
  parse(value, path = '$') {
    return value === null ? null : stringSchema({ maxLength: 32 }).parse(value, path);
  },
};
const rateLimitSchema = objectSchema({
  limit: rateLimitValueSchema,
  remaining: rateLimitValueSchema,
  reset: rateLimitValueSchema,
});
const xReferenceSchema = objectSchema({
  type: { parse(value: unknown, path = '$') {
    if (value !== 'retweeted' && value !== 'quoted' && value !== 'replied_to' && value !== 'unknown') {
      throw new SchemaValidationError(path, 'must be a recognized X reference type.');
    }
    return value;
  } } as RuntimeSchema<XReferenceType>,
  id: stringSchema({ minLength: 1, maxLength: 30 }),
  authorUsername: optionalString(64),
  text: optionalString(600),
});
const xMediaSchema = objectSchema({
  type: { parse(value: unknown, path = '$') {
    if (value !== 'photo' && value !== 'video' && value !== 'animated_gif' && value !== 'unknown') {
      throw new SchemaValidationError(path, 'must be a recognized X media type.');
    }
    return value;
  } } as RuntimeSchema<XMediaType>,
  url: optionalString(2048),
  previewImageUrl: optionalString(2048),
  altText: optionalString(1200),
  videoUrl: optionalString(2048),
  durationMs: optionalSchema(nonnegativeInteger),
  viewCount: optionalSchema(nonnegativeInteger),
});
const xMetricsSchema = objectSchema({
  likeCount: optionalSchema(nonnegativeInteger),
  replyCount: optionalSchema(nonnegativeInteger),
  repostCount: optionalSchema(nonnegativeInteger),
  quoteCount: optionalSchema(nonnegativeInteger),
});
const xPostSchema = objectSchema({
  id: stringSchema({ minLength: 1, maxLength: 30 }),
  authorId: optionalString(30),
  conversationId: optionalString(30),
  text: stringSchema({ maxLength: X_TEXT_MAX }),
  textTruncated: booleanSchema(),
  url: stringSchema({ minLength: 1, maxLength: 256 }),
  author: objectSchema({
    id: optionalString(30),
    username: optionalString(64),
    name: optionalString(100),
    verified: optionalSchema(booleanSchema()),
  }),
  createdAt: optionalString(40),
  language: optionalString(32),
  hashtags: arraySchema(stringSchema({ maxLength: 100 }), { maxItems: 8 }),
  links: arraySchema(stringSchema({ maxLength: 2048 }), { maxItems: 8 }),
  media: arraySchema(xMediaSchema, { maxItems: 4 }),
  references: arraySchema(xReferenceSchema, { maxItems: 4 }),
  publicMetrics: optionalSchema(xMetricsSchema),
});
const paginationSchema = objectSchema({
  nextCursor: optionalSchema(cursorSchema),
  resultCount: optionalSchema(nonnegativeInteger),
});
const warningsSchema = arraySchema({ parse(value: unknown, path = '$') {
  if (value !== 'partial_results') throw new SchemaValidationError(path, 'must be a recognized X warning.');
  return value;
} } as RuntimeSchema<XWarning>, { maxItems: 1 });
const postsOutputSchema = objectSchema({
  posts: arraySchema(xPostSchema, { maxItems: TIMELINE_PAGE_MAX }),
  pagination: paginationSchema,
  warnings: warningsSchema,
  rateLimit: rateLimitSchema,
}) as RuntimeSchema<XPostsOutput>;
const nullablePostSchema: RuntimeSchema<XPost | null> = {
  parse(value, path = '$') { return value === null ? null : xPostSchema.parse(value, path); },
};
const singlePostOutputSchema = objectSchema({
  post: nullablePostSchema,
  warnings: warningsSchema,
}) as RuntimeSchema<XSinglePostOutput>;
const publicUserSchema = objectSchema({
  id: stringSchema({ minLength: 1, maxLength: 30 }),
  username: optionalString(64),
  name: optionalString(100),
  verified: optionalSchema(booleanSchema()),
  publicMetrics: optionalSchema(objectSchema({
    followersCount: optionalSchema(nonnegativeInteger),
    followingCount: optionalSchema(nonnegativeInteger),
    postCount: optionalSchema(nonnegativeInteger),
  })),
});
const followingOutputSchema = objectSchema({
  users: arraySchema(publicUserSchema, { maxItems: FOLLOWING_PAGE_MAX }),
  pagination: paginationSchema,
  warnings: warningsSchema,
  rateLimit: rateLimitSchema,
}) as RuntimeSchema<XFollowingOutput>;

interface XAgentPost {
  id: string;
  text: string;
  textTruncated: boolean;
  url: string;
  hashtags: string;
  createdAt?: string;
}
interface XAgentPostsOutput { posts: XAgentPost[]; pagination: XPagination; warnings: XWarning[] }
interface XAgentSinglePostOutput { post: XAgentPost | null; warnings: XWarning[] }
interface XAgentFollowingOutput { users: Array<{ id: string; username?: string; name?: string }>; pagination: XPagination; warnings: XWarning[] }

const agentPostSchema = objectSchema({
  id: stringSchema({ minLength: 1, maxLength: 30 }),
  text: stringSchema({ maxLength: AGENT_TEXT_MAX }),
  textTruncated: booleanSchema(),
  url: stringSchema({ minLength: 1, maxLength: 256 }),
  hashtags: stringSchema({ maxLength: 512 }),
  createdAt: optionalString(40),
});
const agentPostsOutputSchema = objectSchema({
  posts: arraySchema(agentPostSchema, { maxItems: AGENT_TIMELINE_PAGE_MAX }),
  pagination: paginationSchema,
  warnings: warningsSchema,
}) as RuntimeSchema<XAgentPostsOutput>;
const nullableAgentPostSchema: RuntimeSchema<XAgentPost | null> = {
  parse(value, path = '$') { return value === null ? null : agentPostSchema.parse(value, path); },
};
const agentSinglePostOutputSchema = objectSchema({
  post: nullableAgentPostSchema,
  warnings: warningsSchema,
}) as RuntimeSchema<XAgentSinglePostOutput>;
const agentFollowingOutputSchema = objectSchema({
  users: arraySchema(objectSchema({
    id: stringSchema({ minLength: 1, maxLength: 30 }),
    username: optionalString(64),
    name: optionalString(100),
  }), { maxItems: AGENT_FOLLOWING_PAGE_MAX }),
  pagination: paginationSchema,
  warnings: warningsSchema,
}) as RuntimeSchema<XAgentFollowingOutput>;

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function boundedString(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const result = value.trim();
  return result && result.length <= maxLength ? result : undefined;
}

function validUsername(value: unknown): string | undefined {
  const username = boundedString(value, 64);
  return username && /^[A-Za-z0-9_]{1,15}$/.test(username) ? username : undefined;
}

function safeHttpsUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 4096) return undefined;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return undefined;
    const serialized = parsed.toString();
    return serialized.length <= 2048 ? serialized : undefined;
  } catch { return undefined; }
}

function compactText(value: unknown, maxLength: number): { text: string; textTruncated: boolean } {
  const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  if (text.length <= maxLength) return { text, textTruncated: false };
  const suffix = '...[truncated]';
  return { text: `${text.slice(0, maxLength - suffix.length)}${suffix}`, textTruncated: true };
}

function idString(value: unknown): string | undefined {
  if (typeof value === 'string' && /^\d{1,30}$/.test(value)) return value;
  return undefined;
}

function boundedArray(value: unknown, maxItems: number): unknown[] {
  return Array.isArray(value) ? value.slice(0, maxItems) : [];
}

function entityUrls(tweet: Record<string, unknown>): string[] {
  const entities = asRecord(tweet.entities);
  return boundedArray(entities?.urls, 32).flatMap((entry) => {
    const item = asRecord(entry);
    const url = safeHttpsUrl(item?.expanded_url) || safeHttpsUrl(item?.unwound_url) || safeHttpsUrl(item?.url);
    return url ? [url] : [];
  }).slice(0, 8);
}

function entityHashtags(tweet: Record<string, unknown>): string[] {
  const entities = asRecord(tweet.entities);
  const seen = new Set<string>();
  return boundedArray(entities?.hashtags, 32).flatMap((entry) => {
    const tag = boundedString(asRecord(entry)?.tag, 100)?.replace(/^#+/, '');
    if (!tag || seen.has(tag.toLocaleLowerCase())) return [];
    seen.add(tag.toLocaleLowerCase());
    return [tag];
  }).slice(0, 8);
}

function xIncludedMaps(payload: Record<string, unknown>) {
  const includes = asRecord(payload.includes);
  const users = new Map<string, Record<string, unknown>>();
  const tweets = new Map<string, Record<string, unknown>>();
  const media = new Map<string, Record<string, unknown>>();
  for (const raw of boundedArray(includes?.users, 100)) {
    const user = asRecord(raw);
    const id = user && idString(user.id);
    if (user && id) users.set(id, user);
  }
  for (const raw of boundedArray(includes?.tweets, 100)) {
    const tweet = asRecord(raw);
    const id = tweet && idString(tweet.id);
    if (tweet && id) tweets.set(id, tweet);
  }
  for (const raw of boundedArray(includes?.media, 100)) {
    const item = asRecord(raw);
    const key = item && boundedString(item.media_key, 128);
    if (item && key) media.set(key, item);
  }
  return { users, tweets, media };
}

interface XSpacesInput { query: string; state: 'live' | 'scheduled' | 'all' }
export interface XSpace { id: string; title: string; state: 'live' | 'scheduled' | 'ended'; url: string; hosts: Array<{ username?: string; name?: string }>; participantCount?: number; scheduledStart?: string; startedAt?: string; language?: string; ticketed?: boolean }
interface XSpacesOutput { spaces: XSpace[] }
const spacesInputSchema: RuntimeSchema<XSpacesInput> = {
  parse(value, path = '$') {
    const record = asRecord(value);
    const query = typeof record?.query === 'string' ? record.query.trim() : '';
    if (!query || query.length > 200) throw new SchemaValidationError(`${path}.query`, 'must be 1-200 characters.');
    const state = record?.state === 'scheduled' || record?.state === 'all' ? record.state : 'live';
    return { query, state };
  },
};
const spacesOutputSchema: RuntimeSchema<XSpacesOutput> = { parse(value) { const record = asRecord(value); if (!record || !Array.isArray(record.spaces) || record.spaces.length > 25) throw new SchemaValidationError('$', 'must be a bounded Spaces list.'); return value as XSpacesOutput; } };
/** Public Spaces metadata only (title, state, hosts, listeners, times); X does not offer Spaces audio through its API. */
function parseSpaces(payload: unknown): XSpacesOutput {
  const root = asRecord(payload);
  const users = new Map<string, Record<string, unknown>>();
  for (const raw of boundedArray(asRecord(root?.includes)?.users, 100)) { const user = asRecord(raw); const id = user && idString(user.id); if (user && id) users.set(id, user); }
  const time = (value: unknown) => { const text = boundedString(value, 64); return text && Number.isFinite(Date.parse(text)) ? new Date(Date.parse(text)).toISOString() : undefined; };
  const spaces = boundedArray(root?.data, 25).flatMap((raw): XSpace[] => {
    const space = asRecord(raw), id = space && boundedString(space.id, 64);
    if (!space || !id || !/^[A-Za-z0-9]{1,64}$/.test(id)) return [];
    const state = space.state === 'live' || space.state === 'scheduled' ? space.state : 'ended';
    const hosts = boundedArray(space.host_ids, 8).flatMap((hostId) => { const user = users.get(idString(hostId) || ''); const username = validUsername(user?.username), name = boundedString(user?.name, 100); return user ? [{ ...(username ? { username } : {}), ...(name ? { name } : {}) }] : []; });
    const listeners = space.participant_count;
    return [{ id, title: boundedString(space.title, 200) || 'Untitled Space', state, url: `https://x.com/i/spaces/${id}`, hosts,
      ...(Number.isSafeInteger(listeners) && (listeners as number) >= 0 ? { participantCount: listeners as number } : {}),
      ...(time(space.scheduled_start) ? { scheduledStart: time(space.scheduled_start) } : {}), ...(time(space.started_at) ? { startedAt: time(space.started_at) } : {}),
      ...(boundedString(space.lang, 16) ? { language: boundedString(space.lang, 16) } : {}), ...(space.is_ticketed === true ? { ticketed: true } : {}) }];
  });
  return { spaces };
}

/** Media fields the connector asks for: the legacy list plus video variants, length and views (X API v2 media fields). */
const X_CONNECTOR_MEDIA_FIELDS = 'preview_image_url,type,url,alt_text,variants,duration_ms,public_metrics';

/** The highest-bitrate MP4 among a video's variants, only from X's video host; HLS playlists are left to X's own player. */
function videoVariant(item: Record<string, unknown>): string | undefined {
  let best: { url: string; bitRate: number } | undefined;
  for (const raw of boundedArray(item.variants, 12)) {
    const variant = asRecord(raw);
    if (!variant || variant.content_type !== 'video/mp4') continue;
    const url = safeHttpsUrl(variant.url);
    if (!url || new URL(url).hostname !== 'video.twimg.com') continue;
    const bitRate = Number.isSafeInteger(variant.bit_rate) ? variant.bit_rate as number : 0;
    if (!best || bitRate > best.bitRate) best = { url, bitRate };
  }
  return best?.url;
}

function safeMediaType(value: unknown): XMediaType {
  return value === 'photo' || value === 'video' || value === 'animated_gif' ? value : 'unknown';
}

function mapTweet(raw: unknown, payload: Record<string, unknown>): XPost {
  const tweet = asRecord(raw);
  const id = tweet && idString(tweet.id);
  if (!tweet || !id || typeof tweet.text !== 'string') {
    throw new ConnectorError('invalid_output', 'X returned a post that failed the connector output contract.');
  }
  const { users, tweets, media } = xIncludedMaps(payload);
  const authorId = idString(tweet.author_id);
  const author = authorId ? users.get(authorId) : undefined;
  const username = validUsername(author?.username);
  const expandedUrl = username ? `https://x.com/${username}/status/${id}` : `https://x.com/i/web/status/${id}`;
  const text = compactText(tweet.text, X_TEXT_MAX);
  const createdAtValue = boundedString(tweet.created_at, 64);
  const createdAt = createdAtValue && Number.isFinite(Date.parse(createdAtValue))
    ? new Date(Date.parse(createdAtValue)).toISOString()
    : undefined;
  const attachedMedia = asRecord(tweet.attachments)?.media_keys;
  const mappedMedia = boundedArray(attachedMedia, 4).flatMap((keyValue) => {
    const key = boundedString(keyValue, 128);
    const item = key ? media.get(key) : undefined;
    if (!item) return [];
    const url = safeHttpsUrl(item.url);
    const previewImageUrl = safeHttpsUrl(item.preview_image_url);
    const altText = boundedString(item.alt_text, 1200);
    const type = safeMediaType(item.type), video = type === 'video' || type === 'animated_gif' ? videoVariant(item) : undefined;
    const durationMs = Number.isSafeInteger(item.duration_ms) && (item.duration_ms as number) >= 0 ? item.duration_ms as number : undefined;
    const views = asRecord(item.public_metrics)?.view_count, viewCount = Number.isSafeInteger(views) && (views as number) >= 0 ? views as number : undefined;
    return [{ type, ...(url ? { url } : {}), ...(previewImageUrl ? { previewImageUrl } : {}), ...(altText ? { altText } : {}),
      ...(video ? { videoUrl: video } : {}), ...(durationMs !== undefined ? { durationMs } : {}), ...(viewCount !== undefined ? { viewCount } : {}) }];
  });
  const references = boundedArray(tweet.referenced_tweets, 4).flatMap((referenceValue) => {
    const reference = asRecord(referenceValue);
    const referenceId = reference && idString(reference.id);
    if (!reference || !referenceId) return [];
    const type: XReferenceType = reference.type === 'retweeted' || reference.type === 'quoted' || reference.type === 'replied_to'
      ? reference.type : 'unknown';
    const related = tweets.get(referenceId);
    const relatedAuthorId = related && idString(related.author_id);
    const relatedUser = relatedAuthorId ? users.get(relatedAuthorId) : undefined;
    const summary = related ? compactText(related.text, 600).text : undefined;
    const authorUsername = validUsername(relatedUser?.username);
    return [{ type, id: referenceId, ...(authorUsername ? { authorUsername } : {}), ...(summary ? { text: summary } : {}) }];
  });
  const metricsRaw = asRecord(tweet.public_metrics);
  const metrics = metricsRaw ? {
    ...(Number.isSafeInteger(metricsRaw.like_count) && Number(metricsRaw.like_count) >= 0 ? { likeCount: Number(metricsRaw.like_count) } : {}),
    ...(Number.isSafeInteger(metricsRaw.reply_count) && Number(metricsRaw.reply_count) >= 0 ? { replyCount: Number(metricsRaw.reply_count) } : {}),
    ...(Number.isSafeInteger(metricsRaw.retweet_count) && Number(metricsRaw.retweet_count) >= 0 ? { repostCount: Number(metricsRaw.retweet_count) } : {}),
    ...(Number.isSafeInteger(metricsRaw.quote_count) && Number(metricsRaw.quote_count) >= 0 ? { quoteCount: Number(metricsRaw.quote_count) } : {}),
  } : {};
  const name = boundedString(author?.name, 100);
  const verified = typeof author?.verified === 'boolean' ? author.verified : undefined;
  const language = boundedString(tweet.lang, 32);
  return xPostSchema.parse({
    id,
    ...(authorId ? { authorId } : {}),
    ...(idString(tweet.conversation_id) ? { conversationId: idString(tweet.conversation_id) } : {}),
    ...text,
    url: expandedUrl,
    author: {
      ...(authorId ? { id: authorId } : {}),
      ...(username ? { username } : {}),
      ...(name ? { name } : {}),
      ...(verified === undefined ? {} : { verified }),
    },
    ...(createdAt ? { createdAt } : {}),
    ...(language ? { language } : {}),
    hashtags: entityHashtags(tweet),
    links: entityUrls(tweet),
    media: mappedMedia,
    references,
    ...(Object.keys(metrics).length ? { publicMetrics: metrics } : {}),
  });
}

function warningList(payload: Record<string, unknown>): XWarning[] {
  return Array.isArray(payload.errors) && payload.errors.length > 0 ? ['partial_results'] : [];
}

function hasErrorsField(payload: Record<string, unknown>): boolean {
  return Object.prototype.hasOwnProperty.call(payload, 'errors');
}

function parsePagination(payload: Record<string, unknown>): XPagination {
  const meta = asRecord(payload.meta);
  const nextCursor = meta?.next_token === undefined ? undefined : cursorSchema.parse(meta.next_token, '$.meta.next_token');
  const rawCount = meta?.result_count;
  const resultCount = Number.isSafeInteger(rawCount) && Number(rawCount) >= 0 ? Number(rawCount) : undefined;
  return paginationSchema.parse({ ...(nextCursor ? { nextCursor } : {}), ...(resultCount === undefined ? {} : { resultCount }) });
}

function safeRateLimitMetadata(value?: XTransportResponse['rateLimit']): XRateLimitMetadata {
  return {
    limit: typeof value?.limit === 'string' && /^\d{1,12}$/.test(value.limit) ? value.limit : null,
    remaining: typeof value?.remaining === 'string' && /^\d{1,12}$/.test(value.remaining) ? value.remaining : null,
    reset: typeof value?.reset === 'string' && /^\d{1,12}$/.test(value.reset) ? value.reset : null,
  };
}

function parsePostPage(payloadValue: unknown, maximum: number, rawRateLimit?: XTransportResponse['rateLimit']): XPostsOutput {
  const payload = asRecord(payloadValue);
  if (!payload) throw new ConnectorError('invalid_output', 'X returned an invalid response.');
  const warnings = warningList(payload);
  const rateLimit = safeRateLimitMetadata(rawRateLimit);
  if (!Array.isArray(payload.data)) {
    const pagination = parsePagination(payload);
    if (hasErrorsField(payload)) throw new ConnectorError('provider_error', 'X returned endpoint errors without usable posts; results may be restricted by account permissions or API tier.');
    if (pagination.resultCount === 0) return { posts: [], pagination, warnings, rateLimit };
    throw new ConnectorError('invalid_output', 'X omitted post data without an empty-result indicator.');
  }
  if (payload.data.length > maximum) throw new ConnectorError('invalid_output', 'X returned more posts than the bounded page allows.');
  const posts = payload.data.map((item) => mapTweet(item, payload));
  return postsOutputSchema.parse({ posts, pagination: parsePagination(payload), warnings, rateLimit });
}

function parseFollowingPage(payloadValue: unknown, maximum: number, rawRateLimit?: XTransportResponse['rateLimit']): XFollowingOutput {
  const payload = asRecord(payloadValue);
  if (!payload) throw new ConnectorError('invalid_output', 'X returned an invalid response.');
  const warnings = warningList(payload);
  const rateLimit = safeRateLimitMetadata(rawRateLimit);
  if (!Array.isArray(payload.data)) {
    const pagination = parsePagination(payload);
    if (hasErrorsField(payload)) throw new ConnectorError('provider_error', 'X returned endpoint errors without usable users; results may be restricted by account permissions or API tier.');
    if (pagination.resultCount === 0) return { users: [], pagination, warnings, rateLimit };
    throw new ConnectorError('invalid_output', 'X omitted user data without an empty-result indicator.');
  }
  if (payload.data.length > maximum) throw new ConnectorError('invalid_output', 'X returned more users than the bounded page allows.');
  const users = payload.data.map((value) => {
    const user = asRecord(value);
    const id = user && idString(user.id);
    if (!user || !id) throw new ConnectorError('invalid_output', 'X returned a user that failed the connector output contract.');
    const username = validUsername(user.username);
    const name = boundedString(user.name, 100);
    const verified = typeof user.verified === 'boolean' ? user.verified : undefined;
    const rawMetrics = asRecord(user.public_metrics);
    const publicMetrics = rawMetrics ? {
      ...(Number.isSafeInteger(rawMetrics.followers_count) && Number(rawMetrics.followers_count) >= 0 ? { followersCount: Number(rawMetrics.followers_count) } : {}),
      ...(Number.isSafeInteger(rawMetrics.following_count) && Number(rawMetrics.following_count) >= 0 ? { followingCount: Number(rawMetrics.following_count) } : {}),
      ...(Number.isSafeInteger(rawMetrics.tweet_count) && Number(rawMetrics.tweet_count) >= 0 ? { postCount: Number(rawMetrics.tweet_count) } : {}),
    } : {};
    return publicUserSchema.parse({ id, ...(username ? { username } : {}), ...(name ? { name } : {}),
      ...(verified === undefined ? {} : { verified }), ...(Object.keys(publicMetrics).length ? { publicMetrics } : {}) });
  });
  return followingOutputSchema.parse({ users, pagination: parsePagination(payload), warnings, rateLimit });
}

function providerError(operation: string, response: XTransportResponse): ConnectorError {
  const status = response.status;
  if (status === 429) {
    return new ConnectorError('rate_limited', `X rate-limited the ${operation} request.`,
      response.retryAfterMs === undefined ? {} : { retryAfterMs: response.retryAfterMs });
  }
  if (status === 401) return new ConnectorError('provider_error', 'X rejected the connected authorization. Reconnect X or refresh its authorization before retrying.');
  if (status === 403 || status === 402) {
    return new ConnectorError('provider_error', `X denied the ${operation} endpoint (HTTP ${status}). The OAuth scopes were checked; this may require a different X API tier or account permission.`);
  }
  if (status === 404 && operation === 'single-post') {
    return new ConnectorError('not_found', 'The X post was not found or is not accessible to this account.');
  }
  if (status === 404) return new ConnectorError('provider_error', `X does not expose the ${operation} endpoint to this account (HTTP 404); check API tier and permissions.`);
  if (status === 400) return new ConnectorError('invalid_input', `X rejected the validated ${operation} request (HTTP 400). Check the query or pagination cursor.`);
  return new ConnectorError('provider_error', `X ${operation} request failed with HTTP ${status}.`);
}

function transportError(error: XTransportError): ConnectorError {
  if (error.failure === 'timeout') return new ConnectorError('provider_error', 'X did not respond within the connector time limit. Retry the read later.');
  if (error.failure === 'response_too_large') return new ConnectorError('provider_error', 'X returned a response larger than the connector limit; the response was rejected.');
  if (error.failure === 'invalid_json') return new ConnectorError('provider_error', 'X returned malformed JSON; the response was rejected.');
  return new ConnectorError('provider_error', 'X could not be reached for this read. Retry later.');
}

function assertScopes(authorization: XAuthorizedConnection, requiredScopes: readonly string[]) {
  const available = new Set(authorization.scopes);
  const missingScopes = requiredScopes.filter((scope) => !available.has(scope));
  if (missingScopes.length) {
    throw new ConnectorError('scope_missing', 'The X connection is missing scopes required by this endpoint.', { missingScopes });
  }
}

function requestParams(limit: number, paginationToken?: string, includeMedia = true): URLSearchParams {
  const params = new URLSearchParams({
    max_results: String(limit),
    'tweet.fields': 'attachments,author_id,conversation_id,created_at,entities,lang,public_metrics,referenced_tweets',
    expansions: 'author_id,attachments.media_keys,referenced_tweets.id,referenced_tweets.id.author_id',
    'user.fields': 'username,name,verified',
  });
  if (includeMedia) params.set('media.fields', X_CONNECTOR_MEDIA_FIELDS);
  if (paginationToken) params.set('pagination_token', paginationToken);
  return params;
}

function agentPost(post: XPost): XAgentPost {
  const text = compactText(post.text, AGENT_TEXT_MAX);
  return {
    id: post.id,
    ...text,
    url: post.url,
    hashtags: post.hashtags.slice(0, 5).join(' '),
    ...(post.createdAt ? { createdAt: post.createdAt } : {}),
  };
}

function projectPosts(output: XPostsOutput): XAgentPostsOutput {
  return { posts: output.posts.slice(0, AGENT_TIMELINE_PAGE_MAX).map(agentPost), pagination: output.pagination, warnings: output.warnings };
}

function checkAuthorizationBinding(authorization: XAuthorizedConnection, context: OperationContext) {
  if (!authorization || typeof authorization.accessToken !== 'string' || !authorization.accessToken
    || authorization.accessToken.length > 16_384
    || authorization.accountId !== context.connection.accountId
    || authorization.generation !== context.connection.generation
    || !Array.isArray(authorization.scopes)
    || authorization.scopes.some((scope) => typeof scope !== 'string')) {
    throw new ConnectorError('connection_changed', 'The X authorization does not match the current account connection.');
  }
}

/**
 * Read-only X API v2 sidecar. It is intentionally not mounted by this module.
 * All provider auth, origin enforcement, fetches and response limits are injected/bounded;
 * only explicitly selected public fields cross the output and agent-projection contracts.
 */
export class XConnectorDriver implements ConnectorDriver {
  readonly id = 'x';
  readonly capabilities = [
    { id: 'x.read', connectorId: 'x', requiredScopes: X_READ_SCOPES },
    { id: 'x.following', connectorId: 'x', requiredScopes: X_FOLLOWING_SCOPES },
  ] as const;
  readonly operations: readonly ConnectorOperation<any, any>[];

  constructor(private readonly auth: XAuthorizationResolver, private readonly transport: XReadTransport = new FetchXReadTransport()) {
    const get = async (path: string, params: URLSearchParams, context: OperationContext, scopes: readonly string[], operation: string) => {
      context.assertCurrentConnection();
      let authorization: XAuthorizedConnection;
      try { authorization = await this.auth.resolve(context); }
      catch (error) {
        if (error instanceof ConnectorError) throw error;
        throw new ConnectorError('provider_error', 'X authorization could not be refreshed safely. Reconnect or retry the read.');
      }
      context.assertCurrentConnection();
      checkAuthorizationBinding(authorization, context);
      assertScopes(authorization, scopes);
      context.assertCurrentConnection();
      let response: XTransportResponse;
      try { response = await this.transport.get(path, params, authorization.accessToken); }
      catch (error) {
        if (error instanceof XTransportError) throw transportError(error);
        throw new ConnectorError('provider_error', 'X read failed before a response could be validated.');
      }
      context.assertCurrentConnection();
      if (!Number.isInteger(response.status) || response.status < 100 || response.status > 599) {
        throw new ConnectorError('invalid_output', 'The X transport returned an invalid HTTP status.');
      }
      if (response.status < 200 || response.status >= 300) throw providerError(operation, response);
      return response;
    };

    const page = (mode: 'timeline' | 'mentions'): ConnectorOperation<XPageInput, XPostsOutput> => ({
      id: `x.${mode}`,
      connectorId: this.id,
      capabilityId: 'x.read',
      kind: 'read',
      approval: 'none',
      title: mode === 'timeline' ? 'Read X home timeline' : 'Read X mentions',
      input: timelineInputSchema as RuntimeSchema<XPageInput>,
      output: postsOutputSchema,
      agentOutput: agentPostsOutputSchema,
      projectAgentOutput: (output) => projectPosts(output),
      run: async (input, context) => {
        const accountId = encodeURIComponent(context.connection.accountId);
        const path = mode === 'timeline'
          ? `/2/users/${accountId}/timelines/reverse_chronological`
          : `/2/users/${accountId}/mentions`;
        const response = await get(path, requestParams(input.limit, input.paginationToken), context, X_READ_SCOPES, mode);
        return parsePostPage(response.payload, input.limit, response.rateLimit);
      },
    });

    const searchOperation: ConnectorOperation<XSearchInput, XPostsOutput> = {
      id: 'x.search',
      connectorId: this.id,
      capabilityId: 'x.read',
      kind: 'read',
      approval: 'none',
      title: 'Search recent X posts',
      input: searchInputSchema,
      output: postsOutputSchema,
      agentOutput: agentPostsOutputSchema,
      projectAgentOutput: (output) => projectPosts(output),
      run: async (input, context) => {
        const params = requestParams(input.limit, input.paginationToken);
        // Search operators and language are caller intent; do not silently rewrite them.
        params.set('query', input.query);
        const response = await get('/2/tweets/search/recent', params, context, X_READ_SCOPES, 'recent-search');
        return parsePostPage(response.payload, input.limit, response.rateLimit);
      },
    };

    const postOperation: ConnectorOperation<XPostInput, XSinglePostOutput> = {
      id: 'x.post',
      connectorId: this.id,
      capabilityId: 'x.read',
      kind: 'read',
      approval: 'none',
      title: 'Read a single X post',
      input: postInputSchema,
      output: singlePostOutputSchema,
      agentOutput: agentSinglePostOutputSchema,
      projectAgentOutput: (output) => ({ post: output.post ? agentPost(output.post) : null, warnings: output.warnings }),
      run: async (input, context) => {
        const params = new URLSearchParams({
          'tweet.fields': 'attachments,author_id,conversation_id,created_at,entities,lang,public_metrics,referenced_tweets',
          expansions: 'author_id,attachments.media_keys,referenced_tweets.id,referenced_tweets.id.author_id',
          'user.fields': 'username,name,verified',
          'media.fields': X_CONNECTOR_MEDIA_FIELDS,
        });
        const response = await get(`/2/tweets/${encodeURIComponent(input.postId)}`, params, context, X_READ_SCOPES, 'single-post');
        const payload = asRecord(response.payload);
        if (!payload) throw new ConnectorError('invalid_output', 'X returned an invalid post response.');
        const warnings = warningList(payload);
        if (!payload.data) {
          if (warnings.length) throw new ConnectorError('provider_error', 'X returned post lookup errors; the post may be unavailable under the current account permissions or API tier.');
          throw new ConnectorError('not_found', 'The X post was not found or is not accessible to this account.');
        }
        return singlePostOutputSchema.parse({ post: mapTweet(payload.data, payload), warnings });
      },
    };

    const followingOperation: ConnectorOperation<XFollowingInput, XFollowingOutput> = {
      id: 'x.following',
      connectorId: this.id,
      capabilityId: 'x.following',
      kind: 'read',
      approval: 'none',
      title: 'Read X following list',
      input: followingInputSchema as RuntimeSchema<XFollowingInput>,
      output: followingOutputSchema,
      agentOutput: agentFollowingOutputSchema,
      projectAgentOutput: (output) => ({
        users: output.users.slice(0, AGENT_FOLLOWING_PAGE_MAX)
          .map(({ id, username, name }) => ({ id, ...(username ? { username } : {}), ...(name ? { name } : {}) })),
        pagination: output.pagination,
        warnings: output.warnings,
      }),
      run: async (input, context) => {
        const accountId = encodeURIComponent(context.connection.accountId);
        const params = new URLSearchParams({ max_results: String(input.limit), 'user.fields': 'username,name,verified,public_metrics' });
        if (input.paginationToken) params.set('pagination_token', input.paginationToken);
        const response = await get(`/2/users/${accountId}/following`, params, context, X_FOLLOWING_SCOPES, 'following');
        return parseFollowingPage(response.payload, input.limit, response.rateLimit);
      },
    };

    const spacesOperation: ConnectorOperation<XSpacesInput, XSpacesOutput> = {
      id: 'x.spaces.search',
      connectorId: this.id,
      capabilityId: 'x.read',
      kind: 'read',
      approval: 'none',
      title: 'Search X Spaces',
      input: spacesInputSchema,
      output: spacesOutputSchema,
      agentOutput: spacesOutputSchema,
      projectAgentOutput: (output) => output,
      run: async (input, context) => {
        const params = new URLSearchParams({ query: input.query, state: input.state, max_results: '25',
          'space.fields': 'title,state,host_ids,participant_count,scheduled_start,started_at,lang,is_ticketed', expansions: 'host_ids', 'user.fields': 'username,name,verified' });
        const response = await get('/2/spaces/search', params, context, X_SPACES_SCOPES, 'spaces-search');
        return parseSpaces(response.payload);
      },
    };

    this.operations = [page('timeline'), page('mentions'), searchOperation, postOperation, followingOperation, spacesOperation];
  }
}
