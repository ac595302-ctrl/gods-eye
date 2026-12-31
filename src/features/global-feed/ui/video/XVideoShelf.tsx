import { useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { compact } from './videoFormat';
import { ArrowUpRight, Mic } from 'lucide-react';
import { externalAppsClient, ExternalAppsClientError, type ExternalAppsClient, type XSpace } from '../../../external-apps/ui/client';
import type { VideoItem } from '../../shared/videoFeed';
import { VideoCard } from './VideoParts';
import { xPostVideo } from './xVideo';

/** Recent-search queries per Global Feed category: posts with video, no reposts, English. Search operators are X's
 * own (`has:videos`); the query is shown to the operator before it runs. */
export const X_VIDEO_QUERIES: Record<string, string> = {
  ALL: '(breaking OR news OR live) has:videos -is:retweet lang:en',
  WORLD: '(breaking OR footage OR "live from") has:videos -is:retweet lang:en',
  TECHNOLOGY: '(AI OR launch OR "tech news") has:videos -is:retweet lang:en',
  FINANCE: '(stocks OR markets OR earnings OR "the Fed") has:videos -is:retweet lang:en',
  SPORTS: '(highlights OR goal OR touchdown OR "full-time") has:videos -is:retweet lang:en',
  CYBERSECURITY: '(cyberattack OR ransomware OR breach OR vulnerability) has:videos -is:retweet lang:en',
};

const SPACES_QUERIES: Record<string, string> = { ALL: 'news', WORLD: 'news', TECHNOLOGY: 'tech', FINANCE: 'markets', SPORTS: 'sports', CYBERSECURITY: 'cybersecurity' };

/** Posts with video from X for the category, read only when the operator asks (each load is an X API read on their
 * plan) through their own X connection. Viewing does not save; a post is saved through the X evidence review. */
/** A niche's own X query: its keywords (quoted when they have spaces or accents), posts with video, no reposts. */
export function xNicheQuery(keywords: string[]) {
  const terms = keywords.slice(0, 6).map((keyword) => /^[A-Za-z0-9]+$/.test(keyword) ? keyword : `"${keyword.replace(/"/g, '')}"`);
  return `(${terms.join(' OR ')}) has:videos -is:retweet`;
}

export function XVideoShelf({ category, match, current, onPlay, onOpenX, client = externalAppsClient }: {
  category: string; match?: string[]; current?: string; onPlay(item: VideoItem): void; onOpenX(): void; client?: ExternalAppsClient;
}) {
  const [state, setState] = useState<{ kind: 'idle' | 'loading' } | { kind: 'ready'; items: VideoItem[]; scanned: number } | { kind: 'unavailable'; message: string }>({ kind: 'idle' });
  const [spaces, setSpaces] = useState<{ kind: 'none' } | { kind: 'ready'; items: XSpace[] } | { kind: 'needs_permission' } | { kind: 'failed'; message: string }>({ kind: 'none' });
  const owner = useRef<AbortController | null>(null);
  const matchKey = (match || []).join('\u0000');
  useEffect(() => { owner.current?.abort(); setState({ kind: 'idle' }); setSpaces({ kind: 'none' }); }, [category, matchKey]);
  useEffect(() => () => owner.current?.abort(), []);
  const query = match?.length ? xNicheQuery(match) : X_VIDEO_QUERIES[category] || X_VIDEO_QUERIES.ALL;
  const load = async () => {
    owner.current?.abort();
    const controller = new AbortController(); owner.current = controller;
    setState({ kind: 'loading' });
    try {
      const [connection, settings] = await Promise.all([client.xStatus(controller.signal), client.xReadSettings(controller.signal)]);
      if (controller.signal.aborted) return;
      if (!connection.connected) return setState({ kind: 'unavailable', message: 'Connect X in External Apps to load posts with video.' });
      if (!settings.readEnabled) return setState({ kind: 'unavailable', message: 'Turn on X reads in External Apps to load posts with video.' });
      const [result, spaceRead] = await Promise.all([client.xSearch({ query }, controller.signal),
        // Live Spaces on the same subject (public metadata; X offers no Spaces audio through its API).
        client.xSpaces({ query: match?.[0] || SPACES_QUERIES[category] || SPACES_QUERIES.ALL, state: 'live' }, controller.signal).then((value) => ({ ok: true as const, value }), (error: unknown) => ({ ok: false as const, error }))]);
      if (controller.signal.aborted) return;
      const items = result.posts.map(xPostVideo).filter((item): item is VideoItem => Boolean(item));
      setState({ kind: 'ready', items, scanned: result.posts.length });
      if ('value' in spaceRead) setSpaces({ kind: 'ready', items: spaceRead.value.spaces });
      else {
        const failure = 'error' in spaceRead ? spaceRead.error : undefined;
        setSpaces(failure instanceof ExternalAppsClientError && failure.code === 'scope_missing' ? { kind: 'needs_permission' }
          : { kind: 'failed', message: failure instanceof ExternalAppsClientError ? failure.message : 'Spaces could not be read now.' });
      }
    } catch (error) {
      if (!controller.signal.aborted) setState({ kind: 'unavailable', message: error instanceof ExternalAppsClientError ? error.message : 'X could not be read now.' });
    }
  };
  return (
    <section className="gf-watch-grid gf-watch-x" aria-label="Posts with video from X">
      <header><h3>From X</h3><small title={query}>Posts with video about {query.replace(/ has:videos.*$/, '').replace(/[()"]/g, '').split(' OR ').join(', ')}</small>
        {state.kind !== 'idle' && state.kind !== 'loading' && <button type="button" onClick={load} aria-label="Load posts from X again"><RefreshCw size={13} aria-hidden="true" /></button>}</header>
      {state.kind === 'idle' && <p className="gf-watch-quiet">Uses your X connection. Each load reads up to 10 posts and the live Spaces list, billed per item from your X credits. <button type="button" onClick={load}>Load posts with video</button></p>}
      {state.kind === 'loading' && <p className="gf-watch-quiet" role="status">Reading X…</p>}
      {state.kind === 'unavailable' && <p className="gf-watch-quiet" role="alert">{state.message} <button type="button" onClick={onOpenX}>Open X in External Apps</button></p>}
      {spaces.kind === 'ready' && spaces.items.length > 0 && <div className="gf-watch-spaces" aria-label="Live Spaces"><h4><Mic size={13} aria-hidden="true" />Spaces live now</h4>
        <ul>{spaces.items.map((space) => <li key={space.id}><a href={space.url} target="_blank" rel="noreferrer"><strong>{space.title}</strong>
          <small>{space.hosts.map((host) => host.username ? `@${host.username}` : host.name).filter(Boolean).join(', ') || 'X Space'}{space.participantCount !== undefined ? ` · ${compact(space.participantCount)} listening` : ''}{space.ticketed ? ' · ticketed' : ''}</small>
          <span>Listen on X<ArrowUpRight size={11} aria-hidden="true" /></span></a></li>)}</ul></div>}
      {spaces.kind === 'ready' && !spaces.items.length && <p className="gf-watch-quiet">No live Spaces on this subject right now.</p>}
      {spaces.kind === 'needs_permission' && <p className="gf-watch-quiet">Spaces need X's read-only Spaces permission. <button type="button" onClick={onOpenX}>Reconnect X with “Also allow Spaces”</button></p>}
      {spaces.kind === 'failed' && <p className="gf-watch-quiet">{spaces.message}</p>}
      {state.kind === 'ready' && (state.items.length
        ? <ul>{state.items.map((item) => <li key={item.key}><VideoCard item={item} current={current === item.key} onPlay={onPlay} /></li>)}</ul>
        : <p className="gf-watch-quiet">None of the {state.scanned} posts X returned carried a playable video.</p>)}
    </section>
  );
}
