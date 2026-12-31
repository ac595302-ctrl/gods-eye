import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { X } from 'lucide-react';

/** The frame of a dialog in the editors (22 Dec 2026): the keyboard goes into it and back to where it was, stays in it,
 * and Escape or a press outside closes it. `label` names it when the title says something else. */
export function StudioDialog({ title, label, className = '', note, busy = false, onClose, children }: { title: string; label?: string; className?: string; note?: string; busy?: boolean; onClose(): void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const box = ref.current, before = box?.ownerDocument.activeElement as HTMLElement | null;
    (box?.querySelector<HTMLElement>('[data-first]') ?? box?.querySelector<HTMLElement>('.ge-sheet-dialog-body :is(input, select, button):not([disabled])') ?? box?.querySelector<HTMLElement>('.ge-sheet-filter-foot button:not([disabled])') ?? box)?.focus({ preventScroll: true });
    return () => { before?.focus?.({ preventScroll: true }); };
  }, []);
  // A button that was pressed cannot hold the keyboard while the work runs, so the dialog holds it, and after that the first
  // field: Escape and the next try work without a press.
  const worked = useRef(false);
  useEffect(() => {
    const box = ref.current, now = box?.ownerDocument.activeElement;
    if (box && busy && !(now && box.contains(now) && !now.matches(':disabled'))) box.focus({ preventScroll: true });
    if (box && !busy && worked.current && (now === box || !box.contains(now ?? null))) (box.querySelector<HTMLElement>('[data-first]:not([disabled])') ?? box).focus({ preventScroll: true });
    worked.current = busy;
  }, [busy]);
  const close = () => { if (!busy) onClose(); };
  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    event.stopPropagation();
    if (event.key === 'Escape') { event.preventDefault(); close(); return; }
    if (event.key !== 'Tab') return;
    const list = [...(ref.current?.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])') ?? [])], at = list.indexOf(event.target as HTMLElement);
    if (list.length && (event.shiftKey ? at <= 0 : at === list.length - 1)) { event.preventDefault(); list[event.shiftKey ? list.length - 1 : 0].focus(); }
  };
  return (
    <div className="ge-sheet-dialog-scrim" onPointerDown={event => { if (event.target === event.currentTarget) close(); }}>
      <div ref={ref} className={`ge-sheet-dialog ${className}`.trim()} role="dialog" aria-modal="true" aria-label={label ?? title} aria-description={note} aria-busy={busy} tabIndex={-1} onKeyDown={keys}>
        <header>
          <h2>{title}</h2>
          <button type="button" className="ge-sheet-find-icon" aria-label="Close" onClick={onClose}><X size={15} strokeWidth={1.75} /></button>
        </header>
        {children}
      </div>
    </div>
  );
}
