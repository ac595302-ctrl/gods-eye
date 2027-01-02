import React, { useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, Plus, X } from 'lucide-react';
import { useXEnhancement } from '../../global-feed/ui/useXEnhancement';
import { useShelf } from '../../global-feed/ui/socialShelf';
import { XSourceList } from '../../global-feed/ui/XPeople';
import type { Post } from '../../global-feed/ui/GlobalFeedBluesky';
import { useSeenRecords } from '../../global-feed/ui/useSeenRecords';
import { useXPosts } from '../../global-feed/ui/useXPosts';
import { followLocalOnX, turnXReading, unfollowOnX, useXReading } from '../../global-feed/ui/xReading';
import { useAppStore } from '../../../store/useAppStore';


function postUrl(value: string) {
  try { const url = new URL(value); return url.protocol === 'https:' && ['x.com', 'twitter.com', 'www.x.com', 'www.twitter.com'].includes(url.hostname) ? url.href : undefined; } catch { return undefined; }
}

function attribution(post: Post & { readVia?: string; via?: string }) {
  return [post.via && `via @${post.via}`, post.readVia === 'x-api' && 'X API'].filter(Boolean).join(' · ');
}

function PublicPostPhoto({ post, detail = false }: { post: Post; detail?: boolean }) {
  const photo = post.images?.[0];
  const url = (detail ? photo?.fullsize : photo?.thumb) || post.video?.thumbnail || post.link?.thumb;
  const [failed, setFailed] = useState('');
  if (post.sensitive || !url?.startsWith('https://') || url === failed) return null;
  return <img className={detail ? 'x-post-detail-photo' : 'x-post-thumbnail'} src={url}
    alt={photo?.alt || post.video?.alt || ''} referrerPolicy="no-referrer"
    loading="lazy" decoding="async" onError={() => setFailed(url)}/>;
}

const TOPICS_KEY = 'gods-eye:x-local-topics';
const MAX_TOPICS = 20;
function topicsFromStorage() {
  try {
    const value = JSON.parse(localStorage.getItem(TOPICS_KEY) || '[]');
    return Array.isArray(value) ? value.filter((term): term is string => typeof term === 'string' && term.length <= 80).slice(0, MAX_TOPICS) : [];
  } catch { return []; }
}

