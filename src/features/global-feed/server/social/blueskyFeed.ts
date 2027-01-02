import type { MediaSourceArea } from '../../../../shared/mediaSourceArea';
import { publisherArea } from '../../../world-map/server/sourceArea';
import type { Express, RequestHandler } from 'express';
import { lookupNewsSourceProfile } from '../../runtime/sources-review/newsSourceCatalog';
import { yieldToForeground } from '../../../../server/foregroundPriority';
import { BlueskyAccountError, type BlueskyAccount } from './blueskyAccount';
import { accountPosts } from './blueskyAccountPosts';
import { registerBlueskyPersonalRoutes } from './blueskyPersonal';
import type { OneAnswerService } from '../../../ask-ai/server/research/oneAnswer';
import { answeredInTurn, arrange, discussedStories, searchLoaded, SOCIAL_VIEWS, topicsOf, type SocialStory, type SocialView } from './blueskyViews';
import { joinNetworks, networksOf, type Network } from './socialNetworks';
import type { XReading } from './xReading';
import { registerXRoutes } from './xRoutes';
import type { WorldMemoryObject } from '../../../../types/worldMemory';
import { createHttpRequestLifetime } from '../../../../server/httpRequestLifetime';
import { situationSocialWatchSchema, situationSocialCandidates, situationSocialQueries, situationPostFromMemory } from './situationSocial';

/** Bluesky as a free live-social source (owner, 24 Nov 2026), kept impartial: Bluesky's own trending and search reflect its
 * users, who lean left, so this shelf follows publishers' accounts instead, from each side of the app's own source
 * ratings (left, centre, right), and interleaves their posts one side at a time. Each post carries its publisher's rating
 * from the app's catalogue. Read from Bluesky's public API with no account; post search needs an account and is not used.
 *
 * Owner refinement (24 Nov 2026): look like a social feed (avatars, images, video, link cards, quoted posts), open a post
 * with its replies, reposts, likes and quotes, load at once, page through, and keep every post in Unified Memory. */
export type Lean = 'left' | 'center' | 'right';
const ACCOUNTS: ReadonlyArray<readonly [handle: string, name: string]> = [
  // Wider coverage (owner, 24 Nov 2026: "very limited coverage"). Each account is verified on Bluesky. More left
  // publishers post on Bluesky, so the left side has more accounts; the balanced shelf still shows the same number of
  // posts from each side.
  ['nytimes.com', 'The New York Times'], ['washingtonpost.com', 'The Washington Post'], ['npr.org', 'NPR'],
  ['nbcnews.com', 'NBC News'], ['theguardian.com', 'The Guardian'], ['propublica.org', 'ProPublica'],
  ['latimes.com', 'Los Angeles Times'], ['cbsnews.com', 'CBS News'], ['motherjones.com', 'Mother Jones'],
  ['vox.com', 'Vox'], ['aljazeera.com', 'Al Jazeera'], ['semafor.com', 'Semafor'],
  ['reuters.com', 'Reuters'], ['apnews.com', 'Associated Press'], ['bloomberg.com', 'Bloomberg'],
  ['cnbc.com', 'CNBC'], ['marketwatch.com', 'MarketWatch'], ['wsj.com', 'The Wall Street Journal'],
  ['reason.com', 'Reason'], ['thefp.com', 'The Free Press'], ['nypost.com', 'New York Post'],
  ['nationalreview.bsky.social', 'National Review'],
];
const SIDE: Record<string, Lean> = { 'far-left': 'left', left: 'left', 'lean-left': 'left', center: 'center', 'lean-right': 'right', right: 'right', 'far-right': 'right' };
/** A publisher's side is always its rating in the app's catalogue, so the bar, the columns and the label under a post
 * cannot disagree (20 Dec 2026: a list written in November still had The Wall Street Journal on the right after its rating
 * became Center). A publisher the catalogue does not rate is left out rather than given a guessed side. */
export const BLUESKY_ACCOUNTS: ReadonlyArray<{ handle: string; name: string; lean: Lean }> = ACCOUNTS.flatMap(([handle, name]) => { const lean = SIDE[lookupNewsSourceProfile([handle, name])?.bias || '']; return lean ? [{ handle, name, lean }] : []; });

/** Text in pieces: plain, a link (full address from Bluesky's own link markup), a mention or a hashtag. */
export type TextPiece = { text: string; link?: string; mention?: string; tag?: string };
export type BlueskyAuthor = { did: string; handle: string; displayName: string; avatar?: string };
export type BlueskyImage = { thumb: string; fullsize: string; alt: string; aspect?: number };
export type BlueskyQuote = { uri: string; url: string; author: BlueskyAuthor; text: string; createdAt?: string; image?: string };
export type BlueskyPost = { readVia?: 'x-api'; sourceArea?: MediaSourceArea; id: string; url: string; handle: string; publisher: string; lean: Lean; bias: string; text: string; createdAt: string;
  likes: number; reposts: number; replies: number; quotes?: number; link?: { url: string; title: string; description?: string; thumb?: string }; image?: string;
  cid?: string; author?: BlueskyAuthor; pieces?: TextPiece[]; images?: BlueskyImage[]; video?: { thumbnail?: string; playlist: string; aspect?: number; alt?: string };
  quote?: BlueskyQuote; objectId?: string;
  /** In the operator's own timeline: who passed the post on, whom it answers, and the operator's own like. */
  repostedBy?: string; replyingTo?: { displayName: string; text: string }; liked?: string; reposted?: string; thread?: { root: { uri: string; cid: string } };
  /** The shared article's record in Unified Memory, when this app has the article. */
  articleId?: string;
  /** An X post (xFeed.ts); a post without this is a Bluesky post. Then also: how often it was seen, whether X marks its
   * pictures as sensitive (they are left out), and the post it answers. */
  platform?: 'x'; views?: number; sensitive?: boolean; answers?: string; answersName?: string;
  /** The followed X account whose page brought a post that somebody else wrote. */
  via?: string };
