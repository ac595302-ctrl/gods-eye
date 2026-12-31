import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { X } from 'lucide-react';
import type { SheetController } from '../client/sheetController';
import { areaText, parseArea } from '../shared/sheetDocument';
import type { Area } from '../shared/sheetGeometry';
import { columnName } from '../shared/formula/values';
import type { SplitOptions, SplitSeparator } from '../shared/sheetCleanup';

/**
 * Data > Data cleanup (F-407 C1d-3): Remove duplicates and Split text to columns. Each dialog says what will happen
 * before anything changes (how many rows go and stay; how many filled cells the parts replace) and the change is one
 * step to undo. Rows hidden by hand or by a filter stop Remove duplicates, so every row removed is one you can see.
 */

/** The most columns listed to compare: enough for real tables, and the list stays short. */
const MOST_COLUMNS = 200;
const count = (n: number, one: string, many: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

export function useDialogKeys(onClose: (focusGrid: boolean) => void, onEnter: () => void) {
  const ref = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => { ref.current?.querySelector<HTMLElement>('input, select, button')?.focus({ preventScroll: true }); }, []);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(true); return; }
    if (event.key === 'Enter' && (event.target as HTMLElement).tagName === 'INPUT' && (event.target as HTMLInputElement).type === 'text') { event.preventDefault(); onEnter(); return; }
    if (event.key !== 'Tab') { event.stopPropagation(); return; }
    const items = [...(ref.current?.querySelectorAll<HTMLElement>('button:not([disabled]), select, input:not([disabled])') ?? [])];
    const index = items.indexOf(event.target as HTMLElement);
    if (event.shiftKey && index <= 0) { event.preventDefault(); items.at(-1)?.focus(); }
    else if (!event.shiftKey && index === items.length - 1) { event.preventDefault(); items[0]?.focus(); }
  };
  return { ref, onKeyDown };
}

