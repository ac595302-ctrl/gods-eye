import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ChevronDown, Minus, Plus, X } from 'lucide-react';
import { useOwnerWindow } from '../../windows/ownerWindow';
import type { SheetController } from '../client/sheetController';
import { formatValue } from '../shared/format';
import { BORDER_LINE_STYLES, formatCodeProblem, type BorderKind } from '../shared/sheetFormatting';
import { stepFontSize } from '../shared/sheetText';
import type { BorderLine, SheetDocument } from '../shared/sheetDocument';

/** The Sheet's font, border and number format controls (F-407 C1c-3): a font list of the fonts this computer has (the
 * workbook's own font first), a size field with steps, a borders panel (where, which line, which colour) and a dialog to
 * write a number format code with a live preview. */

// ---------- fonts ----------
/** Fonts people use in both suites and on common systems; the list shows those this computer can draw. */
const FONT_CHOICES = [
  'Arial', 'Aptos', 'Avenir Next', 'Calibri', 'Cambria', 'Consolas', 'Courier New', 'DejaVu Sans', 'Garamond', 'Georgia', 'Gill Sans', 'Helvetica',
  'Helvetica Neue', 'Liberation Sans', 'Menlo', 'Optima', 'Palatino', 'Roboto', 'Segoe UI', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Verdana',
];
/** Whether a font is drawn as itself: text in it measures differently from text in each generic family. */
function fontAvailable(context: CanvasRenderingContext2D, name: string): boolean {
  const sample = 'mmmmmmmmmmlliWW@#0123456789';
  return ['monospace', 'serif', 'sans-serif'].some(base => {
    context.font = `72px ${base}`;
    const plain = context.measureText(sample).width;
    context.font = `72px "${name}", ${base}`;
    return context.measureText(sample).width !== plain;
  });
}
const fontCache = new Map<string, boolean>();
export function useAvailableFonts(): (name: string) => boolean {
  const win = useOwnerWindow();
  return useMemo(() => {
    const context = win.document.createElement('canvas').getContext('2d');
    return (name: string) => {
      let known = fontCache.get(name);
      if (known === undefined) { known = context ? fontAvailable(context, name) : true; fontCache.set(name, known); }
      return known;
    };
  }, [win]);
}

export function FontControls({ controller, doc, keepFocus }: { controller: SheetController; doc: SheetDocument; keepFocus(): void }) {
  const available = useAvailableFonts();
  const font = controller.activeFont;
  const workbookFont = (doc.font ?? { name: 'Calibri' }).name;
  const fonts = FONT_CHOICES.filter(name => available(name) && name !== workbookFont);
  const missing = font.ownName && !fonts.includes(font.name) && font.name !== workbookFont;
  const standIn = (name: string) => !available(name);
  const [sizeText, setSizeText] = useState(String(font.size));
  useEffect(() => { setSizeText(String(font.size)); }, [font.size]);
  const applySize = () => {
    const size = Number(sizeText.replace(',', '.'));
    if (sizeText.trim() === String(font.size)) return;
    const problem = controller.setFontSize(size);
    if (problem) setSizeText(String(font.size));
  };
  const fontTitle = standIn(font.name)
    ? `${font.name} is not on this computer: the Sheet draws it in a similar font, and files keep ${font.name}.`
    : 'Font';
  return (
    <span className="ge-sheet-tool-group">
      <select className="ge-sheet-font" aria-label="Font" title={fontTitle} value={font.ownName ? font.name : ''}
        onChange={event => { controller.setFontName(event.target.value || undefined); keepFocus(); }}>
        <optgroup label="Workbook font">
          <option value="">{workbookFont}</option>
        </optgroup>
        {fonts.length > 0 && (
          <optgroup label="On this computer">
            {fonts.map(name => <option key={name} value={name}>{name}</option>)}
          </optgroup>
        )}
        {missing && (
          <optgroup label="Not on this computer">
            <option value={font.name}>{font.name}</option>
          </optgroup>
        )}
      </select>
      <span className="ge-sheet-size" role="group" aria-label="Font size">
        <button type="button" className="ge-sheet-tool ge-sheet-size-step" aria-label="Smaller font size" title="Smaller font size"
          disabled={stepFontSize(font.size, -1) === font.size} onClick={() => { controller.stepFontSize(-1); keepFocus(); }}><Minus size={13} /></button>
        <input type="text" inputMode="decimal" className="ge-sheet-size-input" aria-label="Font size in points" value={sizeText} spellCheck={false}
          onChange={event => setSizeText(event.target.value)}
          onBlur={applySize}
          onKeyDown={event => {
            if (event.key === 'Enter') { event.preventDefault(); applySize(); keepFocus(); }
            if (event.key === 'Escape') { event.preventDefault(); setSizeText(String(font.size)); keepFocus(); }
          }} />
        <button type="button" className="ge-sheet-tool ge-sheet-size-step" aria-label="Larger font size" title="Larger font size"
          disabled={stepFontSize(font.size, 1) === font.size} onClick={() => { controller.stepFontSize(1); keepFocus(); }}><Plus size={13} /></button>
      </span>
    </span>
  );
}

