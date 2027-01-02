import { noJson } from '../../../shared/noJson';
import React, { useCallback, useEffect, useMemo, useRef, useState, useLayoutEffect } from 'react';
import { keep, readKept } from '../../../platform/keptState';
import { contentWidth } from '../../../platform/windows/useBoxWidth';
import { Avatar, counted, PlatformMark, PostPicture, PostText, PostTime, SideLabel, useOpenStory, type Lean, type Post } from './GlobalFeedBluesky';

/** The publishers' shelf as its views show it (Global Feed › Social and External Apps › Bluesky › Balanced news): the
 * posts read so far, the balance bar, one side's publishers, the stories that several publishers post about, and the
 * columns of posts. Arranged by the server (blueskyViews.ts); no figure is made here. */
export type ShelfView = 'balanced' | 'talked' | 'newest';
export type SocialStory = { id: string; title: string; url?: string; image?: string; publishers: number; sides: Lean[]; replies: number; posts: Post[] };
export type Publisher = { handle: string; publisher: string; lean: Lean; bias: string; count: number; avatar?: string; error?: string };
/** How the X part of the shelf stands: `reading` while its first read runs, `failed` when the service does not answer. */
export type XShelfState = { state: 'off' | 'reading' | 'ready' | 'failed'; error?: string; pending?: boolean; answered?: number; total?: number; postCount?: number; cached?: boolean; retryAfter?: string; retrievedAt?: string };
type BlueShelfState = { state: 'reading' | 'ready' | 'failed'; pending?: boolean };
type ShelfPage = { x?: XShelfState; bluesky?: BlueShelfState; posts: Post[]; stories?: SocialStory[]; accounts: Publisher[]; balance: Record<Lean, number>; page: number; pages: number; total: number; read?: number };
export type ShelfFilter = { view: ShelfView; side: Lean | null; handle: string | null; links: boolean; /** Without it: Bluesky alone. */ networks?: Array<'bluesky' | 'x'>; xRevision?: number };
export const SIDE_NAMES: Record<Lean, string> = { left: 'Left', center: 'Center', right: 'Right' };
const SIDES: Lean[] = ['left', 'center', 'right'];

/** Publishers that the operator switched off ("Edit lists" in External Apps › Bluesky). Kept on this computer; both
 * views use it, and each side then still gives the same number of posts. */
const LISTS_KEY = 'ge.social.publishersOff', LISTS_EVENT = 'ge:social-publishers';
const readOff = (): string[] => { try { const value = JSON.parse(localStorage.getItem(LISTS_KEY) || '[]'); return Array.isArray(value) ? value.filter((item) => typeof item === 'string').slice(0, 60) : []; } catch { return []; } };
export function usePublishersOff(): [string[], (next: string[]) => void] {
  const [off, setOff] = useState(readOff);
  useEffect(() => { const read = () => setOff(readOff()); window.addEventListener(LISTS_EVENT, read); window.addEventListener('storage', read); return () => { window.removeEventListener(LISTS_EVENT, read); window.removeEventListener('storage', read); }; }, []);
  return [off, (next) => { try { localStorage.setItem(LISTS_KEY, JSON.stringify(next)); } catch { /* this session only */ } setOff(next); window.dispatchEvent(new Event(LISTS_EVENT)); }];
}

const readPage = async (response: Response) => {
  const body = await response.json().catch(noJson) as Partial<ShelfPage> & { error?: string };
  if (!response.ok || !Array.isArray(body.posts)) throw Error(body.error || 'Bluesky did not answer.');
  return { accounts: [], balance: { left: 0, center: 0, right: 0 }, page: 0, pages: 1, total: body.posts.length, ...body } as ShelfPage;
};
/** Posts and provider status belong to the exact selected scope. Same-scope refreshes
 * keep the last page visible while new results arrive. */
