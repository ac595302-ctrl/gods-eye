import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Plus, X } from 'lucide-react';
import type { SheetController } from '../client/sheetController';
import { areaText, parseArea } from '../shared/sheetDocument';
import type { Area } from '../shared/sheetGeometry';
import type { SortKey } from '../shared/sheetData';
import { columnName } from '../shared/formula/values';

/** Sort range (F-407 C1c-3): the area, whether its first row is a header, and the columns to sort by, each A to Z or Z
 * to A (the first decides; the next ones order the rows the first leaves equal). The rows move whole; rows hidden by
 * hand or by the filter stay where they are. A note says when the area was widened so the rows of a table stay
 * together. */

export type SortRequest = { area: Area; header: boolean; keys: SortKey[]; note?: string };
/** The most sort columns at once: enough for real tables, and the list stays short. */
const MOST_KEYS = 8;

export function SheetSortDialog({ controller, request, onClose }: { controller: SheetController; request: SortRequest; onClose(focusGrid: boolean): void }) {
  const id = useId();
  const ref = useRef<HTMLDivElement | null>(null);
  const [areaInput, setAreaInput] = useState(areaText(request.area));
  const [header, setHeader] = useState(request.header);
  const [keys, setKeys] = useState<SortKey[]>(request.keys.length ? request.keys : [{ column: request.area.left }]);
  const [problem, setProblem] = useState<string | null>(null);
  useLayoutEffect(() => { ref.current?.querySelector<HTMLElement>('input, select, button')?.focus({ preventScroll: true }); }, []);

  const area = parseArea(areaInput.replace(/\$/g, '').trim().toUpperCase());
  const columns = area ? Array.from({ length: Math.min(area.right - area.left + 1, 200) }, (_, i) => area.left + i) : [];
  const names = area && header ? controller.headerTexts({ ...area, left: columns[0] ?? area.left, right: columns.at(-1) ?? area.left }) : [];
  const columnLabel = (column: number, index: number) => (names[index] ? `${names[index]} (column ${columnName(column)})` : `Column ${columnName(column)}`);

  const sort = () => {
    if (!area) { setProblem('Type the area as cells, for example A1:D20.'); return; }
    const outside = keys.find(key => key.column < area.left || key.column > area.right);
    if (outside) { setProblem(`Column ${columnName(outside.column)} is not in ${areaText(area)}. Choose the sort columns again.`); return; }
    const seen = new Set<number>();
    const unique = keys.filter(key => (seen.has(key.column) ? false : (seen.add(key.column), true)));
    if (controller.sortWith(area, unique, header)) onClose(true);
    else { setProblem(controller.message); controller.clearMessage(); }
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(true); return; }
    if (event.key === 'Enter' && (event.target as HTMLElement).tagName === 'INPUT' && (event.target as HTMLInputElement).type === 'text') { event.preventDefault(); sort(); return; }
    if (event.key !== 'Tab') { event.stopPropagation(); return; }
    const items = [...(ref.current?.querySelectorAll<HTMLElement>('button:not([disabled]), select, input') ?? [])];
    const index = items.indexOf(event.target as HTMLElement);
    if (event.shiftKey && index <= 0) { event.preventDefault(); items.at(-1)?.focus(); }
    else if (!event.shiftKey && index === items.length - 1) { event.preventDefault(); items[0]?.focus(); }
  };
  const nextFree = () => columns.find(column => !keys.some(key => key.column === column));

  return (
    <div className="ge-sheet-dialog-scrim" onPointerDown={event => { if (event.target === event.currentTarget) onClose(true); }}>
      <div ref={ref} className="ge-sheet-dialog" role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} onKeyDown={onKeyDown}>
        <header>
          <h2 id={`${id}-title`}>Sort range</h2>
          <button type="button" className="ge-sheet-help-close" aria-label="Close sort range" onClick={() => onClose(true)}><X size={15} /></button>
        </header>
        <div className="ge-sheet-dialog-body">
          {request.note && <p className="ge-sheet-dialog-note">{request.note}</p>}
          <label className="ge-sheet-dialog-field">
            <span>Cells to sort</span>
            <input type="text" value={areaInput} spellCheck={false} aria-invalid={!area || undefined} onChange={event => { setAreaInput(event.target.value); setProblem(null); }} />
          </label>
          <label className="ge-sheet-dialog-check">
            <input type="checkbox" checked={header} onChange={event => setHeader(event.target.checked)} />
            <span>The first row is a header (it stays at the top)</span>
          </label>
          <ol className="ge-sheet-dialog-keys" aria-label="Sort columns">
            {keys.map((key, index) => (
              <li key={index}>
                <span className="ge-sheet-dialog-key-label">{index === 0 ? 'Sort by' : 'Then by'}</span>
                <select aria-label={index === 0 ? 'Sort by column' : `Then by column ${index + 1}`} value={key.column}
                  onChange={event => { setKeys(keys.map((item, i) => (i === index ? { ...item, column: Number(event.target.value) } : item))); setProblem(null); }}>
                  {!columns.includes(key.column) && <option value={key.column}>{`Column ${columnName(key.column)}`}</option>}
                  {columns.map((column, i) => <option key={column} value={column}>{columnLabel(column, i)}</option>)}
                </select>
                <select aria-label={`Order for ${index === 0 ? 'the first sort column' : `sort column ${index + 1}`}`} value={key.descending ? 'za' : 'az'}
                  onChange={event => setKeys(keys.map((item, i) => (i === index ? { ...item, descending: event.target.value === 'za' } : item)))}>
                  <option value="az">A to Z</option>
                  <option value="za">Z to A</option>
                </select>
                {keys.length > 1 && (
                  <button type="button" className="ge-sheet-dialog-remove" aria-label={`Remove sort column ${index + 1}`} onClick={() => setKeys(keys.filter((_, i) => i !== index))}><X size={13} /></button>
                )}
              </li>
            ))}
          </ol>
          <p className="ge-sheet-dialog-hint">A to Z puts numbers first, smallest to largest, then text, then FALSE and TRUE, then errors; empty cells go last either way.</p>
          {keys.length < Math.min(MOST_KEYS, columns.length) && nextFree() !== undefined && (
            <button type="button" className="ge-sheet-filter-link ge-sheet-dialog-add" onClick={() => setKeys([...keys, { column: nextFree()! }])}><Plus size={13} aria-hidden="true" />Add another sort column</button>
          )}
          {problem && <p className="ge-sheet-filter-problem" role="alert">{problem}</p>}
        </div>
        <footer className="ge-sheet-filter-foot">
          <span className="ge-sheet-filter-gap" />
          <button type="button" className="ge-sheet-filter-button" onClick={() => onClose(true)}>Cancel</button>
          <button type="button" className="ge-sheet-filter-button is-primary" onClick={sort}>Sort</button>
        </footer>
      </div>
    </div>
  );
}