// ---------- borders ----------
export const BORDER_CHOICES: Array<{ kind: BorderKind; label: string }> = [
  { kind: 'all', label: 'All borders' }, { kind: 'inner', label: 'Inner borders' }, { kind: 'horizontal', label: 'Horizontal inner borders' },
  { kind: 'vertical', label: 'Vertical inner borders' }, { kind: 'outer', label: 'Outer borders' }, { kind: 'left', label: 'Left border' },
  { kind: 'top', label: 'Top border' }, { kind: 'right', label: 'Right border' }, { kind: 'bottom', label: 'Bottom border' },
  { kind: 'none', label: 'Clear borders' },
];

/** A small drawing of where a border choice puts lines: the chosen lines solid, the others faint. */
export function BorderIcon({ kind }: { kind: BorderKind }) {
  const lines: Array<{ d: string; on: boolean }> = [
    { d: 'M2 2H14', on: ['all', 'outer', 'top'].includes(kind) },
    { d: 'M2 14H14', on: ['all', 'outer', 'bottom'].includes(kind) },
    { d: 'M2 2V14', on: ['all', 'outer', 'left'].includes(kind) },
    { d: 'M14 2V14', on: ['all', 'outer', 'right'].includes(kind) },
    { d: 'M2 8H14', on: ['all', 'inner', 'horizontal'].includes(kind) },
    { d: 'M8 2V14', on: ['all', 'inner', 'vertical'].includes(kind) },
  ];
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      {lines.map(line => <path key={line.d} d={line.d} stroke="currentColor" strokeWidth={line.on ? 1.6 : 1} strokeOpacity={line.on ? 1 : 0.45} strokeDasharray={line.on ? undefined : '1.5 1.5'} fill="none" />)}
    </svg>
  );
}

