import { rankLive, type LiveRead, type LiveRow, type LiveSearchSource } from '../../../../platform/live-sources/server/liveSources';
import type { VideoItem } from '../../shared/videoFeed';
import { videoForResearch } from '../../shared/youtubeRetention';
import type { UnifiedNewsArticle } from '../ingestion/unifiedNewsService';
import { labelPostView, type BlueskyPost } from '../social/blueskyFeed';
import type { XReading } from '../social/xReading';

/** Global Feed's networks as live sources (owner, 26 Dec 2026): X, Bluesky, YouTube and the newest reports. Each one uses
 * the reader that its own page uses; nothing here signs in, posts or keeps. */
type FetchJson = (url: string, signal?: AbortSignal) => Promise<unknown>;

/** Accounts on X that are quick with breaking news. Most of them pass on what others said, often with no source: a live
 * answer names them as such, and their posts are claims until a second source says the same. */
export const FAST_X_ACCOUNTS = ['BNONews', 'spectatorindex', 'sentdefender', 'Faytuks', 'AuroraIntel', 'Osinttechnical', 'DefenceGeek', 'vcdgf555', 'DeItaone', 'FirstSquawk', 'Conflicts', 'clashreport', 'IntelCrab', 'WarMonitors', 'NetBlocks', 'GeoConfirmed', 'USNINews', 'TheStudyofWar', 'flightradar24'] as const;
/** Official accounts: what a government or an agency says itself. */
export const OFFICIAL_X_ACCOUNTS = ['WhiteHouse', 'StateDept', 'DeptofWar', 'CENTCOM', 'Southcom', 'NATO', 'UN', 'FAANews', 'USGS_Quakes', 'NWS', 'CISAgov'] as const;
const kindOf = (handle: string) => { const name = handle.toLowerCase(); return FAST_X_ACCOUNTS.some(row => row.toLowerCase() === name) ? 'quick account, often without a source' : OFFICIAL_X_ACCOUNTS.some(row => row.toLowerCase() === name) ? 'official account' : ''; };

const postText = (post: BlueskyPost) => [post.text, post.link ? `Shares: ${post.link.title}` : '', post.quote && 'text' in post.quote ? `Quotes: ${String((post.quote as { text?: string }).text || '')}` : ''].filter(Boolean).join('\n');
const postRow = (post: BlueskyPost): LiveRow => {
  const author = post.author?.displayName || post.publisher || post.handle, kind = post.platform === 'x' ? kindOf(post.handle) : '';
  return { id: `${post.platform === 'x' ? 'x' : 'bluesky'}:${post.id}`, title: `${author} (@${post.handle}) on ${post.platform === 'x' ? 'X' : 'Bluesky'}`, text: postText(post), author: `@${post.handle}`, url: post.url, date: post.createdAt,
    ...(post.images?.[0]?.thumb || post.image ? { image: post.images?.[0]?.thumb || post.image } : {}),
    facts: { likes: post.likes, reposts: post.reposts, ...(post.views ? { views: post.views } : {}), ...(kind ? { account: kind } : {}), ...(post.link?.url ? { sharedLink: post.link.url } : {}), ...(post.video ? { video: true } : {}), ...(post.repostedBy ? { repostedBy: post.repostedBy } : {}) } };
};
const readPost = (post: BlueskyPost) => ({ text: `${post.author?.displayName || ''} ${post.handle} ${postText(post)}`, date: post.createdAt });

export function xLiveSource(x: XReading): LiveSearchSource {
  return { id: 'x', kind: 'search', label: 'X', covers: 'the newest posts of about 50 publishers, quick news accounts and officials, the people the user follows, and the accounts you name',
    accessKey: x.readBoundary,
    missing: () => x.status().on ? null : 'Reading X is off. The user can turn it on in Global Feed, Social, with one press; no account is needed.',
    async read({ query, accounts, limit }, signal): Promise<LiveRead> {
      const named = accounts.filter(value => /^[A-Za-z0-9_]{1,15}$/.test(value)), read = await x.look([...named, ...OFFICIAL_X_ACCOUNTS, ...FAST_X_ACCOUNTS], signal);
      if (!read.answered && !read.posts.length) throw Error('No requested X account answered.');
      const about = rankLive(read.posts, query, readPost, limit), seen = new Set(about.map(post => post.id));
      // An account that was asked for by name says something by its last posts too, also when they use other words.
      const own = named.length ? read.posts.filter(post => !seen.has(post.id) && named.some(name => name.toLowerCase() === post.handle.toLowerCase())).slice(0, Math.min(6, Math.max(0, Math.floor(limit / 3)))) : [];
      return {         rows: [...about.slice(0, limit - own.length), ...own].map(postRow), total: read.posts.length, acquiredAt: read.acquiredAt, freshness: read.freshness,
        coverage: { state: read.answered === read.asked ? 'complete' : 'partial', requested: read.asked, answered: read.answered },
        note: `${read.answered} of ${read.asked} accounts could be read, ${read.posts.length} posts. This is not a search of all of X.${read.answered < read.asked / 2 ? ' The reading service is slow now: ask again in a minute.' : ''}` };
    } };
}

