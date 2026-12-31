import { ConnectorError, type OperationContext } from './types';

const REDDIT_API_ORIGIN = 'https://oauth.reddit.com';
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_TIMEOUT_MS = 10_000;
const MAX_LISTING_LIMIT = 100;
const MAX_COMMENT_NODES = 200;
const MAX_COMMENT_DEPTH = 6;
const TEXT_MAX = 20_000;
const COMMENT_TEXT_MAX = 8_000;

export type RedditHomeSort = 'best' | 'hot' | 'new' | 'rising' | 'top' | 'controversial';
export type RedditSearchSort = 'relevance' | 'hot' | 'top' | 'new' | 'comments';
export type RedditTimeRange = 'hour' | 'day' | 'week' | 'month' | 'year' | 'all';

export interface RedditAuthorizedConnection {
  /** Access tokens stay inside the provider and are never included in results or error text. */
  accessToken: string;
  accountId: string;
  generation: string;
  scopes: readonly string[];
}

export interface RedditAuthorizationResolver {
  /** Host binds this resolver to the existing encrypted OAuth store and refresh flow. */
  resolve(context: OperationContext): Promise<RedditAuthorizedConnection>;
}

export interface RedditProviderDependencies {
  authorization: RedditAuthorizationResolver;
  /** A registered, descriptive Reddit User-Agent; required for every provider request. */
  userAgent: string;
  /** Tests inject a fake; production hosts may use the platform fetch implementation. */
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export interface RedditRateLimit {
  used: number | null;
  remaining: number | null;
  resetAfterSeconds: number | null;
}

export interface RedditProfile {
  id: string;
  username: string;
  sourceUrl: string;
  createdAt?: string;
  avatarUrl?: string;
  linkKarma?: number;
  commentKarma?: number;
  rateLimit: RedditRateLimit;
}

export interface RedditPost {
  id: string;
  fullname: string;
  title: string;
  text: string;
  textTruncated: boolean;
  authorName?: string;
  subreddit?: string;
  sourceUrl: string;
  externalUrl?: string;
  createdAt?: string;
  score?: number;
  commentCount?: number;
  thumbnailUrl?: string;
  isNsfw?: boolean;
  /** A larger preview image (preview.redd.it) for cards and the player poster. */
  previewUrl?: string;
  /** Reddit-hosted video (v.redd.it): HLS carries sound; the MP4 fallback is video only when the post has sound. */
  videoHlsUrl?: string;
  videoMp4Url?: string;
  videoDurationSeconds?: number;
  videoHasAudio?: boolean;
}

export interface RedditComment {
  id: string;
  fullname: string;
  text: string;
  textTruncated: boolean;
  authorName?: string;
  subreddit?: string;
  sourceUrl: string;
  createdAt?: string;
  score?: number;
  replies: RedditComment[];
  repliesTruncated?: true;
}

export interface RedditSubscription {
  id: string;
  name: string;
  title?: string;
  description?: string;
  sourceUrl: string;
  createdAt?: string;
  subscribers?: number;
  iconUrl?: string;
}

export type RedditSavedItem =
  | { kind: 'post'; post: RedditPost }
  | { kind: 'comment'; comment: RedditComment };

export interface RedditListingPage<T> {
  items: T[];
  pagination: { nextCursor?: string };
  rateLimit: RedditRateLimit;
}

export interface RedditCommentsResult {
  post: RedditPost | null;
  comments: RedditComment[];
  truncated: boolean;
  rateLimit: RedditRateLimit;
}

export interface RedditListingInput {
  limit?: number;
  after?: string;
}

export interface RedditSubredditInput extends RedditListingInput {
  subreddit: string;
  sort?: RedditHomeSort;
  time?: RedditTimeRange;
}

export interface RedditSearchInput extends RedditListingInput {
  query: string;
  subreddit?: string;
  sort?: RedditSearchSort;
  time?: RedditTimeRange;
}

export interface RedditCommentsInput {
  postId: string;
  subreddit?: string;
  limit?: number;
  maxComments?: number;
  maxDepth?: number;
}

export type RedditTransportFailure = 'timeout' | 'network' | 'response_too_large' | 'invalid_json';

class RedditTransportError extends Error {
  constructor(readonly failure: RedditTransportFailure) {
    super(`Reddit read transport failed: ${failure}`);
    this.name = 'RedditTransportError';
  }
}

type RedditResponse = { status: number; payload: unknown; rateLimit: RedditRateLimit; retryAfterMs?: number };
type RedditThing = { kind?: unknown; data?: unknown };
type ListingData = { children?: unknown[]; after?: unknown };

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function boundedString(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const result = value.trim();
  return result && result.length <= maxLength ? result : undefined;
}

function boundedText(value: unknown, maxLength: number): { text: string; truncated: boolean } {
  if (typeof value !== 'string') return { text: '', truncated: false };
  return { text: value.slice(0, maxLength), truncated: value.length > maxLength };
}

function safeCount(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function safeScore(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) ? value : undefined;
}

function isoTimestamp(value: unknown): string | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 8_640_000_000_000) return undefined;
  try { return new Date(value * 1000).toISOString(); }
  catch { return undefined; }
}

