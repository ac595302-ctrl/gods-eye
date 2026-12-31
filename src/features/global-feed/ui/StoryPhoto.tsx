import { useState } from 'react';
import type { Article } from '../../../store/useNewsStore';
import ViewportImage from '../../../components/media/ViewportImage';
import { usePublisherPhoto } from '../runtime/usePublisherPhoto';
import { brokenPhoto, drawnPhoto } from '../../../components/media/photoHints';

/** Show only the report's own picture. Leave the space quiet during decoding (F-435),
 * then release the slot if every source fails or times out. */
export default function StoryPhoto({ article, lead = false, className = 'discovery-photo' }: { article: Article; lead?: boolean; className?: string }) {
  const {src, anchor, fail} = usePublisherPhoto<HTMLDivElement>(article);
  const start = () => ({ src, is: !src || brokenPhoto(src) ? 'none' : drawnPhoto(src) ? 'shown' : 'waits' });
  const [photo, setPhoto] = useState(start);
  if (photo.src !== src) setPhoto(start());
  if (!src || photo.is === 'none' || photo.src !== src) return <div aria-hidden="true" ref={anchor} style={{position:'absolute',width:1,height:1,pointerEvents:'none'}}/>;
  return <div ref={anchor} className={className}>
    <ViewportImage src={src} alt={article.title} loading={lead ? 'eager' : 'lazy'} decoding="async" referrerPolicy="no-referrer"
      style={photo.is === 'shown' ? undefined : { visibility: 'hidden' }} onLoad={() => setPhoto({ src, is: 'shown' })} onError={fail} onLoadTimeout={fail} />
  </div>;
}
