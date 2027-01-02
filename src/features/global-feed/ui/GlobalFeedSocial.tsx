import { notifyConnectorChange, onConnectorChange } from '../../../platform/connectorChanges';
import { noJson } from '../../../shared/noJson';
import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { lazy } from '../../../platform/lazyView';
import { useRememberedState, readPlace, writePlace } from '../../../platform/rememberedPlace';
import { useOwnerWindow } from '../../../platform/windows/ownerWindow';
import { useAppStore } from '../../../store/useAppStore';
import { ArrowUpRight, Ellipsis, Landmark, Play, RefreshCw, Search, X } from 'lucide-react';
import { externalAppsClient, type ExternalAppsClient, ExternalAppsClientError, type XPost } from '../../external-apps/ui/client';
import { ProviderGlyph } from '../../external-apps/ui/WorkspacePrimitives';
import { useCloseOnOutside } from '../../../shared/ui/closeOnOutside';
import LoadingSkeleton from '../../../shared/ui/LoadingSkeleton';
import { SectionHead } from '../../../shared/ui/hubParts';
import GlobalFeedNewsletters from './GlobalFeedNewsletters';
import { Avatar, counted, PlatformMark, PostCard, PostTime, PostView, useSeenPosts, type Lean, type Post } from './GlobalFeedBluesky';
import SocialShared from './SocialShared';
import { BalanceBar, Columns, PublisherChips, SocialNotice, StoryCard, StoryLead, storyLeadPosts, useColumns, useShelf, type SocialStory } from './socialShelf';
import { SocialSearchResults, useSocialSearch } from './socialSearch';
import { uniqueSocialPosts } from './socialPostIdentity';
import { XPeople, XTurnOn, XSourceList, useXPosts } from './XPeople';
import { useXEnhancement } from './useXEnhancement';
import { followOnX, turnXReading, useXReading } from './xReading';
import { VideoPlayer } from './video/VideoPlayer';
import { xPostVideo } from './video/xVideo';
import './social.css';

const QuiverSignals = lazy(() => import('../../stock-desk/ui/components/QuiverSignals'));

type Props = {
  client?: ExternalAppsClient;
  /** Opens External Apps, at one app when it is named. */
  onOpenExternalApps: (app?: 'bluesky' | 'x' | 'reddit') => void;
  /** Searches every Global Feed tab. */
  onSearchFeed?: (query: string) => void;
};

function safePostUrl(value: string): string | undefined {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && ['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com'].includes(url.hostname)
      ? url.toString()
      : undefined;
  } catch {
    return undefined;
  }
}

function readErrorMessage(error: unknown): string {
  return error instanceof ExternalAppsClientError
    ? error.message
    : 'X could not be loaded. Try again from External Apps.';
}

/** An X post in the mixed stream, in the same card as a Bluesky post. Read-only: it opens on X; saving it to Memory goes
 * through its evidence review in External Apps → X. The accounts are the operator's Following, not catalogued
 * publishers, so the bias label says Not rated. */
function XPostCard({ post }: { post: XPost }) {
  const url = safePostUrl(post.url), name = post.author.name || post.author.username || 'X account', video = xPostVideo(post), metrics = post.publicMetrics;
  const [failed, setFailed] = useState(false), [playing, setPlaying] = useState(false);
  const photo = post.media.find((item) => item.type === 'photo' && /^https:\/\//.test(item.url || item.previewImageUrl || '')), picture = video ? post.media.find((item) => item.previewImageUrl)?.previewImageUrl : photo?.url || photo?.previewImageUrl;
  return <article className="social-post social-post-external ge-card" aria-label={`${name} on X: ${post.text.slice(0, 80)}`}>
    {video && (playing || !picture) ? <div className="social-external-video"><VideoPlayer source={{ kind: 'video', item: video }} /></div>
      : picture && !failed ? <div className="social-post-picture" style={{ aspectRatio: '1.6' }}><img src={picture} alt={photo?.altText || ''} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} />{video && <button type="button" className="social-video-play" onClick={() => setPlaying(true)} aria-label="Play the video"><Play size={20} fill="currentColor" aria-hidden="true" /></button>}</div> : null}
    <div className="social-post-body">
      <header className="social-by"><Avatar author={{ did: '', handle: post.author.username || '', displayName: name }} size={28} /><strong title={post.author.username ? `@${post.author.username}` : undefined}>{name}</strong><PostTime iso={post.createdAt} /></header>
      <p className="social-post-text">{post.text}{post.textTruncated && url ? <> <a className="social-full-post" href={url} target="_blank" rel="noreferrer noopener">Full post on X</a></> : null}</p>
      {post.hashtags.length > 0 && <p className="social-x-tags">{post.hashtags.slice(0, 5).map((tag) => `#${tag.replace(/^#+/, '')}`).join(' ')}</p>}
      <footer className="social-actions">
        {metrics?.replyCount ? <span>{counted(metrics.replyCount, 'reply', 'replies')}</span> : null}{metrics?.likeCount ? <span>{counted(metrics.likeCount, 'like')}</span> : null}
        <span className="social-actions-end">{url && <a href={url} target="_blank" rel="noopener noreferrer" title="Open on X"><ArrowUpRight size={15} strokeWidth={1.5} aria-hidden="true" /><span className="sr-only">Open on X</span></a>}
          <span className="social-lean" title="Accounts you follow on X are not in the app's source catalogue">Not rated</span><PlatformMark platform="x" /></span>
      </footer>
    </div>
  </article>;
}