function safeSubreddit(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_]{1,50}$/.test(value)) {
    throw new ConnectorError('invalid_input', 'A valid Reddit community name is required.');
  }
  return value;
}

function safePostId(value: unknown): string {
  const raw = typeof value === 'string' ? value.trim() : '';
  const id = raw.startsWith('t3_') ? raw.slice(3) : raw;
  if (!/^[A-Za-z0-9]{1,32}$/.test(id)) throw new ConnectorError('invalid_input', 'A valid Reddit post ID is required.');
  return id;
}

function validateLimit(value: unknown, fallback = 25): number {
  const limit = value === undefined ? fallback : value;
  if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1 || limit > MAX_LISTING_LIMIT) {
    throw new ConnectorError('invalid_input', `Reddit listing limit must be an integer from 1 to ${MAX_LISTING_LIMIT}.`);
  }
  return limit;
}

function validateAfter(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.length > 64 || !/^t[1-6]_[a-z0-9]{1,48}$/i.test(value)) {
    throw new ConnectorError('invalid_input', 'The Reddit pagination cursor is invalid.');
  }
  return value;
}

function validateTime(value: unknown): RedditTimeRange | undefined {
  if (value === undefined) return undefined;
  if (value === 'hour' || value === 'day' || value === 'week' || value === 'month' || value === 'year' || value === 'all') return value;
  throw new ConnectorError('invalid_input', 'The Reddit time range is invalid.');
}

function safeImageUrl(value: unknown): string | undefined {
  const raw = boundedString(value, 2_048)?.replace(/&amp;/g, '&');
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    const host = url.hostname.toLowerCase();
    const allowedHost = ['redditmedia.com', 'redd.it', 'redditstatic.com'].some((domain) => host === domain || host.endsWith(`.${domain}`));
    if (url.protocol !== 'https:' || !allowedHost || url.username || url.password) return undefined;
    return url.href;
  } catch { return undefined; }
}

function safeExternalUrl(value: unknown): string | undefined {
  const raw = boundedString(value, 2_048)?.replace(/&amp;/g, '&');
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || !url.hostname || url.username || url.password) return undefined;
    return url.href;
  } catch { return undefined; }
}

function redditPermalink(value: unknown, fallback: string): string {
  if (typeof value === 'string' && value.startsWith('/') && !value.startsWith('//') && !/[\\\u0000-\u001f]/.test(value)) {
    try {
      const url = new URL(value, 'https://www.reddit.com');
      if (url.origin === 'https://www.reddit.com') return url.href;
    } catch { /* Use the deterministic Reddit URL below. */ }
  }
  return `https://www.reddit.com${fallback}`;
}

