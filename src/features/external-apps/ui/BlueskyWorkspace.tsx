import { onConnectorChange } from '../../../platform/connectorChanges';
import { noJson } from '../../../shared/noJson';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, Search, X } from 'lucide-react';
import { useAppStore } from '../../../store/useAppStore';
import { useRememberedState } from '../../../platform/rememberedPlace';
import LoadingSkeleton from '../../../shared/ui/LoadingSkeleton';
import { Avatar, counted, PostCard, PostTime, PostView, useSeenPosts, type Author, type Lean, type Post } from '../../global-feed/ui/GlobalFeedBluesky';
import { useFollowing } from '../../global-feed/ui/GlobalFeedSocial';
import { BalanceBar, Columns, PublisherChips, SocialNotice, useColumns, useShelf } from '../../global-feed/ui/socialShelf';
import { SocialSearchResults, useSocialSearch } from '../../global-feed/ui/socialSearch';
import { ProviderGlyph } from './WorkspacePrimitives';
import { BlueskyComposer, blueskyPost, type SentPost } from './BlueskyComposer';
import { BlueskyAccountCard, BlueskyLists, type Account } from './BlueskySetup';
import './bluesky.css';

type ConnectionState = 'checking' | 'connected' | 'disconnected' | 'unavailable';
type Profile = { handle: string; displayName: string; avatar?: string; banner?: string; description?: string; following: number; followers: number; posts: number };
/** One reply, mention or message from the app's inbox. The same fields as a row of the inbox (HubItem), so its rows fit as
 * they are. For a reply or a mention `place.id` is the address of that post (at://…) and `place.name` what they did
 * ("replied to you"); for a message `place.id` is the conversation. `replyingTo` is the operator's own text, if known. */
export type BlueskyNotice = { id: string; owner?: string; place: { id: string; name: string }; from: { id: string; name: string; avatarUrl?: string }; text: string; at: string; url?: string; read?: boolean; canReply?: boolean; replyingTo?: string };
export type BlueskyInboxView = { replies: BlueskyNotice[]; messages: BlueskyNotice[]; note?: string;
  /** Sends the answer to a message. Without it a message shows no answer box. */
  onAnswer?(item: BlueskyNotice, text: string): Promise<void>;
  /** Opens the whole conversation. */
  onOpen?(item: BlueskyNotice): void;
  onSeen?(ids: string[]): void };
type Props = { active?: boolean; inbox?: BlueskyInboxView; onConnectionChange?(state: ConnectionState): void;
  /** The header's slots. This page has its own search and buttons, so it leaves both empty. */
  searchTarget?: HTMLElement | null; controlsTarget?: HTMLElement | null };
type Tab = 'following' | 'balanced' | 'replies' | 'messages';
const isTab = (value: unknown): value is Tab => ['following', 'balanced', 'replies', 'messages'].includes(String(value));
/** The write box of a person without an account can be put away for good (owner, 24 Nov 2026: "we need the real estate").
 * "Connect account" in the page's top always stays. */
const BANNER_KEY = 'ge.bluesky.accountBanner';

const read = async <T,>(url: string, signal: AbortSignal): Promise<T> => { const response = await fetch(url, { credentials: 'same-origin', signal }), body = await response.json().catch(noJson); if (!response.ok) throw Error(body.error || 'Bluesky did not answer.'); signal.throwIfAborted();
  const revision = response.headers.get('X-Account-Revision');
  return (revision ? { ...body, revision } : body) as T;
};

/** Bluesky in External Apps (owner, 20 Dec 2026: the approved drawing): the operator's profile, the people they follow,
 * news from every side, replies and messages, a write box and search. Reading needs no account. Each post, reply, like and
 * repost is one press of the operator. */
