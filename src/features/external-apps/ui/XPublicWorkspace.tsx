import React, { useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, Plus, X } from 'lucide-react';
import type { Post } from '../../global-feed/ui/GlobalFeedBluesky';
import { useSeenRecords } from '../../global-feed/ui/useSeenRecords';
import { useXPosts } from '../../global-feed/ui/useXPosts';
import { followLocalOnX, turnXReading, unfollowOnX, useXReading } from '../../global-feed/ui/xReading';
import { useAppStore } from '../../../store/useAppStore';


function postUrl(value: string) {
  try { const url = new URL(value); return url.protocol === 'https:' && ['x.com', 'twitter.com', 'www.x.com', 'www.twitter.com'].includes(url.hostname) ? url.href : undefined; } catch { return undefined; }
}

const SUGGESTED = ['intelinkai', 'hormuzletter', 'repjeffries', 'newswire_us', 'offthepress1', 'beamtracker_'];
const TOPICS_KEY = 'gods-eye:x-local-topics';
const MAX_TOPICS = 20;
function topicsFromStorage() {
  try {
    const value = JSON.parse(localStorage.getItem(TOPICS_KEY) || '[]');
    return Array.isArray(value) ? value.filter((term): term is string => typeof term === 'string' && term.length <= 80).slice(0, MAX_TOPICS) : [];
  } catch { return []; }
}