function headerNumber(value: string | null, maximum = Number.MAX_SAFE_INTEGER): number | null {
  if (value === null || value.trim() === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.min(parsed, maximum) : null;
}

function rateLimitFromHeaders(headers: Headers): RedditRateLimit {
  return {
    used: headerNumber(headers.get('x-ratelimit-used')),
    remaining: headerNumber(headers.get('x-ratelimit-remaining')),
    resetAfterSeconds: headerNumber(headers.get('x-ratelimit-reset'), 86_400),
  };
}

function retryAfterMs(headers: Headers, now = Date.now()): number | undefined {
  const raw = headers.get('retry-after');
  if (raw) {
    const seconds = Number(raw);
    if (Number.isFinite(seconds) && seconds >= 0) return Math.min(Math.ceil(seconds * 1_000), 3_600_000);
    const date = Date.parse(raw);
    if (Number.isFinite(date)) return Math.min(Math.max(0, date - now), 3_600_000);
  }
  const reset = headerNumber(headers.get('x-ratelimit-reset'), 3_600);
  return reset === null ? undefined : Math.ceil(reset * 1_000);
}

async function readBoundedBody(response: Response): Promise<string> {
  const declaredLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_RESPONSE_BYTES) {
    await response.body?.cancel().catch(() => undefined);
    throw new RedditTransportError('response_too_large');
  }
  if (!response.body) return '';

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_RESPONSE_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new RedditTransportError('response_too_large');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

function parseJson(text: string): unknown {
  if (!text) throw new RedditTransportError('invalid_json');
  try { return JSON.parse(text) as unknown; }
  catch { throw new RedditTransportError('invalid_json'); }
}

function mapPost(value: unknown): RedditPost | null {
  const data = asRecord(value);
  const id = boundedString(data?.id, 32);
  const title = boundedString(data?.title, 500);
  if (!data || !id || !title || !/^[A-Za-z0-9]+$/.test(id)) return null;
  const selfText = boundedText(data.selftext, TEXT_MAX);
  const subreddit = boundedString(data.subreddit, 50);
  const permalink = redditPermalink(data.permalink, `/comments/${encodeURIComponent(id)}/`);
  const thumbnail = safeImageUrl(data.thumbnail);

  return {
    id,
    fullname: `t3_${id}`,
    title,
    text: selfText.text,
    textTruncated: selfText.truncated,
    ...(boundedString(data.author, 64) ? { authorName: boundedString(data.author, 64) } : {}),
    ...(subreddit ? { subreddit } : {}),
    sourceUrl: permalink,
    ...(safeExternalUrl(data.url) ? { externalUrl: safeExternalUrl(data.url) } : {}),
    ...(isoTimestamp(data.created_utc) ? { createdAt: isoTimestamp(data.created_utc) } : {}),
    ...(safeScore(data.score) !== undefined ? { score: safeScore(data.score) } : {}),
    ...(safeCount(data.num_comments) !== undefined ? { commentCount: safeCount(data.num_comments) } : {}),
    ...(thumbnail ? { thumbnailUrl: thumbnail } : {}),
    ...(typeof data.over_18 === 'boolean' ? { isNsfw: data.over_18 } : {}),
    ...redditMedia(data),
  };
}

const firstOf = (value: unknown) => Array.isArray(value) ? value[0] : undefined;

/** Reddit's own video and preview for a post (or the post it crossposts), only from Reddit's media hosts. */
function redditMedia(data: Record<string, unknown>) {
  const sources = [data, asRecord(firstOf(data.crosspost_parent_list))].filter(Boolean) as Record<string, unknown>[];
  const out: { previewUrl?: string; videoHlsUrl?: string; videoMp4Url?: string; videoDurationSeconds?: number; videoHasAudio?: boolean } = {};
  for (const source of sources) {
    const video = asRecord(asRecord(source.secure_media)?.reddit_video) || asRecord(asRecord(source.media)?.reddit_video);
    const preview = safeImageUrl(asRecord(asRecord(firstOf(asRecord(source.preview)?.images))?.source)?.url);
    if (preview && !out.previewUrl) out.previewUrl = preview;
    if (!video || out.videoHlsUrl || out.videoMp4Url) continue;
    const hls = redditVideoUrl(video.hls_url), mp4 = redditVideoUrl(video.fallback_url), duration = Number(video.duration);
    if (hls) out.videoHlsUrl = hls;
    if (mp4) out.videoMp4Url = mp4;
    if (Number.isSafeInteger(duration) && duration > 0 && duration < 86_400) out.videoDurationSeconds = duration;
    if (typeof video.has_audio === 'boolean') out.videoHasAudio = video.has_audio;
  }
  return out;
}

function redditVideoUrl(value: unknown): string | undefined {
  const raw = boundedString(value, 2_048)?.replace(/&amp;/g, '&');
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && url.hostname === 'v.redd.it' && !url.username && !url.password ? url.href : undefined;
  } catch { return undefined; }
}