export default function BlueskyWorkspace({ active = true, inbox, onConnectionChange }: Props) {
  const [account, setAccount] = useState<Account | null>(null), [revision, setRevision] = useState(0), [profile, setProfile] = useState<Profile | null>(null);
  const [chosen, setChosen] = useRememberedState<Tab | ''>('external-apps:bluesky-tab', '', (value): value is Tab | '' => value === '' || isTab(value));
  const [panel, setPanel] = useState<'account' | 'lists' | null>(null), [open, setOpen] = useState<Post | null>(null), [answering, setAnswering] = useState<string | null>(null), [sent, setSent] = useState<SentPost | null>(null), [problem, setProblem] = useState('');
  const [side, setSide] = useState<Lean | null>(null), [handle, setHandle] = useState<string | null>(null), [links, setLinks] = useState(false);
  const [searching, setSearching] = useState(false), [text, setText] = useState(''), [asked, setAsked] = useState({ query: '', turn: 0 });
  const [hidden, setHidden] = useState(() => { try { return localStorage.getItem(BANNER_KEY) === 'hidden'; } catch { return false; } });
  const [marks, setMarks] = useState<Record<string, { like?: string | null; repost?: string | null; busy?: boolean }>>({});
  const connected = Boolean(account?.connected), tabs: Array<[Tab, string, number]> = [['following', 'Following', 0], ['balanced', 'Balanced news', 0], ...(inbox && connected ? [['replies', 'Replies', inbox.replies.length], ['messages', 'Messages', inbox.messages.length]] as Array<[Tab, string, number]> : [])];
  const tab: Tab = chosen && tabs.some(([id]) => id === chosen) ? chosen : connected ? 'following' : 'balanced';
  const list = useRef<HTMLDivElement | null>(null), field = useRef<HTMLInputElement | null>(null), page = useRef<HTMLDivElement | null>(null);
  const { columns } = useColumns(list);
  const accountOwner = useRef<string | null>(null);
  const forget = () => {
    accountOwner.current = null;
    setOpen(null); setAnswering(null); setSent(null); setMarks({}); setProfile(null); setProblem('');
    setAsked({ query: '', turn: 0 });
  };
  useEffect(() => onConnectorChange('bluesky', () => {
    forget(); setAccount(null); setRevision(value => value + 1);
  }), []);
  const following = useFollowing(active && connected && tab === 'following', account?.revision), shelf = useShelf({ view: 'balanced', side, handle, links }, active && Boolean(account));
  const search = useSocialSearch(text, asked.query, asked.turn), found = searching && search.query.length > 0;
  const openWindow = useAppStore((state) => state.openWindow), record = (objectId: string) => openWindow('files', 'Unified Files', { objectId });
  useEffect(() => {
    if (!active) return;
    const owner = new AbortController();
    read<Account>('/api/social/bluesky/account', owner.signal).then((value) => {
      if (owner.signal.aborted) return;
      const identity = value.revision || value.handle;
      if (identity !== accountOwner.current) forget();
      accountOwner.current = identity;
      setAccount(value); onConnectionChange?.(value.connected ? 'connected' : 'disconnected'); setProfile(null);
      if (value.connected) read<{ profile: Profile | null }>('/api/social/bluesky/profile', owner.signal).then((answer) => { if (!owner.signal.aborted && accountOwner.current === identity) setProfile(answer.profile); }).catch(() => {});
    }).catch(() => { if (!owner.signal.aborted) { forget(); setAccount({ connected: false, handle: null, unknown: true }); onConnectionChange?.('unavailable'); } });
    return () => owner.abort();
    // The host gives a new function at each render; the state it reports does not depend on it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, revision]);
  useEffect(() => { if (searching) field.current?.focus(); }, [searching]);
  const notices = tab === 'replies' ? inbox?.replies : tab === 'messages' ? inbox?.messages : undefined, seenIds = notices?.filter((item) => !item.read).map((item) => item.id).join('\n') || '';
  useEffect(() => { if (active && seenIds) inbox?.onSeen?.(seenIds.split('\n')); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [active, seenIds]);
  const posts = tab === 'following' ? following.posts : tab === 'balanced' ? shelf.posts : [], feed = tab === 'following' ? following : shelf;
  const onScreen = useMemo(() => [found ? search.found || search.loaded : null, posts, columns], [found, search.found, search.loaded, posts, columns]);
  useSeenPosts(list, onScreen);

  const openAccount = () => { setOpen(null); setPanel('account'); };
  const stopSearch = () => { setSearching(false); setText(''); setAsked({ query: '', turn: 0 }); };
  const submit = () => { if (search.query) setAsked((current) => ({ query: search.query, turn: current.turn + 1 })); };
  const likeOf = (post: Post) => marks[post.id]?.like !== undefined ? marks[post.id].like : post.liked || null, repostOf = (post: Post) => marks[post.id]?.repost !== undefined ? marks[post.id].repost : post.reposted || null;
  const mark = async (kind: 'like' | 'repost', uri: string, held: string | null | undefined) => {
    const expected = accountOwner.current;
    setProblem(''); setMarks((current) => ({ ...current, [uri]: { ...current[uri], busy: true } }));
    try { const answer = await blueskyPost<{ record: string | null }>(kind, { uri, on: !held, ...(held ? { record: held } : {}) }, undefined, account?.revision); if (accountOwner.current !== expected) return; setMarks((current) => ({ ...current, [uri]: { ...current[uri], [kind]: answer.record, busy: false } })); }
    catch (error) { if (accountOwner.current !== expected) return; setMarks((current) => ({ ...current, [uri]: { ...current[uri], busy: false } })); setProblem(error instanceof Error ? error.message : 'Bluesky did not answer.'); }
  };
  const answered = (value: SentPost) => { setAnswering(null); setSent(value); if (tab === 'following') following.again(); };
  const actions = (post: Post) => connected ? <><button type="button" onClick={(event) => { event.stopPropagation(); setAnswering((current) => current === post.id ? null : post.id); }}>Reply</button>
    <button type="button" aria-pressed={Boolean(likeOf(post))} disabled={marks[post.id]?.busy} onClick={(event) => { event.stopPropagation(); void mark('like', post.id, likeOf(post)); }}>{likeOf(post) ? 'Liked' : 'Like'}</button></> : null;
  const answerBox = (uri: string, name: string, words: string) => answering === uri && <div className="bluesky-answer"><BlueskyComposer revision={account?.revision} replyTo={{ uri, name, text: words }} onSent={answered} onCancel={() => setAnswering(null)} /></div>;
  const card = (post: Post, row: boolean) => <div key={post.id} className={row ? 'bluesky-row' : 'bluesky-card'}><PostCard post={post} row={row} quiet={tab === 'following'} onOpen={(next) => { setPanel(null); setOpen(next); }} selected={open?.id === post.id} actions={actions(post)} />{answerBox(post.id, post.publisher, post.text)}</div>;
  const me: Author = { did: '', handle: profile?.handle || account?.handle || '', displayName: profile?.displayName || account?.handle || '', avatar: profile?.avatar };
  const dock = open ? <PostView post={open} onClose={() => setOpen(null)} onRecord={record} docked actions={connected ? <><button type="button" className="ge-btn ge-btn-small" onClick={() => setAnswering(open.id)}>Reply</button><button type="button" className="ge-btn ge-btn-small" aria-pressed={Boolean(likeOf(open))} disabled={marks[open.id]?.busy} onClick={() => void mark('like', open.id, likeOf(open))}>{likeOf(open) ? 'Liked' : 'Like'}</button>
      <button type="button" className="ge-btn ge-btn-small" aria-pressed={Boolean(repostOf(open))} disabled={marks[open.id]?.busy} onClick={() => void mark('repost', open.id, repostOf(open))}>{repostOf(open) ? 'Reposted' : 'Repost'}</button>{answerBox(open.id, open.publisher, open.text)}</> : undefined} />
    : panel === 'lists' ? <BlueskyLists publishers={shelf.accounts} onClose={() => setPanel(null)} />
    : panel === 'account' ? <BlueskyAccountCard account={account} onClose={() => setPanel(null)} onChanged={() => setRevision((value) => value + 1)} /> : null;

  return <div className="bluesky-host" ref={page}>
    <div className={`social-page bluesky-page${dock ? ' is-docked' : ''}`}>
      <div className="bluesky-scroll">
        <div className="bluesky-column">
          <header className="bluesky-head">
            <img className="bluesky-head-art" src={profile?.banner || '/art/water.avif'} data-own={profile?.banner ? '' : undefined} alt="" draggable={false} referrerPolicy="no-referrer" />
            <div className="bluesky-me">{connected ? <Avatar author={me} size={88} /> : <span className="bluesky-mark"><ProviderGlyph provider="bluesky" /></span>}
              <div><h2>{connected ? profile?.displayName || `@${account?.handle}` : 'Bluesky'}</h2><p>{!account ? 'Opening Bluesky' : account.unknown ? 'Your account did not answer. Balanced news needs none.' : !connected ? 'News from every side. No account needed.' : profile ? `${counted(profile.following, 'following', 'following')} · ${counted(profile.followers, 'follower')}` : `@${account.handle}`}</p></div>
              <div className="bluesky-me-end"><button type="button" className="ge-btn ge-btn-small" aria-expanded={panel === 'lists'} onClick={() => { setOpen(null); setPanel((current) => current === 'lists' ? null : 'lists'); }}>Edit lists</button>
                <button type="button" className={`ge-btn ge-btn-small${connected ? '' : ' ge-btn-primary'}`} aria-expanded={panel === 'account'} onClick={() => account?.unknown ? setRevision((value) => value + 1) : panel === 'account' ? setPanel(null) : openAccount()}>{connected ? 'Account' : account?.unknown ? 'Try again' : 'Connect account'}</button></div></div>
          </header>
          {searching ? <form className="social-search" role="search" onSubmit={(event) => { event.preventDefault(); submit(); }}><Search size={18} strokeWidth={1.5} aria-hidden="true" />
              <input ref={field} value={text} onChange={(event) => { setText(event.target.value); if (!event.target.value.trim()) setAsked({ query: '', turn: 0 }); }} onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); stopSearch(); } }} placeholder={connected ? 'Search Bluesky' : 'Search people and the posts here'} aria-label={connected ? 'Search Bluesky posts and people (press Enter)' : 'Search Bluesky people and the posts already read (press Enter)'} autoComplete="off" spellCheck={false} />
              <button type="button" className="ge-btn ge-btn-icon social-clear" onClick={stopSearch} aria-label="Close the search"><X size={16} strokeWidth={1.5} aria-hidden="true" /></button></form>
            : <div className="social-views"><nav className="ge-tabs" aria-label="Bluesky">{tabs.map(([id, label, count]) => <button key={id} type="button" className="ge-tab" aria-current={tab === id ? 'page' : undefined} onClick={() => { setChosen(id); setAnswering(null); }}>{label}{count > 0 && <small>{count}</small>}</button>)}</nav>
                <span className="social-views-end">{(tab === 'balanced' || (tab === 'following' && connected)) && <button type="button" className="ge-btn ge-btn-icon" onClick={feed.again} disabled={feed.state === 'loading'} aria-label="Read Bluesky again" title="Read Bluesky again"><RefreshCw size={16} strokeWidth={1.5} aria-hidden="true" className={feed.state === 'loading' ? 'social-spin' : ''} /></button>}
                  <button type="button" className="ge-btn ge-btn-icon bluesky-search-open" onClick={() => setSearching(true)} aria-label="Search Bluesky" title="Search Bluesky"><Search size={17} strokeWidth={1.5} aria-hidden="true" /></button></span></div>}
          {!found && account && !account.unknown && !connected && !hidden && panel !== 'account' && <div className="ge-composer bluesky-connect" role="region" aria-label="Bluesky account"><p><strong>Write a post…</strong>Reading needs no account. Connect your free account to post, to reply, to see the people you follow and to search all of Bluesky.</p>
            <div><button type="button" className="ge-btn ge-btn-primary" onClick={openAccount}>Connect</button><button type="button" className="ge-btn" onClick={() => { setHidden(true); try { localStorage.setItem(BANNER_KEY, 'hidden'); } catch { /* this session only */ } }}>Don't show again</button></div></div>}
          {!found && connected && (tab === 'following' || tab === 'balanced') && <BlueskyComposer revision={account?.revision} active={active} onSent={answered} />}
          {sent && <p className="bluesky-sent" role="status"><span>{sent.limited === false ? 'Posted. Bluesky did not set who can reply, so everyone can.' : 'Posted on Bluesky.'}</span><a href={sent.url} target="_blank" rel="noopener noreferrer">Open it</a><button type="button" className="ge-btn ge-btn-icon" aria-label="Close this message" onClick={() => setSent(null)}><X size={14} strokeWidth={1.5} /></button></p>}
          {problem && <p className="bluesky-sent" role="alert"><span>{problem}</span><button type="button" className="ge-btn ge-btn-icon" aria-label="Close this message" onClick={() => setProblem('')}><X size={14} strokeWidth={1.5} /></button></p>}
          {!found && tab === 'balanced' && <div className="bluesky-balance"><BalanceBar counts={shelf.balance} side={side} onSide={(next) => { setSide(next); setHandle(null); }} /><button type="button" className="ge-tab" aria-pressed={links} onClick={() => setLinks((value) => !value)}>With an article</button></div>}
          {!found && tab === 'balanced' && side && <PublisherChips publishers={shelf.accounts.filter((publisher) => publisher.lean === side)} handle={handle} onHandle={setHandle} />}
          <div className="bluesky-list" ref={list} role="region" aria-label={found ? undefined : tab === 'following' ? 'People you follow' : tab === 'balanced' ? 'Bluesky publishers' : tab === 'replies' ? 'Replies' : 'Messages'}>
            {found ? <SocialSearchResults search={search} side={null} columns={columns} selected={open?.id} onOpen={(post) => { setPanel(null); setOpen(post); }} onSubmit={submit} onTopic={(tag) => { setText(`#${tag}`); field.current?.focus(); }} further={search.found?.scope === 'collected' && <button type="button" className="ge-btn ge-btn-small" onClick={openAccount}>Connect your account to search every post</button>} />
              : notices ? <Notices kind={tab === 'messages' ? 'messages' : 'replies'} items={notices} note={inbox?.note} onAnswer={inbox?.onAnswer} onOpen={inbox?.onOpen} answering={answering} onAnswering={setAnswering} likes={marks} onLike={(uri) => void mark('like', uri, marks[uri]?.like)} answerBox={answerBox} onFind={(words) => openWindow('files', 'Unified Files', { query: words })} />
              : tab === 'following' && !connected ? (account?.unknown ? <SocialNotice art="ripple" title="Your account did not answer" text="The people you follow show here when it does. Balanced news needs no account."><button type="button" className="ge-btn ge-btn-primary" onClick={() => setRevision((value) => value + 1)}>Try again</button></SocialNotice> : account ? <SocialNotice art="ripple" title="See the people you follow" text="Connect your free Bluesky account. Balanced news needs no account."><button type="button" className="ge-btn ge-btn-primary" onClick={openAccount}>Connect account</button></SocialNotice> : null)
              : <>
                {feed.error && <SocialNotice art="ripple" title={feed.error} alert><button type="button" className="ge-btn" onClick={feed.again}>Try again</button></SocialNotice>}
                {!posts.length && ['loading', 'idle'].includes(feed.state) && <LoadingSkeleton label="Loading Bluesky posts" shape={columns > 1 ? 'cards' : 'media'} count={columns * 2} />}
                {posts.length > 0 && (columns > 1 ? <Columns items={posts} columns={columns}>{(post) => card(post, false)}</Columns> : <div className="ge-card bluesky-rows">{posts.map((post) => card(post, true))}</div>)}
                {!posts.length && feed.state === 'ready' && <p className="social-empty">{tab === 'following' ? 'The people you follow have no posts yet.' : 'No post matches. Show every side again, or switch off With an article.'}</p>}
                {feed.hasMore && <button type="button" className="ge-btn social-more" disabled={feed.loadingMore} onClick={feed.next}>{feed.loadingMore ? 'Loading more posts…' : 'Show more posts'}</button>}
              </>}
          </div>
        </div>
      </div>
      {dock}
    </div>
  </div>;
}

