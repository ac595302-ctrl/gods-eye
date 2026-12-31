import React, { useEffect, useRef, useState } from 'react';
import { brokenPhoto, drawnPhoto, noteBrokenPhoto, notePhoto, photoHints } from '../../../components/media/photoHints';
import type { IdentityPicture } from '../../../shared/memoryIdentityPicture';

// The shared record picture service has already kept the item's image. Its cache-only answer never looks at a remote
// name or source. Ask only as the row approaches the viewport, and retire the answer when the row is removed or changes.
function useRetainedPicture(candidate: IdentityPicture, anchor: React.RefObject<HTMLSpanElement | null>) {
  const [found, setFound] = useState<{ key: string; picture: IdentityPicture }>();
  useEffect(() => {
    if (!candidate.resolve || !anchor.current) return;
    const key = candidate.src, owner = new AbortController();
    let requested = false;
    const request = () => {
      if (requested || owner.signal.aborted) return;
      requested = true;
      void fetch(key, { credentials: 'same-origin', signal: owner.signal }).then(response => response.ok ? response.json() : null).then(value => {
        if (owner.signal.aborted || value?.state !== 'ready' || value.kind !== candidate.kind || !/^\/api\/neural-map\/records\/picture-file\/[0-9a-f]{20}$/.test(value.src)) return;
        const credit = [candidate.source, value.credit?.artist, value.credit?.licence].filter(part => typeof part === 'string' && part).join(' · ');
        setFound({ key, picture: { src: value.src, kind: candidate.kind, source: credit } });
      }).catch(() => undefined);
    };
    const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { observer?.disconnect(); request(); }
    }, { rootMargin: '200px 0px' });
    if (observer) observer.observe(anchor.current); else request();
    return () => { observer?.disconnect(); owner.abort(); };
  }, [candidate.src, candidate.kind, candidate.resolve, anchor]);
  return !candidate.resolve ? candidate : found?.key === candidate.src ? found.picture : undefined;
}

export default function IdentityRowPicture({ candidate, fallback, color }: { candidate: IdentityPicture; fallback: React.ReactNode; color: string }) {
  const anchor = useRef<HTMLSpanElement>(null), picture = useRetainedPicture(candidate, anchor);
  const [shown, setShown] = useState(''), [failed, setFailed] = useState('');
  const src = picture?.src || '', ready = Boolean(src && (shown === src || drawnPhoto(src)) && failed !== src);
  const display = Boolean(src && failed !== src && !brokenPhoto(src));
  const fail = () => { if (src) { noteBrokenPhoto(src); setFailed(src); } };
  return <span ref={anchor} className="unified-library-disc unified-library-identity" data-kind={candidate.kind} style={{ '--type': color } as React.CSSProperties} title={display ? picture?.source : undefined} aria-hidden="true">
    {(!ready || !display) && fallback}
    {display && <img key={src} src={src} alt="" {...photoHints(src)} referrerPolicy="no-referrer" style={ready ? undefined : { visibility: 'hidden' }} onLoad={event => {
      if (event.currentTarget.naturalWidth < 8 || event.currentTarget.naturalHeight < 8) { fail(); return; }
      notePhoto(src); setShown(src);
    }} onError={fail} />}
  </span>;
}