interface CommentTreeState { remaining: number; truncated: boolean; maxDepth: number }

function mapComment(value: unknown, state: CommentTreeState, depth: number, includeReplies: boolean): RedditComment | null {
  const thing = asRecord(value) as RedditThing | undefined;
  const data = asRecord(thing?.data);
  const id = boundedString(data?.id, 32);
  if (!thing || thing.kind !== 't1' || !data || !id || !/^[A-Za-z0-9]+$/.test(id)) return null;
  if (state.remaining <= 0) {
    state.truncated = true;
    return null;
  }
  state.remaining -= 1;

  const body = boundedText(data.body, COMMENT_TEXT_MAX);
  const subreddit = boundedString(data.subreddit, 50);
  const fallback = `/comments/${encodeURIComponent(boundedString(data.link_id, 48)?.replace(/^t3_/, '') || 'unknown')}/_/${encodeURIComponent(id)}`;
  const repliesListing = asRecord(data.replies);
  const repliesData = asRecord(repliesListing?.data);
  const children = Array.isArray(repliesData?.children) ? repliesData.children : [];
  const replies: RedditComment[] = [];
  let repliesTruncated = false;

  if (includeReplies && children.length) {
    if (depth >= state.maxDepth || state.remaining <= 0) {
      state.truncated = true;
      repliesTruncated = true;
    } else {
      for (const child of children) {
        const childThing = asRecord(child);
        if (childThing?.kind === 'more') {
          state.truncated = true;
          repliesTruncated = true;
          continue;
        }
        if (state.remaining <= 0) {
          state.truncated = true;
          repliesTruncated = true;
          break;
        }
        const reply = mapComment(child, state, depth + 1, true);
        if (reply) {
          replies.push(reply);
          if (reply.repliesTruncated) repliesTruncated = true;
        }
      }
    }
  }

  return {
    id,
    fullname: `t1_${id}`,
    text: body.text,
    textTruncated: body.truncated,
    ...(boundedString(data.author, 64) ? { authorName: boundedString(data.author, 64) } : {}),
    ...(subreddit ? { subreddit } : {}),
    sourceUrl: redditPermalink(data.permalink, fallback),
    ...(isoTimestamp(data.created_utc) ? { createdAt: isoTimestamp(data.created_utc) } : {}),
    ...(safeScore(data.score) !== undefined ? { score: safeScore(data.score) } : {}),
    replies,
    ...(repliesTruncated ? { repliesTruncated: true as const } : {}),
  };
}

function listingData(value: unknown): ListingData | undefined {
  const data = asRecord(asRecord(value)?.data);
  return data && Array.isArray(data.children) ? data as ListingData : undefined;
}

function mapListing<T>(payload: unknown, limit: number, rateLimit: RedditRateLimit, map: (child: unknown) => T | null): RedditListingPage<T> {
  const data = listingData(payload);
  if (!data || !Array.isArray(data.children)) throw new ConnectorError('invalid_output', 'Reddit returned an invalid listing response.');
  const items: T[] = [];
  for (const child of data.children.slice(0, limit)) {
    const thing = asRecord(child);
    if (!thing || thing.kind === 'more') continue;
    const item = map(child);
    if (item) items.push(item);
  }
  const nextCursor = validateResponseCursor(data.after);
  return { items, pagination: nextCursor ? { nextCursor } : {}, rateLimit };
}