export function BordersButton({ id, line, onLine, onPick, open, onOpenChange, keepFocus, swatches }: {
  id: string; line: BorderLine; onLine(line: BorderLine): void; onPick(kind: BorderKind): void;
  open: boolean; onOpenChange(open: boolean): void; keepFocus(): void; swatches: Array<{ name: string; color: string }>;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const win = useOwnerWindow();
  const titleId = useId();
  useLayoutEffect(() => { if (open) ref.current?.querySelector<HTMLButtonElement>('button')?.focus(); }, [open]);
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => { if (ref.current && !ref.current.contains(event.target as Node) && !(event.target as Element)?.closest?.(`[id="${id}"]`)) onOpenChange(false); };
    win.document.addEventListener('pointerdown', away, true);
    return () => win.document.removeEventListener('pointerdown', away, true);
  }, [open, win, id, onOpenChange]);
  const pick = (kind: BorderKind) => { onOpenChange(false); onPick(kind); keepFocus(); };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') { event.stopPropagation(); onOpenChange(false); keepFocus(); return; }
    // The arrows move between the position buttons (five a row).
    const buttons = [...(ref.current?.querySelectorAll<HTMLButtonElement>('.ge-sheet-borders-grid button') ?? [])];
    const index = buttons.indexOf(event.target as HTMLButtonElement);
    if (index < 0) return;
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 5, ArrowUp: -5 }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    buttons[(index + step + buttons.length) % buttons.length]?.focus();
  };
  return (
    <span className="ge-sheet-menu-anchor">
      <button id={id} type="button" className="ge-sheet-tool ge-sheet-tool-menu" aria-label="Borders" title="Borders" aria-haspopup="dialog" aria-expanded={open} onClick={() => onOpenChange(!open)}>
        <BorderIcon kind="all" /><ChevronDown size={11} />
      </button>
      {open && (
        <div ref={ref} className="ge-sheet-palette ge-sheet-borders" role="dialog" aria-labelledby={titleId} onKeyDown={onKeyDown}>
          <span id={titleId} className="ge-sheet-borders-title">Borders</span>
          <div className="ge-sheet-borders-grid">
            {BORDER_CHOICES.map(choice => (
              <button key={choice.kind} type="button" aria-label={choice.label} title={choice.label} onClick={() => pick(choice.kind)}><BorderIcon kind={choice.kind} /></button>
            ))}
          </div>
          <label className="ge-sheet-borders-line">
            <span>Line</span>
            <select aria-label="Line style" value={line.style} onChange={event => onLine({ ...line, style: event.target.value })}>
              {BORDER_LINE_STYLES.map(item => <option key={item.style} value={item.style}>{item.label}</option>)}
            </select>
          </label>
          <span className="ge-sheet-borders-label">Colour</span>
          <button type="button" className="ge-sheet-palette-auto" aria-pressed={!line.color} onClick={() => onLine({ style: line.style })}>Automatic</button>
          <div className="ge-sheet-palette-grid">
            {swatches.map(swatch => (
              <button key={swatch.color} type="button" aria-label={`Line colour ${swatch.name}`} title={swatch.name} aria-pressed={line.color?.toLowerCase() === swatch.color}
                style={{ background: swatch.color }} onClick={() => onLine({ ...line, color: swatch.color })} />
            ))}
          </div>
        </div>
      )}
    </span>
  );
}

// ---------- number format codes ----------
const EXAMPLE_CODES = ['#,##0.00;[Red]-#,##0.00', '0.0%', '#,##0,"k"', '[h]:mm', 'dddd d mmmm yyyy', '# ?/?', '0.00" kg"', '"Q"0'];
const SAMPLES: Array<{ label: string; value: number | string }> = [
  { label: 'A positive number', value: 1234.5 }, { label: 'A negative number', value: -1234.5 }, { label: 'Zero', value: 0 }, { label: 'Text', value: 'Text' },
];

/** Writing a number format code: a live preview on the selected cell's value and sample values, the codes this
 * workbook already uses and a few examples to start from. Apply is open only when the code can be shown. */
