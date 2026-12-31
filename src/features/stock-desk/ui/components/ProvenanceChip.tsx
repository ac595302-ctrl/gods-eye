import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { licenceLabel, provenanceTime, type Provenance } from '../lib/provenance';
import './provenance.css';
import { isNode } from '../../../../platform/dom/realmSafe';
import { useOwnerBody, useOwnerWindow } from '../../../../platform/windows/ownerWindow';

/** A wide, short strip: the five fields side by side keep a chart or table above or below it in view. */
const cardWidth = (win: Window) => Math.min(720, win.innerWidth - 16);

/** A number's source, one click away (adaptation plan §3.2, 24 Nov 2026). The chip names the source and its time; it
 * opens the five provenance fields. The card is placed on the page layer, so a clipped panel never hides it; Escape,
 * an outside click, scrolling or resizing closes it, and focus returns to the chip. */
export function ProvenanceChip({ provenance, label, className }: { provenance: Provenance | null; label?: string; className?: string }) {
  const [open, setOpen] = useState(false), [position, setPosition] = useState<{ top: number; left: number; width: number } | null>(null);
  const ownerWindow = useOwnerWindow(), ownerBody = useOwnerBody(), button = useRef<HTMLButtonElement>(null), card = useRef<HTMLDivElement>(null), id = useId();
  useLayoutEffect(() => {
    if (!open || !button.current) return;
    const rect = button.current.getBoundingClientRect(), height = card.current?.offsetHeight || 140, width = cardWidth(ownerWindow);
    // Below the chip when it fits, else above it; aligned to the chip and kept inside the window.
    const below = rect.bottom + 6 + height <= ownerWindow.innerHeight - 8;
    setPosition({ top: below ? rect.bottom + 6 : Math.max(8, rect.top - 6 - height), left: Math.max(8, Math.min(rect.left, ownerWindow.innerWidth - width - 8)), width });
    card.current?.focus({ preventScroll: true });
  }, [open, ownerWindow]);
  useEffect(() => {
    if (!open) return;
    const close = (restoreFocus: boolean) => { setOpen(false); if (restoreFocus) button.current?.focus(); };
    const outside = (event: PointerEvent) => { const target = event.target as Node; if (!button.current?.contains(target) && !card.current?.contains(target)) close(false); };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.stopPropagation(); close(true); } };
    // Only scrolling something that holds the chip moves it away from its card (a jump elsewhere does not).
    const moved = (event: Event) => { const target = event.target; if (target === ownerWindow.document || (isNode(target) && target.contains(button.current))) close(false); };
    const resized = () => close(false);
    ownerWindow.document.addEventListener('pointerdown', outside, true);
    ownerWindow.document.addEventListener('keydown', key, true);
    ownerWindow.addEventListener('scroll', moved, true);
    ownerWindow.addEventListener('resize', resized);
    return () => {
      ownerWindow.document.removeEventListener('pointerdown', outside, true);
      ownerWindow.document.removeEventListener('keydown', key, true);
      ownerWindow.removeEventListener('scroll', moved, true);
      ownerWindow.removeEventListener('resize', resized);
    };
  }, [open, ownerWindow]);
  if (!provenance) return null;
  const text = label || provenance.short;
  const fields: Array<[string, ReactNode]> = [
    ['Source', provenance.url ? <a href={provenance.url} target="_blank" rel="noreferrer">{provenance.source}{'\u00a0'}↗</a> : provenance.source],
    ['Licence', licenceLabel(provenance.licence)],
    ['Delay', provenance.delay],
    ['Event time', provenanceTime(provenance.eventTime) || 'Not stated by the source'],
    ['Known time', provenanceTime(provenance.knownTime) || 'Not recorded'],
  ];
  return (
    <span className={`stock-provenance${className ? ` ${className}` : ''}`} data-quality={provenance.quality}>
      <button ref={button} type="button" className="stock-provenance-trigger" aria-expanded={open} aria-controls={open ? id : undefined} aria-label={`${text}. Where this number comes from`}
        onClick={(event) => { event.stopPropagation(); setOpen((value) => !value); }}>{text}</button>
      {open && createPortal(
        <div ref={card} id={id} role="dialog" aria-label="Where this number comes from" className="stock-provenance-card" tabIndex={-1}
          style={{ width: position?.width ?? cardWidth(ownerWindow), top: position?.top ?? -9999, left: position?.left ?? -9999 }}>
          <dl>{fields.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
          {provenance.note && <p>{provenance.note}</p>}
        </div>,
        ownerBody,
      )}
    </span>
  );
}