function validateResponseCursor(value: unknown): string | undefined {
  return typeof value === 'string' && value.length <= 64 && /^t[1-6]_[a-z0-9]{1,48}$/i.test(value) ? value : undefined;
}

function mapSubscription(value: unknown): RedditSubscription | null {
  const data = asRecord(value);
  const name = boundedString(data?.display_name, 50);
  const id = boundedString(data?.id, 48);
  if (!data || !name || !id || !/^[A-Za-z0-9_]{1,50}$/.test(name)) return null;
  return {
    id,
    name,
    ...(boundedString(data.title, 200) ? { title: boundedString(data.title, 200) } : {}),
    ...(boundedText(data.public_description, 1_000).text ? { description: boundedText(data.public_description, 1_000).text } : {}),
    sourceUrl: `https://www.reddit.com/r/${encodeURIComponent(name)}/`,
    ...(isoTimestamp(data.created_utc) ? { createdAt: isoTimestamp(data.created_utc) } : {}),
    ...(safeCount(data.subscribers) !== undefined ? { subscribers: safeCount(data.subscribers) } : {}),
    ...(safeImageUrl(data.icon_img || data.community_icon) ? { iconUrl: safeImageUrl(data.icon_img || data.community_icon) } : {}),
  };
}

function mapSavedItem(value: unknown): RedditSavedItem | null {
  const thing = asRecord(value);
  if (!thing) return null;
  if (thing.kind === 't3') {
    const post = mapPost(thing.data);
    return post ? { kind: 'post', post } : null;
  }
  if (thing.kind === 't1') {
    const state: CommentTreeState = { remaining: 1, truncated: false, maxDepth: 0 };
    const comment = mapComment(thing, state, 0, false);
    return comment ? { kind: 'comment', comment } : null;
  }
  return null;
}

function scopeError(scopes: readonly string[], required: string[]) {
  const available = new Set(scopes);
  const missingScopes = required.filter((scope) => !available.has(scope));
  if (missingScopes.length) throw new ConnectorError('scope_missing', 'The Reddit connection is missing scopes required by this read.', { missingScopes });
}

function assertConnection(context: OperationContext) {
  try { context.assertCurrentConnection(); }
  catch { throw new ConnectorError('connection_changed', 'The Reddit account connection changed during this read.'); }
}

function providerHttpError(status: number, retryAfter: number | undefined): ConnectorError {
  if (status === 429) return new ConnectorError('rate_limited', 'Reddit rate-limited this read; retry after the indicated delay.', retryAfter === undefined ? {} : { retryAfterMs: retryAfter });
  if (status === 401 || status === 403) return new ConnectorError('not_authorized', 'Reddit did not authorize this read for the connected account.');
  if (status === 404) return new ConnectorError('not_found', 'The Reddit item or listing was not found or is not accessible.');
  return new ConnectorError('provider_error', `Reddit could not complete this read (HTTP ${status}).`);
}

function transportConnectorError(error: RedditTransportError): ConnectorError {
  if (error.failure === 'timeout') return new ConnectorError('provider_error', 'Reddit did not respond within the connector time limit.');
  if (error.failure === 'response_too_large') return new ConnectorError('provider_error', 'Reddit returned a response larger than the connector limit; it was rejected.');
  if (error.failure === 'invalid_json') return new ConnectorError('invalid_output', 'Reddit returned malformed JSON; the response was rejected.');
  return new ConnectorError('provider_error', 'Reddit could not be reached for this read.');
}