/** Public reading shares the Global Feed account preferences, source cache and Memory admission. */
export default function XPublicWorkspace({ active, onAccount }: { active: boolean; onAccount(): void }) {
  const reading = useXReading(active);
  const [account, setAccount] = useState('');
  const [topic, setTopic] = useState('');
  const [topics, setTopics] = useState(topicsFromStorage);
  const [scope, setScope] = useState<{ kind: 'account' | 'topic'; value: string } | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const stream = useRef<HTMLElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false);
  const openWindow = useAppStore(state => state.openWindow);
  const enabled = reading?.on === true;
  const results = useXPosts(active && enabled && loaded, reading?.people || [], null);
  const availableSuggestions = SUGGESTED.filter(handle => !reading?.people.some(person => person.handle.toLowerCase() === handle));
  const current = useMemo(() => {
    const known = new Set((reading?.people || []).map(person => person.handle.toLowerCase()));
    return results.posts.filter(post => known.has(((post as Post & { via?: string }).via || post.handle).toLowerCase()));
  }, [reading, results.posts]);
  const visible = useMemo(() => current.filter(post => !scope || (scope.kind === 'account'
    ? ((post as Post & { via?: string }).via || post.handle).toLowerCase() === scope.value.toLowerCase()
    : post.text.toLowerCase().includes(scope.value.toLowerCase()))), [current, scope]);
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
  if (!reading) return <p className="p-3 text-xs text-(--ge-ink-3)">Checking public X reading preferences…</p>;
  if (!enabled) return <div className="ge-card p-4">
    <h3 className="text-sm font-semibold">Read public X posts without an account</h3>
    <p className="text-xs text-(--ge-ink-3) my-2">FxEmbed is a free independent service. It sees which public accounts this app reads. Public reading is optional. An X API key works best for supported publisher feeds. Public results can be incomplete.</p>
    {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
    <button className="ge-btn ge-btn-small" disabled={busy} onClick={() => change(() => turnXReading(true))}>Turn on public reading</button>
  </div>;
  return <section className="flex flex-col gap-3 min-w-0" aria-label="Public X">
    <header className="ge-card p-3 flex flex-wrap items-center justify-between gap-3">
      <div><h3 className="font-semibold text-sm">Public X</h3><p className="text-xs text-(--ge-ink-3)">FxEmbed · local follows shared with Global Feed. For supported publisher feeds, an X API key works best.</p></div>
      <div className="flex flex-wrap gap-2">
        <button className="ge-btn ge-btn-small" disabled={busy} onClick={onAccount}>Use X account / API</button>
        <button className="ge-btn ge-btn-small" disabled={busy} onClick={() => change(() => turnXReading(false), () => { setLoaded(false); choose(null); })}>Turn off public reads</button>
      </div>
    </header>
    <div className="grid gap-3 xl:grid-cols-[minmax(14rem,1fr)_minmax(0,2fr)]">
      <aside className="ge-card p-3 flex flex-col gap-3">
        <h4 className="font-semibold text-sm">Following here</h4>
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
        {availableSuggestions.length > 0 && <div className="border-t border-(--ge-hair) pt-2">
          <h4 className="font-semibold text-xs">News and public statements</h4>
          <p className="text-xs text-(--ge-ink-3) my-2">{availableSuggestions.map(handle => '@' + handle).join(' · ')}</p>
          <button className="ge-btn ge-btn-small" disabled={busy} onClick={() => change(() => followLocalOnX(availableSuggestions))}>Follow all suggested here</button>
        </div>}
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
        <p className="text-xs text-(--ge-ink-3)">X-wide trends unavailable without provider coverage. Counts reflect this loaded feed only.</p>
        <div className="flex flex-wrap gap-2">{trends.map(([tag, count]) => <button key={tag} className="ge-btn ge-btn-small" onClick={() => choose({ kind: 'topic', value: tag })}>{tag} · {count}</button>)}</div>
        {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
      </aside>
      <section ref={stream} className="flex min-w-0 flex-col gap-2">
        <header className="ge-card p-3 flex flex-wrap items-center justify-between gap-2"><h4 className="text-sm font-semibold">{scope ? scope.value : 'Following · latest posts'}</h4>
          <button className="ge-btn ge-btn-small" disabled={!reading.people.length || results.state === 'loading'} onClick={() => loaded ? results.again() : setLoaded(true)}><RefreshCw size={14} />{results.state === 'loading' ? 'Reading…' : loaded ? 'Refresh public posts' : 'Load public posts'}</button>
        </header>
        {results.error && <p role="alert" className="ge-card p-3 text-xs">{results.error}</p>}
        {!!results.silent.length && <p role="status" className="ge-card p-3 text-xs">No posts returned for {results.silent.join(', ')}. Coverage may be incomplete.</p>}
        {!visible.length && <p className="ge-card p-3 text-xs text-(--ge-ink-3)">{!loaded ? 'Choose accounts and load their public posts.' : results.state === 'loading' ? 'Reading public posts…' : 'No matching posts in this loaded feed.'}</p>}
        {selected ? <article className="ge-card p-4 flex flex-col gap-3" data-post-id={selected.id}>
          <button className="ge-btn ge-btn-small self-start" onClick={() => setSelectedId(null)}>Back to posts</button>
          <header className="text-sm font-semibold">{selected.author?.displayName || selected.publisher} · @{selected.handle}</header>
          <p className="text-sm whitespace-pre-wrap break-words">{selected.text}</p>
          <time className="text-xs text-(--ge-ink-3)" dateTime={selected.createdAt}>{new Date(selected.createdAt).toLocaleString()}</time>
          {selected.objectId && <button className="ge-btn ge-btn-small self-start" onClick={() => openWindow('files', 'Unified Files', { objectId: selected.objectId })}>Open retained record</button>}
          {postUrl(selected.url) && <a href={postUrl(selected.url)} target="_blank" rel="noopener noreferrer" className="text-xs text-(--ge-accent)">Open source on X</a>}
        </article> : visible.map(post => <article className="ge-card p-3 flex flex-col gap-2" key={post.id} data-post-id={post.id}>
          <button className="text-left w-full" onClick={() => setSelectedId(post.id)}>
            <header className="text-xs flex flex-wrap gap-2"><strong>{post.author?.displayName || post.publisher} · @{post.handle}</strong><time className="text-(--ge-ink-3)" dateTime={post.createdAt}>{new Date(post.createdAt).toLocaleString()}</time></header>
            <p className="text-sm leading-5 whitespace-pre-wrap break-words mt-2">{post.text}</p>
          </button>
          {postUrl(post.url) && <a href={postUrl(post.url)} target="_blank" rel="noopener noreferrer" className="text-xs text-(--ge-accent)">Open source on X</a>}
        </article>)}
        {results.hasMore && !selected && <button className="ge-btn ge-btn-small self-center" disabled={results.loadingMore} onClick={results.next}>Load more</button>}
      </section>
    </div>
  </section>;
}
