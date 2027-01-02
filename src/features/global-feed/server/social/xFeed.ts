import { publisherArea } from '../../../world-map/server/sourceArea';
import { z } from 'zod';
import { lookupNewsSourceProfile } from '../../runtime/sources-review/newsSourceCatalog';
import type { BlueskyAuthor, BlueskyPost, BlueskyThread, Lean, TextPiece, ThreadNode } from './blueskyFeed';
import { X_HANDLE } from '../../shared/xPublicQuery';
import { FAST_X_ACCOUNTS, OFFICIAL_X_ACCOUNTS } from './xReportSources';

/** Public X posts without an X account (owner, 23 Dec 2026: "free X ... and not get banned from X").
 *
 * X has no open door of its own, so the posts come from FxEmbed (github.com/FxEmbed/FxEmbed, MIT), an independent
 * public service that answers with plain JSON. Nothing of it runs in this app, no login or key is sent, and no X account
 * of the operator is used. The service reads X in its own way; X can close that way any day, so every answer here may be
 * missing and the page then says so. It is off until the operator turns it on (xReading.ts), because the service sees
 * which public accounts are read.
 *
 * Shapes: docs/specs/fxtwitter-openapi.json of that project, checked with Zod; a post in the shared shape of the Social
 * page (id `x:<number>`, platform 'x'), so cards, conversation, search and Memory treat both networks alike. */
export const X_SERVICE = 'https://api.fxtwitter.com/2/';
export { X_HANDLE };
export const X_POST_ID = /^x:(\d{2,20})$/;
type FetchJson = (url: string, signal?: AbortSignal) => Promise<unknown>;

/** The publishers of the shelf on X. A publisher that the app's catalogue does not rate is left out, as on Bluesky. */
const ACCOUNTS: ReadonlyArray<readonly [handle: string, name: string]> = [
  ['nytimes', 'The New York Times'], ['washingtonpost', 'The Washington Post'], ['NPR', 'NPR'], ['NBCNews', 'NBC News'], ['guardian', 'The Guardian'],
  ['propublica', 'ProPublica'], ['latimes', 'Los Angeles Times'], ['CBSNews', 'CBS News'], ['AJEnglish', 'Al Jazeera'], ['business', 'Bloomberg'],
  ['Reuters', 'Reuters'], ['AP', 'Associated Press'], ['WSJ', 'The Wall Street Journal'], ['MarketWatch', 'MarketWatch'], ['thehill', 'The Hill'], ['BBCWorld', 'BBC News'], ['FT', 'Financial Times'], ['reason', 'Reason'],
  ['FoxNews', 'Fox News'], ['nypost', 'New York Post'], ['NRO', 'National Review'], ['dcexaminer', 'Washington Examiner'], ['TheFP', 'The Free Press'],
];
const SIDE: Record<string, Lean> = { 'far-left': 'left', left: 'left', 'lean-left': 'left', center: 'center', 'lean-right': 'right', right: 'right', 'far-right': 'right' };
export type XPublisher = { handle: string; name: string; lean: Lean; bias: string };
export type XPublicSource = XPublisher & { category: 'news' | 'quick' | 'official' | 'custom' };
export const X_PUBLISHERS: readonly XPublisher[] = ACCOUNTS.flatMap(([handle, name]) => { const bias = lookupNewsSourceProfile([name])?.bias || '', lean = SIDE[bias]; return lean ? [{ handle, name, lean, bias }] : []; });
/** The international public shelf includes independent and regional sources. Missing catalogue
 * ratings are explicitly "not rated"; they do not participate in the balance counts. */