export type BlueskyFeed = { posts: BlueskyPost[]; pool?: BlueskyPost[]; accounts: Array<{ handle: string; publisher: string; lean: Lean; bias: string; count: number; avatar?: string; error?: string }>;
  balance: Record<Lean, number>; note: string; retrievedAt: string };

const count = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0);
const https = (value: unknown) => (typeof value === 'string' && /^https:\/\//.test(value) ? value : undefined);
const aspectOf = (value: any) => (value && Number(value.width) > 0 && Number(value.height) > 0 ? Number(value.width) / Number(value.height) : undefined);
const postUrl = (handle: string, uri: string) => `https://bsky.app/profile/${handle}/post/${String(uri).split('/').pop()}`;
export function authorOf(value: any): BlueskyAuthor {
  return { did: String(value?.did || ''), handle: String(value?.handle || ''), displayName: String(value?.displayName || value?.handle || '').slice(0, 80), ...(https(value?.avatar) ? { avatar: https(value.avatar) } : {}) };
}

/** Bluesky marks links, mentions and hashtags by UTF-8 byte ranges ("facets"); the text alone shows shortened links. */
export function textPieces(text: string, facets: unknown): TextPiece[] {
  const bytes = Buffer.from(text, 'utf8');
  type Mark = { start: number; end: number; link?: string; mention?: string; tag?: string };
  const marks = (Array.isArray(facets) ? facets : []).flatMap((facet: any): Mark[] => {
    const start = Number(facet?.index?.byteStart), end = Number(facet?.index?.byteEnd), feature = Array.isArray(facet?.features) ? facet.features[0] : null;
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > bytes.length || end <= start || !feature) return [];
    const type = String(feature.$type || '');
    if (type.endsWith('#link') && https(feature.uri)) return [{ start, end, link: feature.uri as string }];
    if (type.endsWith('#mention') && typeof feature.did === 'string') return [{ start, end, mention: feature.did as string }];
    if (type.endsWith('#tag') && typeof feature.tag === 'string') return [{ start, end, tag: (feature.tag as string).slice(0, 64) }];
    return [];
  }).sort((a, b) => a.start - b.start);
  const pieces: TextPiece[] = []; let at = 0;
  for (const mark of marks) {
    if (mark.start < at) continue;
    if (mark.start > at) pieces.push({ text: bytes.subarray(at, mark.start).toString('utf8') });
    const { start, end, ...kind } = mark;
    pieces.push({ text: bytes.subarray(start, end).toString('utf8'), ...kind });
    at = end;
  }
  if (at < bytes.length) pieces.push({ text: bytes.subarray(at).toString('utf8') });
  return pieces.filter((piece) => piece.text);
}

/** Images, video, a link card or a quoted post, from the post's embed view (a quote can carry its own media). */
function mediaOf(embed: any): Pick<BlueskyPost, 'images' | 'video' | 'link' | 'quote' | 'image'> {
  if (!embed) return {};
  // Views carry `$type`; a view without one is recognised by its shape.
  const type = String(embed.$type || (embed.media && embed.record ? 'app.bsky.embed.recordWithMedia' : embed.images ? 'app.bsky.embed.images' : embed.playlist ? 'app.bsky.embed.video'
    : embed.external ? 'app.bsky.embed.external' : embed.record ? 'app.bsky.embed.record' : ''));
  if (type.startsWith('app.bsky.embed.recordWithMedia')) return { ...mediaOf(embed.media), ...mediaOf({ ...embed.record, $type: 'app.bsky.embed.record#view' }) };
  if (type.startsWith('app.bsky.embed.images')) {
    const images = (Array.isArray(embed.images) ? embed.images : []).flatMap((image: any): BlueskyImage[] => https(image?.thumb) ? [{ thumb: image.thumb, fullsize: https(image.fullsize) || image.thumb, alt: String(image.alt || '').slice(0, 1000), aspect: aspectOf(image.aspectRatio) }] : []).slice(0, 4);
    return images.length ? { images, image: images[0].thumb } : {};
  }
  if (type.startsWith('app.bsky.embed.video')) return https(embed.playlist) ? { video: { playlist: embed.playlist, thumbnail: https(embed.thumbnail), aspect: aspectOf(embed.aspectRatio), alt: typeof embed.alt === 'string' ? embed.alt.slice(0, 1000) : undefined }, ...(https(embed.thumbnail) ? { image: embed.thumbnail } : {}) } : {};
  if (type.startsWith('app.bsky.embed.external')) {
    const external = embed.external;
    return https(external?.uri) ? { link: { url: external.uri, title: String(external.title || '').slice(0, 200), description: String(external.description || '').slice(0, 400), ...(https(external.thumb) ? { thumb: external.thumb } : {}) }, ...(https(external.thumb) ? { image: external.thumb } : {}) } : {};
  }
  if (type.startsWith('app.bsky.embed.record')) {
    const record = embed.record;
    if (!record?.uri || !record?.author || typeof record?.value?.text !== 'string') return {};
    const author = authorOf(record.author), inner = Array.isArray(record.embeds) ? mediaOf(record.embeds[0]) : {};
    return { quote: { uri: String(record.uri), url: postUrl(author.handle, record.uri), author, text: record.value.text.slice(0, 600), createdAt: record.value.createdAt, ...(inner.image ? { image: inner.image } : {}) } };
  }
  return {};
}