const APP_VIEW = 'https://api.bsky.app/xrpc/';
export function blueskyLiveSource(deps: { fetchJson: FetchJson }): LiveSearchSource {
  const views = (body: unknown) => { const posts = (body as { posts?: unknown[] })?.posts; if (!Array.isArray(posts)) throw Error('Public Bluesky returned no post list.'); return posts.flatMap(view => labelPostView(view) || []); };
  return { id: 'bluesky', kind: 'search', label: 'Bluesky', covers: 'a search of all public posts, and the last posts of the accounts you name (names with a dot, such as name.bsky.social)',
    async read({ query, accounts, limit, now }, signal): Promise<LiveRead> {
      const search = async (sort: 'latest' | 'top') => views(await publicSearch(sort));
      const publicSearch = (sort: string) => deps.fetchJson(`${APP_VIEW}app.bsky.feed.searchPosts?${new URLSearchParams({ q: query, limit: '40', sort })}`, signal);
      const authors = accounts.filter(value => /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(value)).slice(0, 6);
      const [latest, top, ...own] = await Promise.allSettled([search('latest'), search('top'), ...authors.map(async actor => {
        const body = await deps.fetchJson(`${APP_VIEW}app.bsky.feed.getAuthorFeed?${new URLSearchParams({ actor, limit: '15', filter: 'posts_no_replies' })}`, signal) as { feed?: Array<{ post?: unknown }> };
        if (!Array.isArray(body?.feed)) throw Error('Public Bluesky returned no author feed.'); return body.feed.flatMap(row => labelPostView(row.post) || []);
      })]);
      const reads = [latest, top, ...own], answered = reads.filter(item => item.status === 'fulfilled').length;
      if (!answered) throw Error('Neither public search nor a requested author feed answered.');
      const list = (read: PromiseSettledResult<BlueskyPost[]>) => read.status === 'fulfilled' ? read.value : [], seen = new Set<string>(), rows: BlueskyPost[] = [];
      const take = (posts: BlueskyPost[], most: number) => { for (const post of posts) { if (most <= 0 || rows.length >= limit) return; if (seen.has(post.id) || post.sensitive) continue; seen.add(post.id); rows.push(post); most -= 1; } };
      // Half of the answer is what most people reacted to in the last three days, half is what was said last.
      const recent = now - 3 * 86_400_000;
      take(own.flatMap(list), 8); take(list(top).filter(post => Date.parse(post.createdAt) > recent), Math.ceil(limit / 2)); take(list(latest), limit - rows.length);
      return {         rows: rows.map(postRow), coverage: { state: answered === reads.length ? 'complete' : 'partial', requested: reads.length, answered },
        note: `${answered} of ${reads.length} requested public search and author reads answered. Anybody can post here; popularity does not establish a claim.`       };
    } };
}

const videoRow = (preview: VideoItem): LiveRow => { const item = videoForResearch(preview); return ({ id: item.key, title: item.title, text: item.description?.slice(0, 600), author: item.channel.name, url: item.url, date: item.publishedAt, ...(item.thumbnail ? { image: item.thumbnail } : {}), facts: { live: String((item as { live?: unknown }).live || 'none') } }); };
export function youtubeLiveSource(deps: { connected(): boolean; accessKey?(): string; search(query: string, signal: AbortSignal): Promise<VideoItem[]>; collected(signal: AbortSignal): Promise<VideoItem[]> }): LiveSearchSource {
  return {     id: 'youtube', kind: 'search', label: 'YouTube', accessKey: deps.accessKey ?? (() => deps.connected() ? 'public-search' : 'collected-channels'), covers: 'videos and live streams of the last week from all of YouTube when a key is set, otherwise from the news channels the app reads',
    async read({ query, limit }, signal): Promise<LiveRead> {
      const read = (item: VideoItem) => ({ text: `${item.title} ${item.description} ${item.channel.name}`, date: item.publishedAt });
      if (deps.connected()) return { rows: (await deps.search(query, signal)).slice(0, limit).map(videoRow), note: 'All of YouTube, last seven days. Results are source links; open YouTube for current video details.' };
      const items = await deps.collected(signal);
      return { rows: rankLive(items, query, read, limit).map(videoRow), total: items.length, coverage: { state: 'partial' }, note: `Only the ${items.length} newest videos of the app's news channels. A free YouTube key in External Apps searches all of YouTube.` };
    } };
}

export function newsLiveSource(find: (query: string) => Promise<UnifiedNewsArticle[]>): LiveSearchSource {
  return { id: 'news', kind: 'search', label: 'News', covers: 'reports that publishers brought out in the last days, from a public news index',
    async read({ query, limit }): Promise<LiveRead> {
      const found = await find(query);
      return { total: found.length, rows: found.slice(0, limit).map(article => ({ id: `news:${article.id}`, title: article.title, text: article.contentSnippet?.slice(0, 500), author: article.publisherDisplayName || article.source, url: article.url || article.link, date: article.pubDate, ...(article.image ? { image: article.image } : {}) })) };
    } };
}
/** All of X through the user's own connected account: X's recent search, seven days. It needs the read permission that the
 * user gave in External Apps; without it this source says so. */
export function connectedXLiveSource(deps: { missing(): string | null; accessKey(): string | null; search(query: string, limit: number, signal: AbortSignal): Promise<Array<{ id: string; title?: string; author?: string; text: string; url?: string; date?: string }>> }): LiveSearchSource {
  return { id: 'x_search', kind: 'search', recheckAccess: true, accessKey: deps.accessKey, label: 'X search', covers: "a search of all of X for the last seven days, through the user's connected X account", missing: deps.missing,
    async read({ query, limit }, signal): Promise<LiveRead> { return { rows: (await deps.search(query, limit, signal)).map(row => ({ id: `x:${row.id}`, title: row.title || `${row.author || 'A post'} on X`, text: row.text, author: row.author, url: row.url, date: row.date })) }; } };
}
