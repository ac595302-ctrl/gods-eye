import { noJson } from '../../../shared/noJson';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { ProviderGlyph } from '../../external-apps/ui/WorkspacePrimitives';
import { Avatar, type Post } from './GlobalFeedBluesky';
import { followOnX, turnXReading, unfollowOnX, type XPerson } from './xReading';

/** The first press that turns X on (owner, 23 Dec 2026). It says who hands the posts over and what that service sees,
 * because it is not X and not this app. */
export function XTurnOn({ onAccount, accountBusy }: { onAccount?(): void; accountBusy?: boolean }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const press = () => { setBusy(true); setError(''); turnXReading(true).catch((reason) => { setError(reason instanceof Error ? reason.message : 'The choice could not be saved.'); setBusy(false); }); };
  return <div className="social-ask ge-card"><ProviderGlyph provider="x" />
    <p><strong>Read public X posts without an account.</strong> They come through FxEmbed, a free independent service. No X login is used and nothing is installed. The service sees which public accounts this app reads.{error && <span role="alert"> {error}</span>}</p>
    <button type="button" className="ge-btn ge-btn-primary" disabled={busy} onClick={press}>{busy ? 'Turning on…' : 'Turn on'}</button>
    {onAccount && <button type="button" className="ge-btn" disabled={accountBusy} title="Reads the people you follow with your own X account. X bills each read." onClick={onAccount}>Use my X account</button>}</div>;
}

type State = 'idle' | 'loading' | 'ready' | 'failed';
/** The posts of the people followed on X, newest first. */
export function useXPosts(active: boolean, people: XPerson[], only: string | null) {
  const [posts, setPosts] = useState<Post[]>([]), [silent, setSilent] = useState<string[]>([]), [state, setState] = useState<State>('idle'), [error, setError] = useState(''), [cursor, setCursor] = useState<string | null>(null), [more, setMore] = useState(false), [turn, setTurn] = useState(0);
  const fresh = useRef(false), owner = useRef<AbortController | null>(null), names = people.map((person) => person.handle).join(',');
  const address = (more: Record<string, string>) => { const query = new URLSearchParams({ ...(only ? { handle: only } : {}), ...more }).toString(); return query ? `?${query}` : ''; };
  const read = async (query: string, signal: AbortSignal) => {
    const response = await fetch(`/api/social/x/following${query}`, { credentials: 'same-origin', signal }), body = await response.json().catch(noJson);
    if (!response.ok || !Array.isArray(body.posts)) throw Error(body.error || 'X did not answer.');
    return body as { posts: Post[]; cursor: string | null; silent?: string[] };
  };
  useEffect(() => {
    if (!active || !names) { setPosts([]); setCursor(null); setState(active ? 'ready' : 'idle'); return; }
    const controller = new AbortController(); owner.current = controller; setState('loading'); setMore(false);
    const again = fresh.current; fresh.current = false;
    read(address(again ? { refresh: '1' } : {}), controller.signal).then((value) => { setPosts(value.posts); setCursor(value.cursor); setSilent(value.silent || []); setError(''); setState('ready'); })
      .catch((reason) => { if (!controller.signal.aborted) { setError(reason instanceof Error ? reason.message : 'X did not answer.'); setState('failed'); } });
    return () => controller.abort();
  }, [active, names, only, turn]);
  const next = () => {
    const signal = owner.current?.signal; if (!cursor || !signal || more) return;
    setMore(true);
    read(address({ cursor }), signal).then((value) => { setPosts((held) => { const seen = new Set(held.map((post) => post.id)); return [...held, ...value.posts.filter((post) => !seen.has(post.id))]; }); setCursor(value.cursor); }, (reason) => { if (!signal.aborted) setError(reason instanceof Error ? reason.message : 'X did not answer.'); })
      .finally(() => { if (!signal.aborted) setMore(false); });
  };
  return { posts, silent, state, error, hasMore: Boolean(cursor), loadingMore: more, next, again: () => { fresh.current = true; setTurn((value) => value + 1); } };
}

/** The people followed on X: press one to see only its posts, the cross takes it off, and the field adds a person. */
export function XPeople({ people, only, onOnly }: { people: XPerson[]; only: string | null; onOnly(handle: string | null): void }) {
  const [text, setText] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const sorted = useMemo(() => [...people].sort((a, b) => a.name.localeCompare(b.name)), [people]);
  const fail = (reason: unknown) => setError(reason instanceof Error ? reason.message : 'X did not answer.');
  const add = (event: React.FormEvent) => { event.preventDefault(); if (!text.trim() || busy) return; setBusy(true); setError(''); followOnX(text).then(() => setText(''), fail).finally(() => setBusy(false)); };
  return <section className="social-x-people" aria-label="People you follow on X">
    <div className="social-publishers" role="group" aria-label="People on X">{sorted.map((person) => <span key={person.handle} className="social-x-person">
      <button type="button" aria-pressed={only === person.handle} title={only === person.handle ? 'Show everyone again' : `Only posts from @${person.handle}`} onClick={() => onOnly(only === person.handle ? null : person.handle)}><Avatar author={{ did: '', handle: person.handle, displayName: person.name, avatar: person.avatar }} size={26} />{person.name}</button>
      <button type="button" className="social-x-off" title={`Stop following ${person.name} here`} aria-label={`Stop following ${person.name} here`} onClick={() => { if (only === person.handle) onOnly(null); setError(''); unfollowOnX(person.handle).catch(fail); }}><X size={13} strokeWidth={1.7} aria-hidden="true" /></button></span>)}
      <form className="social-x-add" onSubmit={add}><ProviderGlyph provider="x" /><input value={text} onChange={(event) => { setText(event.target.value); setError(''); }} placeholder={people.length ? 'Follow someone else' : 'Follow someone on X, such as @nasa'} aria-label="Follow someone on X by name or address" autoComplete="off" spellCheck={false} disabled={busy} />
        <button type="submit" className="ge-btn ge-btn-icon" disabled={busy || !text.trim()} aria-label="Follow" title="Follow"><Plus size={16} strokeWidth={1.6} aria-hidden="true" /></button></form></div>
    {error && <p className="social-note" role="alert">{error}</p>}</section>;
}
