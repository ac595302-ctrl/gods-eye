export type RedditHomeSort = 'best' | 'hot' | 'new' | 'rising' | 'top' | 'controversial';
export type RedditSearchSort = 'relevance' | 'hot' | 'top' | 'new' | 'comments';
export type RedditTimeRange = 'hour' | 'day' | 'week' | 'month' | 'year' | 'all';

export interface RedditStatus {
  connected: boolean;
  ready: boolean;
  clientConfigured: boolean;
  secretConfigured: boolean;
  userAgentConfigured: boolean;
  needsReauth: boolean;
  readEnabled: boolean;
  username?: string;
  issues: string[];
  startUrl: string;
  redirectUri?: string;
}

export interface RedditReadSettings {
  readEnabled: boolean;
  profileEnabled: boolean;
  subscriptionsEnabled: boolean;
  savedEnabled: boolean;
}

export type RedditReadSettingsInput = Pick<RedditReadSettings, 'readEnabled'>
  & Partial<Pick<RedditReadSettings, 'profileEnabled' | 'subscriptionsEnabled' | 'savedEnabled'>>;

export interface RedditRateLimit {
  used: number | null;
  remaining: number | null;
  resetAfterSeconds: number | null;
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
  previewUrl?: string;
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

export class RedditClientError extends Error {
  constructor(message: string, readonly code: string, readonly status = 0, readonly retryAfterMs?: number) {
    super(message);
    this.name = 'RedditClientError';
  }
}

type Fetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
type RecordValue = Record<string, unknown>;

function isRecord(value: unknown): value is RecordValue {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function invalidResponse(): RedditClientError {
  return new RedditClientError('Reddit returned an invalid response. No data was displayed.', 'invalid_response');
}

function requireRecord(value: unknown): RecordValue {
  if (!isRecord(value)) throw invalidResponse();
  return value;
}

function requireString(value: unknown, maxLength: number): string {
  if (typeof value !== 'string' || value.length > maxLength) throw invalidResponse();
  return value;
}

function optionalString(record: RecordValue, field: string, maxLength: number): string | undefined {
  if (record[field] === undefined) return undefined;
  return requireString(record[field], maxLength);
}

function requireBoolean(value: unknown): boolean {
  if (typeof value !== 'boolean') throw invalidResponse();
  return value;
}

function requireCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw invalidResponse();
  return value;
}

function requireSignedCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) throw invalidResponse();
  return value;
}

function optionalCount(record: RecordValue, field: string): number | undefined {
  return record[field] === undefined ? undefined : requireCount(record[field]);
}

function optionalSignedCount(record: RecordValue, field: string): number | undefined {
  return record[field] === undefined ? undefined : requireSignedCount(record[field]);
}

function onlyKeys(record: RecordValue, allowed: readonly string[]) {
  if (Object.keys(record).some((key) => !allowed.includes(key))) throw invalidResponse();
}

function parseSafeStartUrl(value: unknown): string {
  const raw = requireString(value, 2_048);
  if (!raw.startsWith('/auth/reddit/start')) throw invalidResponse();
  try {
    const url = new URL(raw, 'https://godseye.invalid');
    if (url.origin !== 'https://godseye.invalid' || url.pathname !== '/auth/reddit/start' || url.username || url.password || url.hash) {
      throw invalidResponse();
    }
  } catch (error) {
    if (error instanceof RedditClientError) throw error;
    throw invalidResponse();
  }
  return raw;
}

export function parseRedditStatus(value: unknown): RedditStatus {
  const record = requireRecord(value);
  onlyKeys(record, ['connected', 'ready', 'clientConfigured', 'secretConfigured', 'userAgentConfigured', 'needsReauth', 'readEnabled', 'username', 'issues', 'startUrl', 'redirectUri']);
  if (!Array.isArray(record.issues) || record.issues.length > 8 || record.issues.some((issue) => typeof issue !== 'string' || issue.length > 240)) {
    throw invalidResponse();
  }
  const username = optionalString(record, 'username', 64);
  const redirectUri = optionalString(record, 'redirectUri', 2_048);
  return {
    connected: requireBoolean(record.connected),
    ready: requireBoolean(record.ready),
    clientConfigured: requireBoolean(record.clientConfigured),
    secretConfigured: requireBoolean(record.secretConfigured),
    userAgentConfigured: requireBoolean(record.userAgentConfigured),
    needsReauth: requireBoolean(record.needsReauth),
    readEnabled: requireBoolean(record.readEnabled),
    ...(username ? { username } : {}),
    issues: record.issues as string[],
    startUrl: parseSafeStartUrl(record.startUrl),
    ...(redirectUri ? { redirectUri } : {}),
  };
}

