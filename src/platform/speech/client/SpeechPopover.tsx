import { useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useOwnerWindow } from '../../windows/ownerWindow';
import SpeechSetup from './SpeechSetup';

/** The speech setup beside the microphone that asked for it. It is drawn above everything, so a small composer cannot
 * cut it off; Escape, a press outside and its own button close it. A running download goes on. */
export default function SpeechPopover({ anchor, reason, onClose }: { anchor: RefObject<HTMLElement | null>; reason?: string; onClose(): void }) {
  const panel = useRef<HTMLDivElement>(null), ownerWindow = useOwnerWindow(), closing = useRef(onClose); closing.current = onClose;
  const [place, setPlace] = useState<CSSProperties>({ left: 12, bottom: 12, visibility: 'hidden' });
  useLayoutEffect(() => {
    const doc = ownerWindow.document;
    const measure = () => {
      const from = anchor.current?.getBoundingClientRect(), box = panel.current?.getBoundingClientRect(); if (!from || !box) return;
      const width = ownerWindow.innerWidth, height = ownerWindow.innerHeight, above = from.top - 18 >= Math.min(box.height, height - from.bottom);
      const next: CSSProperties = { left: Math.max(12, Math.min(from.right - box.width, width - box.width - 12)), ...(above ? { bottom: height - from.top + 8, maxHeight: Math.max(140, from.top - 20) } : { top: from.bottom + 8, maxHeight: Math.max(140, height - from.bottom - 20) }) };
      setPlace((old) => JSON.stringify(old) === JSON.stringify(next) ? old : next);
    };
    const press = (event: PointerEvent) => { if (!panel.current?.contains(event.target as Node)) closing.current(); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closing.current(); anchor.current?.querySelector('button')?.focus(); } };
    measure();
    const size = new ResizeObserver(measure); if (panel.current) size.observe(panel.current);
    ownerWindow.addEventListener('resize', measure); ownerWindow.addEventListener('scroll', measure, true); ownerWindow.addEventListener('keydown', escape, true); doc.addEventListener('pointerdown', press);
    panel.current?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
    return () => { size.disconnect(); ownerWindow.removeEventListener('resize', measure); ownerWindow.removeEventListener('scroll', measure, true); ownerWindow.removeEventListener('keydown', escape, true); doc.removeEventListener('pointerdown', press); };
  }, [anchor, ownerWindow]);
  return createPortal(<div ref={panel} role="dialog" aria-label="Speech setup" className="speech-popover" style={place}>
    <SpeechSetup reason={reason}/>
    <button type="button" className="ge-btn ge-btn-icon ge-btn-small speech-popover-close" onClick={onClose} aria-label="Close speech setup"><X size={14} aria-hidden="true"/></button>
  </div>, ownerWindow.document.body);
}
