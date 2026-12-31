import { noJson } from '../../../shared/noJson';
import { biasWords } from '../../../shared/sourceRatingWords';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useOwnerWindow } from '../../../platform/windows/ownerWindow';
import { ArrowUpRight, Database, Play, X } from 'lucide-react';
import { useAppStore } from '../../../store/useAppStore';
import { ProviderGlyph } from '../../external-apps/ui/WorkspacePrimitives';
import { useSeenRecords } from './useSeenRecords';
import { followOnX, unfollowOnX, useXReading } from './xReading';
import './social.css';
import LoadingSkeleton from '../../../shared/ui/LoadingSkeleton';

/** Social posts and one opened post, shared by Global Feed › Social, External Apps › Bluesky, the feed search and the
 * Timeline (owner, 20 Dec 2026: the approved drawings). Shapes from /api/social/bluesky (server: blueskyFeed.ts). */
type Piece = { text: string; link?: string; mention?: string; tag?: string };
export type Author = { did: string; handle: string; displayName: string; avatar?: string };
export type Lean = 'left' | 'center' | 'right';
export type Post = { id: string; url: string; handle: string; publisher: string; lean: Lean; bias: string; text: string; createdAt: string; likes: number; reposts: number; replies: number; quotes?: number;
  author?: Author; pieces?: Piece[]; images?: Array<{ thumb: string; fullsize: string; alt: string; aspect?: number }>; video?: { thumbnail?: string; playlist: string; aspect?: number; alt?: string };
  link?: { url: string; title: string; description?: string; thumb?: string }; quote?: { uri: string; url: string; author: Author; text: string; createdAt?: string; image?: string }; objectId?: string;
  /** The shared article's record in Unified Memory. */
  articleId?: string;
  /** Only in the operator's own timeline: who passed it on, what it answers, and the operator's own marks. */
  repostedBy?: string; replyingTo?: { displayName: string; text: string }; liked?: string; reposted?: string;
  /** An X post (server: xFeed.ts); without it the post is from Bluesky. `answersName`: whom it answers. `sensitive`: X
   * marks its pictures as sensitive, and they are left out. */
  platform?: 'x'; views?: number; sensitive?: boolean; answersName?: string };
export const networkOf = (post: Pick<Post, 'platform'>) => post.platform === 'x' ? 'X' : 'Bluesky';
type ThreadNode = { post: Post; replies: ThreadNode[] };
type Thread = { post: Post; parents: Post[]; replies: ThreadNode[]; likes: Author[]; reposts: Author[]; quotes: Post[]; problems: string[]; /** X: the way to the next answers. */ cursor?: string };

export const compact = (value: number) => value >= 1_000_000 ? `${(value / 1_000_000).toFixed(1)}M` : value >= 1000 ? `${(value / 1000).toFixed(value >= 10_000 ? 0 : 1)}K` : String(value);
export const counted = (value: number, one: string, many = `${one}s`) => `${compact(value)} ${value === 1 ? one : many}`;
/** A missing or unreadable time stays missing. */
export const ago = (iso?: string) => { const at = Date.parse(iso || ''); if (!Number.isFinite(at)) return ''; const minutes = Math.max(0, Math.round((Date.now() - at) / 60_000)); return minutes < 1 ? 'now' : minutes < 60 ? `${minutes} min` : minutes < 1440 ? `${Math.round(minutes / 60)} h` : new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); };
export function PostTime({ iso }: { iso?: string }) { const text = ago(iso); return text ? <time dateTime={iso} title={new Date(iso!).toLocaleString()}>{text}</time> : null; }
export const siteOf = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; } };
/** Publishers often post their headline as the text; the link card then repeats it (found natively, 24 Nov 2026). */
const words = (value: string) => value.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ').trim();
export const repeatsText = (text: string, title: string) => { const said = words(text), headline = words(title); return !headline || said.includes(headline); };
const embedUrl = (uri: string) => { const match = uri.match(/^at:\/\/(did:[^/]+)\/app\.bsky\.feed\.post\/([A-Za-z0-9]+)$/); return match ? `https://embed.bsky.app/embed/${match[1]}/app.bsky.feed.post/${match[2]}` : null; };
/** Opens a shared article in the app's own reader, with the publisher's address kept. */
export function useOpenStory() {
  const openWindow = useAppStore((state) => state.openWindow);
  return (story: { url: string; title: string; source?: string; pubDate?: string }) => openWindow('reader', 'Article Reader', { link: story.url, url: story.url, title: story.title, source: story.source || siteOf(story.url), ...(story.pubDate ? { pubDate: story.pubDate } : {}) }, { width: 1000, height: 700 });
}

