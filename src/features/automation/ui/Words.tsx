import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { Check } from 'lucide-react';

/**
 * The words of a sentence are its controls (21 Dec 2026). Press a word, choose or type, and the sentence says it. There
 * is no form beside the sentence. Tab goes from word to word, Enter opens one, Escape closes it with the old words.
 * The panel is in the top layer, on its word, so no card can cut it.
 */
type Close = (refocus?: boolean) => void;
export function Word({ label, text, blank, open: asked, onOpened, onEscape, className = 'flow-word', panel }: {
  label: string; text: ReactNode; blank?: boolean; className?: string;
  /** Opens it from outside: the first empty word of a new draft. */
  open?: boolean; onOpened?(): void;
  /** Escape puts the old value back. */
  onEscape?(): void;
  panel(close: Close): ReactNode;
}) {
  const [open, setOpen] = useState(false), root = useRef<HTMLSpanElement>(null), trigger = useRef<HTMLButtonElement>(null), box = useRef<HTMLDivElement>(null);
  const anchor = `--flow-word-${useId().replace(/[^\w-]/g, '')}`;
  const close: Close = (refocus = true) => { setOpen(false); if (refocus) trigger.current?.focus({ preventScroll: true }); };
  useEffect(() => { if (asked) { setOpen(true); onOpened?.(); } }, [asked]);
  useLayoutEffect(() => {
    const node = box.current;
    if (!open || !node) return;
    try { node.showPopover(); } catch { /* the word left the page */ }
    (node.querySelector<HTMLElement>('[data-first]') || node.querySelector<HTMLElement>('[tabindex="0"], input, textarea, button'))?.focus({ preventScroll: true });
    const page = node.ownerDocument, outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    page.addEventListener('pointerdown', outside, true);
    return () => page.removeEventListener('pointerdown', outside, true);
  }, [open]);
  const keys = (event: KeyboardEvent) => {
    if (!open || event.key !== 'Escape') return;
    event.preventDefault(); event.stopPropagation(); onEscape?.(); close();
  };
  return (
    <span className="flow-word-root" ref={root} onKeyDown={keys} onBlur={event => { if (open && event.relatedTarget && !root.current?.contains(event.relatedTarget as Node)) setOpen(false); }}>
      <button ref={trigger} type="button" className={className} data-blank={blank || undefined} aria-haspopup="dialog" aria-expanded={open} style={{ anchorName: anchor } as CSSProperties}
        onClick={() => setOpen(value => !value)}><span className="sr-only">{label}{typeof text === 'string' ? ': ' : ''}</span>{text}</button>
      {open && <div ref={box} popover="manual" role="dialog" aria-label={label} className="flow-pop" style={{ positionAnchor: anchor } as CSSProperties}>{panel(close)}</div>}
    </span>
  );
}

export type Option<T> = { value: T; label: string; note?: string; text?: string; icon?: ReactNode };
/** A list to choose one line from. Arrow keys move; Enter or a press chooses. */
export function Options<T>({ label, head, options, value, onPick, first = true }: { label: string; head?: string; options: Option<T>[]; value?: T; onPick(value: T): void; first?: boolean }) {
  const root = useRef<HTMLDivElement>(null), chosen = options.findIndex(option => option.value === value);
  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const items = [...root.current!.querySelectorAll<HTMLElement>('[role="menuitemradio"]')], at = items.indexOf(event.target as HTMLElement);
    const to = event.key === 'ArrowDown' ? at + 1 : event.key === 'ArrowUp' ? at - 1 : event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : null;
    if (to === null || at < 0) return;
    // Above the first line is the field that the list belongs to.
    const field = to < 0 ? root.current!.closest('.flow-pop')?.querySelector<HTMLElement>('input, textarea') : null;
    event.preventDefault(); (field || items[(to + items.length) % items.length])?.focus();
  };
  return (
    <div className="flow-options" role="menu" aria-label={label} ref={root} onKeyDown={move}>
      {head && <p>{head}</p>}
      {options.map((option, index) => (
        <button key={index} type="button" role="menuitemradio" aria-checked={index === chosen} tabIndex={index === Math.max(0, chosen) ? 0 : -1} data-first={first && index === Math.max(0, chosen) ? '' : undefined} onClick={() => onPick(option.value)}>
          {option.icon && <i aria-hidden="true">{option.icon}</i>}
          <span><b>{option.label}</b>{option.text && <small>{option.text}</small>}</span>
          {option.note && <em>{option.note}</em>}
          {index === chosen && <Check aria-hidden="true" />}
        </button>
      ))}
    </div>
  );
}

/** One line or a few lines to type. What is typed goes into the sentence at once. */
export function TextBox({ label, value, onChange, onDone, placeholder, long, maxLength, inputMode, children }: {
  label: string; value: string; onChange(value: string): void; onDone(): void; placeholder?: string; long?: boolean; maxLength?: number; inputMode?: 'url' | 'numeric' | 'text'; children?: ReactNode;
}) {
  const field = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  useLayoutEffect(() => { field.current?.select(); }, []);
  const keys = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); onDone(); }
    if (event.key === 'ArrowDown' && !long) {
      const next = field.current?.closest('.flow-pop')?.querySelector<HTMLElement>('[role="menuitemradio"]');
      if (next) { event.preventDefault(); next.focus(); }
    }
  };
  const shared = { ref: field, value, maxLength, placeholder, 'aria-label': label, 'data-first': '', spellCheck: false, onKeyDown: keys, onChange: (event: { target: { value: string } }) => onChange(event.target.value) };
  return <div className="flow-type">{long ? <textarea rows={3} {...shared} /> : <input type="text" autoComplete="off" inputMode={inputMode} {...shared} />}{children}</div>;
}

/** Short words in a row, each on or off: days, topics, stocks. */
export function Toggles<T extends string | number>({ label, options, chosen, onToggle, round }: { label: string; options: { value: T; label: string; name?: string }[]; chosen: readonly T[]; onToggle(value: T): void; round?: boolean }) {
  return (
    <div className="flow-toggles" role="group" aria-label={label} data-round={round || undefined}>
      {options.map(option => <button key={option.value} type="button" aria-pressed={chosen.includes(option.value)} aria-label={option.name} onClick={() => onToggle(option.value)}>{option.label}</button>)}
    </div>
  );
}
