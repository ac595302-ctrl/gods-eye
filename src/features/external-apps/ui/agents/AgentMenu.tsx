import React, { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useCloseOnOutside } from '../../../../shared/ui/closeOnOutside';

/** One menu for these views: it opens on the side that has room, and closes on Escape and on a press outside it. */
export default function AgentMenu({ label, button, className = '', panelClass = '', end = false, disabled, title, children }: { label: string; button: ReactNode; className?: string; panelClass?: string; end?: boolean; disabled?: boolean; title?: string; children(close: () => void): ReactNode }) {
  const root = useRef<HTMLDivElement>(null), panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false), [place, setPlace] = useState<{ side: 'up' | 'down'; room: number; shift: number }>({ side: 'down', room: 400, shift: 0 });
  const close = useCallback(() => setOpen(false), []);
  useCloseOnOutside(root, open, close);
  useLayoutEffect(() => {
    if (!open || !root.current || !panel.current) return;
    const anchor = root.current.getBoundingClientRect(), box = (root.current.closest('.agents') ?? root.current.ownerDocument.body).getBoundingClientRect(), menu = panel.current.getBoundingClientRect();
    const above = anchor.top - box.top - 14, below = box.bottom - anchor.bottom - 14, side = below >= menu.height || below > above ? 'down' : 'up';
    const left = end ? anchor.right - menu.width : anchor.left;
    setPlace({ side, room: Math.max(140, side === 'up' ? above : below), shift: Math.min(0, box.right - 10 - (left + menu.width)) + Math.max(0, box.left + 10 - left) });
    panel.current.querySelector<HTMLElement>('[aria-checked="true"],button:not(:disabled),input')?.focus({ preventScroll: true });
  }, [open, end]);
  const move = (event: React.KeyboardEvent) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const items = [...(panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [])], at = items.indexOf(event.target as HTMLElement);
    if (at < 0) return;
    event.preventDefault(); items[(at + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
  };
  return <div ref={root} className="agent-menu-root">
    <button type="button" className={className} aria-label={label} aria-haspopup="menu" aria-expanded={open} disabled={disabled} title={title} onClick={() => setOpen(value => !value)}>{button}</button>
    {open && <div ref={panel} className={`agent-menu ${panelClass}`} role="menu" aria-label={label} data-side={place.side} data-end={end || undefined} style={{ maxHeight: place.room, translate: `${place.shift}px 0` }} onKeyDown={move}>{children(close)}</div>}
  </div>;
}