/** Public reading shares the Global Feed account preferences, source cache and Memory admission. */
export default function XPublicWorkspace({ active, filter = '', accountControl, children }: { active: boolean; filter?: string; accountControl?: React.ReactNode; children?: React.ReactNode }) {
  const reading = useXReading(active);
  const [account, setAccount] = useState('');
  const [topic, setTopic] = useState('');
  const [topics, setTopics] = useState(topicsFromStorage);
  const [scope, setScope] = useState<{ kind: 'account' | 'topic'; value: string } | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const stream = useRef<HTMLElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const openWindow = useAppStore(state => state.openWindow);
  const enabled = reading?.on === true;
  const shelf = useShelf({ view: 'newest', side: null, handle: null, links: false, networks: ['x'], xRevision: reading?.revision }, active && enabled);
  const follows = !!reading?.people.length;
  const results = useXPosts(active && enabled && follows, reading?.people || [], null);
  const pending = shelf.state === 'loading' || shelf.settling || (follows && results.state === 'loading');
  useEffect(() => {
    if (scope?.kind === 'account' && !reading?.people.some(person => person.handle.toLowerCase() === scope.value.toLowerCase())) setScope(null);
  }, [scope, reading]);
  const current = useMemo(() => {
    const known = new Set((reading?.people || []).map(person => person.handle.toLowerCase()));
    const own = results.posts.filter(post => known.has(((post as Post & { via?: string }).via || post.handle).toLowerCase()));
    const merged = new Map<string, Post>();
    for (const post of [...shelf.posts, ...own]) {
      if (post.platform !== 'x') continue;
      if (!merged.has(post.id) || post.objectId) merged.set(post.id, post);
    }
    return [...merged.values()].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }, [reading, results.posts, shelf.posts]);
  const visible = useMemo(() => {
    const term = filter.trim().toLowerCase();
    return current.filter(post => (!term || `@${post.handle} ${post.publisher} ${post.text}`.toLowerCase().includes(term)) &&
      (!scope || (scope.kind === 'account'
        ? ((post as Post & { via?: string }).via || post.handle).toLowerCase() === scope.value.toLowerCase()
        : post.text.toLowerCase().includes(scope.value.toLowerCase()))));
  }, [current, scope, filter]);
  const enhancement = useXEnhancement(reading, active, shelf.reconcile);
  const selected = visible.find(post => post.id === selectedId);
  useEffect(() => {
    if (selectedId && (!active || !enabled || !selected)) setSelectedId(null);
  }, [active, enabled, selected, selectedId]);
  const seenItems = useMemo(() => selected ? [selected] : visible, [selected, visible]);
  useSeenRecords(stream, active && enabled ? seenItems : undefined, { endpoint: '/api/social/bluesky/seen', attribute: 'data-post-id' });
  const trends = useMemo(() => {
    const counts = new Map<string, number>();
    for (const post of current) {
      const tags = new Set((post.text.match(/#[\p{L}\p{N}_]+/gu) || []).map(tag => tag.toLowerCase()));
      for (const tag of tags) counts.set(tag, (counts.get(tag) || 0) + 1);
    }
    return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 8);
  }, [current]);
  const change = (work: () => Promise<unknown>, done?: () => void) => {
    if (busy) return;
    setBusy(true); setError('');
    void work().then(() => done?.(), reason => setError(reason instanceof Error ? reason.message : 'The preference could not be saved.')).finally(() => setBusy(false));
  };
  const choose = (next: typeof scope) => { setScope(next); setSelectedId(null); };
  const saveTopics = (next: string[]) => {
    try { localStorage.setItem(TOPICS_KEY, JSON.stringify(next)); setTopics(next); setError(''); }
    catch { setError('The local topics could not be saved.'); }
  };
  if (!active) return null;
  if (!reading) return <><header className="flex items-center justify-between gap-2 p-3 text-xs text-(--ge-ink-3)">Checking public X reading preferences…{accountControl}</header>{children}</>;
  if (!enabled) return <><div className="ge-card p-4">
    <header className="flex items-center justify-between gap-2"><h3 className="text-sm font-semibold">Read public X posts without an account</h3>{accountControl}</header>
    <p className="text-xs text-(--ge-ink-3) my-2">FxEmbed is a free independent service. It sees which public accounts this app reads. Public reading is optional. Public results can be incomplete.</p>
    {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
    <button className="ge-btn ge-btn-small" disabled={busy} onClick={() => change(() => turnXReading(true))}>Turn on public reading</button>
  </div>{children}</>;
  return <section className="external-x-public flex flex-col gap-3 min-w-0" aria-label="Public X">
    <header className="external-x-heading ge-card p-3">
      <div className="min-w-0"><h3 className="font-semibold text-sm">Public X</h3><p className="text-xs text-(--ge-ink-3)">Shared with Global Feed · via FxEmbed</p></div>
      <div className="external-x-actions">
        <button className="ge-btn ge-btn-small" disabled={busy || enhancement.disabled} onClick={enhancement.open}>Enhance with X API</button>
        <button className="ge-btn ge-btn-small" disabled={busy} onClick={() => change(() => turnXReading(false), () => choose(null))}>Turn off public reads</button>
        {accountControl}
      </div>
      {enhancement.notice}
    </header>
    {children}
    <div className="grid items-start gap-3 @[800px]/external-workspace:grid-cols-[minmax(14rem,1fr)_minmax(0,2fr)]">
      <aside className="ge-card p-3 flex min-w-0 flex-col gap-3">
        <details className="text-xs">
          <summary className="font-semibold text-sm cursor-pointer">Edit public X sources{reading.sources ? ` · ${reading.sources.length}` : ''}</summary>
          <div className="mt-3 max-h-80 overflow-y-auto"><XSourceList reading={reading} /></div>
        </details>
        <details className="group">
        <summary className="font-semibold text-sm cursor-pointer">Local follows · {reading.people.length} · Topics · {topics.length}</summary>
        <div className="flex flex-col gap-3 mt-3">
        <p className="text-xs text-(--ge-ink-3)">Local subscriptions. Account names are sent to FxEmbed when reading.</p>
        <button className="ge-btn ge-btn-small self-start" onClick={() => choose(null)} aria-pressed={!scope}>All posts</button>
        <div className="flex flex-wrap gap-2">
          {reading.people.map(person => <span className="flex items-center gap-1 rounded-lg border border-(--ge-hair) px-2 py-1" key={person.handle}>
            <button type="button" className="text-xs" aria-pressed={scope?.kind === 'account' && scope.value === person.handle} onClick={() => choose({ kind: 'account', value: person.handle })}>@{person.handle}</button>
            <button type="button" disabled={busy} aria-label={`Remove @${person.handle}`} onClick={() => change(() => unfollowOnX(person.handle), () => { if (scope?.value === person.handle) choose(null); })}><X size={13} /></button>
          </span>)}
        </div>
        <form className="flex gap-2" onSubmit={event => { event.preventDefault(); change(() => followLocalOnX([account]), () => setAccount('')); }}>
          <input className="min-w-0 flex-1 rounded border border-(--ge-hair) bg-transparent px-2 text-xs" aria-label="Follow public X account" placeholder="@account or X link" value={account} maxLength={300} onChange={event => setAccount(event.target.value)} />
          <button className="ge-btn ge-btn-icon" aria-label="Add account" disabled={busy || !account.trim()}><Plus size={15} /></button>
        </form>
        <div className="border-t border-(--ge-hair) pt-3">
          <h4 className="font-semibold text-sm">Followed topics</h4>
          <p className="text-xs text-(--ge-ink-3) mt-1">Saved terms filter loaded public posts on this device.</p>
          <form className="flex gap-2 my-2" onSubmit={event => {
            event.preventDefault();
            const term = topic.trim();
            if (!term || topics.some(value => value.toLowerCase() === term.toLowerCase())) return;
            if (topics.length >= MAX_TOPICS) { setError('Keep up to 20 local topics.'); return; }
            saveTopics([...topics, term]); setTopic('');
          }}>
            <input aria-label="Follow topic" value={topic} maxLength={80} placeholder="Topic or #hashtag" onChange={event => setTopic(event.target.value)} className="min-w-0 flex-1 rounded border border-(--ge-hair) bg-transparent px-2 text-xs" />
            <button className="ge-btn ge-btn-icon" aria-label="Add topic" disabled={!topic.trim()}><Plus size={15} /></button>
          </form>
          <div className="flex flex-wrap gap-2">{topics.map(term => <span key={term} className="flex items-center gap-1 rounded-lg border border-(--ge-hair) px-2 py-1">
            <button className="text-xs" aria-pressed={scope?.kind === 'topic' && scope.value === term} onClick={() => choose({ kind: 'topic', value: term })}>{term}</button>
            <button aria-label={`Remove topic ${term}`} onClick={() => { saveTopics(topics.filter(value => value !== term)); if (scope?.value === term) choose(null); }}><X size={13} /></button>
          </span>)}</div>
        </div>
        <h4 className="font-semibold text-sm border-t border-(--ge-hair) pt-3">Trending in loaded posts</h4>
        <p className="text-xs text-(--ge-ink-3)">Hashtags counted once per loaded post.</p>
        <div className="flex flex-wrap gap-2">{trends.map(([tag, count]) => <button key={tag} className="ge-btn ge-btn-small" onClick={() => choose({ kind: 'topic', value: tag })}>{tag} · {count}</button>)}</div>
        </div>
        </details>
      </aside>
      <section ref={stream} className="flex min-w-0 flex-col gap-2">
        <header className="x-stream-heading flex items-center justify-between gap-2"><h4 className="text-sm font-semibold">{scope ? scope.value : 'Latest public posts'}</h4>
          {scope && <button className="ge-btn ge-btn-small" onClick={() => choose(null)}>Clear filter</button>}
          <button className="ge-btn ge-btn-small x-stream-refresh" title={pending ? 'Reading…' : 'Refresh public posts'} aria-label={pending ? 'Reading…' : 'Refresh public posts'} disabled={pending || busy} onClick={() => { shelf.retry('x'); if (follows) results.again(); }}><RefreshCw size={14} /><span>{pending ? 'Reading…' : 'Refresh public posts'}</span></button>
        </header>
        {!!error && <p role="alert" className="text-xs">{error}</p>}
        {(shelf.error || shelf.x?.error || shelf.x?.state === 'failed') && <p role="status" className="ge-card p-3 text-xs">{shelf.x?.error || 'Public X sources did not answer. Try refreshing.'}</p>}
        {shelf.x?.state === 'ready' && typeof shelf.x.answered === 'number' && typeof shelf.x.total === 'number' && shelf.x.answered < shelf.x.total &&
          <p role="status" className="text-xs text-(--ge-ink-3)">{shelf.x.answered} of {shelf.x.total} public sources answered. {shelf.settling ? 'Still checking for posts…' : 'Coverage may be incomplete.'}</p>}
        {shelf.x?.cached && <p className="text-xs text-(--ge-ink-3)">Showing cached public posts.</p>}
        {follows && results.error && <p role="alert" className="ge-card p-3 text-xs">{results.error}</p>}
        {follows && !!results.silent.length && <p role="status" className="ge-card p-3 text-xs">No posts returned for {results.silent.join(', ')}. Coverage may be incomplete.</p>}
        {!visible.length && <p className="ge-card p-3 text-xs text-(--ge-ink-3)">{pending ? 'Reading public posts…' : scope || filter ? 'No matching posts in this loaded feed.' : reading.sources?.length === 0 && !follows ? 'Add a public source or follow an account to see posts.' : 'No public posts returned yet. Try refreshing.'}</p>}
        {selected ? <article className="ge-card p-4 flex flex-col gap-3" data-post-id={selected.id}>
          <button className="ge-btn ge-btn-small self-start" onClick={() => setSelectedId(null)}>Back to posts</button>
          <header className="text-sm font-semibold">{selected.author?.displayName || selected.publisher} · @{selected.handle}{attribution(selected) && ' · ' + attribution(selected)}</header>
          <p className="text-sm whitespace-pre-wrap break-words">{selected.text}</p>
          <PublicPostPhoto key={selected.id} post={selected} detail/>
          <time className="text-xs text-(--ge-ink-3)" dateTime={selected.createdAt}>{new Date(selected.createdAt).toLocaleString()}</time>
          {selected.objectId && <button className="ge-btn ge-btn-small self-start" onClick={() => openWindow('files', 'Unified Files', { objectId: selected.objectId })}>Open retained record</button>}
          {postUrl(selected.url) && <a href={postUrl(selected.url)} target="_blank" rel="noopener noreferrer" className="text-xs text-(--ge-accent)">Open source on X</a>}
        </article> : visible.map(post => <article className="ge-card p-3 flex flex-col gap-2" key={post.id} data-post-id={post.id}>
          <button className="text-left w-full" onClick={() => setSelectedId(post.id)}>
            <PublicPostPhoto post={post}/>
            <span className="text-xs flex flex-wrap gap-2"><strong>{post.author?.displayName || post.publisher} · @{post.handle}</strong>{attribution(post) && <span>{attribution(post)}</span>}<time className="text-(--ge-ink-3)" dateTime={post.createdAt}>{new Date(post.createdAt).toLocaleString()}</time></span>
            <p className="text-sm leading-5 whitespace-pre-wrap break-words mt-2">{post.text}</p>
          </button>
          {postUrl(post.url) && <a href={postUrl(post.url)} target="_blank" rel="noopener noreferrer" className="text-xs text-(--ge-accent)">Open source on X</a>}
        </article>)}
        {!selected && (shelf.hasMore || results.hasMore) && <button className="ge-btn ge-btn-small self-center" disabled={pending || results.loadingMore || shelf.loadingMore} onClick={() => { if (shelf.hasMore) shelf.next(); if (results.hasMore) results.next(); }}>Load more</button>}
      </section>
    </div>
  </section>;
}