function parseReadSettings(value: unknown): RedditReadSettings {
  const record = requireRecord(value);
  onlyKeys(record, ['readEnabled', 'profileEnabled', 'subscriptionsEnabled', 'savedEnabled']);
  return {
    readEnabled: requireBoolean(record.readEnabled),
    profileEnabled: requireBoolean(record.profileEnabled),
    subscriptionsEnabled: requireBoolean(record.subscriptionsEnabled),
    savedEnabled: requireBoolean(record.savedEnabled),
  };
}

function parseRateLimit(value: unknown): RedditRateLimit {
  const record = requireRecord(value);
  onlyKeys(record, ['used', 'remaining', 'resetAfterSeconds']);
  const parseNullable = (field: string, max: number) => {
    const item = record[field];
    if (item === null) return null;
    if (typeof item !== 'number' || !Number.isFinite(item) || item < 0 || item > max) throw invalidResponse();
    return item;
  };
  return {
    used: parseNullable('used', Number.MAX_SAFE_INTEGER),
    remaining: parseNullable('remaining', Number.MAX_SAFE_INTEGER),
    resetAfterSeconds: parseNullable('resetAfterSeconds', 86_400),
  };
}

function parseDate(record: RecordValue, field: string): string | undefined {
  const value = optionalString(record, field, 40);
  if (value !== undefined && !Number.isFinite(Date.parse(value))) throw invalidResponse();
  return value;
}

function parsePost(value: unknown): RedditPost {
  const record = requireRecord(value);
  onlyKeys(record, ['id', 'fullname', 'title', 'text', 'textTruncated', 'authorName', 'subreddit', 'sourceUrl', 'externalUrl', 'createdAt', 'score', 'commentCount', 'thumbnailUrl', 'isNsfw', 'previewUrl', 'videoHlsUrl', 'videoMp4Url', 'videoDurationSeconds', 'videoHasAudio']);
  const createdAt = parseDate(record, 'createdAt');
  const authorName = optionalString(record, 'authorName', 64);
  const subreddit = optionalString(record, 'subreddit', 50);
  const externalUrl = optionalString(record, 'externalUrl', 2_048);
  const thumbnailUrl = optionalString(record, 'thumbnailUrl', 2_048);
  const id = requireString(record.id, 32);
  const fullname = requireString(record.fullname, 40);
  if (!/^[A-Za-z0-9]{1,32}$/.test(id) || fullname !== `t3_${id}` || (subreddit && !/^[A-Za-z0-9_]{1,50}$/.test(subreddit))) throw invalidResponse();
  return {
    id,
    fullname,
    title: requireString(record.title, 500),
    text: requireString(record.text, 20_000),
    textTruncated: requireBoolean(record.textTruncated),
    ...(authorName ? { authorName } : {}),
    ...(subreddit ? { subreddit } : {}),
    sourceUrl: requireString(record.sourceUrl, 2_048),
    ...(externalUrl ? { externalUrl } : {}),
    ...(createdAt ? { createdAt } : {}),
    ...(optionalSignedCount(record, 'score') === undefined ? {} : { score: optionalSignedCount(record, 'score') }),
    ...(optionalCount(record, 'commentCount') === undefined ? {} : { commentCount: optionalCount(record, 'commentCount') }),
    ...(thumbnailUrl ? { thumbnailUrl } : {}),
    ...(record.isNsfw === undefined ? {} : { isNsfw: requireBoolean(record.isNsfw) }),
    ...redditMediaHost(record, 'previewUrl', /(^|\.)redd\.it$|(^|\.)redditmedia\.com$/),
    ...redditMediaHost(record, 'videoHlsUrl', /^v\.redd\.it$/), ...redditMediaHost(record, 'videoMp4Url', /^v\.redd\.it$/),
    ...(optionalCount(record, 'videoDurationSeconds') === undefined ? {} : { videoDurationSeconds: optionalCount(record, 'videoDurationSeconds') }),
    ...(record.videoHasAudio === undefined ? {} : { videoHasAudio: requireBoolean(record.videoHasAudio) }),
  };
}

/** A media address only from Reddit's own hosts, over https; anything else is dropped, never shown. */
function redditMediaHost(record: Record<string, unknown>, key: 'previewUrl' | 'videoHlsUrl' | 'videoMp4Url', host: RegExp) {
  const value = optionalString(record, key, 2_048);
  if (!value) return {};
  try { const url = new URL(value); return url.protocol === 'https:' && host.test(url.hostname) ? { [key]: url.href } : {}; } catch { return {}; }
}

