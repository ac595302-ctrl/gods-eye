import { useEffect, useLayoutEffect, useMemo, useRef, type RefObject } from 'react';

export type Column = 'left' | 'right';
/** A move must shorten the taller column by more than this, so small changes never move the card. */
export const MOVE_GAIN = 120;

/** The column for a card of `item` px: the one that leaves the lower bottom edge. `left` and `right` are the columns'
 * heights without the card. The card moves only for a clear gain. */
export function balancedColumn(left: number, right: number, item: number, gap: number, current: Column): Column {
  const asLeft = Math.max(left + gap + item, right), asRight = Math.max(left, right + gap + item);
  const best: Column = asRight < asLeft ? 'right' : 'left';
  return best !== current && Math.abs(asLeft - asRight) > MOVE_GAIN ? best : current;
}

/** Places one card in whichever of two grid columns ends higher, so neither column ends early (F-148). The card is
 * rendered once into a portal host that moves between two `display: contents` slots (callback refs, so a slot that
 * mounts later still receives it); a move keeps the card's state and its reads. The side is checked each time both
 * columns have not changed size for `settleMs` (late content counts too), and once at `maxMs` after the key appears (an
 * empty key waits) in case they never settle. A card that has not drawn yet is waited for. After the first decision the card moves only while it is out of
 * view, so it never jumps under the operator's eyes. A one-column layout keeps the card in the left slot. */
export function useBalancedCard(key: string, columns: { left: RefObject<HTMLElement | null>; right: RefObject<HTMLElement | null> }, ownerWindow: Window, settleMs = 700, maxMs = 8000) {
  const host = useMemo(() => ownerWindow.document.createElement('div'), [ownerWindow]);
  const side = useRef<Column>('left'), nodes = useRef<Partial<Record<Column, HTMLDivElement | null>>>({});
  const place = (column: Column) => { side.current = column; const slot = nodes.current[column]; if (slot && host.parentElement !== slot) slot.appendChild(host); };
  const slot = (column: Column) => (node: HTMLDivElement | null) => { nodes.current[column] = node; if (node && side.current === column && host.parentElement !== node) node.appendChild(host); };
  const slots = useMemo(() => ({ left: slot('left'), right: slot('right') }), [host]);
  useLayoutEffect(() => () => host.remove(), [host]);
  useEffect(() => {
    place('left');
    const left = columns.left.current, right = columns.right.current;
    const Observer = (ownerWindow as Window & { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
    if (!key || !left || !right || !Observer) return;
    let settle = 0, decided = false;
    const inView = () => { const box = host.getBoundingClientRect(); return box.bottom > 0 && box.top < ownerWindow.innerHeight; };
    const decide = () => {
      const item = host.getBoundingClientRect().height;
      if (!item) return;
      const grid = left.parentElement, style = grid ? ownerWindow.getComputedStyle(grid) : null;
      const current: Column = right.contains(host) ? 'right' : 'left';
      let next: Column = 'left';
      if (style && style.gridTemplateColumns.trim().split(/\s+/).length >= 2) {
        const gap = parseFloat(ownerWindow.getComputedStyle(left).rowGap) || 0;
        const without = (column: HTMLElement, at: Column) => column.getBoundingClientRect().height - (current === at ? item + gap : 0);
        next = balancedColumn(without(left, 'left'), without(right, 'right'), item, gap, current);
      }
      if (next !== current && (!decided || !inView())) place(next);
      decided = true;
    };
    const observer = new Observer(() => { ownerWindow.clearTimeout(settle); settle = ownerWindow.setTimeout(decide, settleMs); });
    observer.observe(left); observer.observe(right); observer.observe(host);
    const cap = ownerWindow.setTimeout(decide, maxMs);
    return () => { observer.disconnect(); ownerWindow.clearTimeout(settle); ownerWindow.clearTimeout(cap); };
  }, [key, host, ownerWindow, settleMs, maxMs]);
  return { host, slots };
}
