import { useEffect, useMemo, useRef, useState } from 'react';
import { PlayCircle } from 'lucide-react';
import { useKeptState } from '../../../../platform/keptState';
import { useForYouStore } from '../../../../store/useForYouStore';
import type { VideoItem } from '../../shared/videoFeed';
import { VideoPlayer } from './VideoPlayer';
import { VideoCard, VideoSaveAction } from './VideoParts';
import { readVideos, VIDEO_SEEN_ENDPOINT } from './videoClient';
import { reportSeen, useSeenRecords } from '../useSeenRecords';
import { rankVideosForYou } from './videoRanking';

/** Videos in For You: the same public news videos as Watch, ranked by the reader's For You topics and keywords. One
 * plays in place; "Open in Watch" carries it to the full view. Not part of the article edition. */
export default function ForYouVideos({ category, onWatch }: { category: string; onWatch(item: VideoItem): void }) {
  const preferences = useForYouStore((state) => state.global);
  const [items, setItems] = useKeptState<VideoItem[]>(`feed-videos:${category || 'ALL'}`, []), [playing, setPlaying] = useState<VideoItem | null>(null);
  useEffect(() => {
    const owner = new AbortController();
    readVideos(category || 'ALL', false, owner.signal).then((body) => { if (!owner.signal.aborted) setItems(body.items); }).catch(() => undefined);
    return () => owner.abort();
  }, [category]);
  const ranked = useMemo(() => rankVideosForYou(items, { topics: preferences.topics, keywords: preferences.keywords }).slice(0, 4), [items, preferences.topics, preferences.keywords]);
  const shelf = useRef<HTMLElement | null>(null);
  useSeenRecords(shelf, ranked, { endpoint: VIDEO_SEEN_ENDPOINT, attribute: 'data-video-key' });
  const play = (item: VideoItem) => { setPlaying(item); reportSeen(VIDEO_SEEN_ENDPOINT, item.key); };
  if (!ranked.length) return null;
  return (
    <section className="gf-foryou-videos" aria-label="Videos for you" ref={shelf}>
      <header><PlayCircle size={16} aria-hidden="true" /><h2>Videos for you</h2><small>From your topics{preferences.keywords.length ? ' and keywords' : ''} · public news channels</small>
        <button type="button" onClick={() => onWatch(playing || ranked[0].item)}>Open in Watch</button></header>
      {playing && <div className="gf-foryou-stage"><VideoPlayer source={{ kind: 'video', item: playing }} autoPlay />
        <div><strong>{playing.title}</strong><small>{playing.channel.name}</small><VideoSaveAction item={playing}/><button type="button" onClick={() => setPlaying(null)}>Close</button></div></div>}
      <ul>{ranked.map(({ item, why }) => <li key={item.key}><VideoCard item={item} current={playing?.key === item.key} onPlay={play} />{why.startsWith('Mentions') && <span className="gf-foryou-why">{why}</span>}</li>)}</ul>
    </section>
  );
}