type CommentParseState = { count: number };
function parseComment(value: unknown, state: CommentParseState, depth: number): RedditComment {
  const record = requireRecord(value);
  onlyKeys(record, ['id', 'fullname', 'text', 'textTruncated', 'authorName', 'subreddit', 'sourceUrl', 'createdAt', 'score', 'replies', 'repliesTruncated']);
  if (depth > 6 || state.count >= 200 || !Array.isArray(record.replies) || record.replies.length > 200) throw invalidResponse();
  state.count += 1;
  const authorName = optionalString(record, 'authorName', 64);
  const subreddit = optionalString(record, 'subreddit', 50);
  const createdAt = parseDate(record, 'createdAt');
  const id = requireString(record.id, 32);
  const fullname = requireString(record.fullname, 40);
  if (!/^[A-Za-z0-9]{1,32}$/.test(id) || fullname !== `t1_${id}` || (subreddit && !/^[A-Za-z0-9_]{1,50}$/.test(subreddit))) throw invalidResponse();
  const repliesTruncated = record.repliesTruncated === undefined ? false : requireBoolean(record.repliesTruncated);
  if (repliesTruncated && record.repliesTruncated !== true) throw invalidResponse();
  return {
    id,
    fullname,
    text: requireString(record.text, 8_000),
    textTruncated: requireBoolean(record.textTruncated),
    ...(authorName ? { authorName } : {}),
    ...(subreddit ? { subreddit } : {}),
    sourceUrl: requireString(record.sourceUrl, 2_048),
    ...(createdAt ? { createdAt } : {}),
    ...(optionalSignedCount(record, 'score') === undefined ? {} : { score: optionalSignedCount(record, 'score') }),
    replies: record.replies.map((reply) => parseComment(reply, state, depth + 1)),
    ...(repliesTruncated ? { repliesTruncated: true } : {}),
  };
}

function parseSubscription(value: unknown): RedditSubscription {
  const record = requireRecord(value);
  onlyKeys(record, ['id', 'name', 'title', 'description', 'sourceUrl', 'createdAt', 'subscribers', 'iconUrl']);
  const title = optionalString(record, 'title', 200);
  const description = optionalString(record, 'description', 1_000);
  const createdAt = parseDate(record, 'createdAt');
  const iconUrl = optionalString(record, 'iconUrl', 2_048);
  const name = requireString(record.name, 50);
  if (!/^[A-Za-z0-9_]{1,50}$/.test(name)) throw invalidResponse();
  return {
    id: requireString(record.id, 48),
    name,
    ...(title ? { title } : {}),
    ...(description ? { description } : {}),
    sourceUrl: requireString(record.sourceUrl, 2_048),
    ...(createdAt ? { createdAt } : {}),
    ...(optionalCount(record, 'subscribers') === undefined ? {} : { subscribers: optionalCount(record, 'subscribers') }),
    ...(iconUrl ? { iconUrl } : {}),
  };
}

function parseSavedItem(value: unknown): RedditSavedItem {
  const record = requireRecord(value);
  if (record.kind === 'post') {
    onlyKeys(record, ['kind', 'post']);
    return { kind: 'post', post: parsePost(record.post) };
  }
  if (record.kind === 'comment') {
    onlyKeys(record, ['kind', 'comment']);
    return { kind: 'comment', comment: parseComment(record.comment, { count: 0 }, 1) };
  }
  throw invalidResponse();
}

function parseCursor(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  const cursor = requireString(value, 64);
  if (!/^t[1-6]_[a-z0-9]{1,48}$/i.test(cursor)) throw invalidResponse();
  return cursor;
}

function parseListingPage<T>(value: unknown, itemParser: (item: unknown) => T): RedditListingPage<T> {
  const record = requireRecord(value);
  onlyKeys(record, ['items', 'pagination', 'rateLimit']);
  if (!Array.isArray(record.items) || record.items.length > 100) throw invalidResponse();
  const pagination = requireRecord(record.pagination);
  onlyKeys(pagination, ['nextCursor']);
  const nextCursor = parseCursor(pagination.nextCursor);
  return {
    items: record.items.map(itemParser),
    pagination: nextCursor ? { nextCursor } : {},
    rateLimit: parseRateLimit(record.rateLimit),
  };
}

function parseCommentsResult(value: unknown): RedditCommentsResult {
  const record = requireRecord(value);
  onlyKeys(record, ['post', 'comments', 'truncated', 'rateLimit']);
  if (!Array.isArray(record.comments) || record.comments.length > 200) throw invalidResponse();
  const state = { count: 0 };
  return {
    post: record.post === null ? null : parsePost(record.post),
    comments: record.comments.map((comment) => parseComment(comment, state, 1)),
    truncated: requireBoolean(record.truncated),
    rateLimit: parseRateLimit(record.rateLimit),
  };
}