function searchSort(value: unknown): RedditSearchSort {
  const sort = value === undefined ? 'relevance' : value;
  if (sort === 'relevance' || sort === 'hot' || sort === 'top' || sort === 'new' || sort === 'comments') return sort;
  throw new ConnectorError('invalid_input', 'The Reddit search sort is invalid.');
}

function homeSort(value: unknown, fallback: RedditHomeSort): RedditHomeSort {
  const sort = value === undefined ? fallback : value;
  if (sort === 'best' || sort === 'hot' || sort === 'new' || sort === 'rising' || sort === 'top' || sort === 'controversial') return sort;
  throw new ConnectorError('invalid_input', 'The Reddit listing sort is invalid.');
}

/**
 * Bounded, GET-only Reddit OAuth adapter. It performs no work on construction,
 * reads authorization only through its injected resolver, and is not mounted here.
 */
export class RedditProvider {
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(private readonly deps: RedditProviderDependencies) {
    if (!deps || typeof deps.userAgent !== 'string' || !deps.userAgent.trim() || deps.userAgent.length > 256 || /[\r\n]/.test(deps.userAgent)) {
      throw new Error('A bounded Reddit User-Agent is required.');
    }
    this.fetchImpl = deps.fetchImpl || fetch;
    this.timeoutMs = Number.isSafeInteger(deps.timeoutMs) ? Math.max(1_000, Math.min(MAX_TIMEOUT_MS, deps.timeoutMs!)) : MAX_TIMEOUT_MS;
  }

  async profile(context: OperationContext): Promise<RedditProfile> {
    const response = await this.get('/api/v1/me', new URLSearchParams(), context, ['identity']);
    const data = asRecord(response.payload);
    const id = boundedString(data?.id, 64);
    const username = boundedString(data?.name, 64);
    if (!data || !id || !username) throw new ConnectorError('invalid_output', 'Reddit returned an invalid profile response.');
    return {
      id,
      username,
      sourceUrl: `https://www.reddit.com/user/${encodeURIComponent(username)}/`,
      ...(isoTimestamp(data.created_utc) ? { createdAt: isoTimestamp(data.created_utc) } : {}),
      ...(safeImageUrl(data.icon_img || data.snoovatar_img) ? { avatarUrl: safeImageUrl(data.icon_img || data.snoovatar_img) } : {}),
      ...(safeCount(data.link_karma) !== undefined ? { linkKarma: safeCount(data.link_karma) } : {}),
      ...(safeCount(data.comment_karma) !== undefined ? { commentKarma: safeCount(data.comment_karma) } : {}),
      rateLimit: response.rateLimit,
    };
  }

  async home(context: OperationContext, input: RedditListingInput & { sort?: RedditHomeSort; time?: RedditTimeRange } = {}): Promise<RedditListingPage<RedditPost>> {
    const limit = validateLimit(input.limit);
    const after = validateAfter(input.after);
    const sort = homeSort(input.sort, 'best');
    const time = validateTime(input.time);
    const params = this.listingParams(limit, after);
    if (time) params.set('t', time);
    const response = await this.get(`/${sort}.json`, params, context, ['read']);
    return mapListing(response.payload, limit, response.rateLimit, (child) => {
      const thing = asRecord(child);
      return thing?.kind === 't3' ? mapPost(thing.data) : null;
    });
  }

  async subreddit(context: OperationContext, input: RedditSubredditInput): Promise<RedditListingPage<RedditPost>> {
    const subreddit = safeSubreddit(input.subreddit);
    const limit = validateLimit(input.limit);
    const after = validateAfter(input.after);
    const sort = homeSort(input.sort, 'hot');
    const time = validateTime(input.time);
    const params = this.listingParams(limit, after);
    if (time) params.set('t', time);
    const response = await this.get(`/r/${encodeURIComponent(subreddit)}/${sort}.json`, params, context, ['read']);
    return mapListing(response.payload, limit, response.rateLimit, (child) => {
      const thing = asRecord(child);
      return thing?.kind === 't3' ? mapPost(thing.data) : null;
    });
  }

