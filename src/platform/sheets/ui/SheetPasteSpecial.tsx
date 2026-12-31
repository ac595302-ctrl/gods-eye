import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { columnName } from '../shared/formula/values';
import { cellAddress } from '../shared/sheetDocument';
import type { Area } from '../shared/sheetGeometry';
import { pasteArea, type PasteOperation, type PasteOptions, type PasteWhat } from '../shared/sheetOps';

/** Paste special (F-407 C1c-3d): what to paste, a sum with the cells there, skipping the copy's empty cells and turning
 * rows into columns, as Excel's dialog offers them, with Google Sheets' choices in the Edit menu. Each choice has the
 * desktop suite's letter key; the dialog says what the paste will write before it is made. */

export type ClipboardShape = { kind: 'copy' | 'text'; rows: number; columns: number };

type Choice<T> = { value: T; label: string; letter: string; sheetOnly?: true };
const WHAT: Array<Choice<PasteWhat>> = [
  { value: 'all', label: 'All', letter: 'a' },
  { value: 'formulas', label: 'Formulas', letter: 'f' },
  { value: 'values', label: 'Values', letter: 'v' },
  { value: 'formats', label: 'Formats', letter: 't', sheetOnly: true },
  { value: 'formulasAndNumbers', label: 'Formulas and number formats', letter: 'r', sheetOnly: true },
  { value: 'valuesAndNumbers', label: 'Values and number formats', letter: 'u', sheetOnly: true },
  { value: 'allButBorders', label: 'All except borders', letter: 'x', sheetOnly: true },
  { value: 'columnWidths', label: 'Column widths', letter: 'w', sheetOnly: true },
  { value: 'notes', label: 'Notes', letter: 'n', sheetOnly: true },
];
const OPERATIONS: Array<Choice<PasteOperation | 'none'>> = [
  { value: 'none', label: 'None', letter: 'o' },
  { value: 'add', label: 'Add', letter: 'd' },
  { value: 'subtract', label: 'Subtract', letter: 's' },
  { value: 'multiply', label: 'Multiply', letter: 'm' },
  { value: 'divide', label: 'Divide', letter: 'i' },
];

/** A label with its letter key underlined (Windows and Linux show these; a Mac does not). */
function lettered(label: string, letter: string, show: boolean): ReactNode {
  if (!show) return label;
  const at = label.toLowerCase().indexOf(letter);
  if (at < 0) return label;
  return <>{label.slice(0, at)}<u>{label[at]}</u>{label.slice(at + 1)}</>;
}
const areaText = (area: Area) => (area.top === area.bottom && area.left === area.right
  ? cellAddress(area.top, area.left) : `${cellAddress(area.top, area.left)}:${cellAddress(area.bottom, area.right)}`);

/** What the chosen paste writes, in one sentence. */
export function pasteSummary(shape: ClipboardShape, target: Area, options: PasteOptions): string {
  if (options.what === 'columnWidths') {
    const area = pasteArea(target, 1, shape.columns);
    const first = columnName(area.left), last = columnName(area.right);
    return first === last ? `Sets the width of column ${first}.` : `Sets the widths of columns ${first} to ${last}.`;
  }
  const area = areaText(pasteArea(target, shape.rows, shape.columns, { transpose: options.transpose }));
  const operation = options.what === 'formats' || options.what === 'notes' ? undefined : options.operation;
  const main = operation === 'add' ? `Adds the copied numbers to ${area}.`
    : operation === 'subtract' ? `Subtracts the copied numbers from ${area}.`
      : operation === 'multiply' ? `Multiplies ${area} by the copied numbers.`
        : operation === 'divide' ? `Divides ${area} by the copied numbers.`
          : options.what === 'formats' ? `Gives ${area} the copied look; what the cells hold stays.`
            : options.what === 'notes' ? `Writes the copied notes on ${area}; what the cells hold and their look stay.` : `Writes ${area}.`;
  const turned = options.transpose ? ' Rows become columns.' : '';
  const blanks = options.skipBlanks ? ' Empty copied cells leave the cells under them as they are.' : '';
  return main + turned + blanks;
}

