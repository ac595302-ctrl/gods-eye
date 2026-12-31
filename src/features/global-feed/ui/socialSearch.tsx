import { noJson } from '../../../shared/noJson';
import React, { useEffect, useState } from 'react';
import { Avatar, counted, PostCard, type Author, type Lean, type Post } from './GlobalFeedBluesky';
import { Columns } from './socialShelf';
import { postFromCard, type RetainedCard } from './retainedMediaCards';
import { SectionHead } from '../../../shared/ui/hubParts';
import LoadingSkeleton from '../../../shared/ui/LoadingSkeleton';

/** Search over social posts (owner, 20 Dec 2026: "I don't know if you can search either"). While a person types, the posts
 * already read answer at once and nothing leaves this computer. Enter also asks Bluesky (people always; every post with
 * the operator's own account) and the posts kept in Unified Memory. No model runs. */
type Topic = { tag: string; count: number };
type Answer = { scope: 'bluesky' | 'collected'; posts: Post[]; loaded?: Post[]; accounts?: Author[] | null; topics?: Topic[]; note?: string };
export type SocialSearch = { query: string; asked: string; loaded: Answer | null; found: Answer | null; memory: Post[] | null; state: 'idle' | 'loading' | 'ready' | 'failed'; error: string };

const json = async <T,>(response: Response, otherwise: string): Promise<T> => { const body = await response.json().catch(noJson); if (!response.ok) throw Error(body.error || otherwise); return body as T; };
/** `query` is the text in the field; `asked` the text of the last Enter. `turn` grows with each Enter. */
export function useSocialSearch(query: string, asked: string, turn: number, networks = 'bluesky'): SocialSearch {
  const typed = query.trim().length >= 2 ? query.trim() : '';
  const [loaded, setLoaded] = useState<Answer | null>(null), [found, setFound] = useState<Answer | null>(null), [memory, setMemory] = useState<Post[] | null>(null), [state, setState] = useState<SocialSearch['state']>('idle'), [error, setError] = useState('');
  useEffect(() => {
    if (!typed) { setLoaded(null); return; }
    const owner = new AbortController(), timer = setTimeout(() => {
      fetch(`/api/social/bluesky/search/loaded?q=${encodeURIComponent(typed)}${networks === 'bluesky' ? '' : `&networks=${networks}`}`, { credentials: 'same-origin', signal: owner.signal }).then((response) => json<Answer>(response, 'The posts did not answer.')).then(setLoaded).catch(() => { if (!owner.signal.aborted) setLoaded({ scope: 'collected', posts: [] }); });
    }, 140);
    return () => { clearTimeout(timer); owner.abort(); };
  }, [typed, networks]);
  useEffect(() => {
    setFound(null); setMemory(null); setError('');
    if (!asked) { setState('idle'); return; }
    const owner = new AbortController(), init = { credentials: 'same-origin' as const, signal: owner.signal }; setState('loading');
    fetch(`/api/social/bluesky/search?q=${encodeURIComponent(asked)}${networks === 'bluesky' ? '' : `&networks=${networks}`}`, init).then((response) => json<Answer>(response, 'Bluesky search did not answer.')).then((value) => { if (owner.signal.aborted) return; setFound(value); setState('ready'); })
      .catch((reason) => { if (!owner.signal.aborted) { setError(reason instanceof Error ? reason.message : 'Bluesky search did not answer.'); setState('failed'); } });
    fetch(`/api/global-feed/search?q=${encodeURIComponent(asked)}`, init).then((response) => json<{ posts?: RetainedCard[] }>(response, '')).then((value) => setMemory((value.posts || []).flatMap((card) => postFromCard(card) || [])))
      .catch(() => { if (!owner.signal.aborted) setMemory([]); });
    return () => owner.abort();
  }, [asked, turn, networks]);
  return { query: typed, asked, loaded, found, memory, state, error };
}

export function SocialSearchResults({ search, side, columns, selected, onOpen, onTopic, onSubmit, further, children, container }: {
  search: SocialSearch; side: Lean | null; columns: number; selected?: string; onOpen(post: Post): void; onTopic(tag: string): void; onSubmit(): void;
  /** Other places to search, as buttons. */
  further?: React.ReactNode; children?: React.ReactNode; container?: React.RefObject<HTMLDivElement | null>;
}) {
  const answered = search.asked && search.asked === search.query, found = answered ? search.found : null;
  const ofSide = (posts: Post[] = []) => side ? posts.filter((post) => post.lean === side && post.bias !== 'not rated') : posts;
  const wide = found?.scope === 'bluesky', here = ofSide(wide ? found?.loaded : found?.posts || search.loaded?.posts), everywhere = wide ? ofSide(found?.posts) : [];
  const listed = new Set([...here, ...everywhere].map((post) => post.id)), kept = answered ? ofSide(search.memory || []).filter((post) => !listed.has(post.id)) : [];
  const topics = (found?.topics || search.loaded?.topics || []).filter((topic) => topic.tag.toLowerCase() !== search.query.replace(/^#/, '').toLowerCase());
  const busy = Boolean(answered && search.state === 'loading'), nothing = !here.length && !everywhere.length && !kept.length;
  const grid = (posts: Post[]) => <Columns items={posts} columns={columns}>{(post) => <PostCard key={post.id} post={post} onOpen={onOpen} selected={selected === post.id} platformMark />}</Columns>;
  return <section className="social-results" aria-label="Search results" ref={container as React.RefObject<HTMLElement>}>
    <div className="social-further">{!answered && <button type="button" className="ge-btn ge-btn-small ge-btn-primary" onClick={onSubmit}>Search Bluesky and your Memory</button>}{further}</div>
    {answered && found?.accounts && found.accounts.length > 0 && <section aria-label="People"><SectionHead title="People" /><ul className="social-found-people">{found.accounts.map((person) => <li key={person.did || person.handle}>
      <a href={`https://bsky.app/profile/${person.handle}`} target="_blank" rel="noopener noreferrer"><Avatar author={person} size={34} /><span><strong>{person.displayName || person.handle}</strong><small>@{person.handle}</small></span></a></li>)}</ul></section>}
    {topics.length > 0 && <section aria-label="Topics"><SectionHead title="Topics" /><div className="social-topics">{topics.map((topic) => <button key={topic.tag} type="button" className="ge-btn ge-btn-small" onClick={() => onTopic(topic.tag)}>#{topic.tag}<small>{topic.count}</small></button>)}</div></section>}
    {everywhere.length > 0 && <section aria-label="Posts on Bluesky"><SectionHead title="Posts on Bluesky" note={counted(everywhere.length, 'post')} />{grid(everywhere)}</section>}
    {here.length > 0 && <section aria-label="Posts from the publishers here"><SectionHead title="Posts from the publishers here" note={counted(here.length, 'post')} />{grid(here)}</section>}
    {kept.length > 0 && <section aria-label="Posts in your Memory"><SectionHead title="Posts in your Memory" note={counted(kept.length, 'post')} />{grid(kept)}</section>}
    {children}
    {busy && <LoadingSkeleton label="Searching Bluesky" shape="cards" count={columns} />}
    {answered && search.state === 'failed' && <p className="social-note" role="alert">{search.error}</p>}
    {nothing && !busy && (search.loaded || answered) && <p className="social-empty">{answered ? `No post has “${search.query}”${side ? ' on this side' : ''}.` : `No post on this page has “${search.query}”. Press Enter to search Bluesky and your Memory.`}</p>}
    {answered && found?.note && <p className="social-note">{found.note}</p>}
  </section>;
}
