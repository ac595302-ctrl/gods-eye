import { cellAddress, parseAddress, parseArea, type SheetData, type SheetDocument, type SheetNote } from './sheetDocument';
import type { Area } from './sheetGeometry';
import { sheetById, writeCells, type SheetPatch } from './sheetOps';

/** Notes on cells (F-407 C1d-3b), as both suites have them: a short text on one cell, shown when the pointer rests on
 * the cell and marked in its corner. A note is not a comment thread (that needs accounts, an owner step). A note stays
 * with its cell: typing in the cell, clearing its contents or its formatting, sorting, filling and moving keep it with
 * the cell; deleting the note, or Clear > Notes, removes it. A note on a merged area is on the area's first cell. */

/** The most characters a note holds (the cell text limit both suites document). */
export const NOTE_MOST_CHARACTERS = 32_767;

/** The cell a note for this place is on: the first cell of a merged area, else the cell itself. */
export function noteCell(sheet: SheetData, row: number, column: number): { row: number; column: number } {
  for (const text of sheet.merges ?? []) {
    const area = parseArea(text);
    if (area && row >= area.top && row <= area.bottom && column >= area.left && column <= area.right) return { row: area.top, column: area.left };
  }
  return { row, column };
}
/** The note at a place (on its merged area's first cell), or undefined. */
export function noteAt(sheet: SheetData, row: number, column: number): SheetNote | undefined {
  const at = noteCell(sheet, row, column);
  return sheet.cells[cellAddress(at.row, at.column)]?.note;
}

/** Why a note's text cannot be kept, or null. */
export function noteProblem(text: string): string | null {
  return text.length > NOTE_MOST_CHARACTERS ? `A note holds at most ${NOTE_MOST_CHARACTERS.toLocaleString('en-US')} characters; this one has ${text.length.toLocaleString('en-US')}.` : null;
}

/** Writes a cell's note (text with only spaces or nothing deletes it). The note keeps the author a file gave it. Null
 * when nothing changes; throws (the reason) when the text is too long. */
export function setNote(doc: SheetDocument, sheetId: string, row: number, column: number, text: string): SheetPatch | null {
  const sheet = sheetById(doc, sheetId);
  const at = noteCell(sheet, row, column);
  const current = sheet.cells[cellAddress(at.row, at.column)];
  const kept = text.replace(/\r\n?/g, '\n').replace(/\s+$/, '');
  const problem = noteProblem(kept);
  if (problem) throw new Error(problem);
  const note: SheetNote | undefined = kept.trim() ? { text: kept, ...(current?.note?.author ? { author: current.note.author } : {}) } : undefined;
  if ((note?.text ?? '') === (current?.note?.text ?? '')) return null;
  const label = !note ? 'Delete note' : current?.note ? 'Edit note' : 'Add note';
  return writeCells(doc, sheetId, [{ row: at.row, column: at.column, cell: { ...current, note } }], label);
}

/** The cells in some areas that hold a note. */
export function notedCells(sheet: SheetData, areas: ReadonlyArray<Area>): Array<{ row: number; column: number }> {
  const out: Array<{ row: number; column: number }> = [];
  for (const [address, cell] of Object.entries(sheet.cells)) {
    if (!cell.note) continue;
    const at = parseAddress(address);
    if (at && areas.some(area => at.row >= area.top && at.row <= area.bottom && at.column >= area.left && at.column <= area.right)) out.push(at);
  }
  return out;
}

/** Deletes the notes in some areas (Clear > Notes; Delete notes), as one change; the cells keep everything else. */
export function deleteNotes(doc: SheetDocument, sheetId: string, areas: ReadonlyArray<Area>): { patch: SheetPatch | null; removed: number } {
  const sheet = sheetById(doc, sheetId);
  const cells = notedCells(sheet, areas);
  const writes = cells.map(({ row, column }) => ({ row, column, cell: { ...sheet.cells[cellAddress(row, column)], note: undefined } }));
  return { patch: writeCells(doc, sheetId, writes, cells.length === 1 ? 'Delete note' : 'Delete notes'), removed: cells.length };
}
