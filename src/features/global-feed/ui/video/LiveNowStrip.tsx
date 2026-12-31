import { useEffect, useState } from 'react';
import { Radio } from 'lucide-react';
import type { VideoItem } from '../../shared/videoFeed';
import { readVideos } from './videoClient';
import { compact } from './videoFormat';

/** Breaking: what is on air now, above Live Wire. Shown only when YouTube's own live state says a stream is on air
 * (with the operator's key); without that, nothing is labelled live. Choosing one opens it in Watch. */
export default function LiveNowStrip({ category, onWatch }: { category: string; onWatch(item: VideoItem): void }) {
  const [live, setLive] = useState<VideoItem[]>([]);
  useEffect(() => {
    const owner = new AbortController();
    readVideos(category || 'ALL', false, owner.signal)
      .then((body) => { if (!owner.signal.aborted) setLive(body.enrichment?.state === 'applied' ? body.items.filter((item) => item.live === 'live').slice(0, 8) : []); })
      .catch(() => { if (!owner.signal.aborted) setLive([]); });
    return () => owner.abort();
  }, [category]);
  if (!live.length) return null;
  return (
    <nav className="gf-live-now" aria-label="On air now">
      <span className="gf-live-now-label"><Radio size={13} aria-hidden="true" />On air</span>
      {live.map((item) => <button key={item.key} type="button" onClick={() => onWatch(item)} title={item.title}>
        <strong>{item.channel.name}</strong><span>{item.title}</span>{item.liveDetails?.concurrentViewers !== undefined && <small>{compact(item.liveDetails.concurrentViewers)} watching</small>}
      </button>)}
    </nav>
  );
}