const INTERNATIONAL: ReadonlyArray<readonly [string, string]> = [
  ['MarioNawfal', 'Mario Nawfal'], ['AFP', 'AFP'], ['SkyNews', 'Sky News'], ['dwnews', 'DW News'],
  ['France24_en', 'FRANCE 24 English'], ['SCMPNews', 'South China Morning Post'], ['ChannelNewsAsia', 'CNA'],
  ['TheEconomist', 'The Economist'], ['CBCNews', 'CBC News'], ['abcnews', 'ABC News Australia'],
  ['AlArabiya_Eng', 'Al Arabiya English'], ['NHKWORLD_News', 'NHK World'],
];
const preferred = ['Reuters', 'AP', 'MarioNawfal', 'BBCWorld', 'AJEnglish', 'AFP', 'dwnews', 'France24_en', 'SkyNews', 'SCMPNews'];
const allSources = [...ACCOUNTS, ...INTERNATIONAL];
export const X_DEFAULT_SOURCES: readonly XPublicSource[] = [
  ...preferred.flatMap(handle => allSources.filter(([name]) => name === handle)),
  ...allSources.filter(([handle]) => !preferred.includes(handle)),
].map(([handle, name]) => {
  const bias = lookupNewsSourceProfile([name])?.bias || 'not rated';
  return { handle, name, lean: SIDE[bias] || 'center', bias, category: 'news' };
});
export const X_SUGGESTED_SOURCES: readonly XPublicSource[] = [
  ...X_DEFAULT_SOURCES,
  ...FAST_X_ACCOUNTS.map((handle): XPublicSource => ({ handle, name: `@${handle}`, lean: 'center', bias: 'not rated', category: 'quick' })),
  ...OFFICIAL_X_ACCOUNTS.map((handle): XPublicSource => ({ handle, name: `@${handle}`, lean: 'center', bias: 'not rated', category: 'official' })),
];
export const xSourceOf = (handle: string): XPublicSource => X_SUGGESTED_SOURCES.find(entry => entry.handle.toLowerCase() === handle.toLowerCase()) ||
  { handle, name: `@${handle}`, lean: 'center', bias: 'not rated', category: 'custom' };
const publisherOf = (handle: string) => X_DEFAULT_SOURCES.find((entry) => entry.handle.toLowerCase() === handle.toLowerCase());

