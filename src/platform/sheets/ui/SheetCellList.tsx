import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import type { ListItem } from '../shared/sheetValidation';

/** A cell's list (F-407 C1d-4a): the items its rule offers, opened by the button on the cell or Alt+Down Arrow, as in
 * both suites. Arrow keys, Home and End move; typing jumps to an item that starts with what is typed; Enter or a click
 * writes the item; Escape closes. The item the cell holds now is marked. */

type Box = { x: number; y: number; w: number; h: number };
const LIST_WIDTH = 240;
const LIST_TALL = 260;

/** Under the cell, at least as wide as it; above it when there is more room there. */
export function listPlace(box: Box, size: { width: number; height: number }): CSSProperties {
  const width = Math.min(Math.max(box.w, 160), LIST_WIDTH, size.width - 8);
  const left = Math.max(4, Math.min(box.x, size.width - width - 4));
  const below = size.height - (box.y + box.h) - 6, above = box.y - 6;
  if (below < 140 && above > below) return { left, top: box.y - 2, width, maxHeight: Math.min(LIST_TALL, above), transform: 'translateY(-100%)' };
  return { left, top: box.y + box.h + 2, width, maxHeight: Math.min(LIST_TALL, Math.max(80, below)) };
}

export function CellListPopup({ id, address, items, current, onChoose, onClose, style }: {
  id: string; address: string; items: ListItem[] | null; current: string | null;
  onChoose(item: ListItem): void; onClose(back: boolean): void; style: CSSProperties;
}) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const start = items ? Math.max(0, items.findIndex(item => current !== null && item.text.toLowerCase() === current.toLowerCase())) : 0;
  const [pick, setPick] = useState(start);
  const [more, setMore] = useState(false);
  const typed = useRef({ text: '', at: 0 });
  useLayoutEffect(() => { listRef.current?.focus({ preventScroll: true }); }, []);
  useLayoutEffect(() => {
    const element = listRef.current;
    if (!element) return;
    (element.children.item(pick) as HTMLElement | null)?.scrollIntoView?.({ block: 'nearest' });
    setMore(element.scrollHeight - element.scrollTop - element.clientHeight > 1);
  }, [id, pick, items]);
  // A choice the person makes elsewhere closes the list (the cells keep what was there).
  useEffect(() => {
    const element = listRef.current;
    const doc = element?.ownerDocument;
    if (!element || !doc) return;
    const away = (event: Event) => { if (!element.contains(event.target as Node)) onClose(false); };
    doc.addEventListener('pointerdown', away, true);
    return () => doc.removeEventListener('pointerdown', away, true);
  }, [onClose]);

  const count = items?.length ?? 0;
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const key = event.key;
    const handled = () => { event.preventDefault(); event.stopPropagation(); };
    if (key === 'Escape' || (key === 'ArrowUp' && event.altKey)) { handled(); onClose(true); return; }
    if (key === 'Tab') { handled(); onClose(true); return; }
    if (!items || !count) return;
    if (key === 'ArrowDown') { handled(); setPick(index => Math.min(count - 1, index + 1)); return; }
    if (key === 'ArrowUp') { handled(); setPick(index => Math.max(0, index - 1)); return; }
    if (key === 'Home') { handled(); setPick(0); return; }
    if (key === 'End') { handled(); setPick(count - 1); return; }
    if (key === 'PageDown') { handled(); setPick(index => Math.min(count - 1, index + 8)); return; }
    if (key === 'PageUp') { handled(); setPick(index => Math.max(0, index - 8)); return; }
    if (key === 'Enter' || key === ' ') { handled(); onChoose(items[Math.min(pick, count - 1)]); return; }
    if (key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey) {
      handled();
      const now = event.timeStamp;
      typed.current = { text: now - typed.current.at > 800 ? key.toLowerCase() : typed.current.text + key.toLowerCase(), at: now };
      const found = items.findIndex(item => item.text.toLowerCase().startsWith(typed.current.text));
      if (found >= 0) setPick(found);
    }
  };

  return (
    <div className={`ge-sheet-cell-list${more ? ' has-more' : ''}`} style={style}>
      <div
        ref={listRef}
        id={id}
        className="ge-sheet-cell-list-items"
        role="listbox"
        tabIndex={0}
        aria-label={`List for ${address}`}
        aria-activedescendant={items && count ? `${id}-${Math.min(pick, count - 1)}` : undefined}
        onKeyDown={onKeyDown}
        onScroll={event => { const element = event.currentTarget; setMore(element.scrollHeight - element.scrollTop - element.clientHeight > 1); }}
      >
        {items && count ? items.map((item, index) => (
          <div
            key={`${index}:${item.text}`}
            id={`${id}-${index}`}
            role="option"
            aria-selected={index === pick}
            className={`ge-sheet-cell-list-item${index === pick ? ' is-picked' : ''}${current !== null && item.text.toLowerCase() === current.toLowerCase() ? ' is-current' : ''}`}
            onPointerDown={event => event.preventDefault()}
            onPointerEnter={() => setPick(index)}
            onClick={() => onChoose(item)}
          >
            <span className="ge-sheet-cell-list-check" aria-hidden="true">{current !== null && item.text.toLowerCase() === current.toLowerCase() ? '✓' : ''}</span>
            <span>{item.text}</span>
          </div>
        )) : (
          <p className="ge-sheet-cell-list-empty">
            {items ? 'This list has no items yet. Data > Data validation changes it.' : 'This list’s items come from a formula that this Sheet cannot list. Type a value: the cell’s rule checks it.'}
          </p>
        )}
      </div>
    </div>
  );
}

/** The help text of the active cell's rule, under the cell while it is selected (Excel's input message, Google Sheets'
 * help text). It takes no pointer; a screen reader hears it with the cell. */
export function RuleHelpCard({ help, style }: { help: { title?: string; text: string }; style: CSSProperties }) {
  return (
    <div className="ge-sheet-rule-help" aria-hidden="true" style={style}>
      {help.title && <strong>{help.title}</strong>}
      {help.text && <span>{help.text}</span>}
    </div>
  );
}
/** Under the cell, inside the grid's width; above it near the grid's foot. */
export function helpPlace(box: Box, size: { width: number; height: number }): CSSProperties {
  const width = Math.min(280, size.width - 8);
  const left = Math.max(4, Math.min(box.x + 6, size.width - width - 4));
  const below = size.height - (box.y + box.h);
  return below < 90 && box.y > below ? { left, top: box.y - 4, maxWidth: width, transform: 'translateY(-100%)' } : { left, top: box.y + box.h + 4, maxWidth: width };
}
