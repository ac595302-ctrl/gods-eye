import React, { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import RadioNowPlaying from './RadioNowPlaying';
import { requestRadioAsk, setRadioFull } from './radioPlayback';
import { showGlobalFeedRadio } from './radioNavigation';

/** The full-screen Now playing view, drawn at the app root so it opens from any feature (owner, 11 Dec 2026). Escape
 * or Exit full screen returns to the page underneath with the station still playing; Ask Feed opens Global Feed's Ask
 * Feed with the station attached. */
export default function RadioFullscreen() {
  const navigate = useNavigate();
  const root = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const node = root.current;
    if (!node) return;
    const doc = node.ownerDocument;
    const before = doc.activeElement as HTMLElement | null;
    node.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); setRadioFull(false); } };
    doc.addEventListener('keydown', onKey);
    return () => { doc.removeEventListener('keydown', onKey); before?.focus?.(); };
  }, []);
  return <div ref={root} className="radio-full" role="dialog" aria-modal="true" aria-label="Radio, full screen" tabIndex={-1}>
    <RadioNowPlaying variant="full" onExit={() => setRadioFull(false)} onAsk={(article) => { requestRadioAsk(article); showGlobalFeedRadio(navigate); }} />
  </div>;
}