export function Avatar({ author, size = 40, lean }: { author?: Author; size?: number; lean?: Lean }) {
  const [failed, setFailed] = useState(false);
  const name = (author?.displayName || author?.handle || '').trim(), letters = (name.match(/[\p{L}\p{N}]+/gu) || ['?']).slice(0, 2).map((word) => [...word][0]).join('').toUpperCase();
  return author?.avatar && !failed ? <img className="social-avatar" src={author.avatar} alt="" width={size} height={size} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} style={{ '--avatar-size': `${size}px` } as React.CSSProperties} />
    : <span className="social-avatar social-avatar-letter social-avatar-lean" data-lean={lean} aria-hidden="true" style={{ '--avatar-size': `${size}px` } as React.CSSProperties}>{letters}</span>;
}

/** An address that the network cut short with dots reads as its site; a whole one goes without its first signs. */
const linkWords = (piece: { text: string; link?: string }) => { if (/(…|\.\.\.)$/.test(piece.text.trim())) try { return new URL(piece.link!).hostname.replace(/^www\./, ''); } catch { /* the words as they came */ } return piece.text.replace(/^https?:\/\/(www\.)?/, ''); };
/** The post's words with the network's own markup: full links, mentions and hashtags. Links open outside the app. */
export function PostText({ post }: { post: Pick<Post, 'text' | 'pieces'> }) {
  const pieces = post.pieces?.length ? post.pieces : [{ text: post.text }];
  if (!pieces.some((piece) => piece.text.trim())) return null;
  return <p className="social-post-text">{pieces.map((piece, index) => piece.link
    ? <a key={index} href={piece.link} target="_blank" rel="noopener noreferrer" onClick={(event) => event.stopPropagation()}>{linkWords(piece)}</a>
    : piece.mention ? <span key={index} className="social-mention">{piece.text}</span>
    : piece.tag ? <span key={index} className="social-tag">{piece.text}</span> : <React.Fragment key={index}>{piece.text}</React.Fragment>)}</p>;
}

/** Pictures of an opened post: every one, each opens at full size. */
function PostMedia({ post }: { post: Post }) {
  const images = post.images || [], openStory = useOpenStory();
  return <>
    {images.length > 0 && <div className="social-images" data-count={Math.min(images.length, 4)}>{images.slice(0, 4).map((image, index) =>
      <a key={index} href={image.fullsize} target="_blank" rel="noopener noreferrer" aria-label={image.alt ? `Open image: ${image.alt}` : 'Open image'}>
        <img src={image.fullsize} alt={image.alt} loading="lazy" referrerPolicy="no-referrer" style={images.length === 1 && image.aspect ? { aspectRatio: String(Math.max(0.6, Math.min(image.aspect, 2))) } : undefined} />
      </a>)}</div>}
    {post.link && <button type="button" className="social-link-card" onClick={() => openStory({ url: post.link!.url, title: post.link!.title || post.link!.url, pubDate: post.createdAt })}>
      {post.link.thumb && <img src={post.link.thumb} alt="" loading="lazy" referrerPolicy="no-referrer" />}
      <span>{post.link.title && !repeatsText(post.text, post.link.title) && <strong>{post.link.title}</strong>}
        {post.link.description && !repeatsText(post.text, post.link.description) && <em>{post.link.description}</em>}<small>{siteOf(post.link.url)}</small></span></button>}
    {post.quote && <QuotedPost quote={post.quote} />}
  </>;
}
function SensitiveNote() { return <p className="social-passed">X marks the pictures of this post as sensitive, so they are left out.</p>; }
function QuotedPost({ quote }: { quote: NonNullable<Post['quote']> }) {
  return <a className="social-quote" href={quote.url} target="_blank" rel="noopener noreferrer" onClick={(event) => event.stopPropagation()}>
    <p><strong>{quote.author.displayName}</strong> {quote.text}</p>{quote.image && <img src={quote.image} alt="" loading="lazy" referrerPolicy="no-referrer" />}</a>;
}

