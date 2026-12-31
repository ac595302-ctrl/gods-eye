import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { X } from 'lucide-react';
import type { SheetController } from '../client/sheetController';
import { areaText, parseArea } from '../shared/sheetDocument';
import type { Area } from '../shared/sheetGeometry';
import { tableNameProblem, uniqueHeaders } from '../shared/sheetTables';
import { structuredText } from '../shared/formula/print';

/** Making and renaming a table (F-407 C1d-1). Making: the cells, whether their first row holds the column names (else a
 * row of names is added above them), and the table's name, with the columns it will have and how a formula names
 * them. Renaming: the name, checked as it is typed; formulas that name the table follow. */

export type TableRequest = { kind: 'make'; area: Area; header: boolean; name: string } | { kind: 'rename'; name: string };

/** At most this many column names are listed in the preview. */
const SHOWN_COLUMNS = 12;

export function SheetTableDialog({ controller, request, onClose }: { controller: SheetController; request: TableRequest; onClose(focusGrid: boolean): void }) {
  const id = useId();
  const ref = useRef<HTMLDivElement | null>(null);
  const [areaInput, setAreaInput] = useState(request.kind === 'make' ? areaText(request.area) : '');
  const [header, setHeader] = useState(request.kind === 'make' ? request.header : true);
  const [name, setName] = useState(request.name);
  const [problem, setProblem] = useState<string | null>(null);
  useLayoutEffect(() => {
    const input = ref.current?.querySelector<HTMLInputElement>(request.kind === 'rename' ? 'input[name="table-name"]' : 'input');
    input?.focus({ preventScroll: true });
    if (request.kind === 'rename') input?.select();
  }, [request.kind]);

  const making = request.kind === 'make';
  const area = making ? parseArea(areaInput.replace(/\$/g, '').trim().toUpperCase()) : null;
  const trimmed = name.trim();
  const nameProblem = !trimmed ? 'A table needs a name.' : tableNameProblem(controller.doc, trimmed, making ? undefined : request.name);
  const areaProblem = making ? (area ? controller.tableProblem(area, '') : 'Type the cells as an area, for example A1:D20.') : null;
  const shown = problem ?? areaProblem ?? nameProblem;
  const columns = making && area ? uniqueHeaders(header ? controller.headerTexts({ ...area, right: Math.min(area.right, area.left + SHOWN_COLUMNS - 1) }) : Array.from({ length: Math.min(area.right - area.left + 1, SHOWN_COLUMNS) }, () => '')) : [];
  const more = making && area ? area.right - area.left + 1 - columns.length : 0;

  const apply = () => {
    if (areaProblem || nameProblem) return;
    if (request.kind === 'make') {
      if (!area) return;
      if (controller.makeTable(area, header, trimmed)) onClose(true);
      else { setProblem(controller.message); controller.clearMessage(); }
      return;
    }
    const refused = controller.renameTable(request.name, trimmed);
    if (refused) setProblem(refused); else onClose(true);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(true); return; }
    if (event.key === 'Enter' && (event.target as HTMLElement).tagName === 'INPUT' && (event.target as HTMLInputElement).type === 'text') { event.preventDefault(); apply(); return; }
    if (event.key !== 'Tab') { event.stopPropagation(); return; }
    const items = [...(ref.current?.querySelectorAll<HTMLElement>('button:not([disabled]), input') ?? [])];
    const index = items.indexOf(event.target as HTMLElement);
    if (event.shiftKey && index <= 0) { event.preventDefault(); items.at(-1)?.focus(); }
    else if (!event.shiftKey && index === items.length - 1) { event.preventDefault(); items[0]?.focus(); }
  };
  const title = making ? 'Make a table' : 'Rename table';
  const firstColumn = columns.find(Boolean) ?? 'Column1';
  const example = structuredText({ type: 'structured', table: trimmed && !nameProblem ? trimmed : 'Table1', items: [], first: firstColumn, last: firstColumn }, 'display');

  return (
    <div className="ge-sheet-dialog-scrim" onPointerDown={event => { if (event.target === event.currentTarget) onClose(true); }}>
      <div ref={ref} className="ge-sheet-dialog" role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} onKeyDown={onKeyDown}>
        <header>
          <h2 id={`${id}-title`}>{title}</h2>
          <button type="button" className="ge-sheet-help-close" aria-label={`Close ${title.toLowerCase()}`} onClick={() => onClose(true)}><X size={15} /></button>
        </header>
        <div className="ge-sheet-dialog-body">
          {making && (
            <>
              <label className="ge-sheet-dialog-field">
                <span>Cells</span>
                <input type="text" value={areaInput} spellCheck={false} aria-invalid={areaProblem ? true : undefined} onChange={event => { setAreaInput(event.target.value); setProblem(null); }} />
              </label>
              <label className="ge-sheet-dialog-check">
                <input type="checkbox" checked={header} onChange={event => { setHeader(event.target.checked); setProblem(null); }} />
                <span>The first row holds the column names</span>
              </label>
            </>
          )}
          <label className="ge-sheet-dialog-field">
            <span>Table name</span>
            <input type="text" name="table-name" value={name} spellCheck={false} aria-invalid={nameProblem ? true : undefined} aria-describedby={`${id}-hint`} onChange={event => { setName(event.target.value); setProblem(null); }} />
          </label>
          {shown && <p className="ge-sheet-filter-problem" role="alert">{shown}</p>}
          {making && columns.length > 0 && (
            <div className="ge-sheet-table-columns">
              <span className="ge-sheet-dialog-key-label">Columns</span>
              <ul aria-label="Columns">
                {columns.map((column, index) => <li key={index}>{column}</li>)}
                {more > 0 && <li className="is-more">{`and ${more.toLocaleString('en-US')} more`}</li>}
              </ul>
            </div>
          )}
          <p id={`${id}-hint`} className="ge-sheet-dialog-hint">
            {making
              ? `${header ? '' : 'A row of column names is added above the cells. '}A formula names a column of the table as ${example}, and follows the table when it grows. Type under the table or right of it to add a row or a column.`
              : 'Formulas that name this table change to the new name.'}
          </p>
        </div>
        <footer className="ge-sheet-filter-foot">
          <span className="ge-sheet-filter-gap" />
          <button type="button" className="ge-sheet-filter-button" onClick={() => onClose(true)}>Cancel</button>
          <button type="button" className="ge-sheet-filter-button is-primary" disabled={Boolean(areaProblem || nameProblem)} onClick={apply}>{making ? 'Make table' : 'Rename'}</button>
        </footer>
      </div>
    </div>
  );
}