export function DialogFrame({ title, closeLabel, onClose, keys, children, footer, wide, className = 'ge-sheet-cleanup' }: {
  title: string; closeLabel: string; onClose(focusGrid: boolean): void; keys: ReturnType<typeof useDialogKeys>; children: ReactNode; footer: ReactNode; wide?: boolean; className?: string;
}) {
  const id = useId();
  return (
    <div className="ge-sheet-dialog-scrim" onPointerDown={event => { if (event.target === event.currentTarget) onClose(true); }}>
      <div ref={keys.ref} className={`ge-sheet-dialog ${className}${wide ? ' is-wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} onKeyDown={keys.onKeyDown}>
        <header>
          <h2 id={`${id}-title`}>{title}</h2>
          <button type="button" className="ge-sheet-help-close" aria-label={closeLabel} onClick={() => onClose(true)}><X size={15} /></button>
        </header>
        <div className="ge-sheet-dialog-body">{children}</div>
        <footer className="ge-sheet-filter-foot">{footer}</footer>
      </div>
    </div>
  );
}

const readArea = (text: string): Area | null => parseArea(text.replace(/\$/g, '').trim().toUpperCase());

// ---------- remove duplicates ----------
export type DuplicatesRequest = { area: Area; header: boolean; note?: string };

export function SheetDuplicatesDialog({ controller, request, onClose }: { controller: SheetController; request: DuplicatesRequest; onClose(focusGrid: boolean): void }) {
  const [areaInput, setAreaInput] = useState(areaText(request.area));
  const [header, setHeader] = useState(request.header);
  const [matchCase, setMatchCase] = useState(false);
  const area = readArea(areaInput);
  const columns = useMemo(() => (area ? Array.from({ length: Math.min(area.right - area.left + 1, MOST_COLUMNS) }, (_, i) => area.left + i) : []), [area?.left, area?.right]);
  // Unchecked columns are kept by column, so changing the cells keeps the choice where the columns are the same.
  const [unchecked, setUnchecked] = useState<ReadonlySet<number>>(new Set());
  const chosen = columns.filter(column => !unchecked.has(column));
  const names = area && header ? controller.headerTexts({ ...area, bottom: area.top, left: columns[0] ?? area.left, right: columns.at(-1) ?? area.left }) : [];
  const label = (column: number, index: number) => (names[index] ? `${names[index]} (column ${columnName(column)})` : `Column ${columnName(column)}`);
  const result = useMemo(() => (area ? controller.duplicateCount(area, { header, columns: chosen, matchCase }) : { problem: 'Type the cells as an area, for example A1:D20.' }),
    // The count is worked out again when the cells, the choices or the sheet change (an edit behind the dialog).
    [areaInput, header, matchCase, chosen.join(','), controller.session.getVersion()]);
  const [problem, setProblem] = useState<string | null>(null);

  const remove = () => {
    if (!area || 'problem' in result || !result.repeats) return;
    if (controller.removeDuplicates(area, { header, columns: chosen, matchCase })) onClose(true);
    else { setProblem(controller.message); controller.clearMessage(); }
  };
  const keys = useDialogKeys(onClose, remove);
  const ready = !('problem' in result) && result.repeats > 0;

  return (
    <DialogFrame title="Remove duplicates" closeLabel="Close remove duplicates" onClose={onClose} keys={keys}
      footer={<>
        <span className="ge-sheet-filter-gap" />
        <button type="button" className="ge-sheet-filter-button" onClick={() => onClose(true)}>Cancel</button>
        <button type="button" className="ge-sheet-filter-button is-primary" disabled={!ready} onClick={remove}>
          {ready ? `Remove ${count((result as { repeats: number }).repeats, 'row', 'rows')}` : 'Nothing to remove'}
        </button>
      </>}>
      {request.note && <p className="ge-sheet-dialog-note">{request.note}</p>}
      <label className="ge-sheet-dialog-field">
        <span>Cells</span>
        <input type="text" value={areaInput} spellCheck={false} aria-invalid={!area || undefined} onChange={event => { setAreaInput(event.target.value); setProblem(null); }} />
      </label>
      <label className="ge-sheet-dialog-check">
        <input type="checkbox" checked={header} onChange={event => setHeader(event.target.checked)} />
        <span>The first row is a header (it stays)</span>
      </label>
      <fieldset className="ge-sheet-cleanup-columns">
        <legend>Columns to compare</legend>
        <div className="ge-sheet-filter-bulk">
          <button type="button" className="ge-sheet-filter-link" disabled={!unchecked.size} onClick={() => setUnchecked(new Set())}>Select all</button>
          <button type="button" className="ge-sheet-filter-link" disabled={!chosen.length} onClick={() => setUnchecked(new Set(columns))}>Select none</button>
        </div>
        <ul className="ge-sheet-filter-list" aria-label="Columns to compare">
          {columns.map((column, index) => (
            <li key={column}>
              <label>
                <input type="checkbox" checked={!unchecked.has(column)} onChange={event => setUnchecked(current => {
                  const next = new Set(current);
                  if (event.target.checked) next.delete(column); else next.add(column);
                  return next;
                })} />
                <span className="ge-sheet-filter-value">{label(column, index)}</span>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>
      <label className="ge-sheet-dialog-check">
        <input type="checkbox" checked={matchCase} onChange={event => setMatchCase(event.target.checked)} />
        <span>Match capitals (Ana and ana are different)</span>
      </label>
      <p className="ge-sheet-dialog-hint">Rows compare as they show, so 1.00 and 1 are different. The first row of each set stays; the rows under it move up.</p>
      {'problem' in result
        ? <p className="ge-sheet-filter-problem" role="alert">{result.problem}</p>
        : <p className="ge-sheet-cleanup-outcome" role="status">{result.repeats
          ? `${count(result.repeats, 'row repeats', 'rows repeat')} an earlier row and will be removed; ${count(result.rows - result.repeats, 'row stays', 'rows stay')}.`
          : `No row repeats another in ${chosen.length === columns.length ? 'these columns' : count(chosen.length, 'column', 'columns')}; all ${count(result.rows, 'row stays', 'rows stay')}.`}</p>}
      {problem && <p className="ge-sheet-filter-problem" role="alert">{problem}</p>}
    </DialogFrame>
  );
}

// ---------- split text to columns ----------
const SEPARATOR_CHOICES: ReadonlyArray<{ value: SplitSeparator; label: string }> = [
  { value: 'auto', label: 'Detect' }, { value: 'comma', label: 'Comma' }, { value: 'semicolon', label: 'Semicolon' },
  { value: 'tab', label: 'Tab' }, { value: 'space', label: 'Space' }, { value: 'other', label: 'Other text' },
];

export function SheetSplitDialog({ controller, area: start, onClose }: { controller: SheetController; area: Area; onClose(focusGrid: boolean): void }) {
  const id = useId();
  const [areaInput, setAreaInput] = useState(areaText(start));
  const [options, setOptions] = useState<SplitOptions>({ separator: 'auto', other: '', repeatedAsOne: false, quotes: true, asText: false });
  const area = readArea(areaInput);
  const plan = useMemo(() => (area ? controller.splitPreview(area, options) : { problem: 'Type the cells as an area, for example A2:A40.' }),
    [areaInput, options, controller.session.getVersion()]);
  const [problem, setProblem] = useState<string | null>(null);
  const set = (change: Partial<SplitOptions>) => { setProblem(null); setOptions(current => ({ ...current, ...change })); };

  const split = () => {
    if (!area || 'problem' in plan) return;
    if (controller.splitText(area, options)) onClose(true);
    else { setProblem(controller.message); controller.clearMessage(); }
  };
  const keys = useDialogKeys(onClose, split);
  const ready = !('problem' in plan);
  const first = area?.left ?? 0;

  return (
    <DialogFrame title="Split text to columns" closeLabel="Close split text" onClose={onClose} keys={keys} wide
      footer={<>
        <span className="ge-sheet-filter-gap" />
        <button type="button" className="ge-sheet-filter-button" onClick={() => onClose(true)}>Cancel</button>
        <button type="button" className="ge-sheet-filter-button is-primary" disabled={!ready} onClick={split}>
          {ready && plan.replaced ? `Split and replace ${count(plan.replaced, 'cell', 'cells')}` : 'Split'}
        </button>
      </>}>
      <div className="ge-sheet-cleanup-row">
        <label className="ge-sheet-dialog-field">
          <span>Cells (one column)</span>
          <input type="text" value={areaInput} spellCheck={false} aria-invalid={!area || undefined} onChange={event => { setAreaInput(event.target.value); setProblem(null); }} />
        </label>
        {/* A label linked by ID, not around the list: around it, the label's text would take in every choice. */}
        <div className="ge-sheet-dialog-field">
          <label htmlFor={`${id}-separator`}>Separator</label>
          <select id={`${id}-separator`} value={options.separator} onChange={event => set({ separator: event.target.value as SplitSeparator })}>
            {SEPARATOR_CHOICES.map(choice => <option key={choice.value} value={choice.value}>{choice.label}</option>)}
          </select>
        </div>
        {options.separator === 'other' && (
          <label className="ge-sheet-dialog-field">
            <span>Separator text</span>
            <input type="text" value={options.other ?? ''} maxLength={20} spellCheck={false} placeholder="For example  -  or /" onChange={event => set({ other: event.target.value })} />
          </label>
        )}
      </div>
      <label className="ge-sheet-dialog-check">
        <input type="checkbox" checked={options.repeatedAsOne} onChange={event => set({ repeatedAsOne: event.target.checked })} />
        <span>Two or more separators in a row make one break</span>
      </label>
      <label className="ge-sheet-dialog-check">
        <input type="checkbox" checked={options.quotes} onChange={event => set({ quotes: event.target.checked })} />
        <span>Text in double quotes stays together</span>
      </label>
      <label className="ge-sheet-dialog-check">
        <input type="checkbox" checked={options.asText} onChange={event => set({ asText: event.target.checked })} />
        <span>Keep each part as text (no numbers or dates)</span>
      </label>
      {!ready
        ? <p className="ge-sheet-filter-problem" role="alert">{plan.problem}</p>
        : <>
          <p className="ge-sheet-cleanup-outcome" role="status">
            {`${options.separator === 'auto' ? `Found ${plan.separatorName}. ` : ''}The text splits into ${count(plan.width, 'column', 'columns')}, ${columnName(first)} to ${columnName(first + plan.width - 1)}. Spaces at the ends of each part are removed.`}
          </p>
          {plan.replaced > 0 && (
            <p className="ge-sheet-dialog-note">{`${count(plan.replaced, 'filled cell', 'filled cells')} in ${plan.width === 2 ? `column ${columnName(first + 1)}` : `columns ${columnName(first + 1)} to ${columnName(first + plan.width - 1)}`} ${plan.replaced === 1 ? 'is' : 'are'} replaced${plan.replacedHidden ? `, ${count(plan.replacedHidden, 'of them', 'of them')} in hidden rows` : ''}. Undo puts ${plan.replaced === 1 ? 'it' : 'them'} back.`}</p>
          )}
          {(plan.skipped.formulas > 0 || plan.skipped.values > 0) && (
            <p className="ge-sheet-dialog-hint">{[plan.skipped.formulas ? count(plan.skipped.formulas, 'formula', 'formulas') : '', plan.skipped.values ? count(plan.skipped.values, 'number or date', 'numbers or dates') : ''].filter(Boolean).join(' and ')} {plan.skipped.formulas + plan.skipped.values === 1 ? 'is' : 'are'} left as {plan.skipped.formulas + plan.skipped.values === 1 ? 'it is' : 'they are'}.</p>
          )}
          <section className="ge-sheet-cleanup-preview" aria-label="Preview">
            <h3>{`Preview of the first ${count(plan.preview.length, 'row', 'rows')}`}</h3>
            <div className="ge-sheet-cleanup-table">
              <table>
                <thead><tr><th scope="col" aria-label="Row" />{Array.from({ length: plan.width }, (_, i) => <th key={i} scope="col">{columnName(first + i)}</th>)}</tr></thead>
                <tbody>
                  {plan.preview.map(item => (
                    <tr key={item.row}>
                      <th scope="row">{item.row + 1}</th>
                      {Array.from({ length: plan.width }, (_, i) => <td key={i}>{item.parts[i] ?? ''}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>}
      {problem && <p className="ge-sheet-filter-problem" role="alert">{problem}</p>}
    </DialogFrame>
  );
}