  async comments(context: OperationContext, input: RedditCommentsInput): Promise<RedditCommentsResult> {
    const postId = safePostId(input.postId);
    const subreddit = input.subreddit === undefined ? undefined : safeSubreddit(input.subreddit);
    const limit = validateLimit(input.limit, MAX_LISTING_LIMIT);
    const maxComments = input.maxComments === undefined ? 100 : input.maxComments;
    const maxDepth = input.maxDepth === undefined ? 3 : input.maxDepth;
    if (typeof maxComments !== 'number' || !Number.isSafeInteger(maxComments) || maxComments < 1 || maxComments > MAX_COMMENT_NODES) {
      throw new ConnectorError('invalid_input', `Reddit comment cap must be from 1 to ${MAX_COMMENT_NODES}.`);
    }
    if (typeof maxDepth !== 'number' || !Number.isSafeInteger(maxDepth) || maxDepth < 1 || maxDepth > MAX_COMMENT_DEPTH) {
      throw new ConnectorError('invalid_input', `Reddit comment depth must be from 1 to ${MAX_COMMENT_DEPTH}.`);
    }
    const params = new URLSearchParams({ limit: String(limit), depth: String(maxDepth), raw_json: '1' });
    const path = subreddit
      ? `/r/${encodeURIComponent(subreddit)}/comments/${encodeURIComponent(postId)}.json`
      : `/comments/${encodeURIComponent(postId)}.json`;
    const response = await this.get(path, params, context, ['read']);
    if (!Array.isArray(response.payload) || response.payload.length < 2) {
      throw new ConnectorError('invalid_output', 'Reddit returned an invalid comment-tree response.');
    }
    const postData = listingData(response.payload[0]);
    const postThing = postData?.children?.map(asRecord).find((thing) => thing?.kind === 't3');
    const post = postThing ? mapPost(postThing.data) : null;
    const commentData = listingData(response.payload[1]);
    if (!commentData) throw new ConnectorError('invalid_output', 'Reddit returned an invalid comment listing.');

    const state: CommentTreeState = { remaining: maxComments, truncated: false, maxDepth };
    const comments: RedditComment[] = [];
    for (const child of commentData.children || []) {
      const thing = asRecord(child);
      if (thing?.kind === 'more') { state.truncated = true; continue; }
      if (state.remaining <= 0) { state.truncated = true; break; }
      const comment = mapComment(child, state, 1, true);
      if (comment) comments.push(comment);
    }
    return { post, comments, truncated: state.truncated, rateLimit: response.rateLimit };
  }

  async search(context: OperationContext, input: RedditSearchInput): Promise<RedditListingPage<RedditPost>> {
    if (typeof input.query !== 'string' || !input.query.trim() || input.query.trim().length > 256) {
      throw new ConnectorError('invalid_input', 'A Reddit search query from 1 to 256 characters is required.');
    }
    const subreddit = input.subreddit === undefined ? undefined : safeSubreddit(input.subreddit);
    const limit = validateLimit(input.limit);
    const after = validateAfter(input.after);
    const sort = searchSort(input.sort);
    const time = validateTime(input.time);
    const params = this.listingParams(limit, after);
    params.set('q', input.query.trim());
    params.set('sort', sort);
    params.set('type', 'link');
    if (subreddit) params.set('restrict_sr', '1');
    if (time) params.set('t', time);
    const path = subreddit ? `/r/${encodeURIComponent(subreddit)}/search.json` : '/search.json';
    const response = await this.get(path, params, context, ['read']);
    return mapListing(response.payload, limit, response.rateLimit, (child) => {
      const thing = asRecord(child);
      return thing?.kind === 't3' ? mapPost(thing.data) : null;
    });
  }

  async subscriptions(context: OperationContext, input: RedditListingInput = {}): Promise<RedditListingPage<RedditSubscription>> {
    const limit = validateLimit(input.limit);
    const after = validateAfter(input.after);
    const response = await this.get('/subreddits/mine/subscriber.json', this.listingParams(limit, after), context, ['mysubreddits']);
    return mapListing(response.payload, limit, response.rateLimit, (child) => {
      const thing = asRecord(child);
      return thing?.kind === 't5' ? mapSubscription(thing.data) : null;
    });
  }