const count = z.number().finite().nonnegative().catch(0);
const words = z.string().catch('');
const address = z.string().regex(/^https:\/\//).optional().catch(undefined);
const size = z.number().positive().optional().catch(undefined);
const authorShape = z.object({ id: words, screen_name: z.string().regex(X_HANDLE), name: words, avatar_url: address, protected: z.boolean().optional().catch(undefined) });
const facet = z.object({ type: words, original: words, replacement: words, display: words });
const picture = z.object({ url: z.string().regex(/^https:\/\//), width: size, height: size, altText: words });
const film = z.object({ url: address, thumbnail_url: address, width: size, height: size,
  formats: z.array(z.object({ url: z.string().regex(/^https:\/\//), container: words, codec: words, bitrate: z.number().catch(0) })).catch([]) });
const statusShape = z.object({
  type: z.literal('status'), id: z.string().regex(/^\d{2,20}$/), url: address, text: words, created_timestamp: z.number().positive(),
  likes: count, reposts: count, replies: count, quotes: count, views: z.number().nonnegative().nullish().catch(undefined), author: authorShape,
  possibly_sensitive: z.boolean().catch(false),
  media: z.object({ photos: z.array(picture).catch([]), videos: z.array(film).catch([]) }).nullish().catch(undefined),
  raw_text: z.object({ facets: z.array(facet).catch([]) }).nullish().catch(undefined),
  card: z.object({ url: words, title: words, description: words, image: z.object({ url: address }).nullish().catch(undefined) }).nullish().catch(undefined),
  article: z.object({ title: words, preview_text: words }).nullish().catch(undefined),
  replying_to: z.object({ screen_name: words, status: words, display_name: words }).nullish().catch(undefined),
  reposted_by: z.object({ name: words, screen_name: words }).nullish().catch(undefined),
  quote: z.unknown().optional(),
});
type XStatus = z.infer<typeof statusShape>;
const readStatus = (value: unknown): XStatus | null => { const read = statusShape.safeParse(value); return read.success ? read.data : null; };

const authorFrom = (value: z.infer<typeof authorShape>): BlueskyAuthor => ({ did: `x:${value.id || value.screen_name.toLowerCase()}`, handle: value.screen_name, displayName: (value.name || value.screen_name).slice(0, 80), ...(value.avatar_url ? { avatar: value.avatar_url } : {}) });
const plainEnd = (text: string) => text.replace(/\s+$/, '');
/** The words, with links, names and topics marked. The service gives whole addresses; the short form that X shows is used
 * for the eye. An address at the end that only repeats the link card or the quoted post is left out, as X does. */
function piecesOf(text: string, status: XStatus): TextPiece[] {
  const shown = new Map((status.raw_text?.facets || []).filter((item) => item.type === 'url' && item.replacement).map((item) => [item.replacement, item.display]));
  const out: TextPiece[] = []; let at = 0;
  for (const match of text.matchAll(/https?:\/\/[^\s<>"]+|(?<![\p{L}\p{N}_@&])@[A-Za-z0-9_]{1,15}|(?<![\p{L}\p{N}_&])#[\p{L}\p{N}_]*\p{L}[\p{L}\p{N}_]*/gu)) {
    const value = match[0].startsWith('http') ? match[0].replace(/[.,;:!?)]+$/, '') : match[0], from = match.index!;
    if (from > at) out.push({ text: text.slice(at, from) });
    out.push(value.startsWith('http') ? { text: shown.get(value) || value.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, ''), link: value } : value.startsWith('@') ? { text: value, mention: value.slice(1) } : { text: value, tag: value.slice(1) });
    at = from + value.length;
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out;
}
/** The best MP4 for a computer: up to 1280 wide by its bit rate, never a playlist that the player cannot open. */
function filmAddress(video: z.infer<typeof film>) {
  const files = video.formats.filter((item) => item.container === 'mp4' && (!item.codec || item.codec === 'h264')).sort((a, b) => a.bitrate - b.bitrate);
  return [...files].reverse().find((item) => item.bitrate <= 2_600_000)?.url || files[0]?.url || (video.url && /\.mp4(\?|$)/.test(video.url) ? video.url : undefined);
}

/** One X post in the shared shape. Pictures that X marks as sensitive are not taken over; the post says so. */
export function postFromStatus(value: unknown, depth = 0): BlueskyPost | null {
  const status = readStatus(value);
  if (!status || status.author.protected) return null;
  const created = new Date(status.created_timestamp * 1000);
  if (!Number.isFinite(created.getTime())) return null;
  const publisher = publisherOf(status.author.screen_name), author = authorFrom(status.author), quoted = depth ? null : postFromStatus(status.quote, 1), aspect = (item: { width?: number; height?: number }) => item.width && item.height ? item.width / item.height : undefined;
  const cardAddress = status.card?.url ? status.raw_text?.facets.find((item) => item.original === status.card!.url)?.replacement || status.card.url : '';
  const link = /^https:\/\//.test(cardAddress) ? { url: cardAddress, title: status.card!.title.slice(0, 200), description: status.card!.description.slice(0, 400), ...(status.card!.image?.url && !status.possibly_sensitive ? { thumb: status.card!.image.url } : {}) } : undefined;
  let text = plainEnd(status.text.slice(0, 6000));
  const last = text.match(/https?:\/\/\S+$/)?.[0];
  if (last && (last === cardAddress || (quoted && /^https:\/\/(x|twitter)\.com\/[^/]+\/status\/\d+/.test(last)))) text = plainEnd(text.slice(0, -last.length));
  if (!text && status.article?.title) text = `${status.article.title}\n${status.article.preview_text}`.trim();
  const photos = status.possibly_sensitive ? [] : (status.media?.photos || []).slice(0, 4), first = status.possibly_sensitive ? undefined : status.media?.videos[0], playlist = first && filmAddress(first);
  return {
    id: `x:${status.id}`, platform: 'x', url: `https://x.com/${status.author.screen_name}/status/${status.id}`, handle: status.author.screen_name, publisher: publisher?.name || author.displayName, lean: publisher?.lean || 'center', bias: publisher?.bias || 'not rated',
    ...(publisher ? { sourceArea: publisherArea(publisher.name) } : {}),
    text, pieces: piecesOf(text, status), createdAt: created.toISOString(), author,
    likes: status.likes, reposts: status.reposts, replies: status.replies, quotes: status.quotes, ...(typeof status.views === 'number' ? { views: status.views } : {}),
    ...(status.possibly_sensitive ? { sensitive: true } : {}), ...(link ? { link } : {}), ...(photos[0] || first?.thumbnail_url ? { image: photos[0]?.url || first!.thumbnail_url } : {}),
    // X's own small copy of a photo for the cards.
    ...(photos.length ? { images: photos.map((item) => ({ thumb: /^https:\/\/pbs\.twimg\.com\/media\/[^?]+$/.test(item.url) ? `${item.url}?name=small` : item.url, fullsize: item.url, alt: item.altText.slice(0, 1000), ...(aspect(item) ? { aspect: aspect(item) } : {}) })) } : {}),
    ...(playlist ? { video: { playlist, ...(first!.thumbnail_url ? { thumbnail: first!.thumbnail_url } : {}), ...(aspect(first!) ? { aspect: aspect(first!) } : {}) } } : {}),
    ...(quoted ? { quote: { uri: quoted.id, url: quoted.url, author: quoted.author!, text: quoted.text.slice(0, 600), createdAt: quoted.createdAt, ...(quoted.image ? { image: quoted.image } : {}) } } : {}),
    ...(status.reposted_by?.name || status.reposted_by?.screen_name ? { repostedBy: status.reposted_by.name || `@${status.reposted_by.screen_name}` } : {}),
    ...(status.replying_to?.status ? { answers: `x:${status.replying_to.status}`, ...(status.replying_to.screen_name ? { answersName: status.replying_to.display_name || `@${status.replying_to.screen_name}` } : {}) } : {}),
  };
}

export class XReadError extends Error { constructor(readonly problem: 'not_found' | 'wait' | 'unavailable', message: string) { super(message); } }
/** A refusal in the person's words. */
export function xProblem(error: unknown): XReadError {
  if (error instanceof XReadError) return error;
  const status = Number((error as { status?: number })?.status);
  return status === 404 || status === 400 ? new XReadError('not_found', 'X shows no public account or post with that name.')
    : status === 429 ? new XReadError('wait', 'The free reading service asks the app to wait. Try again in some minutes.')
    : new XReadError('unavailable', 'The free reading service for X does not answer now.');
}

/** The three lists of an account that the service offers. Since 10 Dec 2026 each of them fails for minutes at a time, for
 * every account (its open fault 2850: 18 to 45 of 100 reads answer), so a read tries them in turn before it gives up. */
const LISTS = ['statuses?count=', 'statuses?with_replies=1&count=', 'media?count='];
const pause = (ms: number, signal?: AbortSignal) => new Promise<void>(resolve => {
  const done = () => { clearTimeout(timer); signal?.removeEventListener('abort', done); resolve(); };
  const timer = setTimeout(done, ms);
  if (signal?.aborted) done(); else signal?.addEventListener('abort', done, { once: true });
});
/** An account's newest public posts. `own`: only what the account wrote itself (the publishers' shelf); a person that the
 * operator follows also keeps what they passed on and their own next posts, but not their answers to other people. A "not found" is not believed: the service says it for accounts that
 * exist, so it reads as "does not answer now". */
export async function readXAccount(handle: string, fetchJson: FetchJson, options: { count?: number; own?: boolean; waitMs?: number; oneList?: number; preferReplies?: boolean; answered?: (replies: boolean) => void } = {}, signal?: AbortSignal): Promise<BlueskyPost[]> {
  let results: unknown[] | undefined;
  // `oneList`: a light second look, which asks only one of the three lists.
  // Keep the last usable text list first. A media-only fallback can never displace text.
  const order = options.preferReplies ? [LISTS[1], LISTS[0], LISTS[2]] : LISTS;
  const lists = options.oneList === undefined ? order : [LISTS[options.oneList % LISTS.length]];
  for (const [turn, list] of lists.entries()) {
    if (turn) await pause(options.waitMs ?? 700, signal);
    signal?.throwIfAborted();
    try {
      const body = await fetchJson(`${X_SERVICE}profile/${encodeURIComponent(handle)}/${list}${options.count || 20}`, signal) as { results?: unknown[]; code?: unknown } | null;
      if (Number(body?.code) === 429) throw new XReadError('wait', 'The free reading service asks the app to wait.');
      if (Array.isArray(body?.results) && body.results.length) {
        results = body.results;
        if (list !== LISTS[2]) options.answered?.(list === LISTS[1]);
        break;
      }
    } catch (error) {
      signal?.throwIfAborted();
      const status = Number((error as { status?: number })?.status);
      if (xProblem(error).problem === 'wait' || status === 401 || status === 403) throw xProblem(error);
    }
  }
  if (!results) throw xProblem(null);
  const seen = new Set<string>();
  return results.flatMap((value): BlueskyPost[] => {
    const post = postFromStatus(value);
    if (!post || seen.has(post.id)) return [];
    // The list with answers also brings the posts of other people that were answered: those are not this account's.
    const mine = post.handle.toLowerCase() === handle.toLowerCase(), answered = (value as { replying_to?: { screen_name?: string } }).replying_to?.screen_name;
    if (options.own ? post.repostedBy || post.answers || !mine : !post.repostedBy && (!mine || (answered && answered.toLowerCase() !== handle.toLowerCase()))) return [];
    seen.add(post.id); return [post];
  }).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** The name and portrait of a public account, or null when the service does not say it now. */
export async function readXPerson(handle: string, fetchJson: FetchJson, signal?: AbortSignal): Promise<BlueskyAuthor | null> {
  try { const body = await fetchJson(`${X_SERVICE}profile/${encodeURIComponent(handle)}`, signal) as { user?: unknown } | null, read = authorShape.safeParse(body?.user); return read.success ? authorFrom(read.data) : null; } catch { return null; }
}

const listed = (value: unknown) => Array.isArray(value) ? value.flatMap((item) => postFromStatus(item) || []) : [];
/** Replies under the post they answer. A reply whose own post is not in the page stands on the first level. */
export function xReplies(posts: BlueskyPost[], root: string): ThreadNode[] {
  const nodes = new Map(posts.map((post) => [post.id, { post, replies: [] as ThreadNode[] }])), top: ThreadNode[] = [];
  for (const node of nodes.values()) { const above = node.post.answers && node.post.answers !== root ? nodes.get(node.post.answers) : undefined; (above && above !== node ? above.replies : top).push(node); }
  return top;
}
/** One post with its conversation: what it answers, the replies people liked most, and who passed it on. X shows nobody
 * who liked a post, and the posts that quote it cannot be read this way; both stay figures. */
export async function readXThread(id: string, fetchJson: FetchJson, now = Date.now()): Promise<BlueskyThread & { cursor?: string }> {
  const problems: string[] = [];
  const [body, passed] = await Promise.all([
    (fetchJson(`${X_SERVICE}conversation/${id}?ranking_mode=likes`) as Promise<Conversation>).catch((error) => { throw xProblem(error); }),
    (fetchJson(`${X_SERVICE}status/${id}/reposts?count=40`) as Promise<{ results?: unknown[] } | null>).catch((error) => { if (xProblem(error).problem !== 'not_found') problems.push('reposts'); return null; }),
  ]);
  const post = postFromStatus(body?.status), root = `x:${id}`;
  if (!post) throw new XReadError('not_found', 'X does not show this post to the public now.');
  const chain = listed(body.thread), at = chain.findIndex((entry) => entry.id === root);
  // The author's own next posts belong to the post, before the answers of other people.
  const own = at >= 0 ? chain.slice(at + 1).map((entry) => ({ post: entry, replies: [] })) : [];
  return { post, parents: at > 0 ? chain.slice(Math.max(0, at - 3), at) : [], ...answersOf(body, root, own), likes: [], quotes: [], readAt: new Date(now).toISOString(), problems,
    reposts: (Array.isArray(passed?.results) ? passed.results : []).flatMap((value) => { const read = authorShape.safeParse(value); return read.success ? [authorFrom(read.data)] : []; }) };
}
/** The next answers to a post. */
export async function readXMoreReplies(id: string, cursor: string, fetchJson: FetchJson): Promise<{ replies: ThreadNode[]; cursor?: string }> {
  try { return answersOf(await fetchJson(`${X_SERVICE}conversation/${id}?ranking_mode=likes&cursor=${encodeURIComponent(cursor)}`) as Conversation, `x:${id}`, []); } catch (error) { throw xProblem(error); }
}
type Conversation = { status?: unknown; thread?: unknown; replies?: unknown; cursor?: { bottom?: unknown } | null };
function answersOf(body: Conversation, root: string, own: ThreadNode[]) {
  const held = new Set([root, ...own.map((node) => node.post.id)]), replies = listed(body?.replies).filter((entry) => !held.has(entry.id));
  return { replies: [...own, ...xReplies(replies, root)], ...(typeof body?.cursor?.bottom === 'string' && body.cursor.bottom && replies.length ? { cursor: body.cursor.bottom.slice(0, 2000) } : {}) };
}