type Panel = 'newsletters' | 'disclosures' | 'x-sources' | null;
type XState = 'idle' | 'loading' | 'ready' | 'unavailable';

/** The other sources and the page's own actions, in one menu (owner, 26 Nov 2026: "put the more sources thing into like a
 * menu"). Choosing one never reads a provider by itself, except X · Following, whose row says that each read is billed. */
function SourcesMenu({ free, enhance, enhancing, onFree, xState, xCount, onLoadX, onPanel, onOpenExternalApps }: { free: boolean; enhance(): void; enhancing: boolean; onFree(on: boolean): void; xState: XState; xCount: number; onLoadX(): void; onPanel(panel: Exclude<Panel, null>): void; onOpenExternalApps(app?: 'reddit'): void }) {
  const [open, setOpen] = useState(false), ownerWindow = useOwnerWindow();
  const root = useRef<HTMLDivElement | null>(null), trigger = useRef<HTMLButtonElement | null>(null), menu = useRef<HTMLDivElement | null>(null);
  useCloseOnOutside(root, open, () => setOpen(false));
  useEffect(() => { if (open) menu.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')?.focus(); }, [open]);
  const pick = (action: () => void) => { setOpen(false); trigger.current?.focus(); action(); };
  const keys = (event: React.KeyboardEvent) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const items = [...(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') || [])], at = items.indexOf(ownerWindow.document.activeElement as HTMLButtonElement);
    event.preventDefault(); items[(at + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
  };
  const xDetail = xState === 'loading' ? 'Loading posts…' : xState === 'ready' ? `${xCount} posts in the stream · read again (billed)` : 'Loads posts into the stream · each read bills your X account';
  return <div className="social-sources" ref={root}>
    <button type="button" ref={trigger} className="ge-btn ge-btn-icon" aria-haspopup="menu" aria-expanded={open} aria-label="More sources" title="More sources" onClick={() => setOpen((value) => !value)}><Ellipsis size={17} strokeWidth={1.5} aria-hidden="true" /></button>
    {open && <div className="social-sources-menu ge-side-surface" role="menu" aria-label="More sources" ref={menu} onKeyDown={keys}>
      <button type="button" role="menuitem" className="ge-side-item" onClick={() => pick(() => onFree(!free))}>
        <ProviderGlyph provider="x" /><span><strong>X · Public posts</strong><small>{free ? 'On · free, without an account · press to turn off' : 'Free, without an account'}</small></span></button>
      <button type="button" role="menuitem" className="ge-side-item" onClick={() => pick(() => onPanel('x-sources'))}>
        <ProviderGlyph provider="x" /><span><strong>Edit public X sources</strong><small>Choose the accounts used for public posts</small></span></button>
      {free && <button type="button" role="menuitem" className="ge-side-item" disabled={enhancing} onClick={() => pick(enhance)}>
        <ProviderGlyph provider="x" /><span><strong>Enrich public X posts</strong><small>One billed API search · up to 30 publisher posts · uses X Bearer Token</small></span></button>}
      <button type="button" role="menuitem" className="ge-side-item" disabled={xState === 'loading'} onClick={() => pick(onLoadX)}>
        <ProviderGlyph provider="x" /><span><strong>X · Following</strong><small>{xDetail}</small></span></button>
      <button type="button" role="menuitem" className="ge-side-item" onClick={() => pick(() => onPanel('newsletters'))}>
        <ProviderGlyph provider="gmail" /><span><strong>Gmail newsletters</strong><small>Off by default · subjects from senders you choose</small></span></button>
      <button type="button" role="menuitem" className="ge-side-item" onClick={() => pick(() => onPanel('disclosures'))}>
        <Landmark className="social-sources-icon" strokeWidth={1.5} aria-hidden="true" /><span><strong>Public disclosures</strong><small>Congress trading and lobbying filings</small></span></button>
      <button type="button" role="menuitem" className="ge-side-item" onClick={() => pick(() => onOpenExternalApps('reddit'))}>
        <ProviderGlyph provider="reddit" /><span><strong>Reddit</strong><small>Needs Reddit access · connect it in External Apps</small></span></button>
      <button type="button" role="menuitem" className="ge-side-item" onClick={() => pick(() => onOpenExternalApps())}>
        <ArrowUpRight className="social-sources-icon" strokeWidth={1.5} aria-hidden="true" /><span><strong>External Apps</strong><small>Your own Bluesky, X, Gmail and the rest</small></span></button>
    </div>}
  </div>;
}

/** A post from another platform, rendered by its owner. Not rated in the source catalogue, so a side filter leaves it out. */
export type SocialExtraPost = { key: string; platform: 'x'; createdAt: string; hasLink: boolean; node: React.ReactNode };
/** Bluesky's turn is left, centre, right; another platform's post takes every fourth place. */
const EXTRA_EVERY = 3;
type StreamItem = { kind: 'bluesky'; post: Post } | { kind: 'extra'; extra: SocialExtraPost };
export function composeSocialStream(posts: Post[], extras: SocialExtraPost[], page: number, lastPage: boolean): StreamItem[] {
  const slots = Math.ceil(posts.length / EXTRA_EVERY), mine = extras.slice(page * slots, lastPage ? undefined : (page + 1) * slots);
  const items: StreamItem[] = [];
  posts.forEach((post, index) => {
    items.push({ kind: 'bluesky', post });
    if ((index + 1) % EXTRA_EVERY === 0 && mine.length) items.push({ kind: 'extra', extra: mine.shift()! });
  });
  return [...items, ...mine.map((extra) => ({ kind: 'extra' as const, extra }))];
}
/** By time, for the views that are in order of time. A post without a time keeps its place after the others. */
const byTime = (posts: Post[], extras: SocialExtraPost[]): StreamItem[] => [...posts.map((post) => ({ kind: 'bluesky' as const, post })), ...extras.map((extra) => ({ kind: 'extra' as const, extra }))]
  .sort((a, b) => (b.kind === 'bluesky' ? b.post.createdAt : b.extra.createdAt).localeCompare(a.kind === 'bluesky' ? a.post.createdAt : a.extra.createdAt));

type FollowingCursor = { token: string; revision: string };
/** The people the operator follows on Bluesky, read with their own account. */
export function useFollowing(active: boolean, revision?: string) {
  const [posts, setPosts] = useState<Post[]>([]), [cursor, setCursor] = useState<FollowingCursor | null>(null), [state, setState] = useState<'idle' | 'loading' | 'ready' | 'not_connected' | 'failed'>('idle'), [error, setError] = useState(''), [more, setMore] = useState(false), [turn, setTurn] = useState(0);
  const fresh = useRef(false), owner = useRef<AbortController | null>(null);
  const known = useRef<string | null>(null), rejected = useRef<string | null>(null);
  useEffect(() => onConnectorChange('bluesky', () => {
    owner.current?.abort();
    known.current = null;
    setPosts([]); setCursor(null); setMore(false); setError(''); setState('idle');
    setTurn(value => value + 1);
  }), []);
  useEffect(() => { known.current = null; setPosts([]); setCursor(null); }, [revision]);
  const read = async (at: FollowingCursor | null, signal: AbortSignal, again = false) => {
    // Global Feed learns the revision on page one. Pin both the cursor and
    // later refreshes, even when the last page had no continuation.
    const expected = at?.revision ?? revision ?? known.current;
    const query = new URLSearchParams({ ...(at ? { cursor: at.token } : {}), ...(again ? { refresh: '1' } : {}) });
    const response = await fetch(`/api/social/bluesky/following?${query}`, { credentials: 'same-origin', signal,
      headers: expected ? { 'X-Account-Revision': expected } : {} });
    const body = await response.json().catch(noJson);
    signal.throwIfAborted();
    const issued = response.headers.get('X-Account-Revision');
    if (expected && (response.status === 409 || (response.ok && issued !== expected))) {
      // Retire open details and reread account state, at most once for a
      // rejected revision. A disconnected first read needs no retry.
      if (rejected.current !== expected && (known.current || body.problem !== 'not_connected')) {
        rejected.current = expected;
        notifyConnectorChange('bluesky');
      }
      if (response.ok) throw Error('The Bluesky account could not be confirmed. Read the posts again.');
    }
    if (!response.ok || !Array.isArray(body.posts)) throw Object.assign(Error(body.error || 'Bluesky did not answer.'), { problem: body.problem });
    if (!issued) throw Error('The Bluesky account could not be confirmed. Read the posts again.');
    known.current = issued; rejected.current = null;
    const token = typeof body.cursor === 'string' ? body.cursor : '';
    return { posts: body.posts as Post[], cursor: token ? { token, revision: issued } : null };
  };
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController(); owner.current = controller; setState('loading'); setMore(false);
    const again = fresh.current; fresh.current = false;
    read(null, controller.signal, again).then((value) => { if (controller.signal.aborted) return; setPosts(value.posts); setCursor(value.cursor); setError(''); setState('ready'); })
      .catch((reason) => { if (controller.signal.aborted) return; setPosts([]); setCursor(null); setError(reason instanceof Error ? reason.message : 'Bluesky did not answer.'); setState(reason?.problem === 'not_connected' ? 'not_connected' : 'failed'); });
    return () => controller.abort();
  }, [active, turn, revision]);
  const next = () => {
    const signal = owner.current?.signal; if (!cursor || !signal || signal.aborted || more || state !== 'ready') return;
    setMore(true);
    read(cursor, signal).then((value) => { if (signal.aborted) return; setPosts((current) => { const held = new Set(current.map((post) => post.id)); return [...current, ...value.posts.filter((post) => !held.has(post.id))]; }); setCursor(value.cursor); setError(''); })
      .catch((reason) => { if (!signal.aborted) setError(reason instanceof Error ? reason.message : 'Bluesky did not answer.'); }).finally(() => { if (!signal.aborted) setMore(false); });
  };
  return { posts, setPosts, state, error, hasMore: Boolean(cursor), loadingMore: more, next, again: () => { fresh.current = true; setTurn((value) => value + 1); } };
}

type View = 'talked' | 'newest' | 'article' | 'people';
const VIEWS: Array<[View, string]> = [['talked', 'Everyone talks about'], ['newest', 'Newest'], ['article', 'With an article'], ['people', 'People I follow']];
type Networks = { bluesky: boolean; x: boolean };
const isNetworks = (value: unknown): value is Networks => { const held = value as Networks | null; return typeof held?.bluesky === 'boolean' && typeof held.x === 'boolean' && (held.bluesky || held.x); };
const NETWORKS_KEY = 'global-feed:social-networks-v2';
/** "@name" in the search field, the way to a person on X. */
const typedName = (query: string) => query.match(/^@([A-Za-z0-9_]{1,15})$/)?.[1];
const isView = (value: unknown): value is View => VIEWS.some(([id]) => id === value);

/** Social: one page of posts from publishers on every side, the stories they all post about, and search (owner,
 * 20 Dec 2026: the approved drawing). Bluesky and, once the operator turns it on, public X posts answer from the
 * server's last read as one shelf (23 Dec 2026). The operator's own X account is a supplement: it is read only when they
 * ask, because X bills each read, and its posts are not saved to Memory from here. */
export default function GlobalFeedSocial({ client = externalAppsClient, onOpenExternalApps, onSearchFeed }: Props) {
  const viewChosen = useRef(readPlace('global-feed:social-view', isView) !== undefined);
  const [view, setView] = useRememberedState<View>('global-feed:social-view', 'talked', isView);
  const [side, setSide] = useState<Lean | null>(null), [handle, setHandle] = useState<string | null>(null), [lead, setLead] = useState<string | null>(null), [expandedLead, setExpandedLead] = useState<string | null>(null);
  const explicitNetworks = useRef(readPlace(NETWORKS_KEY, isNetworks));
  const [shown, setShown] = useState<Networks>(() => explicitNetworks.current || { bluesky: true, x: false }), [person, setPerson] = useState<string | null>(null), [xProblem, setXProblem] = useState('');
  const selectNetworks = (next: Networks) => { explicitNetworks.current = next; writePlace(NETWORKS_KEY, next); setShown(next); };
  // X without an account: its posts join the shelf. `onShelf` is whether the shelf has a network to show.
  const reading = useXReading(), free = reading?.on === true, xOn = shown.x && free, onShelf = shown.bluesky || xOn, networks = useMemo<Array<'bluesky' | 'x'>>(() => [...(shown.bluesky ? ['bluesky' as const] : []), ...(xOn || !shown.bluesky && shown.x ? ['x' as const] : [])], [shown.bluesky, shown.x, xOn]);
  useEffect(() => { if (free && !explicitNetworks.current) setShown(current => ({ ...current, x: true })); }, [free]);
  useEffect(() => { if (xOn && !viewChosen.current) { setView('newest'); viewChosen.current = true; } }, [xOn, setView]);
  const [text, setText] = useState(''), [asked, setAsked] = useState({ query: '', turn: 0 });
  const [open, setOpen] = useState<Post | null>(null), [panel, setPanel] = useState<Panel>(null);
  const [xPosts, setXPosts] = useState<XPost[]>([]), [xState, setXState] = useState<XState>('idle'), [xMessage, setXMessage] = useState(''), [xFound, setXFound] = useState<{ query: string; posts: XPost[]; message: string } | null>(null);
  const xOwner = useRef<AbortController | null>(null), xTurn = useRef(0), stream = useRef<HTMLDivElement | null>(null), field = useRef<HTMLInputElement | null>(null);
  const openWindow = useAppStore((state) => state.openWindow), record = (objectId: string) => openWindow('files', 'Unified Files', { objectId });
  useEffect(() => onConnectorChange('bluesky', () => {
    setOpen(null);
    setAsked({ query: '', turn: 0 });
  }), []);
  const people = view === 'people';
  const shelf = useShelf({ view: view === 'talked' ? 'talked' : 'newest', side, handle, links: view === 'article', networks, xRevision: xOn ? reading?.revision : undefined }, !people && onShelf), following = useFollowing(people && shown.bluesky), xPeople = useXPosts(people && xOn, reading?.people || [], person);
  const search = useSocialSearch(text, asked.query, asked.turn, networks.join(','), `${shelf.x?.postCount ?? ''}:${shelf.x?.retrievedAt ?? ''}`, xOn ? reading?.revision : undefined), searching = search.query.length > 0;
  const { columns, width } = useColumns(stream);
  useEffect(() => {
    const stop = () => {
      xTurn.current += 1;
      xOwner.current?.abort();
      xOwner.current = null;
    };
    const release = onConnectorChange('x', () => {
      stop();
      // Public X sources and Bluesky have independent owners. A new paid
      // account read always needs a fresh operator action.
      setXPosts([]); setXFound(null); setXState('idle'); setXMessage('');
    });
    return () => { release(); stop(); };
  }, []);

  /** One billed X read. Both checks before it are local connector state, so an account that is off costs nothing. */
  const readX = async (read: (signal: AbortSignal, revision: string) => Promise<{ posts: XPost[]; warnings: unknown[] }>, done: (posts: XPost[], message: string) => void) => {
    xOwner.current?.abort();
    const controller = new AbortController(), id = ++xTurn.current; xOwner.current = controller;
    const late = () => controller.signal.aborted || id !== xTurn.current;
    // A connection may have changed since the previous read. The last account's posts are never shown while this one is checked.
    setXPosts([]); setXFound(null); setXState('loading'); setXMessage('');
    const refuse = (message: string) => { setXState('unavailable'); setXMessage(message); };
    try {
      const [connection, settings] = await Promise.all([client.xStatus(controller.signal), client.xReadSettings(controller.signal, { includeRevision: true })]);
      if (late()) return;
      if (!connection.connected) return refuse('Connect X in External Apps to load public posts here.');
      if (!settings.readEnabled || !settings.followingEnabled) return refuse('Enable X reads in External Apps before loading this feed.');
      if (!settings.readRevision) return refuse('X access could not be confirmed. Check the account in External Apps.');
      const result = await read(controller.signal, settings.readRevision);
      if (late()) return;
      setXState('ready'); done(uniqueSocialPosts(result.posts, 20), result.warnings.length ? 'X returned a partial result.' : !result.posts.length ? 'X returned no posts.' : '');
    } catch (error) { if (!late()) refuse(readErrorMessage(error)); }
    finally { if (id === xTurn.current) xOwner.current = null; }
  };
  const enhancement = useXEnhancement(reading, free, () => {
    if (!shown.x) selectNetworks({ ...shown, x: true });
    else shelf.reconcile();
  });
  const turnX = (on: boolean) => { setXProblem(''); if (on) selectNetworks({ ...shown, x: true }); turnXReading(on).catch((reason) => setXProblem(reason instanceof Error ? reason.message : 'The choice could not be saved.')); };
  const followTyped = (name: string) => { setXProblem(''); void (async () => { if (!free) await turnXReading(true); await followOnX(name); selectNetworks({ ...shown, x: true }); setPerson(null); choose('people'); })().catch((reason) => setXProblem(reason instanceof Error ? reason.message : 'X did not answer.')); };
  const loadX = () => { selectNetworks({ ...shown, x: true }); void readX((signal, revision) => client.xTimeline({ limit: 20 }, signal, revision), (posts, message) => { setXPosts(posts); setXMessage(message); }); };
  const searchX = () => { const query = search.query; selectNetworks({ ...shown, x: true }); void readX((signal, revision) => client.xSearch({ query }, signal, revision), (posts, message) => setXFound({ query, posts, message })); };

  const extras = useMemo<SocialExtraPost[]>(() => xPosts.map((post) => ({ key: `x:${post.id}`, platform: 'x', createdAt: post.createdAt || '', hasLink: post.links.length > 0, node: <XPostCard post={post} /> })), [xPosts]);
  const rated = (post: Post) => post.bias !== 'not rated';
  /** The people followed on both networks, by time; one person alone when it is chosen. */
  const peoplePosts = useMemo(() => { const mine = person ? [] : shown.bluesky ? following.posts : [], theirs = xOn ? xPeople.posts : []; return theirs.length ? [...mine, ...theirs].sort((a, b) => b.createdAt.localeCompare(a.createdAt)) : mine; }, [person, shown.bluesky, xOn, following.posts, xPeople.posts]);
  const sidePosts = useMemo(() => people ? peoplePosts.filter((post) => !side || (rated(post) && post.lean === side)) : shelf.posts, [people, peoplePosts, shelf.posts, side]);
  const followed = useMemo(() => ({ left: 0, center: 0, right: 0, ...Object.fromEntries((['left', 'center', 'right'] as const).map((lean) => [lean, peoplePosts.filter((post) => rated(post) && post.lean === lean).length])) }), [peoplePosts]);
  const stories = view === 'talked' && onShelf && !side ? shelf.stories : [], story: SocialStory | undefined = stories.find((item) => item.id === lead) || stories[0];
  const storyRoom = columns >= 3 || columns * width >= 740 ? 3 : 2, storyExpanded = Boolean(story && expandedLead === story.id);
  const items = useMemo<StreamItem[]>(() => {
    const inStory = new Set(story ? storyLeadPosts(story, storyRoom, storyExpanded).map(post => post.id) : []), posts = onShelf ? sidePosts.filter((post) => !inStory.has(post.id)) : [], known = new Set([...inStory, ...posts.map(post => post.id)]);
    // A post that both ways brought stands once.
    const mine = shown.x && !side && !handle && !person ? extras.filter((extra) => !known.has(extra.key) && (view !== 'article' || extra.hasLink)) : [];
    return !onShelf ? mine.map((extra) => ({ kind: 'extra' as const, extra })) : view === 'talked' ? composeSocialStream(posts, mine, 0, true) : mine.length ? byTime(posts, mine) : posts.map((post) => ({ kind: 'bluesky' as const, post }));
  }, [sidePosts, extras, shown.x, onShelf, side, handle, person, view, story, storyRoom, storyExpanded]);
  const cards = useMemo<Array<StreamItem | { kind: 'story'; story: SocialStory }>>(() => { const others = stories.filter((item) => item !== story); return [...others.map((item) => ({ kind: 'story' as const, story: item })), ...items]; }, [items, stories, story]);
  const both = people && xOn, settled = (value: string) => value === 'loading' || value === 'idle';
  const state = !people ? shelf.state : !both ? following.state : !shown.bluesky || following.state === 'not_connected' || following.state === 'failed' ? xPeople.state : settled(following.state) || settled(xPeople.state) ? 'loading' : 'ready';
  const error = people ? (following.state === 'failed' && shown.bluesky ? following.error : both && xPeople.state === 'failed' ? xPeople.error : '') : shelf.error;
  const hasMore = people ? (shown.bluesky && !person && following.hasMore) || (both && xPeople.hasMore) : shelf.hasMore, loadingMore = people ? following.loadingMore || xPeople.loadingMore : shelf.loadingMore;
  const again = () => { if (!people) shelf.again(); else { if (shown.bluesky) following.again(); if (both) xPeople.again(); } }, next = () => { if (!people) shelf.next(); else { if (shown.bluesky && !person) following.next(); if (both) xPeople.next(); } };
  // Only posts of the shelf that are on screen are reported as seen (and so join Memory).
  const seenKey = useMemo(() => [searching ? search.found || search.loaded : null, items, story], [searching, search.found, search.loaded, items, story]);
  useSeenPosts(stream, seenKey);

  const submit = () => { if (search.query) setAsked((current) => ({ query: search.query, turn: current.turn + 1 })); };
  const clear = () => { setText(''); setAsked({ query: '', turn: 0 }); setXFound(null); field.current?.focus(); };
  const choose = (next: View) => { viewChosen.current = true; setView(next); setHandle(null); setPerson(null); setLead(null); setExpandedLead(null); clearSearch(); stream.current?.scrollTo({ top: 0 }); };
  const clearSearch = () => { setText(''); setAsked({ query: '', turn: 0 }); setXFound(null); };
  // At least one network stays on: pressing the last one turns to the other.
  const toggle = (network: 'bluesky' | 'x') => { const next = { ...shown, [network]: !shown[network] }; selectNetworks(next.bluesky || next.x ? next : { bluesky: network !== 'bluesky', x: network !== 'x' }); setOpen(null); setHandle(null); };
  const publicStatus = xOn && !people ? shelf.x : undefined;
  const xNote = xProblem || (shown.x && (xState === 'loading' ? 'Loading X account posts…' : xMessage));
  const silent = people ? xPeople.silent : shelf.accounts.filter((account) => account.error).map((account) => account.publisher), name = typedName(search.query);
  const panelName = panel === 'newsletters' ? 'Gmail newsletters' : panel === 'x-sources' ? 'Public X sources' : 'Public disclosures';
  const dock = open ? <PostView post={open} onClose={() => setOpen(null)} onRecord={record} docked />
    : panel ? <section className="social-dock social-source-panel ge-card" role="region" aria-label={panelName}>
        <header className="social-sheet-bar"><strong>{panelName}</strong><button type="button" className="ge-btn ge-btn-icon" onClick={() => setPanel(null)} aria-label={`Close ${panelName}`}><X size={17} strokeWidth={1.5} /></button></header>
        <div className="social-sheet-scroll">{panel === 'newsletters' ? <GlobalFeedNewsletters client={client} onOpenExternalApps={() => onOpenExternalApps()} /> : panel === 'x-sources' ? <XSourceList reading={reading} /> : <Suspense fallback={<p className="social-note">Opening disclosures…</p>}><QuiverSignals /></Suspense>}</div></section>
    : null;

  const switches = <div className="social-networks" role="group" aria-label="Networks">
    <button type="button" aria-pressed={shown.bluesky} aria-label="Bluesky" title={shown.bluesky ? 'Hide Bluesky posts' : 'Show Bluesky posts'} onClick={() => toggle('bluesky')}><ProviderGlyph provider="bluesky" /></button>
    <button type="button" aria-pressed={shown.x} aria-label="X" title={shown.x ? 'Hide X posts' : 'Show X posts'} onClick={() => toggle('x')}><ProviderGlyph provider="x" /></button></div>;
  const results = <SocialSearchResults search={search} side={side} columns={columns} selected={open?.id} onOpen={setOpen} onSubmit={submit} onTopic={(tag) => { setText(`#${tag}`); field.current?.focus(); }}
    further={<>{name && !reading?.people.some((entry) => entry.handle.toLowerCase() === name.toLowerCase()) && <button type="button" className="ge-btn ge-btn-small" title={free ? undefined : 'Turns on public X posts, read without an account through FxEmbed, and follows this person here'} onClick={() => followTyped(name)}>Follow @{name} on X here</button>}
      {shown.x && <button type="button" className="ge-btn ge-btn-small" disabled={xState === 'loading'} onClick={searchX}>Search X (bills your X account)</button>}
      {onSearchFeed && <button type="button" className="ge-btn ge-btn-small" onClick={() => onSearchFeed(search.query)}>Search all of Global Feed</button>}
      {search.found?.scope === 'collected' && <button type="button" className="ge-btn ge-btn-small" onClick={() => onOpenExternalApps('bluesky')}>Connect Bluesky to search every post</button>}</>}>
    {shown.x && xFound?.query === search.query && <section aria-label="Posts on X"><SectionHead title="Posts on X" note={counted(xFound.posts.length, 'post')} />{xFound.message && <p className="social-note" role="status">{xFound.message}</p>}
      <Columns items={xFound.posts} columns={columns}>{(post) => <XPostCard key={post.id} post={post} />}</Columns></section>}
    {shown.x && (xState === 'loading' || xState === 'unavailable') && <p className="social-note" role="status">{xState === 'loading' ? 'Searching X…' : xMessage}</p>}
    {xProblem && <p className="social-note" role="alert">{xProblem}</p>}
  </SocialSearchResults>;

  return <section className="social-feed" aria-label="Social Feed">
    {free && enhancement.notice}
    <div className="social-top">
      <form className="social-search" role="search" onSubmit={(event) => { event.preventDefault(); submit(); }}>
        <Search size={16} strokeWidth={1.5} aria-hidden="true" />
        <input ref={field} value={text} onChange={(event) => { setText(event.target.value); if (!event.target.value.trim()) clearSearch(); }} onKeyDown={(event) => { if (event.key === 'Escape' && text) { event.preventDefault(); clear(); } }} placeholder={width && columns === 1 && width < 420 ? 'Search' : 'Search posts, people and topics'} aria-label="Search posts, people and topics" autoComplete="off" spellCheck={false} />
        {text && <button type="button" className="ge-btn ge-btn-icon social-clear" onClick={clear} aria-label="Clear the search"><X size={16} strokeWidth={1.5} aria-hidden="true" /></button>}
        {switches}
      </form>
      <BalanceBar counts={people ? (state === 'ready' ? followed : undefined) : shelf.balance} side={side} onSide={(next) => { setSide(next); setHandle(null); }} />
      <div className="social-views">
        <nav className="ge-tabs" aria-label="Posts">{VIEWS.map(([id, label]) => <button key={id} type="button" className="ge-tab" aria-current={view === id && !searching ? 'page' : undefined} onClick={() => choose(id)}>{label}</button>)}</nav>
        <span className="social-views-end">
          <button type="button" className="ge-btn ge-btn-icon" onClick={again} disabled={state === 'loading'} aria-label={xOn ? 'Read the posts again' : 'Read Bluesky again'} title={xOn ? 'Read the posts again' : 'Read Bluesky again'}><RefreshCw size={16} strokeWidth={1.5} aria-hidden="true" className={state === 'loading' ? 'social-spin' : ''} /></button>
          <SourcesMenu free={free} enhance={enhancement.open} enhancing={enhancement.disabled} onFree={turnX} xState={xState} xCount={xPosts.length} onLoadX={loadX} onPanel={(next) => { setOpen(null); setPanel(next); }} onOpenExternalApps={onOpenExternalApps} /></span>
      </div>
      {publicStatus && <div className="social-provider-status" aria-label="Public X status">
        <span role="status"><ProviderGlyph provider="x" /> <span>{publicStatus.state === 'reading' ? 'Reading public X sources…' : publicStatus.state === 'failed' ? publicStatus.error || 'Public X sources are unavailable.' :
          publicStatus.postCount === undefined ? 'Public X posts available' : `${counted(publicStatus.postCount, 'public post')} collected`}
          {publicStatus.answered !== undefined && publicStatus.total !== undefined && ` · ${publicStatus.answered}/${publicStatus.total} sources answered`}
          {publicStatus.pending && publicStatus.state !== 'reading' && ' · checking remaining sources'}
          {publicStatus.cached && ' · includes previously collected posts'}
          {publicStatus.retryAfter && ` · provider cooldown until ${new Date(publicStatus.retryAfter).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`}</span></span>
        <button type="button" className="ge-btn ge-btn-small" onClick={() => shelf.retry('x')} aria-label="Retry public X">Retry X</button>
        <button type="button" className="ge-btn ge-btn-small" onClick={() => { setOpen(null); setPanel('x-sources'); }}>Sources</button>
      </div>}
      {shown.bluesky && shelf.bluesky?.state !== undefined && shelf.bluesky.state !== 'ready' && !people && <div className="social-provider-status" aria-label="Bluesky status">
        <span role="status"><ProviderGlyph provider="bluesky" />{shelf.bluesky.state === 'reading' ? 'Reading Bluesky sources…' : 'Bluesky sources are unavailable.'}</span>
        <button type="button" className="ge-btn ge-btn-small" onClick={() => shelf.retry('bluesky')}>Retry Bluesky</button>
      </div>}
      {people && xOn && !searching && <XPeople people={reading?.people || []} only={person} onOnly={setPerson} />}
      {side && !people && !searching && <PublisherChips publishers={shelf.accounts.filter((account) => account.lean === side)} handle={handle} onHandle={setHandle} />}
    </div>
    <div className={`social-page${dock ? ' is-docked' : ''}`}>
      <div className="social-stream" ref={stream} role="region" aria-label="Social posts">
        {searching ? results : <>
          {error && onShelf && <SocialNotice art="ripple" title={error} alert><button type="button" className="ge-btn" onClick={again}>Try again</button></SocialNotice>}
          {shown.x && reading && !free && xState === 'idle' && <XTurnOn onAccount={loadX} />}
          {xNote && <p className="social-note" role="status">{xNote}</p>}
          {!people && !side && !handle && <SocialShared />}
          {people && shown.bluesky && following.state === 'not_connected' && !(xOn && reading!.people.length) && <SocialNotice art="water" title="See the people you follow" text="Connect your free Bluesky account. Everyone talks about and Newest need no account."><button type="button" className="ge-btn ge-btn-primary" onClick={() => onOpenExternalApps('bluesky')}>Connect Bluesky</button>{!shown.x && <button type="button" className="ge-btn" onClick={() => toggle('x')}>Follow people on X</button>}</SocialNotice>}
          {(state === 'loading' || (!people && xOn && !shown.bluesky && shelf.x?.state === 'reading')) && !sidePosts.length && onShelf && <LoadingSkeleton label={shown.bluesky ? 'Loading Bluesky posts' : 'Loading X posts'} shape="cards" count={columns * 2} />}
          {story && <StoryLead key={story.id} story={story} room={storyRoom} selected={open?.id} expanded={storyExpanded} onExpand={() => setExpandedLead(storyExpanded ? null : story.id)} onOpen={setOpen} />}
          {cards.length > 0 && <Columns items={cards} columns={columns}>{(item) => item.kind === 'bluesky'
            ? <PostCard key={item.post.id} post={item.post} onOpen={setOpen} selected={open?.id === item.post.id} platformMark />
            : item.kind === 'story' ? <StoryCard key={`story:${item.story.id}`} story={item.story} onOpen={() => { setLead(item.story.id); stream.current?.scrollTo({ top: 0 }); }} />
            : <React.Fragment key={item.extra.key}>{item.extra.node}</React.Fragment>}</Columns>}
          {onShelf && state === 'ready' && !sidePosts.length && !story && !(xOn && !people && shelf.x?.state !== 'ready') && <p className="social-empty">{people ? (side ? 'Nobody you follow here is a rated publisher on this side.' : both && !shown.bluesky && !reading!.people.length ? 'Follow someone on X in the field above. Their public posts then stand here.' : 'The people you follow have no posts yet.') : handle ? 'This publisher has no post here now.' : 'No post matches. Show every side again, or choose Newest.'}</p>}
          {onShelf && hasMore && <button type="button" className="ge-btn social-more" disabled={loadingMore || !people && shelf.settling} onClick={next}>{loadingMore ? 'Loading more posts…' : !people && shelf.settling ? 'Checking sources before loading more…' : 'Show more posts'}</button>}
          {onShelf && sidePosts.length > 0 && (!people || silent.length > 0) && <p className="social-foot">{!people && `${xOn ? 'Side counts use catalogue-rated sources. Newest orders available posts by time.' : 'Each side gives the same number of posts. The side comes from the app’s source ratings.'} ${xOn ? 'Posts' : 'Bluesky posts'} that you see are kept in your Memory${xPosts.length ? '; posts from your X account are not' : ''}.${xOn ? ' Public X posts use FxEmbed and any results you requested from the X API.' : ''}`}{silent.length > 0 && ` Not answering now: ${silent.join(', ')}.`}</p>}
        </>}
      </div>
      {dock}
    </div>
  </section>;
}
