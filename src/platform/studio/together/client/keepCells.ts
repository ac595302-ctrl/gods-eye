import { MAX_COLUMNS, MAX_ROWS } from '../../../sheets/shared/formula/values';
import type { Area } from '../../../sheets/shared/sheetGeometry';
import type { EditState, Selection } from '../../../sheets/client/sheetController';
import { lineId, linePlace, linesOf, nameText, placeText, sheetIn, type Axis, type GridState, type LineId, type NamedText, type SheetNames } from '../shared/gridNames';
import { movedPlace } from './keepField';

/** Keeps the marked cells, and the cell being written, on their own rows and columns while others put lines in above or
 * beside them (22 Dec 2026). */
export type CellsView = { readonly selections: ReadonlyMap<string, Selection>; readonly edit: EditState | null; put(selections: Map<string, Selection>, edit: EditState | null, lost?: string): void };
type Named = { row: LineId; column: LineId };

export function keepCells(state: GridState, view: CellsView): () => void {
  const name = (sheet: string, row: number, column: number): Named => { const lines = linesOf(state, sheet); return { row: lineId(lines.rows, row), column: lineId(lines.columns, column) }; };
  const marked = [...view.selections].filter(([id]) => sheetIn(state, id)).map(([id, own]) => ({ id, own, active: name(id, own.active.row, own.active.column), focus: name(id, own.focus.row, own.focus.column), ranges: own.ranges.map(area => [name(id, area.top, area.left), name(id, area.bottom, area.right)] as const) }));
  const { edit } = view, names: SheetNames = {}, sheet = edit && sheetIn(state, edit.sheetId);
  const cell = edit && sheet ? name(edit.sheetId, edit.row, edit.column) : null;
  const formula: NamedText | null = edit?.text.startsWith('=') && sheet ? nameText(state, edit.text.slice(1), sheet, names, true) : null;
  return () => {
    const place = (id: string, axis: Axis, line: LineId, end = false) => { const found = linePlace(linesOf(state, id)[axis], line), most = (axis === 'rows' ? MAX_ROWS : MAX_COLUMNS) - 1; return Math.max(0, Math.min(most, (found?.index ?? 0) - (end && found?.gone ? 1 : 0))); };
    const next = new Map<string, Selection>();
    for (const { id, own, active, focus, ranges } of marked) {
      if (!sheetIn(state, id)) continue;
      const at = (named: Named) => ({ row: place(id, 'rows', named.row), column: place(id, 'columns', named.column) });
      next.set(id, { ...own, active: at(active), focus: at(focus), ranges: ranges.map(([first, last], n): Area => {
        const area = own.ranges[n], rows = area.top === 0 && area.bottom === MAX_ROWS - 1, columns = area.left === 0 && area.right === MAX_COLUMNS - 1;
        const top = rows ? 0 : place(id, 'rows', first.row), left = columns ? 0 : place(id, 'columns', first.column);
        return { top, left, bottom: rows ? MAX_ROWS - 1 : Math.max(top, place(id, 'rows', last.row, true)), right: columns ? MAX_COLUMNS - 1 : Math.max(left, place(id, 'columns', last.column, true)) };
      }) });
    }
    if (!edit) { view.put(next, null); return; }
    const here = cell && sheetIn(state, edit.sheetId), lines = here && linesOf(state, edit.sheetId);
    if (!cell || !here || !lines || linePlace(lines.rows, cell.row)?.gone !== false || linePlace(lines.columns, cell.column)?.gone !== false) {
      view.put(next, null, edit.text ? `Somebody took out the cell you were writing in. You wrote: ${edit.text}` : 'Somebody took out the cell you were in.');
      return;
    }
    const text = formula?.refs ? `=${placeText(state, formula, here, names)}` : edit.text;
    view.put(next, { ...edit, row: place(edit.sheetId, 'rows', cell.row), column: place(edit.sheetId, 'columns', cell.column), ...(text === edit.text ? {} : { text, caret: movedPlace(edit.text, text, edit.caret), point: undefined }) });
  };
}
