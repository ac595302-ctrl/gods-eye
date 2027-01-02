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
export function useSocialSearch(query: string, asked: string, turn: number, networks = 'bluesky', loadedRevision = '', sourceRevision?: number): SocialSearch {
  const typed = query.trim().length >= 2 ? query.trim() : '';
  const localScope = `${networks}:${sourceRevision ?? ''}:${typed}`, askedScope = `${networks}:${sourceRevision ?? ''}:${asked}:${turn}`;
  const [collected, setCollected] = useState<{ scope: string; value: Answer } | null>(null);
  const [finished, setFinished] = useState<{ scope: string; value: Answer } | null>(null), [remembered, setRemembered] = useState<{ scope: string; value: Post[] } | null>(null), [state, setState] = useState<SocialSearch['state']>('idle'), [error, setError] = useState('');
  useEffect(() => {
    if (!typed) { setCollected(null); return; }
    const owner = new AbortController(), timer = setTimeout(() => {
      fetch(`/api/social/bluesky/search/loaded?q=${encodeURIComponent(typed)}${networks === 'bluesky' ? '' : `&networks=${networks}`}`, { credentials: 'same-origin', signal: owner.signal }).then((response) => json<Answer>(response, 'The posts did not answer.')).then(value => { if (!owner.signal.aborted) setCollected({ scope: localScope, value }); }).catch(() => { if (!owner.signal.aborted) setCollected({ scope: localScope, value: { scope: 'collected', posts: [] } }); });
    }, 140);
    return () => { clearTimeout(timer); owner.abort(); };
  }, [localScope, loadedRevision]);
  useEffect(() => {
    setFinished(null); setRemembered(null); setError('');
    if (!asked) { setState('idle'); return; }
    const owner = new AbortController(), init = { credentials: 'same-origin' as const, signal: owner.signal }; setState('loading');
    fetch(`/api/social/bluesky/search?q=${encodeURIComponent(asked)}${networks === 'bluesky' ? '' : `&networks=${networks}`}`, init).then((response) => json<Answer>(response, 'Public post search did not answer.')).then((value) => { if (owner.signal.aborted) return; setFinished({ scope: askedScope, value }); setState('ready'); })
      .catch((reason) => { if (!owner.signal.aborted) { setError(reason instanceof Error ? reason.message : 'Bluesky search did not answer.'); setState('failed'); } });
    fetch(`/api/global-feed/search?q=${encodeURIComponent(asked)}`, init).then((response) => json<{ posts?: RetainedCard[] }>(response, '')).then((value) => { if (!owner.signal.aborted) setRemembered({ scope: askedScope, value: (value.posts || []).flatMap((card) => postFromCard(card) || []).filter(post => networks.split(',').includes(post.platform || 'bluesky')) }); })
      .catch(() => { if (!owner.signal.aborted) setRemembered({ scope: askedScope, value: [] }); });
    return () => owner.abort();
  }, [askedScope]);
  const loaded = collected?.scope === localScope ? collected.value : null, found = finished?.scope === askedScope ? finished.value : null;
  return { query: typed, asked, loaded, found, memory: remembered?.scope === askedScope ? remembered.value : null, state, error };
}

export function SocialSearchResults({ search, side, columns, selected, onOpen, onTopic, onSubmit, further, children, container }: {
  search: SocialSearch; side: Lean | null; columns: number; selected?: string; onOpen(post: Post): void; onTopic(tag: string): void; onSubmit(): void;
  /** Other places to search, as buttons. */
  further?: React.ReactNode; children?: React.ReactNode; container?: React.RefObject<HTMLDivElement | null>;
}) {
  const answered = search.asked && search.asked === search.query, found = answered ? search.found : null;
  const ofSide = (posts: Post[] = []) => side ? posts.filter((post) => post.lean === side && post.bias !== 'not rated') : posts;
  const wide = found?.scope === 'bluesky', local = search.loaded?.posts ?? (wide ? found?.loaded : found?.posts);
  const everywhere = wide ? ofSide(found?.posts) : [], elsewhere = new Set(everywhere.map(post => post.id));
  const here = ofSide(local).filter(post => !elsewhere.has(post.id));
  const listed = new Set([...here, ...everywhere].map((post) => post.id)), kept = answered ? ofSide(search.memory || []).filter((post) => !listed.has(post.id)) : [];
  const topics = (found?.topics || search.loaded?.topics || []).filter((topic) => topic.tag.toLowerCase() !== search.query.replace(/^#/, '').toLowerCase());
  const busy = Boolean(answered && search.state === 'loading'), nothing = !here.length && !everywhere.length && !kept.length;
  const grid = (posts: Post[]) => <Columns items={posts} columns={columns}>{(post) => <PostCard key={post.id} post={post} onOpen={onOpen} selected={selected === post.id} platformMark />}</Columns>;
  return <section className="social-results" aria-label="Search results" ref={container as React.RefObject<HTMLElement>}>
    <div className="social-further">{!answered && <button type="button" className="ge-btn ge-btn-small ge-btn-primary" onClick={onSubmit}>Search public posts and your Memory</button>}{further}</div>
    {answered && found?.accounts && found.accounts.length > 0 && <section aria-label="People"><SectionHead title="People" /><ul className="social-found-people">{found.accounts.map((person) => <li key={person.did || person.handle}>
      <a href={`https://bsky.app/profile/${person.handle}`} target="_blank" rel="noopener noreferrer"><Avatar author={person} size={34} /><span><strong>{person.displayName || person.handle}</strong><small>@{person.handle}</small></span></a></li>)}</ul></section>}
    {topics.length > 0 && <section aria-label="Topics"><SectionHead title="Topics" /><div className="social-topics">{topics.map((topic) => <button key={topic.tag} type="button" className="ge-btn ge-btn-small" onClick={() => onTopic(topic.tag)}>#{topic.tag}<small>{topic.count}</small></button>)}</div></section>}
    {everywhere.length > 0 && <section aria-label="Posts on Bluesky"><SectionHead title="Posts on Bluesky" note={counted(everywhere.length, 'post')} />{grid(everywhere)}</section>}
    {here.length > 0 && <section aria-label="Posts from the publishers here"><SectionHead title="Posts from the publishers here" note={counted(here.length, 'post')} />{grid(here)}</section>}
    {kept.length > 0 && <section aria-label="Posts in your Memory"><SectionHead title="Posts in your Memory" note={counted(kept.length, 'post')} />{grid(kept)}</section>}
    {children}
    {busy && <LoadingSkeleton label="Searching social posts" shape="cards" count={columns} />}
    {answered && search.state === 'failed' && <p className="social-note" role="alert">{search.error}</p>}
    {nothing && !busy && (search.loaded || answered) && <p className="social-empty">{answered ? `No post has “${search.query}”${side ? ' on this side' : ''}.` : `No collected post has “${search.query}”. Press Enter to search public posts and your Memory.`}</p>}
    {answered && found?.note && <p className="social-note">{found.note}</p>}
  </section>;
}