/** Any public post view: the shape every list and thread shares. `account` labels the curated publishers. */
export function postFromView(post: any, account?: { name: string; lean: Lean }, bias = 'not rated'): BlueskyPost | null {
  const record = post?.record;
  if (!post?.uri || typeof record?.text !== 'string' || !Number.isFinite(Date.parse(record?.createdAt))) return null;
  const author = authorOf(post.author);
  const handle = author.handle || 'unknown';
  return { id: String(post.uri), cid: typeof post.cid === 'string' ? post.cid : undefined, url: postUrl(handle, post.uri), handle, publisher: account?.name || author.displayName || handle, lean: account?.lean || 'center', bias,
    ...(account && accountFor(handle)?.name === account.name ? { sourceArea: publisherArea(account.name) } : {}),
    text: record.text.slice(0, 3000), pieces: textPieces(record.text.slice(0, 3000), record.facets), createdAt: new Date(record.createdAt).toISOString(), author,
    likes: count(post.likeCount), reposts: count(post.repostCount), replies: count(post.replyCount), quotes: count(post.quoteCount), ...mediaOf(post.embed) };
}

/** One account's public author feed → its own posts (reposts and replies left out). */
export function parseAuthorFeed(json: any, account: { handle: string; name: string; lean: Lean }, bias: string): BlueskyPost[] {
  if (!Array.isArray(json?.feed)) throw Error('Bluesky returned no feed.');
  return json.feed.flatMap((entry: any): BlueskyPost[] => {
    if (entry?.reason || entry?.post?.record?.reply) return [];
    const post = postFromView(entry?.post, account, bias);
    return post ? [{ ...post, handle: account.handle, url: postUrl(account.handle, post.id) }] : [];
  });
}

/** Equal posts from each side, interleaved left, centre, right in turn; within a side, its accounts take turns, each
 * with its own posts in `order` (newest first unless the view asks otherwise). */
const newestFirst = (a: BlueskyPost, b: BlueskyPost) => b.createdAt.localeCompare(a.createdAt);
export function balance(posts: BlueskyPost[], perSide = 10, order: (a: BlueskyPost, b: BlueskyPost) => number = newestFirst): BlueskyPost[] {
  const sides: Lean[] = ['left', 'center', 'right'];
  // Within a side, accounts take turns too, so one prolific account cannot fill its side (found live 24 Nov 2026).
  const rotate = (rows: BlueskyPost[]) => {
    const byAccount = [...new Set(rows.map((post) => post.handle))].map((handle) => rows.filter((post) => post.handle === handle).sort(order));
    // The account whose first post leads takes the first turn; with the standard order this keeps the read order.
    if (order !== newestFirst) byAccount.sort((a, b) => order(a[0], b[0]));
    const out: BlueskyPost[] = [];
    for (let round = 0; byAccount.some((queue) => queue.length > round); round += 1) for (const queue of byAccount) if (queue[round]) out.push(queue[round]);
    return out;
  };
  const queues = sides.map((side) => rotate(posts.filter((post) => post.lean === side)));
  const take = Math.min(perSide, ...queues.map((queue) => queue.length));
  const out: BlueskyPost[] = [];
  for (let index = 0; index < take; index += 1) for (const queue of queues) out.push(queue[index]);
  return out;
}

type FetchJson = (url: string, signal?: AbortSignal) => Promise<unknown>;
const API = 'https://public.api.bsky.app/xrpc/';
/** Posts per account read at once (the public API's largest page); the balanced shelf shows the same number from each
 * side, up to 200 per side in pages. A side or publisher view shows everything read for it. */
