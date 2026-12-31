import { useEffect, useRef, useState } from 'react';
import { publicReaderImageUrl } from '../../../utils/sanitizeHtml';
import { useAppStore } from '../../../store/useAppStore';

/** A feed's observed image remains usable when the article page denies extraction. */
export default function ReaderFeedImage({ image, sourceUrl }: { image?: string; sourceUrl: string }) {
  const original = typeof image === 'string' && image.length <= 4000 ? publicReaderImageUrl(image) : null;
  const [recovery, setRecovery] = useState(false), [failed, setFailed] = useState(false);
  useEffect(() => { setRecovery(false); setFailed(false); }, [original, sourceUrl]);
  const loaded=useRef(false);
  useEffect(() => {
    loaded.current=false;
    if(!original||failed)return;
    const timer=setTimeout(()=>{if(!loaded.current){if(!recovery)setRecovery(true);else setFailed(true);}},recovery?12000:5000);
    return()=>clearTimeout(timer);
  },[original,recovery,failed]);
  if (!original || failed) return null;
  const preferred = new URL(original); preferred.protocol = 'https:';
  const source = publicReaderImageUrl(sourceUrl);
  return <figure className="reader-feed-image">
    <img src={recovery && source ? `/api/news/reader-media?${new URLSearchParams({ url: original, source: new URL(source).origin + '/' })}` : preferred.href}
      alt="" referrerPolicy="no-referrer" decoding="async" onLoad={()=>{loaded.current=true;}}
      onError={() => { if (!recovery && source) setRecovery(true); else setFailed(true); }} />
    <figcaption>Image supplied with the publisher’s feed preview <button type="button" className="reader-feed-image-lens" onClick={() => useAppStore.getState().openWindow('lens', 'Lens', { imageUrl: preferred.href, title: new URL(source || original).hostname }, { width: 1240, height: 820 })}>Look up in Lens</button></figcaption>
  </figure>;
}
