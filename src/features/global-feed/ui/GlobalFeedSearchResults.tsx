import { noJson } from '../../../shared/noJson';
import { shownPublisher } from '../runtime/sources-review/newsPublisher';
import { leadSentences } from '../../../shared/wordLines';
import React, { useEffect, useRef, useState } from 'react';
import { FolderSearch, LoaderCircle, Play, Workflow, X } from 'lucide-react';
import { useAppStore } from '../../../store/useAppStore';
import { USE_IN_WORKFLOW, sendToWorkflow } from '../../automation/runtime/flowEntry';
import type { Article } from '../../../store/useNewsStore';
import type { VideoItem } from '../shared/videoFeed';
import { PostView, type Post } from './GlobalFeedBluesky';
import { postFromCard, videoFromCard, type RetainedCard as Card } from './retainedMediaCards';
import { sourceRatingWords } from '../../../shared/sourceRatingWords';
import PublisherMark from './PublisherMark';
import StoryPhoto from './StoryPhoto';
import { groupCoverage } from './searchCoverageGroups';
import './feedSearch.css';

/** Shapes from /api/global-feed/search (server: search/feedSearch.ts). */
type Team = { name: string; shortName: string; abbreviation: string; league: string; logo?: string };
type Found = { query: string; phrases: string[]; spellings: string[]; teams: Team[]; teamsReady: boolean; articles: Article[]; related?: Article[]; videos: Card[]; posts: Card[]; people: Card[]; more: Card[]; note: string };
type Group = 'all' | 'articles' | 'videos' | 'posts' | 'people' | 'more';
const GROUPS: Array<{ id: Exclude<Group, 'all'>; label: string }> = [
  { id: 'articles', label: 'Articles' }, { id: 'videos', label: 'Videos' }, { id: 'posts', label: 'Posts' }, { id: 'people', label: 'People & organizations' }, { id: 'more', label: 'Other records' },
];
const when = (iso?: string) => { const time = Date.parse(iso || ''); return Number.isFinite(time) ? new Date(time).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: new Date(time).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' }) : ''; };
const compact = (value?: number) => typeof value !== 'number' ? '' : value >= 1000 ? `${(value / 1000).toFixed(value >= 10_000 ? 0 : 1)}K` : String(value);

/** A post's figures in words, only those that it has. */
const counted = (stats: { replies?: number; reposts?: number; likes?: number }) => ([['reply', 'replies', stats.replies], ['repost', 'reposts', stats.reposts], ['like', 'likes', stats.likes]] as const).flatMap(([one, many, value]) => value ? [`${compact(value)} ${value === 1 ? one : many}`] : []).join(', ');

/** One search across every Global Feed tab (owner, 24 Nov 2026). Everything listed is already in Unified Memory;
 * each result opens where it belongs: an article in the Reader, a video in Watch, a post with its conversation,
 * a person or organization as its Memory record. */
export function GlobalFeedSearchResults({ query, submitted = false, onClose, onSearch, onOpenArticle, onOpenVideo, onOpenRecord }: {
  query: string; submitted?: boolean; onClose(): void; onSearch(query: string): void; onOpenArticle(article: Article): void; onOpenVideo(item: VideoItem): void; onOpenRecord(objectId: string): void;
}) {
  const [state, setState] = useState<{ kind: 'loading' } | { kind: 'ready'; found: Found } | { kind: 'failed'; message: string }>({ kind: 'loading' });
  const [group, setGroup] = useState<Group>('all'), [post, setPost] = useState<Post | null>(null), [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const owner = new AbortController();
    setState({ kind: 'loading' }); setGroup('all');
    fetch(`/api/global-feed/search?q=${encodeURIComponent(query)}`, { credentials: 'same-origin', signal: owner.signal })
      .then(async (response) => { const body = await response.json().catch(noJson); if (!response.ok) throw Error(body.error || 'Search is unavailable right now.'); return body as Found; })
      .then((found) => { if (!owner.signal.aborted) setState({ kind: 'ready', found }); })
      .catch((error) => { if (!owner.signal.aborted) setState({ kind: 'failed', message: error instanceof Error ? error.message : 'Search is unavailable right now.' }); });
    return () => owner.abort();
  }, [query, attempt]);
  // The news index receives this text. A restored or suggested query only searches retained records.
  const [fresh, setFresh] = useState<{ kind: 'idle' | 'loading' | 'failed' } | { kind: 'ready'; articles: Article[] }>({ kind: 'idle' }), freshOwner = useRef<AbortController | null>(null);
  const lookForNew = React.useCallback(() => {
    freshOwner.current?.abort();
    if (!submitted) { setFresh({ kind: 'idle' }); return; }
    const owner = freshOwner.current = new AbortController();
    setFresh({ kind: 'loading' });
    fetch(`/api/news/new-reports?watch=1&q=${encodeURIComponent(query)}`, { credentials: 'same-origin', signal: owner.signal })
      .then(async (response) => { const body = await response.json(); if (!response.ok) throw Error(body.error); return (Array.isArray(body.articles) ? body.articles : []) as Article[]; })
      .then((articles) => { if (!owner.signal.aborted) setFresh({ kind: 'ready', articles }); })
      .catch(() => { if (!owner.signal.aborted) setFresh({ kind: 'failed' }); });
  }, [query, submitted]);
  useEffect(() => { lookForNew(); return () => freshOwner.current?.abort(); }, [lookForNew]);
  const found = state.kind === 'ready' ? state.found : null;
  const key = (article: Article) => article.title.toLowerCase().replace(/[^a-z0-9]+/g, '');
  const known = new Set([...(found?.articles || []), ...(found?.related || [])].map(key));
  const newReports = fresh.kind === 'ready' ? fresh.articles.filter((article, index, all) => !known.has(key(article)) && all.findIndex((other) => key(other) === key(article)) === index) : [];
  // One story told by several publishers is one row: the first report in rank order leads, and the others are named
  // under it, each opening its own article (tester, 7 Dec 2026). Every report stays reachable; nothing is merged.
  const card = (item: Article) => { const lead = leadSentences(item.contentSnippet, 160), rating = sourceRatingWords(item); return <button type="button" onClick={() => onOpenArticle(item)}>
    <StoryPhoto article={item} className="feed-search-photo" />
    <span className="feed-search-text"><strong>{item.title}</strong>{lead && <span>{lead}</span>}<small className="feed-search-by"><PublisherMark article={item} missing="none" /><b>{shownPublisher(item)}</b>{when(item.pubDate) && <span>{when(item.pubDate)}</span>}{rating && <span>{rating}</span>}</small></span></button>; };
  const articleList = (list: Article[], stories = Infinity) => <ul className="feed-search-articles">{groupCoverage(list).slice(0, stories).map(({ lead, also }) => <li key={lead.id}>
    {card(lead)}
    {also.length > 0 && <p className="feed-search-also"><span>Also reported by</span>{also.map((item) => <button key={item.id} type="button" title={item.title} aria-label={`${shownPublisher(item) || 'Another publisher'}: ${item.title}`} onClick={() => onOpenArticle(item)}>{shownPublisher(item) || 'another publisher'}{item.pubDate ? ` · ${when(item.pubDate)}` : ''}</button>)}</p>}
  </li>)}</ul>;
  const articleStories = found ? groupCoverage(found.articles).length : 0;
  const counts: Record<Exclude<Group, 'all'>, number> = { articles: found?.articles.length || 0, videos: found?.videos.length || 0, posts: found?.posts.length || 0, people: found?.people.length || 0, more: found?.more.length || 0 };
  const total = Object.values(counts).reduce((sum, value) => sum + value, 0);
  const shown = (id: Exclude<Group, 'all'>) => group === 'all' ? counts[id] > 0 : group === id;
  const limit = group === 'all' ? 6 : Infinity;
  const also = found ? found.phrases.slice(1).concat(found.spellings).filter((phrase, index, all) => all.indexOf(phrase) === index) : [];
  const section = (id: Exclude<Group, 'all'>, body: React.ReactNode) => shown(id) ? <section className="feed-search-section" aria-label={GROUPS.find((item) => item.id === id)!.label}>
    <h3>{GROUPS.find((item) => item.id === id)!.label}<small>{counts[id]}</small>{group === 'all' && (id === 'articles' ? articleStories : counts[id]) > 6 && <button type="button" className="feed-quiet-button" onClick={() => setGroup(id)}>Show all {counts[id]}</button>}</h3>{body}</section> : null;
  return <section className="feed-search" aria-label={`Results for ${query} across Global Feed`}>
    <header className="feed-search-head">
      <div><h2>Results for “{query}”</h2>
        <p>{found ? `${[total ? `${total} across Global Feed` : '', found.related?.length ? `${found.related.length} related` : ''].filter(Boolean).join(' · ') || 'Nothing saved yet'}${also.length ? ` · also searched ${also.join(', ')}` : ''}` : 'Across every Global Feed tab, from Unified Memory.'}</p>
        {!submitted && found && <p>Showing saved results only. Press Enter in the search field to include public news.</p>}</div>
      <button type="button" className="feed-icon-button" aria-label="Search in Unified Files" title="Search in Unified Files" onClick={() => useAppStore.getState().openWindow('files', 'Unified Files', { query })}><FolderSearch size={16} aria-hidden="true" /></button>
      <button type="button" className="feed-icon-button" aria-label={USE_IN_WORKFLOW} title={USE_IN_WORKFLOW} onClick={() => void sendToWorkflow({ from: 'news', words: query })}><Workflow size={16} aria-hidden="true" /></button>
      <button type="button" className="feed-icon-button" onClick={onClose} aria-label="Close the results" title="Close the results"><X size={16} aria-hidden="true" /></button>
    </header>
    {found && found.teams.length > 0 && <div className="feed-search-teams" role="group" aria-label="Teams with this name">
      <span>{found.teams.length > 1 ? 'Teams with this name' : 'Team'}</span>
      {found.teams.map((team) => <button key={`${team.league}:${team.name}`} type="button" className="feed-quiet-button" onClick={() => onSearch(team.name)} aria-pressed={team.name.toLowerCase() === query.toLowerCase()} title={`Search only ${team.name}`}>
        {team.logo && <img src={team.logo} alt="" width={18} height={18} loading="lazy" referrerPolicy="no-referrer" />}{team.name}<small>{team.league}{team.abbreviation ? ` · ${team.abbreviation}` : ''}</small></button>)}
    </div>}
    {/* With one type of result there is nothing to choose. */}
    {found && Object.values(counts).filter(Boolean).length > 1 && <nav className="ge-tabs feed-search-groups" aria-label="Result types">
      <button type="button" className="ge-tab" aria-pressed={group === 'all'} onClick={() => setGroup('all')}>All<small>{total}</small></button>
      {GROUPS.filter((item) => counts[item.id]).map(({ id, label }) => <button key={id} type="button" className="ge-tab" aria-pressed={group === id} onClick={() => setGroup(id)}>{label}<small>{counts[id]}</small></button>)}
    </nav>}
    {state.kind === 'loading' && <p className="feed-search-note" role="status"><LoaderCircle size={15} className="animate-spin" aria-hidden="true" />Searching Unified Memory…</p>}
    {state.kind === 'failed' && <p className="feed-search-note" role="alert">{state.message} <button type="button" className="feed-quiet-button" onClick={() => setAttempt((value) => value + 1)}>Try again</button></p>}
    {found && total === 0 && !found.related?.length && !found.teamsReady && <p className="feed-search-note">Team names are still loading; try again in a moment.</p>}
    {found && <>
      {section('articles', articleList(found.articles, limit))}
      {submitted && group === 'all' && <section className="feed-search-section" aria-label="New reports">
        <h3>New reports{fresh.kind === 'ready' && <small role="status">{newReports.length || 'No others found'}</small>}{fresh.kind !== 'loading' && <button type="button" className="feed-quiet-button" onClick={lookForNew}>Look again</button>}</h3>
        {fresh.kind === 'loading' && <p className="feed-search-note" role="status"><LoaderCircle size={15} className="animate-spin" aria-hidden="true" />Looking for current reports…</p>}
        {fresh.kind === 'failed' && <p className="feed-search-note" role="alert">New reports could not be looked up. Saved reports are unchanged.</p>}
        {newReports.length > 0 && articleList(newReports)}
      </section>}
      {group === 'all' && !!found.related?.length && <section className="feed-search-section" aria-label="Related coverage"><h3>Related coverage<small>{found.related.length}</small></h3>{articleList(found.related)}</section>}
      {section('videos', <ul className="feed-search-videos">{found.videos.slice(0, limit).map((card) => { const item = videoFromCard(card); return <li key={card.id}><button type="button" disabled={!item} onClick={() => item && onOpenVideo(item)}>
        <span className="feed-search-thumb">{card.image ? <img src={card.image} alt="" loading="lazy" referrerPolicy="no-referrer" /> : null}<Play size={16} fill="currentColor" aria-hidden="true" /></span>
        <strong>{card.title}</strong><small>{[card.source, when(card.publishedAt)].filter(Boolean).join(' · ')}</small></button></li>; })}</ul>)}
      {section('posts', <ul className="feed-search-posts">{found.posts.slice(0, limit).map((card) => { const value = postFromCard(card); const stats = card.meta?.stats || {}; return <li key={card.id}><button type="button" disabled={!value} onClick={() => value && setPost(value)}>
        <span className="feed-search-avatar" aria-hidden="true">{card.meta?.author?.avatar ? <img src={card.meta.author.avatar} alt="" loading="lazy" referrerPolicy="no-referrer" /> : (card.source || '?').charAt(0)}</span>
        <span><small><b>{card.source}</b>{card.meta?.author?.handle ? ` @${card.meta.author.handle}` : ''} · {when(card.publishedAt)}</small><strong>{card.title}</strong>
          {counted(stats) && <small>{counted(stats)}</small>}</span></button></li>; })}</ul>)}
      {section('people', <ul className="feed-search-people">{found.people.slice(0, group === 'all' ? 8 : Infinity).map((card) => <li key={card.id}><button type="button" onClick={() => onOpenRecord(card.id)} title="Open the Memory record">
        <span className="feed-search-avatar" aria-hidden="true">{card.image ? <img src={card.image} alt="" loading="lazy" referrerPolicy="no-referrer" /> : card.title.charAt(0)}</span><span><strong>{card.title}</strong><small>{card.source}</small></span></button></li>)}</ul>)}
      {section('more', <ul className="feed-search-more">{found.more.slice(0, limit).map((card) => <li key={card.id}><button type="button" onClick={() => onOpenRecord(card.id)} title="Open the Memory record">
        <span><strong>{card.title}</strong><small>{[card.source, when(card.publishedAt)].filter(Boolean).join(' · ')}</small></span></button></li>)}</ul>)}
      {submitted && <p className="feed-search-provenance">{found.note}</p>}
    </>}
    {post && <PostView post={post} onClose={() => setPost(null)} onRecord={onOpenRecord} />}
  </section>;
}
