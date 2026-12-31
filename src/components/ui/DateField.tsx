import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';

/** One date field for the whole app (4 Dec 2026): replaces the system date picker with the sidebar material.
 * The value is an ISO calendar date (YYYY-MM-DD) or '' — the same contract as <input type="date">, so callers and
 * tests keep their values. The field accepts typed dates; its calendar opens in the top layer (never clipped by a
 * panel) and supports the keyboard: arrows move a day/week, Page Up/Down a month, Enter picks, Escape closes.
 * The calendar opens on a click or Down arrow, not on focus, so tabbing through a form or typing a date never
 * covers the fields below it.
 * Styles live in src/styles/controls.css (this file imports no CSS so unit tests can load it). */
export interface DateFieldProps {
  value: string;
  onValueChange(value: string): void;
  min?: string;
  max?: string;
  id?: string;
  name?: string;
  className?: string;
  disabled?: boolean;
  required?: boolean;
  title?: string;
  placeholder?: string;
  'aria-label'?: string;
  'aria-describedby'?: string;
}

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const pad = (value: number) => String(value).padStart(2, '0');
const toIso = (year: number, month: number, day: number) => `${String(year).padStart(4, '0')}-${pad(month + 1)}-${pad(day)}`;
/** A real calendar date (rejects 2026-02-30), as [year, monthIndex, day]. */
export function parseIsoDate(value: string): [number, number, number] | null {
  const match = ISO.exec(value.trim());
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]) - 1, Number(match[3])];
  const date = new Date(Date.UTC(year, month, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month && date.getUTCDate() === day ? [year, month, day] : null;
}
const inRange = (iso: string, min?: string, max?: string) => (!min || iso >= min) && (!max || iso <= max);
const shiftDays = (iso: string, days: number) => { const [y, m, d] = parseIsoDate(iso)!; const date = new Date(Date.UTC(y, m, d + days)); return toIso(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()); };
const shiftMonths = (iso: string, months: number) => {
  const [y, m, d] = parseIsoDate(iso)!;
  const first = new Date(Date.UTC(y, m + months, 1)), last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return toIso(first.getUTCFullYear(), first.getUTCMonth(), Math.min(d, last));
};
const localToday = () => { const now = new Date(); return toIso(now.getFullYear(), now.getMonth(), now.getDate()); };
const clampIso = (iso: string, min?: string, max?: string) => (min && iso < min ? min : max && iso > max ? max : iso);
const longLabel = (iso: string) => { const [y, m, d] = parseIsoDate(iso)!; return `${WEEKDAY_NAMES[new Date(Date.UTC(y, m, d)).getUTCDay()]}, ${MONTHS[m]} ${d}, ${y}`; };

export default function DateField({ value, onValueChange, min, max, id, name, className, disabled, required, title, placeholder = 'YYYY-MM-DD', ...aria }: DateFieldProps) {
  const anchor = `--ge-date-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const inputRef = useRef<HTMLInputElement>(null), popoverRef = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState(value), [open, setOpen] = useState(false);
  const valid = parseIsoDate(value) ? value : '';
  const [focusDay, setFocusDay] = useState(() => clampIso(valid || localToday(), min, max));
  useEffect(() => { if (inputRef.current?.ownerDocument.activeElement !== inputRef.current) setDraft(value); }, [value]);
  const [viewYear, viewMonth] = parseIsoDate(focusDay) || [new Date().getFullYear(), new Date().getMonth(), 1];
  const weeks = useMemo(() => {
    const firstWeekday = new Date(Date.UTC(viewYear, viewMonth, 1)).getUTCDay(), days = new Date(Date.UTC(viewYear, viewMonth + 1, 0)).getUTCDate();
    const cells: (string | null)[] = Array.from({ length: firstWeekday }, () => null).concat(Array.from({ length: days }, (_, index) => toIso(viewYear, viewMonth, index + 1)));
    while (cells.length % 7) cells.push(null);
    return Array.from({ length: cells.length / 7 }, (_, row) => cells.slice(row * 7, row * 7 + 7));
  }, [viewYear, viewMonth]);

  const show = () => {
    if (disabled || open) return;
    setFocusDay(clampIso(valid || localToday(), min, max));
    setOpen(true);
  };
  const close = (refocus = false) => { setOpen(false); if (refocus) inputRef.current?.focus(); };
  useEffect(() => {
    const popover = popoverRef.current;
    if (!popover) return;
    try { if (open && !popover.matches(':popover-open')) popover.showPopover(); else if (!open && popover.matches(':popover-open')) popover.hidePopover(); } catch { /* detached */ }
    if (!open) return;
    const outside = (event: PointerEvent) => { const target = event.target as Node; if (!popover.contains(target) && !inputRef.current?.contains(target)) setOpen(false); };
    const doc = popover.ownerDocument;
    doc.addEventListener('pointerdown', outside, true);
    return () => doc.removeEventListener('pointerdown', outside, true);
  }, [open]);
  useEffect(() => { if (open && popoverRef.current?.contains(popoverRef.current.ownerDocument.activeElement)) popoverRef.current.querySelector<HTMLButtonElement>(`[data-day="${focusDay}"]`)?.focus(); }, [focusDay, open]);

  const choose = (iso: string) => { if (!inRange(iso, min, max)) return; setDraft(iso); onValueChange(iso); close(true); };
  const typed = (text: string) => {
    setDraft(text);
    const trimmed = text.trim();
    if (!trimmed) { onValueChange(''); return; }
    // Like the native date input it replaced: a complete typed date is applied even outside min/max (marked invalid,
    // with the range in its tooltip); the host's own checks decide what it means. The calendar offers only the range.
    if (parseIsoDate(trimmed)) { onValueChange(trimmed); setFocusDay(clampIso(trimmed, min, max)); }
  };
  const gridKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const moves: Record<string, () => string> = {
      ArrowLeft: () => shiftDays(focusDay, -1), ArrowRight: () => shiftDays(focusDay, 1), ArrowUp: () => shiftDays(focusDay, -7), ArrowDown: () => shiftDays(focusDay, 7),
      PageUp: () => shiftMonths(focusDay, -1), PageDown: () => shiftMonths(focusDay, 1),
      Home: () => shiftDays(focusDay, -new Date(`${focusDay}T00:00:00Z`).getUTCDay()), End: () => shiftDays(focusDay, 6 - new Date(`${focusDay}T00:00:00Z`).getUTCDay()),
    };
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); return; }
    const move = moves[event.key];
    if (move) { event.preventDefault(); setFocusDay(clampIso(move(), min, max)); }
  };
  const draftInvalid = draft.trim() !== '' && !(parseIsoDate(draft) && inRange(draft.trim(), min, max));
  const rangeHint = !draftInvalid ? '' : !parseIsoDate(draft.trim()) ? 'Type a date as YYYY-MM-DD.' : min && max ? `Choose a date from ${min} to ${max}.` : min ? `Choose ${min} or later.` : max ? `Choose ${max} or earlier.` : '';

  return (
    <span className={'ge-date-field' + (className ? ' ' + className : '')} data-invalid={draftInvalid || undefined}>
      <input ref={inputRef} type="text" inputMode="numeric" autoComplete="off" spellCheck={false} data-date-field="" id={id} name={name} title={rangeHint || title}
        value={draft} placeholder={placeholder} disabled={disabled} required={required} aria-invalid={draftInvalid || undefined} aria-haspopup="dialog" aria-expanded={open}
        aria-label={aria['aria-label']} aria-describedby={aria['aria-describedby']} style={{ anchorName: anchor } as CSSProperties}
        onClick={show}
        onChange={event => typed(event.target.value)}
        onBlur={() => { if (!popoverRef.current?.contains(popoverRef.current.ownerDocument.activeElement)) setDraft(current => current.trim()); }}
        onKeyDown={event => {
          if (event.key === 'ArrowDown' || (event.altKey && event.key === 'ArrowDown')) { event.preventDefault(); show(); requestAnimationFrame(() => popoverRef.current?.querySelector<HTMLButtonElement>(`[data-day="${focusDay}"]`)?.focus()); }
          else if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); close(); }
          else if (event.key === 'Tab') setOpen(false);
        }} />
      <CalendarDays className="ge-date-field-icon" size={13} aria-hidden="true" />
      <div ref={popoverRef} popover="manual" role="dialog" aria-label="Calendar" className="ge-date-popover" style={{ positionAnchor: anchor } as CSSProperties} onKeyDown={gridKey}>
        <div className="ge-date-head">
          <button type="button" className="ge-date-nav" aria-label="Previous month" onClick={() => setFocusDay(clampIso(shiftMonths(focusDay, -1), min, max))}><ChevronLeft size={14} aria-hidden="true" /></button>
          <strong aria-live="polite">{MONTHS[viewMonth]} {viewYear}</strong>
          <button type="button" className="ge-date-nav" aria-label="Next month" onClick={() => setFocusDay(clampIso(shiftMonths(focusDay, 1), min, max))}><ChevronRight size={14} aria-hidden="true" /></button>
        </div>
        <div role="grid" aria-label={`${MONTHS[viewMonth]} ${viewYear}`} className="ge-date-grid">
          <div role="row" className="ge-date-row">{WEEKDAYS.map((day, index) => <span role="columnheader" key={day} aria-label={WEEKDAY_NAMES[index]}>{day}</span>)}</div>
          {weeks.map((week, row) => <div role="row" className="ge-date-row" key={row}>{week.map((iso, index) => iso === null ? <span role="gridcell" key={index} /> : (
            <span role="gridcell" key={iso}>
              <button type="button" data-day={iso} tabIndex={iso === focusDay ? 0 : -1} aria-label={longLabel(iso)} aria-pressed={iso === valid} aria-current={iso === localToday() ? 'date' : undefined}
                disabled={!inRange(iso, min, max)} onClick={() => choose(iso)}>{Number(iso.slice(8))}</button>
            </span>))}</div>)}
        </div>
        <div className="ge-date-foot">
          <button type="button" onClick={() => choose(clampIso(localToday(), min, max))} disabled={!inRange(localToday(), min, max)}>Today</button>
          {!required && <button type="button" onClick={() => { setDraft(''); onValueChange(''); close(true); }} disabled={!value}>Clear</button>}
        </div>
      </div>
    </span>
  );
}