/** The picture at the top of a post card, edge to edge: the post's own pictures, its video's still or the shared
 * article's picture. A picture that does not load leaves no empty frame. */
export function PostPicture({ post }: { post: Post }) {
  const [failed, setFailed] = useState(false), images = (post.images || []).slice(0, 4);
  const single = post.video?.thumbnail ? { src: post.video.thumbnail, alt: post.video.alt || '', aspect: post.video.aspect || 16 / 9 }
    : images.length === 1 ? { src: images[0].thumb, alt: images[0].alt, aspect: images[0].aspect || 1.5 }
    : !images.length && post.link?.thumb ? { src: post.link.thumb, alt: '', aspect: 1.91 } : null;
  if (failed || (!single && images.length < 2 && !post.video)) return null;
  if (!single && images.length > 1) return <div className="social-post-pictures" data-count={images.length}>{images.map((image, index) => <img key={index} src={image.thumb} alt={image.alt} loading="lazy" referrerPolicy="no-referrer" />)}</div>;
  return <div className="social-post-picture" style={{ aspectRatio: String(Math.max(0.9, Math.min(single?.aspect || 16 / 9, 2))) }}>
    {single && <img src={single.src} alt={single.alt} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} />}
    {post.video && <span className="social-video-play" aria-hidden="true"><Play size={20} fill="currentColor" /></span>}</div>;
}
/** The visible height of the nearest scrolling ancestor, so a docked post fills the view beside the feed
 * and stays in place while the feed scrolls (External Apps and Global Feed scroll in different containers). */
export function useScrollerHeight(anchor: React.RefObject<HTMLElement | null>, active: boolean) {
  const [height, setHeight] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (!active) return;
    let scroller = anchor.current?.parentElement || null;
    while (scroller && !/(auto|scroll)/.test(window.getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
    if (!scroller) return;
    const target = scroller, update = () => setHeight(target.clientHeight);
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update); observer.observe(target);
    return () => observer.disconnect();
  }, [anchor, active]);
  return height;
}

/** Bluesky posts that were on screen join Memory; the rule is shared with videos (useSeenRecords). */
export function useSeenPosts(container: React.RefObject<HTMLElement | null>, posts: unknown[] | undefined) {
  useSeenRecords(container, posts, { endpoint: '/api/social/bluesky/seen', attribute: 'data-post-id' });
}

/** The platform's own mark beside the bias label (owner, 26 Nov 2026: "have the logo of the app somewhere, like next to
 * lean left"). Shown in the mixed Social stream; the Bluesky-only views leave it out. */
export function PlatformMark({ platform }: { platform: 'bluesky' | 'x' }) {
  const name = platform === 'x' ? 'X' : 'Bluesky';
  return <span className="social-platform" data-platform={platform} title={`From ${name}`}><ProviderGlyph provider={platform} /><span className="sr-only">{`From ${name}`}</span></span>;
}

/** The side of the publisher in the app's source ratings. Nobody is rated by this app's guess: others say "Not rated". */
export function SideLabel({ post, quiet = false }: { post: Pick<Post, 'lean' | 'bias'>; quiet?: boolean }) {
  const rated = biasWords(post.bias);
  // Among the people the operator follows most are not publishers; there a missing rating says nothing.
  if (!rated && quiet) return null;
  return <span className="social-lean" data-lean={rated ? post.lean : undefined} title={rated ? "The publisher's rating in the app's source catalogue" : 'This account is not in the app\'s source catalogue'}>{rated || 'Not rated'}</span>;
}

/** One post: its picture sits above the text, or beside it in a mixed grid row; in a list (`row`) the portrait stands
 * at the left. Pressing it opens the post with its conversation. `actions` are the operator's own (reply, like). */