  async saved(context: OperationContext, input: RedditListingInput = {}): Promise<RedditListingPage<RedditSavedItem>> {
    const limit = validateLimit(input.limit);
    const after = validateAfter(input.after);
    const response = await this.get('/user/me/saved.json', this.listingParams(limit, after), context, ['history']);
    return mapListing(response.payload, limit, response.rateLimit, mapSavedItem);
  }

  private listingParams(limit: number, after?: string): URLSearchParams {
    const params = new URLSearchParams({ limit: String(limit), raw_json: '1' });
    if (after) params.set('after', after);
    return params;
  }

  private async get(path: string, params: URLSearchParams, context: OperationContext, requiredScopes: string[]): Promise<RedditResponse> {
    if (!path.startsWith('/') || path.startsWith('//') || path.includes('..') || /[?#]/.test(path)) {
      throw new ConnectorError('invalid_input', 'The Reddit request path is invalid.');
    }
    assertConnection(context);
    let authorization: RedditAuthorizedConnection;
    try { authorization = await this.deps.authorization.resolve(context); }
    catch (error) {
      if (error instanceof ConnectorError) throw error;
      throw new ConnectorError('provider_error', 'Reddit authorization could not be resolved safely. Reconnect or retry the read.');
    }
    assertConnection(context);
    if (!authorization || typeof authorization.accessToken !== 'string' || !authorization.accessToken
      || authorization.accessToken.length > 16_384
      || authorization.accountId !== context.connection.accountId
      || authorization.generation !== context.connection.generation
      || !Array.isArray(authorization.scopes) || authorization.scopes.some((scope) => typeof scope !== 'string')) {
      throw new ConnectorError('connection_changed', 'The Reddit authorization does not match the current account connection.');
    }
    scopeError(authorization.scopes, requiredScopes);
    assertConnection(context);

    const url = new URL(path, REDDIT_API_ORIGIN);
    if (url.origin !== REDDIT_API_ORIGIN) throw new ConnectorError('invalid_input', 'The Reddit request origin is invalid.');
    params.forEach((value, key) => url.searchParams.set(key, value));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    let removeAbortListener: () => void = () => {};
    if (context.signal) {
      const abortFromContext = () => controller.abort();
      if (context.signal.aborted) controller.abort();
      else {
        context.signal.addEventListener('abort', abortFromContext, { once: true });
        removeAbortListener = () => context.signal?.removeEventListener('abort', abortFromContext);
      }
    }

    try {
      const response = await this.fetchImpl(url, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${authorization.accessToken}`,
          'User-Agent': this.deps.userAgent,
        },
        cache: 'no-store',
        redirect: 'error',
        signal: controller.signal,
      });
      assertConnection(context);
      if (!Number.isInteger(response.status) || response.status < 100 || response.status > 599) {
        throw new ConnectorError('invalid_output', 'The Reddit transport returned an invalid HTTP status.');
      }
      const rateLimit = rateLimitFromHeaders(response.headers);
      if (response.status < 200 || response.status >= 300) {
        await response.body?.cancel().catch(() => undefined);
        throw providerHttpError(response.status, response.status === 429 ? retryAfterMs(response.headers) : undefined);
      }

      const text = await readBoundedBody(response);
      assertConnection(context);
      return { status: response.status, payload: parseJson(text), rateLimit };
    } catch (error) {
      if (error instanceof ConnectorError) throw error;
      if (error instanceof RedditTransportError) throw transportConnectorError(error);
      if (controller.signal.aborted && !context.signal?.aborted) throw transportConnectorError(new RedditTransportError('timeout'));
      throw transportConnectorError(new RedditTransportError('network'));
    } finally {
      clearTimeout(timer);
      removeAbortListener();
    }
  }
}