function safeErrorMessage(code: unknown, status: number): string {
  if (status === 404) return 'Reddit has no such page or post any more.';
  if (status === 401 || code === 'not_authorized') return 'Reddit refused the sign-in. Connect the account again on the Connections page.';
  if (code === 'capability_disabled') return 'Reading Reddit is turned off. Turn it on in the settings of this page, then try again.';
  if (code === 'not_connected') return 'Reddit is not connected any more. Connect it again on the Connections page.';
  if (code === 'scope_missing') return 'The Reddit account did not allow this. Connect it again on the Connections page and allow reading.';
  if (status === 429 || code === 'rate_limited') return 'Reddit asks this app to wait. Try again in a few minutes.';
  if (code === 'operation_unavailable') return 'This version of the app cannot read this part of Reddit.';
  if (code === 'invalid_input') return 'Reddit does not accept this request. Change the words or the community and try again.';
  return 'Reddit did not answer. Try again.';
}

async function requestJson(fetcher: Fetcher, path: string, init: RequestInit = {}): Promise<unknown> {
  let response: Response;
  try {
    response = await fetcher(path, {
      ...init,
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...(init.headers || {}) },
    });
  } catch {
    if (init.signal?.aborted) throw new RedditClientError('The Reddit request was cancelled.', 'request_cancelled');
    throw new RedditClientError('The Reddit service could not be reached.', 'request_failed');
  }
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const record = isRecord(payload) ? payload : {};
    const code = typeof record.code === 'string' ? record.code : '';
    const retryAfterMs = typeof record.retryAfterMs === 'number' && Number.isFinite(record.retryAfterMs)
      ? Math.max(0, Math.min(record.retryAfterMs, 60 * 60_000)) : undefined;
    throw new RedditClientError(safeErrorMessage(code, response.status), code || 'request_failed', response.status, retryAfterMs);
  }
  return payload;
}

function parseInvocation<T>(value: unknown, operationId: string, parseResult: (result: unknown) => T): T {
  const record = requireRecord(value);
  if (record.status !== 'completed' || record.operationId !== operationId || !Object.hasOwn(record, 'result')) throw invalidResponse();
  return parseResult(record.result);
}

function boundedListingInput(input: RedditListingInput) {
  const limit = input.limit ?? 25;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new RedditClientError('Choose between 1 and 100 Reddit items per page.', 'invalid_input');
  if (input.after !== undefined && (input.after.length > 64 || !/^t[1-6]_[a-z0-9]{1,48}$/i.test(input.after))) {
    throw new RedditClientError('The Reddit pagination cursor is invalid.', 'invalid_input');
  }
  return { limit, ...(input.after ? { after: input.after } : {}) };
}

function validSubreddit(subreddit: string): string {
  const value = subreddit.trim();
  if (!/^[A-Za-z0-9_]{1,50}$/.test(value)) throw new RedditClientError('Enter a valid subreddit name.', 'invalid_input');
  return value;
}

export interface RedditClient {
  status(signal?: AbortSignal): Promise<RedditStatus>;
  readSettings(signal?: AbortSignal): Promise<RedditReadSettings>;
  setReadSettings(input: RedditReadSettingsInput, signal?: AbortSignal): Promise<RedditReadSettings>;
  home(input?: RedditListingInput & { sort?: RedditHomeSort; time?: RedditTimeRange }, signal?: AbortSignal): Promise<RedditListingPage<RedditPost>>;
  subreddit(input: RedditSubredditInput, signal?: AbortSignal): Promise<RedditListingPage<RedditPost>>;
  search(input: RedditSearchInput, signal?: AbortSignal): Promise<RedditListingPage<RedditPost>>;
  comments(input: RedditCommentsInput, signal?: AbortSignal): Promise<RedditCommentsResult>;
  subscriptions(input?: RedditListingInput, signal?: AbortSignal): Promise<RedditListingPage<RedditSubscription>>;
  saved(input?: RedditListingInput, signal?: AbortSignal): Promise<RedditListingPage<RedditSavedItem>>;
}

