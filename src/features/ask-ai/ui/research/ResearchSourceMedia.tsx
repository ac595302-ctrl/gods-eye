import { isStoryImage } from '../../../../shared/newsStoryImage';
import React, { useEffect, useRef, useState } from 'react';
import type { ResearchCitation } from '../../../../shared/externalResearch';
import type { ResearchView } from '../../../../shared/researchView';
import { researchOutputUrl } from '../../../../shared/researchOutputUrl';

/** Retained publisher media accompanies its cited paragraph; it never adds evidence. */
export function citedFeedMedia(text: string, citations: ResearchCitation[], view?: ResearchView) {
  if (view?.surface !== 'feed') return [];
  const read = new Set((view.stories || []).filter(story => ['publisher_page_excerpt', 'feed_excerpt_only_publisher_unavailable'].includes(story.coverage)).map(story => story.citationId));
  const ids = [...text.matchAll(/\[(C\d+)\]/g)].map(match => match[1]);
  return [...new Set(ids)].flatMap(id => {
    const citation = citations.find(item => item.id === id && item.provider === 'news');
    const image = citation && researchOutputUrl(citation.image);
    return citation && image && isStoryImage(image) && read.has(id) ? [{ citation, image, publisher: view.stories?.find(story => story.citationId === id)?.publisher || 'Publisher' }] : [];
  });
}

export default function ResearchSourceMedia({ citation, image, publisher, onOpen }: ReturnType<typeof citedFeedMedia>[number] & { onOpen(citation: ResearchCitation): void }) {
  const frame = useRef<HTMLElement>(null);
  const [visible, setVisible] = useState(false), [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!frame.current) return;
    if (typeof IntersectionObserver === 'undefined') { setVisible(true); return; }
    const observer = new IntersectionObserver(entries => setVisible(entries.some(entry => entry.isIntersecting)));
    observer.observe(frame.current); return () => observer.disconnect();
  }, []);
  if (failed) return null;
  return <figure ref={frame} className="research-context-media" aria-label={`Publisher image for ${citation.title}`}>
    <div className="research-context-media-picture">{visible && <img src={`/api/connectors/research/image?url=${encodeURIComponent(image)}`} alt="" loading="lazy" decoding="async" referrerPolicy="same-origin" onError={() => setFailed(true)} />}</div>
    <figcaption><small>Publisher image · {publisher}</small><button type="button" onClick={() => onOpen(citation)}>{citation.title}<span aria-hidden="true"> ↗</span></button></figcaption>
  </figure>;
}
