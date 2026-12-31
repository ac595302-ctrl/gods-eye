import React, { useLayoutEffect, useRef, useState } from 'react';
import { useLiquidLens } from '../../shared/ui/liquidLens';
import { createPortal } from 'react-dom';
import { WindowGlyph } from '../../shared/ui/WindowGlyph';
import type { RailLabelTarget } from './SidebarWindowOpener';

/** The collapsed rail's label: the row's name, with Open in window, beside the rail. Its own module, so the expanded
 * sidebar does not load it; the sidebar fetches it when it collapses. Its styles are in sidebarWindowOpener.css. */
export default function SidebarRailLabel({ target, railRem, onHold, onLeave }: { target: RailLabelTarget | null; railRem: number; onHold: () => void; onLeave: (now?: boolean) => void }) {
  const [place, setPlace] = useState<{ left: number; top: number; still: boolean } | null>(null);
  const row = target?.row;
  // Placed before paint, beside the collapsed rail's edge (not the row's edge, which is still moving while the sidebar
  // collapses). Moving to another row glides the label there (a transform, no layout). When the list scrolls (the wheel, or
  // a row half under the foot that gets the keyboard) the label stays at its row, and goes when the row is out of sight.
  const leave = useRef(onLeave); leave.current = onLeave;
  useLayoutEffect(() => {
    if (!row) { setPlace(null); return; }
    const put = (still: boolean) => {
      const box = row.getBoundingClientRect(), rail = row.closest('aside')?.getBoundingClientRect();
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      setPlace({ left: Math.round((rail ? rail.left + railRem * rem : box.right) + 10), top: Math.round(box.top + box.height / 2), still });
    };
    put(false);
    const list = row.closest('nav');
    if (!list) return;
    const follow = () => {
      const box = row.getBoundingClientRect(), seen = list.getBoundingClientRect(), middle = box.top + box.height / 2;
      if (middle < seen.top || middle > seen.bottom) leave.current(true); else put(true);
    };
    list.addEventListener('scroll', follow, { passive: true });
    return () => list.removeEventListener('scroll', follow);
  }, [row, railRem]);
  const body = useRef<HTMLDivElement>(null);
  useLiquidLens(body, Boolean(target && place));
  if (!target || !place || typeof document === 'undefined') return null;
  const rowLink = () => target.row.querySelector<HTMLElement>('a');
  return createPortal(
    <div className="sidebar-rail-label" role="group" aria-label={target.name} style={{ transform: `translate3d(${place.left}px, ${place.top}px, 0) translateY(-50%)`, transition: place.still ? 'none' : undefined }}
      onPointerEnter={onHold} onPointerLeave={() => onLeave()}
      onBlur={event => {
        // Focus moving elsewhere hides the label, unless the pointer is still on it or on its row.
        const next = event.relatedTarget as Node | null;
        if (!event.currentTarget.contains(next) && next !== rowLink() && !event.currentTarget.matches(':hover') && !target.row.matches(':hover')) onLeave(true);
      }}
      onKeyDown={event => {
        if (event.key === 'Escape') { event.stopPropagation(); rowLink()?.focus(); onLeave(true); }
        else if (event.key === 'ArrowLeft') { event.preventDefault(); rowLink()?.focus(); }
      }}>
      <div ref={body} className="sidebar-rail-label-body">
        <button type="button" className="sidebar-rail-label-name" onClick={target.onNavigate}>{target.name}</button>
        <span className="sidebar-rail-label-rule" aria-hidden="true" />
        <button type="button" className="sidebar-rail-label-window ge-window-glyph-host" data-open={target.open || undefined} onClick={target.onToggle} onPointerEnter={target.onIntent} onFocus={target.onIntent}
          aria-label={`${target.open ? 'Close' : 'Open'} ${target.name} in Window`}>
          <WindowGlyph out={target.open} />
          <span>{target.open ? 'Close window' : 'Open in window'}</span>
        </button>
      </div>
    </div>,
    document.body,
  );
}