export function NumberFormatDialog({ controller, presets, onClose }: { controller: SheetController; presets: Array<string | undefined>; onClose(focusGrid: boolean): void }) {
  const id = useId();
  const ref = useRef<HTMLDivElement | null>(null);
  const start = controller.activeStyle.numFmt;
  const [code, setCode] = useState(start && start !== 'General' ? start : '#,##0.00');
  useLayoutEffect(() => { const input = ref.current?.querySelector<HTMLInputElement>('input'); input?.focus({ preventScroll: true }); input?.select(); }, []);
  const problem = formatCodeProblem(code);
  const { row, column } = controller.selection.active;
  const cellValue = controller.session.value(controller.sheetId, row, column);
  const inWorkbook = useMemo(() => {
    const known = new Set(presets.filter(Boolean));
    const out: string[] = [];
    for (const style of controller.doc.styles) if (style.numFmt && style.numFmt !== 'General' && !known.has(style.numFmt) && !out.includes(style.numFmt)) out.push(style.numFmt);
    return out.slice(0, 8);
  }, [controller.doc.styles, presets]);
  const preview = (value: number | string) => {
    if (problem) return { text: '' };
    try { return formatValue(value, code); } catch { return { text: '' }; }
  };
  const apply = () => { if (problem) return; controller.setNumberFormat(code.trim(), 'Number format'); onClose(true); };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(true); return; }
    if (event.key === 'Enter' && (event.target as HTMLElement).tagName === 'INPUT') { event.preventDefault(); apply(); return; }
    if (event.key !== 'Tab') { event.stopPropagation(); return; }
    const items = [...(ref.current?.querySelectorAll<HTMLElement>('button:not([disabled]), input') ?? [])];
    const index = items.indexOf(event.target as HTMLElement);
    if (event.shiftKey && index <= 0) { event.preventDefault(); items.at(-1)?.focus(); }
    else if (!event.shiftKey && index === items.length - 1) { event.preventDefault(); items[0]?.focus(); }
  };
  const rows: Array<{ label: string; value: number | string }> = [
    ...(typeof cellValue === 'number' || (typeof cellValue === 'string' && cellValue) ? [{ label: 'The selected cell', value: cellValue }] : []),
    ...SAMPLES,
  ];
  const chips = (list: string[], label: string): ReactNode => list.length > 0 && (
    <div className="ge-sheet-format-codes">
      <span className="ge-sheet-dialog-key-label">{label}</span>
      <div>{list.map(item => <button key={item} type="button" className="ge-sheet-format-code" aria-pressed={item === code} onClick={() => setCode(item)}>{item}</button>)}</div>
    </div>
  );
  return (
    <div className="ge-sheet-dialog-scrim" onPointerDown={event => { if (event.target === event.currentTarget) onClose(true); }}>
      <div ref={ref} className="ge-sheet-dialog" role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} onKeyDown={onKeyDown}>
        <header>
          <h2 id={`${id}-title`}>Custom number format</h2>
          <button type="button" className="ge-sheet-help-close" aria-label="Close custom number format" onClick={() => onClose(true)}><X size={15} /></button>
        </header>
        <div className="ge-sheet-dialog-body">
          <label className="ge-sheet-dialog-field">
            <span>Format code</span>
            <input type="text" value={code} spellCheck={false} aria-invalid={problem ? true : undefined} aria-describedby={`${id}-hint`} onChange={event => setCode(event.target.value)} />
          </label>
          {problem && <p className="ge-sheet-filter-problem" role="alert">{problem}</p>}
          <table className="ge-sheet-format-preview" aria-label="Preview">
            <tbody>
              {rows.map(item => {
                const shown = preview(item.value);
                return (
                  <tr key={item.label}>
                    <th scope="row">{item.label}</th>
                    <td className="ge-sheet-format-value">{typeof item.value === 'number' ? String(item.value) : item.value}</td>
                    <td className="ge-sheet-format-shown" style={shown.color ? { color: shown.color } : undefined}>{shown.text}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {chips(inWorkbook, 'Used in this workbook')}
          {chips(EXAMPLE_CODES, 'Examples')}
          <p id={`${id}-hint`} className="ge-sheet-dialog-hint">0 is a digit always shown, # a digit shown when needed, a comma between digits groups thousands, % shows a percent. Text in quotes is shown as written. Up to four parts split by ; are for positive numbers; negative numbers; zero; text (@).</p>
        </div>
        <footer className="ge-sheet-filter-foot">
          <span className="ge-sheet-filter-gap" />
          <button type="button" className="ge-sheet-filter-button" onClick={() => onClose(true)}>Cancel</button>
          <button type="button" className="ge-sheet-filter-button is-primary" disabled={Boolean(problem)} onClick={apply}>Apply</button>
        </footer>
      </div>
    </div>
  );
}
