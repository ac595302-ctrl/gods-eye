import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Play, Radio } from 'lucide-react';
import { useOwnerWindow } from '../../../../platform/windows/ownerWindow';
import { YOUTUBE_PREVIEW_MS } from '../../shared/youtubeRetention';
import { useScreenShown } from '../../../../platform/sessions/screenShown';
import { startVisibilityOwnedInterval } from '../../../../utils/visibilityScheduler';
import type { VideoItem } from '../../shared/videoFeed';
import { readVideos } from './videoClient';
import { compact, rowPicture } from './videoFormat';

function Broadcast({ item, onWatch }: { item: VideoItem; onWatch(item: VideoItem): void }) {
  const [failed, setFailed] = useState('');
  const image = item.thumbnail && rowPicture(item.thumbnail);
  const count = item.liveDetails?.concurrentViewers;
  return <button className="gf-broadcast" type="button" onClick={() => onWatch(item)} title={item.title}>
    <span className="gf-broadcast-picture" aria-hidden="true">
      {image && image !== failed && <img src={image} alt="" onError={() => setFailed(image)} decoding="async" referrerPolicy="no-referrer" />}
      <Play size={12} fill="currentColor" />
    </span>
    <span className="gf-broadcast-copy">
      <span className="gf-broadcast-source"><strong>{item.channel.name}</strong>
        {count !== undefined && <small>{compact(count)} watching</small>}
      </span>
      <span className="gf-broadcast-title">{item.title.replace(/^live\s*[:|–—-]\s*/i, '')}</span>
    </span>
  </button>;
}

/** Only the platform can mark a broadcast as live. Poll the shared cache while visible,
 * and follow a partial channel read without forcing another platform refresh. */
export default function LiveNowStrip({ category, onWatch }: { category: string; onWatch(item: VideoItem): void }) {
  const [live, setLive] = useState<(VideoItem & { expiresAt: number })[]>([]);
  const ownerWindow = useOwnerWindow();
  useEffect(() => {
    if (!live.length) return;
    const earliest = Math.min(...live.map(item => item.expiresAt));
    const timer = setTimeout(() => setLive(items => items.filter(item => item.expiresAt > Date.now())), Math.max(1, earliest - Date.now()));
    return () => clearTimeout(timer);
  }, [live]);
  const [first, setFirst] = useState(0);
  const [capacity, setCapacity] = useState(1);
  const row = useRef<HTMLDivElement>(null);
  const shown = useScreenShown();
  useEffect(() => {
    setLive([]); setFirst(0);
    if (!shown) return;
    const owner = new AbortController();
    let next: ReturnType<typeof setTimeout> | undefined, pending = false;
    const read = async (remaining: number) => {
      if (pending || ownerWindow.document.hidden || owner.signal.aborted) return;
      clearTimeout(next);
      pending = true;
      try {
        const body = await readVideos(category || 'ALL', false, AbortSignal.any([owner.signal, AbortSignal.timeout(10_000)]));
        if (owner.signal.aborted) return;
        setLive(body.enrichment?.state === 'applied' ? body.items.filter(item => item.live === 'live')
          .map(item => ({ ...item, expiresAt: Date.parse(item.apiObservation?.detailsAt || item.apiObservation?.listingAt || body.retrievedAt) + YOUTUBE_PREVIEW_MS }))
          .filter(item => item.expiresAt > Date.now() && item.expiresAt <= Date.now() + YOUTUBE_PREVIEW_MS).slice(0, 8) : []);
        if (body.askAgainMs && remaining > 0) {
          next = setTimeout(() => void read(remaining - 1), Math.max(1500, Math.min(body.askAgainMs, 30000)));
        }
      } catch {
        if (!owner.signal.aborted) setLive([]);
      } finally { pending = false; }
    };
    void read(2);
    const interval = startVisibilityOwnedInterval(() => void read(1), 300_000, { ownerWindow });
    return () => { interval.stop(); clearTimeout(next); owner.abort(); };
  }, [category, shown, ownerWindow]);
  const visible = live.length > 0;
  useLayoutEffect(() => {
    const el = row.current;
    if (!el) return;
    const measure = () => setCapacity(Math.min(5, Math.max(1, Math.floor((el.clientWidth + 12) / 332))));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [visible]);
  if (!visible) return null;
  const last = Math.max(0, live.length - capacity);
  const start = Math.min(first, last);
  return <nav className="gf-live-now" aria-label="On air now">
    <div className="gf-live-now-head">
      <span className="gf-live-now-label"><Radio size={16} aria-hidden="true" />On air</span>
      {last > 0 && <>
        <small aria-live="polite">{start + 1}{capacity > 1 && '–' + (start + capacity)} of {live.length}</small>
        <button type="button" aria-label="Previous broadcasts" disabled={!start} onClick={() => setFirst(Math.max(0, start - capacity))}><ChevronLeft size={16}/></button>
        <button type="button" aria-label="Next broadcasts" disabled={start === last} onClick={() => setFirst(Math.min(last, start + capacity))}><ChevronRight size={16}/></button>
      </>}
    </div>
    <div className="gf-broadcasts" ref={row}>
      {live.slice(start, start + capacity).map(item => <Broadcast key={item.key} item={item} onWatch={onWatch} />)}
    </div>
  </nav>;
}
