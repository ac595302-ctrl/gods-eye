import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useOwnerWindow } from '../../windows/ownerWindow';

/**
 * Shared menu, popover, and context-menu primitives for Report Studio editors (Sheet, Document, Deck).
 * Extracted from SheetEditor so all three editors share identical keyboard navigation, pop-out safety,
 * and visual tokens from studioChrome.css.
 */

export const isMacPlatform = () => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

export const SWATCHES: Array<{ name: string; color: string }> = [
  { name: 'Black', color: '#000000' }, { name: 'Dark grey', color: '#434343' }, { name: 'Grey', color: '#666666' }, { name: 'Light grey', color: '#999999' },
  { name: 'Silver', color: '#cccccc' }, { name: 'Pale grey', color: '#efefef' }, { name: 'White', color: '#ffffff' },
  { name: 'Red', color: '#cc0000' }, { name: 'Orange', color: '#e69138' }, { name: 'Yellow', color: '#f1c232' }, { name: 'Green', color: '#6aa84f' },
  { name: 'Teal', color: '#45818e' }, { name: 'Blue', color: '#3d85c6' }, { name: 'Purple', color: '#674ea7' },
  { name: 'Light red', color: '#f4cccc' }, { name: 'Light orange', color: '#fce5cd' }, { name: 'Light yellow', color: '#fff2cc' }, { name: 'Light green', color: '#d9ead3' },
  { name: 'Light teal', color: '#d0e0e3' }, { name: 'Light blue', color: '#cfe2f3' }, { name: 'Light purple', color: '#d9d2e9' },
];

export type MenuItem =
  | {
      kind?: 'item';
      label: string;
      shortcut?: string;
      disabled?: boolean;
      checked?: boolean;
      /** One choice of several (a level). */
      radio?: true;
      /** Optional color swatch rendered next to the label (e.g. theme picker). */
      swatch?: string;
      /** Optional secondary swatch accent border for dark/light theme preview. */
      swatchAccent?: string;
      /** A second line: where the choice stands, or what it needs first. */
      hint?: string;
      /** The hint says what the choice needs first (choosing it opens what fixes that). */
      needs?: boolean;
      onSelect(): void;
    }
  | { kind: 'submenu'; label: string; disabled?: boolean; items: MenuItem[] }
  | { kind: 'separator' }
  | { kind: 'group'; label: string }
  /** A colour palette in a menu: No colour, then the swatches (the arrows move through them as a grid). */
  | { kind: 'swatches'; label: string; current?: string; onPick(color: string | undefined): void };

/** A step's name after "Undo": only its first letter is lowered, so a cell like A4 keeps its capital. */
export const stepWords = (label: string) => label.charAt(0).toLowerCase() + label.slice(1);

