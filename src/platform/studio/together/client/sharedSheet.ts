import type { SheetDocument } from '../../../sheets/shared/sheetDocument';
import type { SheetPatch } from '../../../sheets/shared/sheetOps';
import { lineId, lineIndex, linesOf, sheetIn } from '../shared/gridNames';
import { gridAdapter, patchChanges, type GridOp, type GridState, type GridUndo } from '../shared/gridShared';
import { keepCells, type CellsView } from './keepCells';
import { SharedCopy, type CopyHooks, type TogetherCalls } from './sharedCopy';

/** A sheet that is edited together, as its session uses it (22 Dec 2026). The shared copy holds the session's own
 * document and changes it in place; what was done to it, by whomever, is handed on for the formulas and the screen. */
type Done = NonNullable<GridState['changes']>;
type Own = Pick<SheetDocument, 'id' | 'source' | 'fidelity' | 'others'> & { shown?: string; zooms: Map<string, number | undefined> };

export class SharedSheet {
  readonly copy: SharedCopy<GridState, GridOp, GridUndo>;
  /** Lets go of the sheet: the last changes go out first. */
  close: () => Promise<void> = async () => undefined;
  root: () => HTMLElement | null = () => null;
  private group = 0;
  /** Each person's own: the sheet that is shown, the zoom, the file it came from, and that others wrote in it. */
  private own: Own | null = null;

  constructor(docId: string, calls: TogetherCalls, hooks: Pick<CopyHooks, 'waiting' | 'left'> & { before(): void; changed(done: Done | 'anew'): void }) {
    this.copy = new SharedCopy(calls, 'sheet', docId, gridAdapter, {
      waiting: hooks.waiting, left: hooks.left,
      before: () => { this.keepOwn(this.doc); hooks.before(); },
      changed: again => { if (this.own) this.own.others = true; this.putOwn(); hooks.changed(again ? 'anew' : this.done()); if (again) this.done(); },
      still: () => { this.state.changes = []; },
    });
  }
  get state() { return this.copy.log.state; }
  get doc() { return this.state.doc; }
  static begin(doc: SheetDocument): unknown { return gridAdapter.save({ doc, lines: new Map(), changes: null }); }
  /** Takes over what is this person's own from the document as it was before it was shared. */
  take(from: SheetDocument): SheetDocument { this.keepOwn(from); this.putOwn(); this.state.changes = []; return this.doc; }
  private keepOwn(doc: SheetDocument) { this.own = { id: doc.id, source: doc.source, fidelity: doc.fidelity, others: doc.others, shown: doc.sheets[doc.active ?? 0]?.id, zooms: new Map(doc.sheets.map(sheet => [sheet.id, sheet.zoom])) }; }
  private putOwn() {
    const { own, doc } = this;
    if (!own) return;
    doc.id = own.id;
    if (own.source) doc.source = own.source; else delete doc.source;
    if (own.fidelity) doc.fidelity = own.fidelity; else delete doc.fidelity;
    if (own.others) doc.others = true; else delete doc.others;
    const at = doc.sheets.findIndex(sheet => sheet.id === own.shown), seen = at >= 0 && !doc.sheets[at].state ? at : doc.sheets.findIndex(sheet => !sheet.state);
    doc.active = Math.max(0, seen);
    for (const sheet of doc.sheets) if (own.zooms.has(sheet.id)) { const zoom = own.zooms.get(sheet.id); if (zoom === undefined) delete sheet.zoom; else sheet.zoom = zoom; }
  }
  /** The marked cells and the cell being written keep to their own rows and columns: called before others' changes. */
  keepCells(view: CellsView) { return keepCells(this.state, view); }
  /** A cell by the names of its lines, for the others to find it. */
  nameCell(sheet: string, row: number, column: number) { const { rows, columns } = linesOf(this.state, sheet); return `${sheet}|${lineId(rows, row)}|${lineId(columns, column)}`; }
  placeCell(at: string): { sheet: string; row: number; column: number } | null {
    const [sheet, row, column] = at.split('|'), id = (text: string) => (/^\d+$/.test(text) ? Number(text) : text);
    if (!sheetIn(this.state, sheet) || !row || !column) return null;
    const { rows, columns } = linesOf(this.state, sheet), across = lineIndex(columns, id(column), 'columns'), down = lineIndex(rows, id(row), 'rows');
    return across < 0 || down < 0 ? null : { sheet, row: down, column: across };
  }
  private done(): Done { const { changes } = this.state; this.state.changes = []; return changes ?? []; }

  /** A change just made to the document, as ever; null when nothing of it is shared. `more`: it belongs to the last one. */
  change(patch: SheetPatch, more = false): Done | null {
    const shown = this.doc.sheets[this.doc.active ?? 0]?.id;
    if (!more) this.group++;
    const { log } = this.copy, step = this.copy.change(patchChanges(this.state, patch, { by: log.me, next: log.next }), { group: `change ${this.group}`, what: patch.label });
    this.keepOwn(this.doc); this.own!.shown = shown; this.putOwn();
    const done = this.done();
    return step ? done : null;
  }
  undo(): Done | null { return this.back(() => this.copy.undo()); }
  redo(): Done | null { return this.back(() => this.copy.redo()); }
  private back(step: () => unknown): Done | null { this.keepOwn(this.doc); this.group++; const made = step(); this.putOwn(); const done = this.done(); return made ? done : null; }
  get canUndo() { return this.copy.log.canUndo; }
  get canRedo() { return this.copy.log.canRedo; }
  get undoLabel() { return this.copy.log.undoWhat; }
  get redoLabel() { return this.copy.log.redoWhat; }
}
