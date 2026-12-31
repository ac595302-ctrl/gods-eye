import React, { useEffect, useMemo, useRef } from 'react';
import { publicReaderImageUrl, sanitizeReaderHtml } from '../../../utils/sanitizeHtml';

/** Analysis ticks/stream updates must not repeatedly parse the unchanged article DOM. */
export default React.memo(function ReaderArticleBody({ html, className, sourceUrl }: { html: string; className?: string; sourceUrl?: string }) {
  const safeHtml = useMemo(() => sanitizeReaderHtml(html, { allowRemoteImages: true }), [html]);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = root.current; if (!element) return;
    const images = Array.from(element.querySelectorAll('img'));
    const failed = (event: Event) => {
      const image = event.currentTarget as HTMLImageElement;
      const original = publicReaderImageUrl(image.dataset.originalSource || image.dataset.originalPublicSrc || image.getAttribute('src') || '');
      const source = sourceUrl ? publicReaderImageUrl(sourceUrl) : null;
      if (original && source && !image.dataset.recoveryAttempted) {
        image.dataset.recoveryAttempted = 'true'; image.dataset.originalSource = original;
        image.src = `/api/news/reader-media?${new URLSearchParams({ url: original, source: new URL(source).origin + '/' }).toString()}`;
        return;
      }
      const notice = document.createElement('span'); notice.className = 'reader-media-unavailable';
      notice.textContent = image.alt ? `Publisher image unavailable: ${image.alt}` : 'Publisher image unavailable';
      image.replaceWith(notice);
    };
    // Lazy pictures never start loading in a moved-out window's blank document.
    if (element.ownerDocument !== document) images.forEach(image => { image.loading = 'eager'; });
    // A photo fills the text column; a logo, a portrait of the writer or an icon keeps its size.
    const seen = (event: Event) => { const image = event.currentTarget as HTMLImageElement; if (image.naturalWidth >= 320 && image.naturalHeight >= 160) image.dataset.photo = ''; };
    images.forEach(image => { image.addEventListener('load', seen); if (image.complete) seen({ currentTarget: image } as unknown as Event); });
    images.forEach(image => { image.addEventListener('error', failed); if (image.complete && image.naturalWidth === 0) failed({ currentTarget: image } as unknown as Event); });
    return () => images.forEach(image => { image.removeEventListener('error', failed); image.removeEventListener('load', seen); });
  }, [safeHtml, sourceUrl]);
  return <div ref={root} className={className} dangerouslySetInnerHTML={{ __html: safeHtml }} />;
});