export function PostCard({ post, onOpen, selected = false, platformMark = false, row = false, quiet = false, actions, stage }: { post: Post; onOpen(post: Post): void; selected?: boolean; platformMark?: boolean; row?: boolean; quiet?: boolean; actions?: React.ReactNode; stage?: React.ReactNode }) {
  const author = post.author || { did: '', handle: post.handle, displayName: post.publisher }, openStory = useOpenStory();
  const title = post.link?.title && !repeatsText(post.text, post.link.title) ? post.link.title : '';
  const story = post.link ? () => openStory({ url: post.link!.url, title: post.link!.title || post.text.slice(0, 200), pubDate: post.createdAt }) : null;
  const press = (event: React.SyntheticEvent, act: () => void) => { event.stopPropagation(); act(); };
  const notes = <>
    {post.repostedBy && <p className="social-passed">{post.repostedBy} passed it on</p>}
    {post.answersName && <p className="social-passed">Answers {post.answersName}</p>}
    {post.replyingTo && <div className="social-quote"><p><strong>{post.replyingTo.displayName}</strong> {post.replyingTo.text}</p></div>}</>;
  const foot = <footer className="social-actions">
    {post.replies > 0 && <span>{counted(post.replies, 'reply', 'replies')}</span>}{row && post.reposts > 0 && <span>{counted(post.reposts, 'repost')}</span>}{post.likes > 0 && <span>{counted(post.likes, 'like')}</span>}{actions}
    <span className="social-actions-end">{row && story ? <button type="button" className="social-open-story" onClick={(event) => press(event, story)}>Open the story</button> : <SideLabel post={post} quiet={quiet} />}{platformMark && <PlatformMark platform={post.platform || 'bluesky'} />}</span></footer>;
  return <article className={`social-post${row ? ' is-row' : ' ge-card'}${selected ? ' is-open' : ''}`} data-post-id={post.id} tabIndex={0} aria-current={selected || undefined} aria-label={`${post.publisher}: ${post.text.slice(0, 80)}`} onClick={() => onOpen(post)} onKeyDown={(event) => { if (event.key === 'Enter' && event.target === event.currentTarget) onOpen(post); }}>
    {row ? <>
      <Avatar author={author} size={46} lean={biasWords(post.bias) ? post.lean : undefined} />
      <div className="social-post-body">
        <header className="social-by"><strong title={post.handle ? `@${post.handle}` : undefined}>{post.publisher}</strong><PostTime iso={post.createdAt} />{biasWords(post.bias) && story && <SideLabel post={post} />}</header>
        {notes}
        <PostText post={post} />
        {(post.images?.length || post.video) ? <div className="social-row-picture"><PostPicture post={post} /></div> : null}
        {story && <button type="button" className="social-link-card" onClick={(event) => press(event, story)}>{post.link!.thumb && !post.images?.length && !post.video && <img src={post.link!.thumb} alt="" loading="lazy" referrerPolicy="no-referrer" />}
          <span><strong>{post.link!.title || siteOf(post.link!.url)}</strong><small>{siteOf(post.link!.url)}{post.articleId ? ' · In your Memory' : ''}</small></span></button>}
        {post.quote && <QuotedPost quote={post.quote} />}
        {post.sensitive && <SensitiveNote />}
        {foot}
      </div>
    </> : <>
      {stage || <PostPicture post={post} />}
      <div className="social-post-body">
        <header className="social-by"><Avatar author={author} size={28} lean={biasWords(post.bias) ? post.lean : undefined} /><strong title={post.handle ? `@${post.handle}` : undefined}>{post.publisher}</strong><PostTime iso={post.createdAt} /></header>
        {notes}
        <PostText post={post} />
        {post.quote && <QuotedPost quote={post.quote} />}
        {post.sensitive && <SensitiveNote />}
      </div>
      {story && <button type="button" className="social-post-link" onClick={(event) => press(event, story)}><span>{title || 'Read the article'}</span><small>{siteOf(post.link!.url)}{post.articleId ? ' · In your Memory' : ''}</small></button>}
      {foot}
    </>}
  </article>;
}