export function PasteSpecialDialog({ shape, target, mac, onPaste, onPasteLinks, onClose }: {
  shape: ClipboardShape; target: Area; mac: boolean;
  onPaste(options: PasteOptions): void; onPasteLinks(): void; onClose(focusGrid: boolean): void;
}) {
  const id = useId();
  const ref = useRef<HTMLDivElement | null>(null);
  const [what, setWhat] = useState<PasteWhat>('all');
  const [operation, setOperation] = useState<PasteOperation | 'none'>('none');
  const [skipBlanks, setSkipBlanks] = useState(false);
  const [transpose, setTranspose] = useState(false);
  useLayoutEffect(() => { ref.current?.querySelector<HTMLInputElement>('input:checked')?.focus({ preventScroll: true }); }, []);
  const fromApp = shape.kind === 'text';
  const operationsOff = what === 'formats' || what === 'columnWidths' || what === 'notes';
  const transposeOff = what === 'columnWidths';
  const options: PasteOptions = {
    what,
    ...(operation !== 'none' && !operationsOff ? { operation } : {}),
    ...(skipBlanks ? { skipBlanks } : {}),
    ...(transpose && !transposeOff ? { transpose } : {}),
  };
  const showLetters = !mac;
  const paste = () => onPaste(options);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(true); return; }
    const element = event.target as HTMLElement;
    if (event.key === 'Enter' && element.tagName !== 'BUTTON') { event.preventDefault(); event.stopPropagation(); paste(); return; }
    if (event.key === 'Tab') {
      const items = [...(ref.current?.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled])') ?? [])]
        // One stop per radio group, as the browser tabs through them.
        .filter(item => item.tagName !== 'INPUT' || (item as HTMLInputElement).type !== 'radio' || (item as HTMLInputElement).checked);
      const index = items.indexOf(element);
      if (event.shiftKey && index <= 0) { event.preventDefault(); items.at(-1)?.focus(); }
      else if (!event.shiftKey && index === items.length - 1) { event.preventDefault(); items[0]?.focus(); }
      return;
    }
    // The desktop suite's letter keys choose without a mouse.
    if (event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey) {
      const letter = event.key.toLowerCase();
      const pick = WHAT.find(choice => choice.letter === letter && !(fromApp && choice.sheetOnly));
      const sum = OPERATIONS.find(choice => choice.letter === letter);
      let input: HTMLInputElement | null = null;
      if (pick) { setWhat(pick.value); input = ref.current?.querySelector<HTMLInputElement>(`input[value="${pick.value}"]`) ?? null; }
      else if (sum && !operationsOff) { setOperation(sum.value); input = ref.current?.querySelector<HTMLInputElement>(`input[value="${sum.value}"]`) ?? null; }
      else if (letter === 'b') { setSkipBlanks(value => !value); input = ref.current?.querySelector<HTMLInputElement>('input[name$="-blanks"]') ?? null; }
      else if (letter === 'e' && !transposeOff) { setTranspose(value => !value); input = ref.current?.querySelector<HTMLInputElement>('input[name$="-transpose"]') ?? null; }
      else if (letter === 'l' && !fromApp) { event.preventDefault(); event.stopPropagation(); onPasteLinks(); return; }
      if (input || pick || sum) { event.preventDefault(); input?.focus({ preventScroll: true }); }
    }
    event.stopPropagation();
  };
  const copied = `${shape.rows.toLocaleString('en-US')} ${shape.rows === 1 ? 'row' : 'rows'} × ${shape.columns.toLocaleString('en-US')} ${shape.columns === 1 ? 'column' : 'columns'}`;
  return (
    <div className="ge-sheet-dialog-scrim" onPointerDown={event => { if (event.target === event.currentTarget) onClose(true); }}>
      <div ref={ref} className="ge-sheet-dialog ge-sheet-paste" role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} aria-describedby={`${id}-from`} onKeyDown={onKeyDown}>
        <header>
          <h2 id={`${id}-title`}>Paste special</h2>
          <button type="button" className="ge-sheet-help-close" aria-label="Close paste special" onClick={() => onClose(true)}><X size={15} /></button>
        </header>
        <div className="ge-sheet-dialog-body">
          <p id={`${id}-from`} className="ge-sheet-dialog-hint">
            {fromApp ? `Copied from another app: ${copied} of text. Formats and column widths come only from cells copied in a sheet here.` : `Copied in this workbook: ${copied}.`}
          </p>
          <div className="ge-sheet-paste-groups">
            <fieldset className="ge-sheet-paste-group">
              <legend>Paste</legend>
              {WHAT.map(choice => {
                const off = fromApp && Boolean(choice.sheetOnly);
                return (
                  <label key={choice.value} className={off ? 'is-off' : undefined}>
                    <input type="radio" name={`${id}-what`} value={choice.value} checked={what === choice.value} disabled={off} onChange={() => setWhat(choice.value)} />
                    <span>{lettered(choice.label, choice.letter, showLetters)}</span>
                  </label>
                );
              })}
            </fieldset>
            <div className="ge-sheet-paste-side">
              <fieldset className="ge-sheet-paste-group" disabled={operationsOff} aria-describedby={operationsOff ? `${id}-sums` : undefined}>
                <legend>Operation</legend>
                {OPERATIONS.map(choice => (
                  <label key={choice.value} className={operationsOff ? 'is-off' : undefined}>
                    <input type="radio" name={`${id}-operation`} value={choice.value} checked={operation === choice.value} onChange={() => setOperation(choice.value)} />
                    <span>{lettered(choice.label, choice.letter, showLetters)}</span>
                  </label>
                ))}
                {operationsOff && <p id={`${id}-sums`} className="ge-sheet-paste-note">Sums apply to values and formulas.</p>}
              </fieldset>
              {/* The two choices apply to the whole paste: under the sums, outside their box, where the column has room. */}
              <div className="ge-sheet-paste-checks">
                <label>
                  <input type="checkbox" name={`${id}-blanks`} checked={skipBlanks} onChange={event => setSkipBlanks(event.target.checked)} />
                  <span>{lettered('Skip blank cells', 'b', showLetters)}</span>
                </label>
                <label className={transposeOff ? 'is-off' : undefined}>
                  <input type="checkbox" name={`${id}-transpose`} checked={transpose && !transposeOff} disabled={transposeOff} onChange={event => setTranspose(event.target.checked)} />
                  <span>{lettered('Transpose', 'e', showLetters)}</span>
                </label>
              </div>
            </div>
          </div>
          <p className="ge-sheet-paste-summary" aria-live="polite">{pasteSummary(shape, target, options)}</p>
        </div>
        <footer className="ge-sheet-filter-foot">
          <button type="button" className="ge-sheet-filter-button" disabled={fromApp} title={fromApp ? 'Links can be pasted only to cells copied from this workbook.' : 'Formulas that show the copied cells'} onClick={onPasteLinks}>
            <span>{lettered('Paste link', 'l', showLetters)}</span>
          </button>
          <span className="ge-sheet-filter-gap" />
          <button type="button" className="ge-sheet-filter-button" onClick={() => onClose(true)}>Cancel</button>
          <button type="button" className="ge-sheet-filter-button is-primary" onClick={paste}>Paste</button>
        </footer>
      </div>
    </div>
  );
}