export function createRedditClient(fetcher: Fetcher = globalThis.fetch.bind(globalThis)): RedditClient {
  const invoke = async <T>(operationId: string, input: unknown, parser: (result: unknown) => T, signal?: AbortSignal) => {
    const value = await requestJson(fetcher, '/api/connectors/invoke', {
      method: 'POST',
      body: JSON.stringify({ operationId, input }),
      ...(signal ? { signal } : {}),
    });
    return parseInvocation(value, operationId, parser);
  };
  return {
    async status(signal) {
      return parseRedditStatus(await requestJson(fetcher, '/api/integrations/reddit/status', signal ? { signal } : {}));
    },
    async readSettings(signal) {
      return parseReadSettings(await requestJson(fetcher, '/api/connectors/settings/reddit/read', signal ? { signal } : {}));
    },
    async setReadSettings(input, signal) {
      if (Object.keys(input).some((key) => !['readEnabled', 'profileEnabled', 'subscriptionsEnabled', 'savedEnabled'].includes(key))) {
        throw new RedditClientError('The Reddit read setting is invalid.', 'invalid_input');
      }
      return parseReadSettings(await requestJson(fetcher, '/api/connectors/settings/reddit/read', {
        method: 'PATCH', body: JSON.stringify(input), ...(signal ? { signal } : {}),
      }));
    },
    async home(input = {}, signal) {
      const paging = boundedListingInput(input);
      const sort = input.sort ?? 'best';
      if (!['best', 'hot', 'new', 'rising', 'top', 'controversial'].includes(sort)) throw new RedditClientError('The Reddit sort is invalid.', 'invalid_input');
      const time = input.time;
      if (time !== undefined && !['hour', 'day', 'week', 'month', 'year', 'all'].includes(time)) throw new RedditClientError('The Reddit time range is invalid.', 'invalid_input');
      return invoke('reddit.home', { ...paging, sort, ...(time ? { time } : {}) }, (value) => parseListingPage(value, parsePost), signal);
    },
    async subreddit(input, signal) {
      const paging = boundedListingInput(input);
      const subreddit = validSubreddit(input.subreddit);
      const sort = input.sort ?? 'hot';
      if (!['best', 'hot', 'new', 'rising', 'top', 'controversial'].includes(sort)) throw new RedditClientError('The Reddit sort is invalid.', 'invalid_input');
      const time = input.time;
      if (time !== undefined && !['hour', 'day', 'week', 'month', 'year', 'all'].includes(time)) throw new RedditClientError('The Reddit time range is invalid.', 'invalid_input');
      return invoke('reddit.subreddit', { ...paging, subreddit, sort, ...(time ? { time } : {}) }, (value) => parseListingPage(value, parsePost), signal);
    },
    async search(input, signal) {
      const paging = boundedListingInput(input);
      const query = input.query.trim();
      if (!query || query.length > 256) throw new RedditClientError('Enter a Reddit search from 1 to 256 characters.', 'invalid_input');
      const sort = input.sort ?? 'relevance';
      if (!['relevance', 'hot', 'top', 'new', 'comments'].includes(sort)) throw new RedditClientError('The Reddit search sort is invalid.', 'invalid_input');
      const time = input.time;
      if (time !== undefined && !['hour', 'day', 'week', 'month', 'year', 'all'].includes(time)) throw new RedditClientError('The Reddit time range is invalid.', 'invalid_input');
      const subreddit = input.subreddit === undefined ? undefined : validSubreddit(input.subreddit);
      return invoke('reddit.search', { ...paging, query, sort, ...(time ? { time } : {}), ...(subreddit ? { subreddit } : {}) }, (value) => parseListingPage(value, parsePost), signal);
    },
    async comments(input, signal) {
      const postId = input.postId.replace(/^t3_/, '');
      if (!/^[A-Za-z0-9]{1,32}$/.test(postId)) throw new RedditClientError('The Reddit post ID is invalid.', 'invalid_input');
      const limit = input.limit ?? 100;
      const maxComments = input.maxComments ?? 200;
      const maxDepth = input.maxDepth ?? 6;
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 || !Number.isSafeInteger(maxComments) || maxComments < 1 || maxComments > 200 || !Number.isSafeInteger(maxDepth) || maxDepth < 1 || maxDepth > 6) {
        throw new RedditClientError('The Reddit comment tree limits are invalid.', 'invalid_input');
      }
      const subreddit = input.subreddit === undefined ? undefined : validSubreddit(input.subreddit);
      return invoke('reddit.comments', { postId, limit, maxComments, maxDepth, ...(subreddit ? { subreddit } : {}) }, parseCommentsResult, signal);
    },
    async subscriptions(input = {}, signal) {
      return invoke('reddit.subscriptions', boundedListingInput(input), (value) => parseListingPage(value, parseSubscription), signal);
    },
    async saved(input = {}, signal) {
      return invoke('reddit.saved', boundedListingInput(input), (value) => parseListingPage(value, parseSavedItem), signal);
    },
  };
}

export const redditClient = createRedditClient();