function Replies({ nodes, depth = 0 }: { nodes: ThreadNode[]; depth?: number }) {
  return <ol className="social-replies" data-depth={depth}>{nodes.map((node) => <li key={node.post.id}>
    <div className="social-reply"><Avatar author={node.post.author} size={32} /><div><header className="social-by"><strong title={`@${node.post.handle}`}>{node.post.author?.displayName || node.post.handle}</strong><PostTime iso={node.post.createdAt} /></header>
      <PostText post={node.post} /><PostMedia post={node.post} />
      <footer className="social-actions">{node.post.replies > 0 && <span>{counted(node.post.replies, 'reply', 'replies')}</span>}{node.post.likes > 0 && <span>{counted(node.post.likes, 'like')}</span>}
        <span className="social-actions-end"><a href={node.post.url} target="_blank" rel="noopener noreferrer" title={`Open on ${networkOf(node.post)}`}><ArrowUpRight size={14} strokeWidth={1.5} aria-hidden="true" /><span className="sr-only">Open on {networkOf(node.post)}</span></a></span></footer></div></div>
    {node.replies.length > 0 && <Replies nodes={node.replies} depth={depth + 1} />}</li>)}</ol>;
}

/** The video plays in Bluesky's own embed, which reports its height to the page. */
function BlueskyEmbed({ uri }: { uri: string }) {
  const src = embedUrl(uri), frame = useRef<HTMLIFrameElement | null>(null), [height, setHeight] = useState(560);
  useEffect(() => {
    const listen = (event: MessageEvent) => { if (event.origin === 'https://embed.bsky.app' && event.source === frame.current?.contentWindow && Number(event.data?.height) > 0) setHeight(Math.min(1400, Number(event.data.height))); };
    window.addEventListener('message', listen); return () => window.removeEventListener('message', listen);
  }, []);
  return src ? <iframe ref={frame} className="social-embed" src={src} title="Post on Bluesky with its video" style={{ height }} loading="lazy" sandbox="allow-scripts allow-same-origin allow-popups" /> : null;
}