/** Replies and mentions, or messages, as the inbox gives them. */
function Notices({ kind, items, note, onAnswer, onOpen, answering, onAnswering, likes, onLike, answerBox, onFind }: { kind: 'replies' | 'messages'; items: BlueskyNotice[]; note?: string; onAnswer?: BlueskyInboxView['onAnswer']; onOpen?: BlueskyInboxView['onOpen']; answering: string | null; onAnswering(id: string | null): void; likes: Record<string, { like?: string | null; busy?: boolean }>; onLike(uri: string): void; answerBox(uri: string, name: string, words: string): React.ReactNode; onFind(words: string): void }) {
  return <>{note && <p className="social-note" role="status">{note}</p>}{items.length ? <div className="ge-card bluesky-rows">{items.map((item) => { const uri = item.place.id, post = kind === 'replies' && uri.startsWith('at://'); return <div className="bluesky-row" key={`${item.owner}:${item.id}`}>
    <article className="social-post is-row" aria-label={`${item.from.name}: ${item.text.slice(0, 80)}`}><Avatar author={{ did: item.from.id, handle: '', displayName: item.from.name, avatar: item.from.avatarUrl }} size={46} />
      <div className="social-post-body"><header className="social-by"><strong>{item.from.name}</strong>{kind === 'replies' && <span className="bluesky-did">{item.place.name}</span>}<PostTime iso={item.at} /></header>
        {item.replyingTo && <div className="social-quote"><p><strong>You</strong> {item.replyingTo}</p></div>}
        <p className="social-post-text">{item.text}</p>
        <footer className="social-actions">{item.canReply !== false && (post || onAnswer) && <button type="button" onClick={() => onAnswering(answering === uri ? null : uri)}>Reply</button>}{post && <button type="button" aria-pressed={Boolean(likes[uri]?.like)} disabled={likes[uri]?.busy} onClick={() => onLike(uri)}>{likes[uri]?.like ? 'Liked' : 'Like'}</button>}
          {onOpen && <button type="button" onClick={() => onOpen(item)}>Open</button>}{!onOpen && item.url && <a href={item.url} target="_blank" rel="noopener noreferrer">Open on Bluesky</a>}
          <span className="social-actions-end"><button type="button" className="social-open-story" onClick={() => onFind(`${item.replyingTo || ''} ${item.text}`.trim().slice(0, 200))}>Find it in Memory</button></span></footer></div></article>
    {post ? answerBox(uri, item.from.name, item.text) : answering === uri && onAnswer && <MessageAnswer name={item.from.name} onSend={(text) => onAnswer(item, text).then(() => onAnswering(null))} onCancel={() => onAnswering(null)} />}</div>; })}</div>
    : <p className="social-empty">{kind === 'replies' ? 'No new reply or mention.' : 'No new message.'}</p>}</>;
}
/** The answer to a private message; it goes to one person and is sent by Enter or the button. */
function MessageAnswer({ name, onSend, onCancel }: { name: string; onSend(text: string): Promise<void>; onCancel(): void }) {
  const [text, setText] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  return <form className="bluesky-answer" aria-label={`Answer ${name}`} onSubmit={(event) => { event.preventDefault(); if (!text.trim() || busy) return; setBusy(true); setError(''); onSend(text.trim()).catch((reason) => { setError(reason instanceof Error ? reason.message : 'The message was not sent.'); setBusy(false); }); }}>
    <div className="ge-composer ge-composer-line"><input autoFocus value={text} maxLength={1000} onChange={(event) => setText(event.target.value)} onKeyDown={(event) => { if (event.key === 'Escape') onCancel(); }} placeholder={`Answer ${name}…`} aria-label={`Your message to ${name}`} /><button type="button" className="ge-composer-quiet" onClick={onCancel}>Cancel</button><button type="submit" className="ge-btn ge-btn-primary ge-btn-small" disabled={busy || !text.trim()}>{busy ? 'Sending…' : 'Send'}</button></div>
    {error && <p className="social-note" role="alert">{error}</p>}</form>;
}