export const POSTS_PER_ACCOUNT = 100, PER_SIDE = 200;
export async function readBlueskyFeed(fetchJson: FetchJson, now = Date.now(), signal?: AbortSignal): Promise<BlueskyFeed> {
  const accounts: BlueskyFeed['accounts'] = [], all: BlueskyPost[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (!signal?.aborted && next < BLUESKY_ACCOUNTS.length) {
      const account = BLUESKY_ACCOUNTS[next++];
      const bias = lookupNewsSourceProfile([account.handle, account.name])?.bias || 'not rated';
      try {
        const posts = parseAuthorFeed(await fetchJson(`${API}app.bsky.feed.getAuthorFeed?actor=${account.handle}&limit=${POSTS_PER_ACCOUNT}&filter=posts_no_replies`, signal), account, bias);
        all.push(...posts); accounts.push({ handle: account.handle, publisher: account.name, lean: account.lean, bias, count: posts.length, ...(posts[0]?.author?.avatar ? { avatar: posts[0].author.avatar } : {}) });
      } catch (error) { accounts.push({ handle: account.handle, publisher: account.name, lean: account.lean, bias, count: 0, error: error instanceof Error ? error.message.slice(0, 160) : 'No answer.' }); }
    }
  }));
  const posts = balance(all, PER_SIDE);
  const shown = (side: Lean) => posts.filter((post) => post.lean === side).length;
  return { posts, pool: [...all].sort((a, b) => b.createdAt.localeCompare(a.createdAt)), accounts: accounts.sort((a, b) => BLUESKY_ACCOUNTS.findIndex((x) => x.handle === a.handle) - BLUESKY_ACCOUNTS.findIndex((x) => x.handle === b.handle)),
    balance: { left: shown('left'), center: shown('center'), right: shown('right') }, retrievedAt: new Date(now).toISOString(),
    note: 'Publisher accounts across the app\'s source ratings (left, centre, right), the same number of posts from each side, shown in turn; Bluesky\'s trending and search are not used because its users lean left.' };
}

export type ThreadNode = { post: BlueskyPost; replies: ThreadNode[] };
export type BlueskyThread = { post: BlueskyPost; parents: BlueskyPost[]; replies: ThreadNode[]; likes: BlueskyAuthor[]; reposts: BlueskyAuthor[]; quotes: BlueskyPost[];
  readAt: string; problems: string[] };
const accountFor = (handle: string) => BLUESKY_ACCOUNTS.find((account) => account.handle === handle);
/** Any post view with its publisher's catalogue rating when it is a followed publisher; anyone else is not rated. */
export const labelPostView = (view: any) => { const account = accountFor(String(view?.author?.handle || '')); return postFromView(view, account, account ? lookupNewsSourceProfile([account.handle, account.name])?.bias || 'not rated' : 'not rated'); };
/** A post with its conversation, read on demand: replies two levels deep (at most 80), who liked and reposted it, and
 * the posts quoting it. Each part that does not answer is named, never hidden. */
export async function readBlueskyThread(uri: string, fetchJson: FetchJson, now = Date.now()): Promise<BlueskyThread> {
  const encoded = encodeURIComponent(uri), problems: string[] = [];
  const part = <T>(name: string, read: Promise<T>, fallback: T) => read.catch(() => { problems.push(name); return fallback; });
  const [thread, likes, reposts, quotes] = await Promise.all([
    fetchJson(`${API}app.bsky.feed.getPostThread?uri=${encoded}&depth=3&parentHeight=2`) as Promise<any>,
    part('likes', fetchJson(`${API}app.bsky.feed.getLikes?uri=${encoded}&limit=40`) as Promise<any>, {}),
    part('reposts', fetchJson(`${API}app.bsky.feed.getRepostedBy?uri=${encoded}&limit=40`) as Promise<any>, {}),
    part('quotes', fetchJson(`${API}app.bsky.feed.getQuotes?uri=${encoded}&limit=20`) as Promise<any>, {}),
  ]);
  const label = labelPostView;
  const root = label(thread?.thread?.post);
  if (!root) throw Error('Bluesky did not return this post.');
  let budget = 80;
  const nodes = (items: any[], depth: number): ThreadNode[] => (Array.isArray(items) ? items : []).flatMap((item): ThreadNode[] => {
    if (budget <= 0 || item?.$type?.endsWith('#blockedPost') || item?.$type?.endsWith('#notFoundPost')) return [];
    const post = label(item?.post); if (!post) return [];
    budget -= 1;
    return [{ post, replies: depth < 2 ? nodes(item.replies, depth + 1) : [] }];
  });
  const parents: BlueskyPost[] = [];
  for (let parent = thread?.thread?.parent; parent && parents.length < 3; parent = parent.parent) { const post = label(parent.post); if (post) parents.unshift(post); }
  return { post: root, parents, replies: nodes(thread?.thread?.replies, 0), likes: (Array.isArray(likes?.likes) ? likes.likes : []).map((like: any) => authorOf(like.actor)).filter((author: BlueskyAuthor) => author.handle),
    reposts: (Array.isArray(reposts?.repostedBy) ? reposts.repostedBy : []).map(authorOf).filter((author: BlueskyAuthor) => author.handle),
    quotes: (Array.isArray(quotes?.posts) ? quotes.posts : []).flatMap((view: any) => { const post = label(view); return post ? [post] : []; }), readAt: new Date(now).toISOString(), problems };
}

const PAGE = 18, FRESH_MS = 5 * 60_000;
type Retain = (posts: BlueskyPost[]) => Map<string, string> | Promise<Map<string, string>>;
/** Which of these article addresses Unified Memory already holds (address → record). */
export type KnownArticles = (urls: string[]) => Promise<Map<string, string>>;
/** The feed answers at once from what was last read and refreshes behind the answer when it is older than five
 * minutes (owner, 24 Nov 2026: "Bluesky takes a long time to load"); the first read happens shortly after start. */