/** An X video is a file of its own, so it plays in the page. */
function FilmFile({ video, name }: { video: NonNullable<Post['video']>; name: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <p className="social-note" role="status">The video does not play here. Open the post on X to see it.</p>;
  return <video className="social-embed" src={video.playlist} poster={video.thumbnail} controls playsInline preload="none" aria-label={`Video by ${name}`} style={{ aspectRatio: String(Math.max(0.6, Math.min(video.aspect || 16 / 9, 2.2))) }} onError={() => setFailed(true)} />;
}
/** Follows the author of an X post in this app; X itself is not told. */
function FollowOnX({ handle }: { handle: string }) {
  const reading = useXReading(), [busy, setBusy] = useState(false), [error, setError] = useState('');
  if (!reading?.on || !handle) return null;
  const known = reading.people.some((person) => person.handle.toLowerCase() === handle.toLowerCase());
  const press = () => { setBusy(true); setError(''); (known ? unfollowOnX(handle) : followOnX(handle)).catch((reason) => setError(reason instanceof Error ? reason.message : 'X did not answer.')).finally(() => setBusy(false)); };
  return <><button type="button" className="ge-btn ge-btn-small" aria-pressed={known} disabled={busy} title={known ? 'Take this person off the list of people you follow here' : 'Shows this person’s posts under People I follow. Only this app keeps the list.'} onClick={press}>{known ? 'Following' : 'Follow here'}</button>{error && <span className="social-note" role="alert">{error}</span>}</>;
}

/** A post with its conversation. Docked (owner, 24 Nov 2026: the sheet blocked and dimmed the feed): it sits beside the
 * feed, which keeps scrolling and stays searchable; nothing is covered. The full-screen sheet remains for hosts without room. */
export function PostView({ post, onClose, onRecord, docked = false, height, actions }: { post: Post; onClose(): void; onRecord(objectId: string): void; docked?: boolean; height?: number | null; actions?: React.ReactNode }) {
  const [thread, setThread] = useState<Thread | null>(null), [error, setError] = useState(''), [tab, setTab] = useState<'replies' | 'reposts' | 'likes' | 'quotes'>('replies');
  const panel = useRef<HTMLElement | null>(null), ownerWindow = useOwnerWindow(), [more, setMore] = useState(false), x = post.platform === 'x', network = networkOf(post);
  const address = `/api/social/${x ? 'x' : 'bluesky'}/thread?uri=${encodeURIComponent(post.id)}`;
  useEffect(() => {
    const owner = new AbortController(); setThread(null); setError(''); setTab('replies'); setMore(false);
    fetch(address, { signal: owner.signal, credentials: 'same-origin' })
      .then(async (response) => { const body = await response.json().catch(noJson); if (!response.ok) throw Error(body.error || `${network} is unavailable.`);
        // A reply without the conversation's lists is shown as an error, never allowed to break the window.
        if (!body?.post || !['parents', 'replies', 'likes', 'reposts', 'quotes', 'problems'].every((key) => Array.isArray(body[key]))) throw Error(`${network} returned a conversation this app cannot read.`);
        setThread(body); })
      .catch((reason) => { if (!owner.signal.aborted) setError(reason instanceof Error ? reason.message : `${network} is unavailable.`); });
    panel.current?.focus({ preventScroll: true });
    return () => owner.abort();
  }, [post.id, address, network]);
  /** The next answers on X, at the end of those shown. */
  const further = () => {
    const cursor = thread?.cursor, of = post.id; if (!cursor || more) return;
    setMore(true); setError('');
    fetch(`${address}&cursor=${encodeURIComponent(cursor)}`, { credentials: 'same-origin' }).then(async (response) => { const body = await response.json().catch(noJson); if (!response.ok || !Array.isArray(body.replies)) throw Error(body.error || 'X did not return more replies.'); return body as Pick<Thread, 'replies' | 'cursor'>; })
      .then((next) => setThread((held) => { if (!held || held.post.id !== of) return held; const seen = new Set(held.replies.map((node) => node.post.id)), added = next.replies.filter((node) => !seen.has(node.post.id)); return { ...held, replies: [...held.replies, ...added], cursor: added.length ? next.cursor : undefined }; }))
      .catch((reason) => setError(reason instanceof Error ? reason.message : 'X did not return more replies.')).finally(() => setMore(false));
  };
  useEffect(() => { const key = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); }; ownerWindow.addEventListener('keydown', key); return () => ownerWindow.removeEventListener('keydown', key); }, [onClose, ownerWindow]);
  const shown = thread?.post || post, author = shown.author || { did: '', handle: shown.handle, displayName: shown.publisher };
  // X shows nobody who liked a post, and the posts that quote it cannot be read without an account: both stay figures.
  const tabs = ([['replies', 'Replies', shown.replies], ['reposts', 'Reposts', shown.reposts], ['likes', 'Likes', shown.likes], ['quotes', 'Quotes', shown.quotes || 0]] as const).filter(([id]) => !x || id === 'replies' || id === 'reposts');
  const figures = x ? [shown.likes ? counted(shown.likes, 'like') : '', shown.quotes ? counted(shown.quotes, 'quote') : '', shown.views ? counted(shown.views, 'view') : ''].filter(Boolean).join(' · ') : '';
  const content = <>
      <header className="social-sheet-bar"><strong>Post</strong><button type="button" className="ge-btn ge-btn-icon" onClick={onClose} aria-label="Close the post"><X size={17} strokeWidth={1.5} /></button></header>
      <div className="social-sheet-scroll">
        {thread?.parents.map((parent) => <div key={parent.id} className="social-parent"><Avatar author={parent.author} size={28} /><div><strong>{parent.author?.displayName || parent.handle}</strong><PostText post={parent} /></div></div>)}
        <article className="social-focus">
          <header><Avatar author={author} size={46} lean={biasWords(shown.bias) ? shown.lean : undefined} /><div><strong>{shown.publisher}</strong><span className="social-handle">@{shown.handle}</span></div>
            <SideLabel post={shown} /></header>
          <PostText post={shown} />
          {shown.answersName && <p className="social-passed">Answers {shown.answersName}</p>}
          {shown.video && !x ? <BlueskyEmbed uri={shown.id} /> : <>{shown.video && <FilmFile key={shown.id} video={shown.video} name={shown.publisher} />}<PostMedia post={shown} /></>}
          {shown.sensitive && <SensitiveNote />}
          {Number.isFinite(Date.parse(shown.createdAt)) && <p className="social-focus-time">{new Date(shown.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}{figures && ` · ${figures}`}</p>}
          <div className="social-focus-links">{actions}{x && <FollowOnX key={shown.handle} handle={shown.handle} />}
            {shown.url && <a className="ge-btn ge-btn-small" href={shown.url} target="_blank" rel="noopener noreferrer">Open on {network}<ArrowUpRight size={13} strokeWidth={1.5} aria-hidden="true" /></a>}
            {shown.objectId && <button type="button" className="ge-btn ge-btn-small" onClick={() => onRecord(shown.objectId!)}><Database size={13} strokeWidth={1.5} aria-hidden="true" />Saved to Memory</button>}
            {(shown.articleId || post.articleId) && <button type="button" className="ge-btn ge-btn-small" onClick={() => onRecord((shown.articleId || post.articleId)!)}>Article in Memory</button>}
          </div>
        </article>
        <nav className="social-tabs ge-tabs" aria-label="Conversation">{tabs.map(([id, label, total]) => <button key={id} type="button" className="ge-tab" aria-pressed={tab === id} onClick={() => setTab(id)}>{label}<small>{compact(total)}</small></button>)}</nav>
        {!thread && !error && <LoadingSkeleton label="Loading the conversation" className="social-skeleton-list" count={3} height={118} />}
        {error && <p className="social-note" role="alert">{error}</p>}
        {thread && tab === 'replies' && (thread.replies.length ? <><Replies nodes={thread.replies} />{thread.cursor && <button type="button" className="ge-btn social-more" disabled={more} onClick={further}>{more ? 'Loading more replies…' : 'Show more replies'}</button>}</> : <p className="social-note">{x && shown.replies ? 'X did not hand over the replies to this post. Open it on X to read them.' : 'No replies yet.'}</p>)}
        {thread && (tab === 'likes' || tab === 'reposts') && (() => { const people = tab === 'likes' ? thread.likes : thread.reposts;
          return thread.problems.includes(tab) ? <p className="social-note" role="alert">{network} did not return the {tab} just now.</p>
            : people.length ? <ul className="social-people">{people.map((person) => <li key={person.did || person.handle}><a href={x ? `https://x.com/${person.handle}` : `https://bsky.app/profile/${person.handle}`} target="_blank" rel="noopener noreferrer"><Avatar author={person} size={34} /><span><strong>{person.displayName}</strong><small>@{person.handle}</small></span></a></li>)}</ul>
            : <p className="social-note">None yet.</p>; })()}
        {thread && tab === 'quotes' && (thread.quotes.length ? <div className="social-quote-list">{thread.quotes.map((quote) => <div key={quote.id} className="social-reply"><Avatar author={quote.author} size={30} /><div><header className="social-by"><strong title={`@${quote.handle}`}>{quote.author?.displayName || quote.handle}</strong><PostTime iso={quote.createdAt} /></header><PostText post={quote} /></div></div>)}</div>
          : <p className="social-note">No quotes yet.</p>)}
        {thread && <p className="social-sheet-foot">{x ? 'Read from X just now, without an account, through FxEmbed.' : "Read from Bluesky's public API just now."} The post and its replies are kept in Unified Memory.</p>}
      </div>
  </>;
  if (docked) return <section ref={panel} tabIndex={-1} className="social-dock ge-card" role="region" aria-label={`Post by ${shown.publisher}`} style={height ? { height: Math.max(320, height - 2) } : undefined}>{content}</section>;
  return <div className="social-sheet-backdrop" onClick={onClose}>
    <section ref={panel} tabIndex={-1} className="social-sheet" role="dialog" aria-modal="true" aria-label={`Post by ${shown.publisher}`} onClick={(event) => event.stopPropagation()}>{content}</section>
  </div>;
}