export function useShelf(filter: ShelfFilter, active = true) {
  const [off] = usePublishersOff();
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading'), [error, setError] = useState(''), [more, setMore] = useState(false), [turn, setTurn] = useState(0);
  const owner = useRef<AbortController | null>(null), fresh = useRef<'1' | 'x' | 'bluesky' | ''>('');
  const networks = filter.networks?.join(',') || 'bluesky';
  const query = useMemo(() => new URLSearchParams({ view: filter.view, ...(networks === 'bluesky' ? {} : { networks }), ...(filter.side ? { side: filter.side } : {}), ...(filter.handle ? { handle: filter.handle } : {}), ...(filter.links ? { links: '1' } : {}), ...(off.length ? { without: off.join(',') } : {}) }).toString(), [filter.view, filter.side, filter.handle, filter.links, off, networks]);
  // The posts of the last visit are in the first frame: the page came back empty, and the search field then got narrower.
  const cacheKey = `social:${query}:${filter.xRevision ?? ''}`;
  const initial = () => { const held = active ? readKept<ShelfPage>(cacheKey) : undefined; return held ? [held] : []; };
  const [result, setResult] = useState(() => ({ key: cacheKey, pages: initial() }));
  const pages = result.key === cacheKey ? result.pages : [];
  if (result.key !== cacheKey) { setResult({ key: cacheKey, pages: initial() }); setState('loading'); setError(''); }
  const read = useCallback((page: number, signal: AbortSignal, again = '') => fetch(`/api/social/bluesky?${query}&page=${page}${again ? `&refresh=${again}` : ''}`, { signal, credentials: 'same-origin' }).then(readPage), [query]);
  const asks = useRef(0), [expired, setExpired] = useState(false);
  useEffect(() => { asks.current = 0; setExpired(false); }, [cacheKey, active]);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController(); owner.current = controller; setMore(false);
    const again = fresh.current; fresh.current = '';
    if (!pages.length || again) setState('loading');
    read(0, controller.signal, again).then((value) => { if (controller.signal.aborted) return; keep(cacheKey, value); setResult({ key: cacheKey, pages: [value] }); setError(''); setState('ready'); })
      .catch((reason) => { if (!controller.signal.aborted) { setError(reason instanceof Error ? reason.message : 'Bluesky did not answer.'); setState('failed'); } });
    return () => controller.abort();
  }, [read, cacheKey, active, turn]);
  // Poll the local snapshot, without reissuing forced provider reads. Both lanes publish independently.
  const x = pages[0]?.x, blue = pages[0]?.bluesky;
  const pending = Boolean(x?.pending || x?.state === 'reading' || blue?.pending || blue?.state === 'reading');
  useEffect(() => {
    if (!pending) { asks.current = 0; return; }
    if (!active || state !== 'ready' || expired) return;
    if (asks.current >= 28) { setExpired(true); return; }
    const timer = setTimeout(() => { asks.current += 1; setTurn((value) => value + 1); }, 2000);
    return () => clearTimeout(timer);
  }, [pending, state, active, turn, expired, pages.length]);
  const next = () => {
    const held = pages.at(-1), signal = owner.current?.signal;
    if (!held || !signal || more || pending && !expired || held.page + 1 >= held.pages) return;
    setMore(true);
    read(held.page + 1, signal).then((value) => { if (signal.aborted) return; setResult((current) => current.key === cacheKey && current.pages.at(-1) === held ? { key: cacheKey, pages: [...current.pages, value] } : current); setError(''); })
      .catch((reason) => { if (!signal.aborted) setError(reason instanceof Error ? reason.message : 'Bluesky did not answer.'); }).finally(() => { if (!signal.aborted) setMore(false); });
  };
  const posts = useMemo(() => { const seen = new Set<string>(); return pages.flatMap((page) => page.posts.filter((post) => !seen.has(post.id) && seen.add(post.id))); }, [pages]);
  const last = pages.at(-1), first = pages[0];
  const shownX: XShelfState | undefined = expired && x?.state === 'reading' ? { ...x, state: 'failed', pending: false, error: 'X did not return posts within the wait limit.' } : expired && x ? { ...x, pending: false } : x;
  const shownBlue: BlueShelfState | undefined = expired && blue?.state === 'reading' ? { state: 'failed' } : expired && blue ? { ...blue, pending: false } : blue;
  const retry = (network?: 'x' | 'bluesky') => { fresh.current = network || '1'; asks.current = 0; setExpired(false); setTurn((value) => value + 1); };
  return { x: shownX, bluesky: shownBlue, posts, stories: first?.stories || [], accounts: first?.accounts || [], balance: first?.balance, total: first?.total || 0, state, error, loadingMore: more, settling: pending && !expired,
    hasMore: Boolean(last && last.page + 1 < last.pages), next, again: () => retry(), retry, reconcile: () => setTurn(value => value + 1) };
}