export function registerBlueskyRoutes(app: Express, read: RequestHandler, fetchJson: FetchJson, options: { onPublic?: (posts: BlueskyPost[]) => void; shouldWatchSocial?: () => boolean; retain?: Retain; warmAfterMs?: number; account?: BlueskyAccount; mutate?: RequestHandler; articles?: KnownArticles; models?: OneAnswerService;
  /** X read without an account (xReading.ts); it joins this shelf when a request asks for it. */
  x?: XReading;
  /** The current retained public posts, read through the canonical Memory catalog. */
  situationPosts?: (query: string, signal: AbortSignal) => Promise<WorldMemoryObject[]> } = {}) {
  let cached: { at: number; value: BlueskyFeed } | null = null, inflight: Promise<BlueskyFeed> | null = null;
  const owner = new AbortController();
  const memoryIds = new Map<string, string>(), retained = new Set<string>();
  const threads = new Map<string, { at: number; value: BlueskyThread }>();
  let retaining: Promise<void> | null = null;
  const queued: BlueskyPost[] = [];
  // Retention runs after answering, 30 posts per slice, with views answered first between slices.
  const retainLater = (posts: BlueskyPost[]) => {
    if (!options.retain) return;
    queued.push(...posts);
    if (retaining) return;
    retaining = (async () => {
      while (queued.length) {
        await yieldToForeground();
        const slice = queued.splice(0, 30).filter((post) => !retained.has(post.id + ':' + post.likes + ':' + post.replies));
        if (!slice.length) continue;
        try { for (const [id, objectId] of await options.retain!(slice)) memoryIds.set(id, objectId); for (const post of slice) retained.add(post.id + ':' + post.likes + ':' + post.replies); }
        catch (error) { console.warn('Bluesky posts were read but not retained in Memory:', error instanceof Error ? error.message : 'unknown error'); }
      }
    })().finally(() => { retaining = null; });
  };
  // Only what the operator sees joins Memory (owner, 24 Nov 2026: "whatever I see, save into unified memory"): reading a
  // feed keeps nothing; the page reports the posts that were on screen, and an opened post keeps its conversation.
  const account = options.account;
  const personal = account && accountPosts(account, fetchJson, labelPostView, retainLater);
  const served = new Map<string, BlueskyPost>();
  const serve = (posts: BlueskyPost[]) => { for (const post of posts) { served.delete(post.id); served.set(post.id, post); } while (served.size > 3000) served.delete(served.keys().next().value!); return posts; };
  const refresh = () => {
    inflight ||= readBlueskyFeed(fetchJson, Date.now(), owner.signal).then((value) => { cached = { at: Date.now(), value }; if (!owner.signal.aborted) options.onPublic?.(value.pool || value.posts); return value; }).finally(() => { inflight = null; });
    return inflight;
  };
  const warm = options.warmAfterMs === undefined ? null : setTimeout(() => { refresh().catch(() => undefined); }, options.warmAfterMs);
  warm?.unref?.();
  // Reuse the public shelf, its single in-flight reader and five-minute cache for Alerts even when no Social tab is open.
  const watch = options.shouldWatchSocial ? setInterval(() => {
    if (!owner.signal.aborted && options.shouldWatchSocial?.() && !inflight && (!cached || Date.now() - cached.at >= FRESH_MS)) void refresh().catch(() => undefined);
  }, 60_000) : null;
  watch?.unref?.();
  const stop = () => { owner.abort(); if (warm) clearTimeout(warm); if (watch) clearInterval(watch); };
  const withId = (post: BlueskyPost) => { const objectId = memoryIds.get(post.id); return objectId ? { ...post, objectId } : post; };
  /** Memory IDs of the posts, and of the articles they share (one bounded read on the Memory reader; a slow or failed
   * read never holds the posts back). */
  const present = async (posts: BlueskyPost[]): Promise<BlueskyPost[]> => {
    const shown = posts.map(withId), urls = [...new Set(shown.flatMap((post) => post.link?.url ? [post.link.url] : []))].slice(0, 60);
    if (!options.articles || !urls.length) return shown;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const known = await Promise.race([options.articles(urls).catch(() => new Map<string, string>()), new Promise<Map<string, string>>((resolve) => { timer = setTimeout(() => resolve(new Map()), 700); })]);
    clearTimeout(timer);
    return shown.map((post) => { const articleId = post.link?.url && known.get(post.link.url); return articleId ? { ...post, articleId } : post; });
  };
  // The arranged shelves and the discussed stories of the last read, for each choice of networks; another read clears them.
  type Desk = { bluesky: BlueskyFeed | null; x: BlueskyFeed | null; at: number; value: BlueskyFeed; shelves: Map<string, BlueskyPost[]>; stories: SocialStory[] | null };
  const desks = new Map<string, Desk>();
  const desk = (networks: Network[], x: BlueskyFeed | null): Desk | null => {
    const key = networks.join(','), bluesky = networks.includes('bluesky') ? cached?.value || null : null, held = desks.get(key);
    if (held && held.bluesky === bluesky && held.x === x) return held;
    const value = joinNetworks(bluesky, x);
    if (!value) return null;
    const made: Desk = { bluesky, x, at: Date.now(), value, shelves: new Map(), stories: null };
    desks.set(key, made); return made;
  };
  const shelf = (of: Desk, view: SocialView, without: string[]) => {
    if (view === 'balanced' && !without.length && of.value.posts.length) return of.value.posts;
    const key = `${view}:${without.join(',')}`, held = of.shelves.get(key);
    if (held) return held;
    const made = arrange(of.value.pool || of.value.posts, view, of.at, new Set(without));
    of.shelves.set(key, made); if (of.shelves.size > 12) of.shelves.delete(of.shelves.keys().next().value!);
    return made;
  };
  app.get('/api/social/bluesky', read, async (req, res) => {
    try {
      const force = req.query.refresh === '1', networks = networksOf(req.query.networks, options.x?.status().on === true), wantsX = networks.includes('x');
      const forceX = force || req.query.refresh === 'x', forceBlue = force || req.query.refresh === 'bluesky';
      if (req.query.scope === 'map-situation') {
        if (/^Bearer gek_v1\./i.test(String(req.headers.authorization || ''))) return void res.status(403).json({ error: 'Situation reads require the local operator.' });
        let raw: unknown;
        try { raw = JSON.parse(String(req.query.watch || '').slice(0, 16_000)); } catch { /* invalid watch */ }
        const parsed = situationSocialWatchSchema.safeParse(raw);
        if (!parsed.success || !['live', 'retained'].includes(String(req.query.mode))) return void res.status(400).json({ error: 'A valid situation and source are required.' });
        const watch = parsed.data, lifetime = createHttpRequestLifetime(req, res);
        res.setHeader('Cache-Control', 'no-store');
        try {
          if (req.query.mode === 'retained') {
            if (!options.situationPosts) return void res.status(503).json({ error: 'Retained posts are unavailable.' });
            const queries = situationSocialQueries(watch), rows: WorldMemoryObject[] = [];
            let failed = false;
            for (const query of queries.length ? queries : ['']) {
              lifetime.signal.throwIfAborted();
              try { rows.push(...await options.situationPosts(query, lifetime.signal)); }
              catch { lifetime.signal.throwIfAborted(); failed = true; }
            }
            const posts = situationSocialCandidates(rows.flatMap(row => situationPostFromMemory(row) || []), watch);
            if (!lifetime.signal.aborted) res.json({ posts, ...(failed ? { issue: 'Some retained posts could not be checked.' } : {}) });
            return;
          }
          const previous = cached?.value;
          // Start both public reads only after validating the live request. The
          // retained branch above never contacts a publisher.
          const x = wantsX && options.x ? options.x.shelf(forceX) : null;
          if (networks.includes('bluesky') && (!cached || forceBlue || Date.now() - cached.at > FRESH_MS)) {
            if (x) void refresh().catch(() => undefined);
            else await refresh();
          }
          lifetime.signal.throwIfAborted();
          const bluePending = networks.includes('bluesky') && Boolean(inflight);
          const open = desk(networks, x?.value || null);
          const silent = cached?.value.accounts.length && cached.value.accounts.every(account => account.error);
          // Manual refresh always checks the provider. A failed round is reported as such.
          const pool = open?.value.pool || open?.value.posts || [];
          const candidates = pool.length ? pool : silent ? previous?.pool || previous?.posts || [] : [];
          const selected = situationSocialCandidates(candidates, watch);
          const posts = await present(serve(selected));
          if (!lifetime.signal.aborted) res.json({ posts, ...(silent ? { issue: 'The public Bluesky publishers did not answer.' } : {}),
            ...(x?.state === 'failed' && !silent ? { issue: 'Public X publishers did not answer.' } : {}),
            ...(x?.pending || x?.state === 'reading' ? { xPending: true } : {}),
            ...(bluePending ? { bluePending: true } : {}) });
        } catch {
          if (!lifetime.signal.aborted) res.status(503).json({ error: 'Situation posts are unavailable.' });
        } finally { lifetime.dispose(); }
        return;
      }
      // Start X before a Bluesky request. Both public lanes can answer independently,
      // including a first mixed load, so an unavailable provider cannot hide the other.
      const xReading = wantsX && options.x ? options.x.shelf(forceX) : null;
      const background = wantsX;
      if (networks.includes('bluesky')) {
        if (!cached || forceBlue || Date.now() - cached.at > FRESH_MS) {
          if (background) void refresh().catch(() => undefined);
          else if (!cached || forceBlue) await refresh();
          else void refresh().catch(() => undefined);
        }
      }
      const x = xReading && options.x ? options.x.shelf(false, false) : null, open = desk(networks, x?.value || null);
      const xState = x ? { x: (() => { const { value, ...status } = x; return status; })() } : {};
      const blueState = networks.includes('bluesky') && (background || req.query.scope === 'map') ? { bluesky: {
        pending: Boolean(inflight), state: inflight && !cached ? 'reading' : cached && cached.value.accounts.length && cached.value.accounts.every(account => account.error) ? 'failed' : cached ? 'ready' : 'failed',
      } } : {};
      res.setHeader('Cache-Control', 'no-store');
      if (!open) return void res.json({ posts: [], accounts: [], balance: { left: 0, center: 0, right: 0 }, page: 0, pages: 1, total: 0, pageSize: PAGE, read: 0, note: '', ...xState, ...blueState });
      const { pool = [], ...feed } = open.value;
      if (req.query.scope === 'map') {
        // The map's geographic feed does not require all three publisher-rating
        // groups to respond before displaying the public reports that did answer.
        const posts = await present(serve([...pool].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, PAGE)));
        if (!posts.length && !x?.pending && !blueState.bluesky?.pending && feed.accounts.length && feed.accounts.every(account => account.error))
          return void res.status(503).json({ error: 'The public social publishers did not answer.' });
        return void res.json({ posts, ...xState, ...blueState });
      }
      // A publisher is one choice on every network: its account's handle, or its name.
      const nameOf = (value: string) => feed.accounts.find((account) => account.handle === value)?.publisher || BLUESKY_ACCOUNTS.find((account) => account.handle === value)?.name;
      // All: the balanced shelf. One side or one publisher: everything read for it, newest first. Links: posts that share an article.
      const side = ['left', 'center', 'right'].includes(String(req.query.side)) ? String(req.query.side) as Lean : null;
      const handle = typeof req.query.handle === 'string' && nameOf(req.query.handle) ? req.query.handle : null, only = handle ? nameOf(handle) : null;
      const links = req.query.links === '1';
      const view = SOCIAL_VIEWS.includes(String(req.query.view) as SocialView) ? String(req.query.view) as SocialView : 'balanced';
      // Publishers that the operator switched off. A chosen publisher is shown even when it is switched off.
      const without = String(req.query.without || '').split(',').filter((value) => BLUESKY_ACCOUNTS.some((account) => account.handle === value)).sort(), off = without.map((value) => nameOf(value)!);
      const arranged = shelf(open, view, off);
      const list = (side || handle ? pool.filter((post) => (!side || post.bias !== 'not rated' && post.lean === side) && (only ? post.publisher === only : !off.includes(post.publisher))) : arranged).filter((post) => !links || Boolean(post.link?.url));
      if (view === 'talked' && (side || handle)) list.sort(answeredInTurn(list, open.at));
      const pages = Math.max(1, Math.ceil(list.length / PAGE));
      const page = Math.max(0, Math.min(Number.parseInt(String(req.query.page || '0'), 10) || 0, pages - 1));
      // The stories that several publishers post about lead the first page of the talked-about view.
      const told = view === 'talked' && page === 0 && !side && !handle && !links ? (open.stories ||= discussedStories(pool, open.at)).filter((story) => !story.posts.every((post) => off.includes(post.publisher))) : undefined;
      const count = (lean: Lean) => arranged.reduce((sum, post) => sum + Number(post.bias !== 'not rated' && post.lean === lean && (!links || Boolean(post.link?.url))), 0);
      const [posts, storyPosts] = await Promise.all([present(serve(list.slice(page * PAGE, (page + 1) * PAGE))), told ? present(serve(told.flatMap((story) => story.posts))) : Promise.resolve<BlueskyPost[]>([])]);
      const ready = new Map(storyPosts.map((post) => [post.id, post] as const));
      res.json({ ...feed, balance: { left: count('left'), center: count('center'), right: count('right') }, posts, page, pages, total: list.length, pageSize: PAGE, read: pool.length,
        ...(told ? { stories: told.map((story) => ({ ...story, posts: story.posts.map((post) => ready.get(post.id) || post) })) } : {}), ...xState, ...blueState,
        filter: { side, handle, links, view, without }, refreshing: Boolean(inflight) });
    } catch { res.status(502).json({ error: 'Bluesky is unavailable.' }); }
  });
  app.get('/api/social/bluesky/thread', read, async (req, res) => {
    const uri = String(req.query.uri || '');
    if (!/^at:\/\/did:[a-z0-9]+:[A-Za-z0-9._:%-]{1,200}\/app\.bsky\.feed\.post\/[A-Za-z0-9]{1,40}$/.test(uri)) return void res.status(400).json({ error: 'Not a Bluesky post.' });
    try {
      let entry = threads.get(uri);
      if (!entry || Date.now() - entry.at > 2 * 60_000 || req.query.refresh === '1') {
        entry = { at: Date.now(), value: await readBlueskyThread(uri, fetchJson) };
        threads.set(uri, entry); if (threads.size > 60) threads.delete(threads.keys().next().value!);
        // The post and its public replies join Memory as the conversation read now.
        retainLater([entry.value.post, ...entry.value.replies.map((node) => node.post)]);
      }
      serve([entry.value.post, ...entry.value.replies.map((node) => node.post)]);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ...entry.value, post: withId(entry.value.post) });
    } catch (error) { res.status(502).json({ error: error instanceof Error && /did not return/.test(error.message) ? error.message : 'Bluesky is unavailable.' }); }
  });

  // The posts that were on screen (at least 60% visible for a moment), reported by the page in small batches.
  app.post('/api/social/bluesky/seen', options.mutate || read, (req, res) => {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.filter((id: unknown): id is string => typeof id === 'string').slice(0, 60) : [];
    const posts = ids.flatMap((id: string) => { const post = served.get(id); return post ? [post] : []; });
    retainLater(posts);
    if (options.retain && !/^Bearer gek_v1\./i.test(String(req.headers.authorization || ''))) {
      personal?.verifySeen(ids.filter((id: string) => !served.has(id)));
    }
    res.json({ accepted: posts.length });
  });

  if (options.x) registerXRoutes(app, { read, mutate: options.mutate || read, x: options.x, fetchJson, serve, present, keep: retainLater });
  /** Everything read for the networks of a request. */
  const inHand = (networks: unknown) => { const asked = networksOf(networks, options.x?.status().on === true), open = desk(asked, asked.includes('x') ? options.x?.shelf(false, false).value || null : null); return open?.value.pool || open?.value.posts || []; };

  // Search (owner, 24 Nov 2026). Accounts are found with Bluesky's public API; posts need the operator's own signed-in
  // account. Without it, search covers the posts already read. Bluesky's search reflects who posts there, so results
  // are labelled as Bluesky's, apart from the balanced publisher shelf.
  // The posts in hand, with no outside read: results while a person types.
  app.get('/api/social/bluesky/search/loaded', read, async (req, res) => {
    const query = String(req.query.q || '').trim().slice(0, 200);
    if (query.length < 2) return void res.status(400).json({ error: 'Type at least two characters.' });
    const hand = inHand(req.query.networks), posts = searchLoaded(hand, query);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ query, scope: 'collected', posts: await present(serve(posts)), topics: topicsOf(posts), read: hand.length });
  });
  if (!account || !personal) return { stop };
  registerBlueskyPersonalRoutes(app, { read, mutate: options.mutate || read, account, fetchJson, remember: personal.remember,
    find: (id) => personal.find(id) || served.get(id), present, models: options.models });
  app.get('/api/social/bluesky/account', read, (_req, res) => { res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Account-Revision', account.version()); res.json(account.status()); });
  app.post('/api/social/bluesky/account/check', options.mutate || read, async (_req, res) => {
    try { res.json({ ok: true, ...(await account.check()) }); }
    catch (error) { const known = error instanceof BlueskyAccountError; res.status(known && error.problem === 'unavailable' ? 502 : 400).json({ error: known ? error.message : 'Bluesky did not answer.', problem: known ? error.problem : 'unavailable' }); }
  });
  app.get('/api/social/bluesky/search', read, async (req, res) => {
    const query = String(req.query.q || '').trim().slice(0, 200);
    if (query.length < 2) return void res.status(400).json({ error: 'Type at least two characters.' });
    const networks = networksOf(req.query.networks, options.x?.status().on === true);
    if (!networks.includes('bluesky')) {
      const loaded = searchLoaded(inHand(req.query.networks), query);
      res.setHeader('Cache-Control', 'no-store');
      return void res.json({ query, scope: 'collected', posts: await present(serve(loaded.slice(0, 40))), topics: topicsOf(loaded), note: 'Searched the public X posts collected here. Searching every post on X requires its API.' });
    }
    const people = (fetchJson(`${API}app.bsky.actor.searchActors?q=${encodeURIComponent(query)}&limit=8`) as Promise<any>)
      .then((body) => (Array.isArray(body?.actors) ? body.actors : []).map((actor: any) => ({ ...authorOf(actor), description: typeof actor?.description === 'string' ? actor.description.slice(0, 300) : undefined })).filter((author: BlueskyAuthor) => author.handle))
      .catch(() => null);
    res.setHeader('Cache-Control', 'no-store');
    const loaded = searchLoaded(inHand(req.query.networks), query);
    if (!account.status().connected) {
      const [posts, accounts] = await Promise.all([present(serve(loaded.slice(0, 40))), people]);
      return void res.json({ query, scope: 'collected', posts, topics: topicsOf(loaded), accounts, note: 'Searched the posts already read from the followed publishers. Searching all of Bluesky needs your own account (a free app password).' });
    }
    try {
      const revision = account.version();
      const body = await account.searchPosts(query) as any;
      account.requireVersion(revision);
      const posts = (Array.isArray(body?.posts) ? body.posts : []).flatMap((view: any) => { const post = labelPostView(view); return post ? [post] : []; }) as BlueskyPost[];
      // The followed publishers' posts stay a list of their own, so the two searches are never mixed up.
      const found = new Set(posts.map((post) => post.id)), [shown, mine, accounts] = await Promise.all([present(personal.remember(posts, revision)), present(serve(loaded.filter((post) => !found.has(post.id)).slice(0, 40))), people]);
      account.requireVersion(revision);
      res.json({ query, scope: 'bluesky', posts: shown, loaded: mine, topics: topicsOf([...posts, ...loaded]), accounts, note: 'Bluesky\'s own search, most engaged first. It reflects who posts on Bluesky, unlike the balanced publisher shelf.' });
    } catch (error) {
      const known = error instanceof BlueskyAccountError;
      res.status(known && error.problem === 'unavailable' ? 502 : 400).json({ error: known ? error.message : 'Bluesky search did not answer.', problem: known ? error.problem : 'unavailable' });
    }
  });
  return { stop };
}