/** Formats a checkpoint timestamp as "9 Dec, 17:57" for Restore banners across all three editors. */
export function formatRestoreTime(ms: number): string {
  if (!ms) return 'an earlier checkpoint';
  try {
    const d = new Date(ms);
    const day = d.getDate();
    const month = d.toLocaleString('en-GB', { month: 'short' });
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${day} ${month}, ${hh}:${mm}`;
  } catch {
    return 'an earlier checkpoint';
  }
}

/** A menu: items, separators, group labels and submenus (opened by hover, click or the right arrow). Choosing an item
 * closes every level; Escape or the left arrow closes one. */
export function MenuPopover({ items, onClose, onDone, labelledBy, nested, focusFirst = true, ownerId, alignRight }: {
  items: MenuItem[];
  onClose(focusButton: boolean): void;
  onDone(): void;
  labelledBy: string;
  nested?: boolean;
  focusFirst?: boolean;
  /** The button that opened the menu: a click on it toggles the menu, so the click-away leaves it to the button. */
  ownerId?: string;
  alignRight?: boolean;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const win = useOwnerWindow();
  const [sub, setSub] = useState<{ index: number; focus: boolean } | null>(null);
  const own = () => [
    ...(ref.current?.querySelectorAll<HTMLButtonElement>(
      ':scope > [role^=menuitem]:not([disabled]), :scope > .ge-sheet-menu-subwrap > [role^=menuitem]:not([disabled]), :scope > .ge-sheet-menu-swatches [role^=menuitem]',
    ) ?? []),
  ];

  useLayoutEffect(() => {
    if (focusFirst) own()[0]?.focus();
  }, []);

  useEffect(() => {
    if (nested) return;
    const away = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (
        !ref.current
        || ref.current.contains(target as Node)
        || target?.closest?.(`[id="${labelledBy}"]`)
        || (ownerId && target?.closest?.(`[id="${ownerId}"]`))
      ) {
        return;
      }
      onClose(false);
    };
    win.document.addEventListener('pointerdown', away, true);
    return () => win.document.removeEventListener('pointerdown', away, true);
  }, [win, onClose, labelledBy, nested, ownerId]);

  const onKeyDown = (event: React.KeyboardEvent) => {
    const buttons = own();
    const at = buttons.indexOf(event.target as HTMLButtonElement);
    if (at < 0) return;
    const swatch = (event.target as HTMLElement).dataset.swatch;
    if (swatch !== undefined && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
      const index = Number(swatch);
      const grid = [...(event.target as HTMLElement).parentElement!.querySelectorAll<HTMLButtonElement>('[data-swatch]')];
      const to = event.key === 'ArrowLeft' ? index - 1 : event.key === 'ArrowRight' ? index + 1 : event.key === 'ArrowUp' ? index - 7 : index + 7;
      if (event.key === 'ArrowLeft' && index % 7 === 0 && nested) {
        event.preventDefault();
        event.stopPropagation();
        onClose(true);
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (to >= 0 && to < grid.length) grid[to].focus();
      else if (event.key === 'ArrowUp') buttons[Math.max(0, at - index - 1)]?.focus();
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      event.stopPropagation();
      setSub(null);
      buttons[(at + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus();
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      event.stopPropagation();
      buttons[event.key === 'Home' ? 0 : buttons.length - 1]?.focus();
    } else if (event.key === 'ArrowRight' && (event.target as HTMLElement).dataset.submenu) {
      event.preventDefault();
      event.stopPropagation();
      setSub({ index: Number((event.target as HTMLElement).dataset.submenu), focus: true });
    } else if (event.key === 'ArrowLeft' && nested) {
      event.preventDefault();
      event.stopPropagation();
      onClose(true);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose(true);
    } else if (event.key === 'Tab') {
      onDone();
    }
  };

  return (
    <div
      ref={ref}
      className={`ge-sheet-menu${nested ? ' is-nested' : ''}${alignRight ? ' is-right' : ''}`}
      role="menu"
      aria-labelledby={labelledBy}
      onKeyDown={onKeyDown}
    >
      {items.map((item, index) => {
        if (item.kind === 'separator') return <div key={index} role="separator" className="ge-sheet-menu-separator" />;
        if (item.kind === 'group') return <div key={index} className="ge-sheet-menu-group" role="presentation">{item.label}</div>;
        if (item.kind === 'swatches') {
          const current = item.current?.toLowerCase();
          return (
            <div key={index} className="ge-sheet-menu-swatches" role="group" aria-label={item.label} onPointerEnter={() => setSub(null)}>
              <button type="button" role="menuitemradio" aria-checked={!current} onClick={() => { onDone(); item.onPick(undefined); }}>
                <span className="ge-sheet-menu-check" aria-hidden="true">{current ? '' : '✓'}</span>
                <span className="ge-sheet-menu-label">No colour</span>
              </button>
              <div className="ge-sheet-palette-grid" role="none">
                {SWATCHES.map((swatch, at) => (
                  <button
                    key={swatch.color}
                    type="button"
                    role="menuitemradio"
                    aria-checked={current === swatch.color}
                    aria-label={swatch.name}
                    title={swatch.name}
                    data-swatch={at}
                    style={{ background: swatch.color }}
                    onClick={() => { onDone(); item.onPick(swatch.color); }}
                  />
                ))}
              </div>
            </div>
          );
        }
        if (item.kind === 'submenu') {
          const id = `${labelledBy}-sub-${index}`;
          return (
            <div
              key={index}
              className="ge-sheet-menu-subwrap"
              role="none"
              onPointerEnter={() => { if (sub?.index !== index) setSub({ index, focus: false }); }}
            >
              <button
                id={id}
                type="button"
                role="menuitem"
                aria-haspopup="menu"
                aria-expanded={sub?.index === index}
                data-submenu={index}
                disabled={item.disabled}
                onClick={() => setSub(sub?.index === index && sub.focus ? null : { index, focus: true })}
              >
                <span className="ge-sheet-menu-check" aria-hidden="true" />
                <span className="ge-sheet-menu-label">{item.label}</span>
                <span className="ge-sheet-menu-more" aria-hidden="true">›</span>
              </button>
              {sub?.index === index && (
                <MenuPopover
                  key={String(sub.focus)}
                  nested
                  focusFirst={sub.focus}
                  items={item.items}
                  labelledBy={id}
                  onDone={onDone}
                  onClose={focusButton => {
                    setSub(null);
                    if (focusButton) ref.current?.querySelector<HTMLButtonElement>(`[id="${id}"]`)?.focus();
                  }}
                />
              )}
            </div>
          );
        }
        return (
          <button
            key={index}
            type="button"
            role={item.checked === undefined ? 'menuitem' : item.radio ? 'menuitemradio' : 'menuitemcheckbox'}
            aria-checked={item.checked}
            disabled={item.disabled}
            onClick={() => { onDone(); item.onSelect(); }}
            onPointerEnter={() => setSub(null)}
          >
            <span className="ge-sheet-menu-check" aria-hidden="true">{item.checked ? '✓' : ''}</span>
            <span className="ge-sheet-menu-label">
              {item.swatch && (
                <span
                  className="ge-studio-menu-swatch"
                  style={{ background: item.swatch, borderColor: item.swatchAccent || 'rgba(145, 181, 211, 0.35)' }}
                  aria-hidden="true"
                />
              )}
              <span>
                {item.label}
                {item.hint && <small className={`ge-sheet-menu-hint${item.needs ? ' is-needs' : ''}`}>{item.hint}</small>}
              </span>
            </span>
            {item.shortcut && <kbd>{item.shortcut}</kbd>}
          </button>
        );
      })}
    </div>
  );
}

export function MenuButton({
  id,
  label,
  icon,
  items,
  className,
  title,
  pressed,
  onOpenChange,
  open,
  keepFocus,
  ariaLabel,
  inMenubar,
  tabIndex,
  onFocus,
  alignRight,
}: {
  id: string;
  label?: ReactNode;
  icon?: ReactNode;
  items: () => MenuItem[];
  className?: string;
  title?: string;
  pressed?: boolean;
  ariaLabel?: string;
  open: boolean;
  onOpenChange(open: boolean): void;
  keepFocus?(): void;
  /** A menu of the menu bar: a menu item there (one of them reachable by Tab, the arrows move between them). */
  inMenubar?: boolean;
  tabIndex?: number;
  onFocus?(): void;
  alignRight?: boolean;
}) {
  const button = useRef<HTMLButtonElement | null>(null);
  const close = useCallback(
    (focusButton: boolean) => {
      onOpenChange(false);
      if (focusButton) {
        if (keepFocus) keepFocus();
        else button.current?.focus();
      }
    },
    [onOpenChange, keepFocus],
  );
  return (
    <span className="ge-sheet-menu-anchor">
      <button
        ref={button}
        id={id}
        type="button"
        className={className}
        role={inMenubar ? 'menuitem' : undefined}
        tabIndex={tabIndex}
        onFocus={onFocus}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-pressed={pressed}
        aria-label={ariaLabel}
        title={title}
        onClick={() => onOpenChange(!open)}
        onKeyDown={event => {
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            onOpenChange(true);
          }
        }}
      >
        {icon}
        {label}
      </button>
      {open && <MenuPopover items={items()} onClose={close} onDone={() => close(true)} labelledBy={id} alignRight={alignRight} />}
    </span>
  );
}

/** A menu at a point in the editor (right-click, Shift+F10, or floating ⋯ trigger). Stays inside the editor bounds. */
export function ContextMenu({
  at,
  label,
  items,
  id,
  onClose,
  ownerId,
}: {
  at: { x: number; y: number };
  label: string;
  items: MenuItem[];
  id: string;
  onClose(focusBack: boolean): void;
  ownerId?: string;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [place, setPlace] = useState<{ left: number; top: number; leftward: boolean; upward: boolean }>({
    left: at.x,
    top: at.y,
    leftward: false,
    upward: false,
  });

  useLayoutEffect(() => {
    const menu = ref.current?.querySelector<HTMLElement>(':scope > .ge-sheet-menu');
    const host = ref.current?.offsetParent as HTMLElement | null;
    if (!menu || !host) return;
    const width = menu.offsetWidth;
    const height = menu.offsetHeight;
    const roomX = host.clientWidth;
    const roomY = host.clientHeight;
    const left = Math.max(4, Math.min(at.x, roomX - width - 4));
    const below = at.y + height + 4 <= roomY;
    const top = below ? at.y : Math.max(4, Math.min(at.y - height, roomY - height - 4));
    setPlace({ left, top, leftward: roomX - (left + width) < 240, upward: !below });
  }, [at.x, at.y, items.length]);

  return (
    <div
      ref={ref}
      className={`ge-sheet-context${place.leftward ? ' opens-left' : ''}${place.upward ? ' opens-up' : ''}`}
      style={{ left: place.left, top: place.top }}
    >
      <span id={id} className="ge-sheet-context-label">{label}</span>
      <MenuPopover items={items} labelledBy={id} onClose={onClose} onDone={() => onClose(true)} ownerId={ownerId} />
    </div>
  );
}