/** The three sides with their number of posts; pressing one narrows the page to that side. Plain words beside the search
 * field (22 Dec 2026: the bar of three pills took a line of its own). */
export function BalanceBar({ counts, side, onSide, note = 'posts' }: { counts?: Record<Lean, number>; side: Lean | null; onSide(side: Lean | null): void; note?: string }) {
  return <div className="social-lean-bar" role="group" aria-label="Side">{SIDES.map((lean) => <button key={lean} type="button" data-lean={lean} aria-pressed={side === lean} title={side === lean ? 'Show every side again' : `Only posts from the ${lean === 'center' ? 'center' : lean}`} onClick={() => onSide(side === lean ? null : lean)}>
    {SIDE_NAMES[lean]}{counts && <small>{counts[lean]}<span className="sr-only"> {counts[lean] === 1 ? note.replace(/s$/, '') : note}</span></small>}</button>)}</div>;
}
/** The publishers of one side; pressing one shows only its posts. */
export function PublisherChips({ publishers, handle, onHandle }: { publishers: Publisher[]; handle: string | null; onHandle(handle: string | null): void }) {
  if (!publishers.length) return null;
  return <div className="social-publishers" role="group" aria-label="Publishers">{publishers.map((publisher) => <button key={publisher.handle} type="button" aria-pressed={handle === publisher.handle} title={publisher.error ? `${publisher.publisher} does not answer now` : handle === publisher.handle ? 'Show every publisher again' : `Only posts from ${publisher.publisher}`} data-silent={publisher.error ? '' : undefined} onClick={() => onHandle(handle === publisher.handle ? null : publisher.handle)}>
    <Avatar author={{ did: '', handle: publisher.handle, displayName: publisher.publisher, avatar: publisher.avatar }} size={26} lean={publisher.lean} />{publisher.publisher}</button>)}</div>;
}

