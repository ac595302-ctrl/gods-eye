import type { XPerson } from './xReading';
import { useEffect, useRef, useState } from 'react';
import { noJson } from '../../../shared/noJson';
import type { Post } from './GlobalFeedBluesky';

type State = 'idle' | 'loading' | 'ready' | 'failed';
/** The posts of the people followed on X, newest first. */
export function useXPosts(active: boolean, people: XPerson[], only: string | null) {
  const [posts, setPosts] = useState<Post[]>([]), [silent, setSilent] = useState<string[]>([]), [state, setState] = useState<State>('idle'), [error, setError] = useState(''), [cursor, setCursor] = useState<string | null>(null), [more, setMore] = useState(false), [turn, setTurn] = useState(0);
  const fresh = useRef(false), owner = useRef<AbortController | null>(null), names = people.map((person) => person.handle).join(',');
  const address = (more: Record<string, string>) => { const query = new URLSearchParams({ ...(only ? { handle: only } : {}), ...more }).toString(); return query ? `?${query}` : ''; };
  const read = async (query: string, signal: AbortSignal) => {
    const response = await fetch(`/api/social/x/following${query}`, { credentials: 'same-origin', signal }), body = await response.json().catch(noJson);
    signal.throwIfAborted();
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
    const signal = owner.current?.signal; if (!cursor || !signal || signal.aborted || more) return;
    setMore(true);
    read(address({ cursor }), signal).then((value) => { setPosts((held) => { const seen = new Set(held.map((post) => post.id)); return [...held, ...value.posts.filter((post) => !seen.has(post.id))]; }); setCursor(value.cursor); }, (reason) => { if (!signal.aborted) setError(reason instanceof Error ? reason.message : 'X did not answer.'); })
      .finally(() => { if (!signal.aborted) setMore(false); });
  };
  return { posts, silent, state, error, hasMore: Boolean(cursor), loadingMore: more, next, again: () => { fresh.current = true; setTurn((value) => value + 1); } };
}

