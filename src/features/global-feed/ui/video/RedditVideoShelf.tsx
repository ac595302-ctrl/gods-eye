import { useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { redditClient, RedditClientError, type RedditClient } from '../../../external-apps/ui/redditClient';
import type { VideoItem } from '../../shared/videoFeed';
import { feedKeywordMatcher } from '../../shared/feedTopics';
import { VideoCard } from './VideoParts';
import { redditPostVideo } from './redditVideo';

/** One public community per Global Feed category; its hot posts are read and only Reddit-hosted videos are kept. */
export const REDDIT_VIDEO_COMMUNITIES: Record<string, string> = { ALL: 'news', WORLD: 'worldnews', TECHNOLOGY: 'technology', FINANCE: 'stocks', SPORTS: 'sports', CYBERSECURITY: 'cybersecurity' };

/** Reddit-hosted videos for the category, read only when the operator asks, through their own Reddit connection.
 * Viewing does not save; Reddit comments open in the Reddit app view. */
export function RedditVideoShelf({ category, match, current, onPlay, onOpenReddit, client = redditClient }: {
  category: string; match?: string[]; current?: string; onPlay(item: VideoItem): void; onOpenReddit(): void; client?: RedditClient;
}) {
  const [state, setState] = useState<{ kind: 'idle' | 'loading' } | { kind: 'ready'; items: VideoItem[]; scanned: number } | { kind: 'unavailable'; message: string }>({ kind: 'idle' });
  const owner = useRef<AbortController | null>(null);
  const community = REDDIT_VIDEO_COMMUNITIES[category] || REDDIT_VIDEO_COMMUNITIES.ALL;
  // A niche keeps the same one read of the community and shows only the videos that mention it.
  const matchKey = (match || []).join('\u0000');
  const matches = useMemo(() => matchKey ? feedKeywordMatcher(matchKey.split('\u0000')) : null, [matchKey]);
  useEffect(() => { owner.current?.abort(); setState({ kind: 'idle' }); }, [category]);
  useEffect(() => () => owner.current?.abort(), []);
  const load = async () => {
    owner.current?.abort();
    const controller = new AbortController(); owner.current = controller;
    setState({ kind: 'loading' });
    try {
      const [status, settings] = await Promise.all([client.status(controller.signal), client.readSettings(controller.signal)]);
      if (controller.signal.aborted) return;
      if (!status.connected) return setState({ kind: 'unavailable', message: 'Connect Reddit in External Apps to load its videos.' });
      if (!settings.readEnabled) return setState({ kind: 'unavailable', message: 'Turn on Reddit reads in External Apps to load its videos.' });
      const page = await client.subreddit({ subreddit: community, sort: 'hot', limit: 50 }, controller.signal);
      if (controller.signal.aborted) return;
      const items = page.items.filter((post) => !post.isNsfw).map(redditPostVideo).filter((item): item is VideoItem => Boolean(item));
      // Kept whole; the niche filter applies when shown, so changing the niche needs no second read.
      setState({ kind: 'ready', items, scanned: page.items.length });
    } catch (error) {
      if (!controller.signal.aborted) setState({ kind: 'unavailable', message: error instanceof RedditClientError ? error.message : 'Reddit could not be read now.' });
    }
  };
  const shown = state.kind !== 'ready' ? [] : matches
    ? state.items.filter((item) => matches(`${item.title} ${item.description} ${item.hashtags.join(' ')} ${item.channel?.name || ''}`))
    : state.items;
  return (
    <section className="gf-watch-grid gf-watch-reddit" aria-label="Videos from Reddit">
      <header><h3>From Reddit</h3><small>Videos in r/{community}{match?.length ? ` that mention ${match[0]}` : ''}, hot now</small>
        {state.kind !== 'idle' && state.kind !== 'loading' && <button type="button" onClick={load} aria-label="Load Reddit videos again"><RefreshCw size={13} aria-hidden="true" /></button>}</header>
      {state.kind === 'idle' && <p className="gf-watch-quiet">Uses your Reddit connection; one read of r/{community}. <button type="button" onClick={load}>Load Reddit videos</button></p>}
      {state.kind === 'loading' && <p className="gf-watch-quiet" role="status">Reading Reddit…</p>}
      {state.kind === 'unavailable' && <p className="gf-watch-quiet" role="alert">{state.message} <button type="button" onClick={onOpenReddit}>Open Reddit in External Apps</button></p>}
      {state.kind === 'ready' && (shown.length
        ? <ul>{shown.map((item) => <li key={item.key}><VideoCard item={item} current={current === item.key} onPlay={onPlay} /></li>)}</ul>
        : <p className="gf-watch-quiet">{matches && state.items.length
          ? `None of the ${state.items.length} Reddit videos in r/${community} mentions ${match?.[0]} right now.`
          : `None of the ${state.scanned} hot posts in r/${community} is a Reddit-hosted video right now.`}</p>)}
    </section>
  );
}