/** The width of a container in columns of posts; the page itself decides, not the window. */
export function useColumns(root: React.RefObject<HTMLElement | null>) {
  const [width, setWidth] = useState(0);
  // Read before the first paint and in the observer's own steps: the posts are laid out once.
  useLayoutEffect(() => {
    const node = root.current; if (!node) return;
    const read = (now: number) => setWidth(Math.round(now / 20) * 20);
    read(contentWidth(node));
    if (typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver(([entry]) => read(entry.contentRect.width));
    observer.observe(node); return () => observer.disconnect();
  }, [root]);
  const columns = width < 600 ? 1 : width < 960 ? 2 : width < 1440 ? 3 : 4;
  return { columns, width: width ? Math.floor((width - (columns - 1) * 12) / columns) : 320 };
}
/** Source order is also visual and keyboard order. Native grid rows share the height of their tallest
 * story, including when pictures load or the reading pane opens. There are no estimated-height lanes. */
export function Columns<T>({ items, columns, children }: { items: T[]; columns: number; children(item: T): React.ReactNode }) {
  if (!items.length) return null;
  const count = Math.min(columns, items.length);
  return <div className="social-columns" data-columns={count}
    style={{ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` }}>
    {Array.from({ length: Math.ceil(items.length / count) }, (_, index) =>
      <div className="social-card-row" key={index}>{items.slice(index * count, (index + 1) * count).map(children)}</div>)}
  </div>;
}

/** Both the lead and the surrounding stream use the same visible IDs. A compact
 * lead cannot remove an item that it has not displayed. */
export function storyLeadPosts(story: SocialStory, room: 2 | 3, expanded = false) {
  const order: Lean[] = room === 3 ? SIDES : ['left', 'right', 'center'];
  const lead = order.flatMap(lean => story.posts.find(post => post.bias !== 'not rated' && post.lean === lean) || []);
  const posts = [...lead, ...story.posts.filter(post => !lead.includes(post))];
  return expanded ? posts : posts.slice(0, room);
}

/** The story most publishers post about: its picture with the headline, and what each side says. */
export function StoryLead({ story, room, selected, expanded, onExpand, onOpen }: { story: SocialStory; /** Posts beside each other: one of each side where the page is wide enough. */ room: 2 | 3; selected?: string; expanded: boolean; onExpand(): void; onOpen(post: Post): void }) {
  const [failed, setFailed] = useState(false), openStory = useOpenStory();
  const shown = storyLeadPosts(story, room, expanded), rest = story.posts.length - shown.length;
  const source = story.posts.find((post) => post.link?.url === story.url);
  return <section className="social-story ge-card" aria-label="Most discussed story">
    <div className="social-story-top" data-picture={story.image && !failed ? '' : undefined}>
      {story.image && !failed && <img src={story.image} alt="" referrerPolicy="no-referrer" onError={() => setFailed(true)} />}
      <div><p>{counted(story.publishers, 'publisher')} on this story</p>
        <h2>{story.url ? <button type="button" onClick={() => openStory({ url: story.url!, title: story.title, source: source?.publisher, pubDate: source?.createdAt })}>{story.title}</button> : story.title}</h2></div>
    </div>
    <div className="social-story-sides" data-columns={Math.min(room, shown.length)}>{shown.map((post) => <article key={post.id} data-post-id={post.id} tabIndex={0} aria-label={`${post.publisher}: ${post.text.slice(0, 80)}`} aria-current={selected === post.id || undefined} onClick={() => onOpen(post)} onKeyDown={(event) => { if (event.key === 'Enter' && event.target === event.currentTarget) onOpen(post); }}>
      <header className="social-by"><Avatar author={post.author || { did: '', handle: post.handle, displayName: post.publisher }} size={28} lean={post.lean} /><strong>{post.publisher}</strong><PostTime iso={post.createdAt} /></header>
      <PostText post={post} /><div className="social-story-attribution"><SideLabel post={post} /><PlatformMark platform={post.platform || 'bluesky'} /></div></article>)}</div>
    {story.posts.length > room && <button type="button" className="social-story-more" onClick={onExpand} aria-expanded={expanded}>{expanded ? 'Show fewer posts' : `Show ${counted(rest, 'more post', 'more posts')} about it`}</button>}
  </section>;
}
/** A page with no posts to show: one picture, what is the matter in a sentence, and the way on. */
export function SocialNotice({ art, title, text, alert = false, children }: { art: 'water' | 'ripple'; title: string; text?: string; alert?: boolean; children?: React.ReactNode }) {
  return <section className="social-notice ge-card" role={alert ? 'alert' : undefined} aria-label={title}><img src={`/art/${art}.avif`} alt="" draggable={false} /><div><h2>{title}</h2>{text && <p>{text}</p>}{children}</div></section>;
}
/** Another discussed story, as a card in the stream; pressing it brings the story to the top. */
export function StoryCard({ story, onOpen }: { story: SocialStory; onOpen(): void }) {
  return <button type="button" className="social-story-card ge-card" onClick={onOpen}>
    {story.image && <PostPicture post={{ ...story.posts[0], images: [{ thumb: story.image, fullsize: story.image, alt: '', aspect: 1.9 }], video: undefined }} />}
    <span><small>{counted(story.publishers, 'publisher')} on one story</small><strong>{story.title}</strong><span className="social-story-faces" aria-hidden="true">{story.posts.slice(0, 5).map((post) => <Avatar key={post.id} author={post.author || { did: '', handle: post.handle, displayName: post.publisher }} size={24} lean={post.lean} />)}</span></span></button>;
}
