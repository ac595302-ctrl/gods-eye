import { referenceTokens } from './parse';
import { columnIndex, columnName, MAX_COLUMNS, MAX_ROWS } from './values';

/** Moving formulas (F-407 C1b): a formula copied, filled or stored once for many cells (a file's shared formula) keeps
 * its absolute references ($A$1) and moves its relative ones by the distance travelled, as both suites do. A reference
 * moved off the sheet becomes #REF!. Only the references change; the rest of the person's text stays as written. */

type Part = { absolute: boolean; index: number };
const movePart = (part: Part, delta: number, limit: number): Part | null => {
  if (part.absolute) return part;
  const index = part.index + delta;
  return index < 0 || index >= limit ? null : { absolute: false, index };
};
const columnText = (part: Part) => `${part.absolute ? '$' : ''}${columnName(part.index)}`;
const rowText = (part: Part) => `${part.absolute ? '$' : ''}${part.index + 1}`;

/** One reference's text moved by rows and columns, or null when it leaves the sheet. */
export function moveReference(text: string, rows: number, columns: number): string | null {
  const cell = (value: string) => {
    const match = /^(\$?)([A-Za-z]{1,3})(\$?)(\d+)$/.exec(value);
    if (!match) return null;
    const column = movePart({ absolute: match[1] === '$', index: columnIndex(match[2]) }, columns, MAX_COLUMNS);
    const row = movePart({ absolute: match[3] === '$', index: Number(match[4]) - 1 }, rows, MAX_ROWS);
    return column && row ? `${columnText(column)}${rowText(row)}` : null;
  };
  const wholeColumns = /^(\$?)([A-Za-z]{1,3}):(\$?)([A-Za-z]{1,3})$/.exec(text);
  if (wholeColumns) {
    const left = movePart({ absolute: wholeColumns[1] === '$', index: columnIndex(wholeColumns[2]) }, columns, MAX_COLUMNS);
    const right = movePart({ absolute: wholeColumns[3] === '$', index: columnIndex(wholeColumns[4]) }, columns, MAX_COLUMNS);
    return left && right ? `${columnText(left)}:${columnText(right)}` : null;
  }
  const wholeRows = /^(\$?)(\d+):(\$?)(\d+)$/.exec(text);
  if (wholeRows) {
    const top = movePart({ absolute: wholeRows[1] === '$', index: Number(wholeRows[2]) - 1 }, rows, MAX_ROWS);
    const bottom = movePart({ absolute: wholeRows[3] === '$', index: Number(wholeRows[4]) - 1 }, rows, MAX_ROWS);
    return top && bottom ? `${rowText(top)}:${rowText(bottom)}` : null;
  }
  const corners = text.split(':');
  const moved = corners.map(cell);
  return moved.every(Boolean) ? moved.join(':') : null;
}

/** A formula's text (without "=") moved by rows and columns. An area (A1:B2) is written as two cells joined by ":";
 * when either corner leaves the sheet the whole area becomes #REF!, as in both suites. */
export function moveFormula(text: string, rows: number, columns: number): string {
  if (!rows && !columns) return text;
  const tokens = referenceTokens(text);
  const pieces: Array<{ at: number; end: number; text: string }> = [];
  for (let index = 0; index < tokens.length; index++) {
    const ref = tokens[index];
    const next = tokens[index + 1];
    const end = ref.at + ref.text.length;
    const joined = next && !ref.spill && next.sheet === null && text[end] === ':' && next.at === end + 1
      && /^\$?[A-Za-z]{1,3}\$?\d+$/.test(ref.text) && /^\$?[A-Za-z]{1,3}\$?\d+$/.test(next.text);
    const piece = joined ? `${ref.text}:${next.text}` : ref.text;
    const last = joined ? next : ref;
    const moved = moveReference(piece, rows, columns);
    const finish = last.at + last.text.length + (last.spill ? 1 : 0);
    pieces.push({ at: ref.at, end: finish, text: moved === null ? '#REF!' : `${moved}${last.spill ? '#' : ''}` });
    if (joined) index++;
  }
  // From the last reference to the first, so earlier positions stay valid.
  let out = text;
  for (const piece of pieces.reverse()) out = out.slice(0, piece.at) + piece.text + out.slice(piece.end);
  return out;
}

// ---------- sheets renamed, removed, and cells moved ----------
export type RefPiece = { start: number; at: number; end: number; text: string; sheet: string | null; spill: boolean };
/** The references of a formula, with an area written as two cells ("A1:B2") joined into one piece. Null when the text
 * cannot be read (a formula still being typed), so callers leave it as written. */
export function referencePieces(text: string): RefPiece[] | null {
  let tokens: ReturnType<typeof referenceTokens>;
  try { tokens = referenceTokens(text); } catch { return null; }
  const pieces: RefPiece[] = [];
  for (let index = 0; index < tokens.length; index++) {
    const ref = tokens[index], next = tokens[index + 1];
    const end = ref.at + ref.text.length;
    const joined = next && !ref.spill && next.sheet === null && text[end] === ':' && next.at === end + 1
      && /^\$?[A-Za-z]{1,3}\$?\d+$/.test(ref.text) && /^\$?[A-Za-z]{1,3}\$?\d+$/.test(next.text);
    const last = joined ? next : ref;
    pieces.push({ start: ref.start, at: ref.at, end: last.at + last.text.length + (last.spill ? 1 : 0), text: joined ? `${ref.text}:${next.text}` : ref.text, sheet: ref.sheet, spill: Boolean(last.spill) });
    if (joined) index++;
  }
  return pieces;
}
const sameSheet = (a: string | null, b: string) => a !== null && a.toLowerCase() === b.toLowerCase();
function replacePieces(text: string, edits: Array<{ start: number; end: number; text: string }>) {
  let out = text;
  for (const edit of [...edits].sort((a, b) => b.start - a.start)) out = out.slice(0, edit.start) + edit.text + out.slice(edit.end);
  return out;
}
/** A sheet name as a formula writes it: quoted when it has spaces or other characters. */
export function sheetPrefix(name: string): string {
  return /^[A-Za-z_À-￿][\w.À-￿]*$/.test(name) && !/^[A-Za-z]{1,3}\d+$/.test(name) && !/^(TRUE|FALSE)$/i.test(name) ? `${name}!` : `'${name.replace(/'/g, "''")}'!`;
}

/** A formula with references to one sheet renamed (the sheet name compared without case); the rest of the text is
 * kept as written. */
export function renameSheetReferences(text: string, from: string, to: string): string {
  const pieces = referencePieces(text);
  if (!pieces) return text;
  return replacePieces(text, pieces.filter(piece => sameSheet(piece.sheet, from)).map(piece => ({ start: piece.start, end: piece.at, text: sheetPrefix(to) })));
}

/** A formula with references to a removed sheet written as #REF!, as both suites do. */
export function dropSheetReferences(text: string, sheet: string): string {
  const pieces = referencePieces(text);
  if (!pieces) return text;
  return replacePieces(text, pieces.filter(piece => sameSheet(piece.sheet, sheet)).map(piece => ({ start: piece.start, end: piece.end, text: '#REF!' })));
}

const cellPart = (text: string) => {
  const match = /^(\$?)([A-Za-z]{1,3})(\$?)(\d+)$/.exec(text);
  return match ? { columnAbsolute: match[1] === '$', column: columnIndex(match[2]), rowAbsolute: match[3] === '$', row: Number(match[4]) - 1 } : null;
};
/** After cells are cut and pasted elsewhere: references (in any formula) that point wholly inside the moved area follow
 * the cells, as both suites do; references partly inside it, or to whole rows or columns, stay as written. `formulaSheet`
 * is the sheet of the formula being rewritten. */
export function relocateReferences(text: string, formulaSheet: string, moved: { sheet: string; top: number; left: number; bottom: number; right: number }, rows: number, columns: number, toSheet: string = moved.sheet): string {
  const pieces = referencePieces(text);
  if (!pieces) return text;
  const edits: Array<{ start: number; end: number; text: string }> = [];
  for (const piece of pieces) {
    const sheet = piece.sheet ?? formulaSheet;
    if (sheet.toLowerCase() !== moved.sheet.toLowerCase()) continue;
    const corners = piece.text.split(':').map(cellPart);
    if (!corners.length || corners.some(corner => !corner)) continue;
    const inside = corners.every(corner => corner!.row >= moved.top && corner!.row <= moved.bottom && corner!.column >= moved.left && corner!.column <= moved.right);
    if (!inside) continue;
    const shifted = corners.map(corner => {
      const row = corner!.row + rows, column = corner!.column + columns;
      return row < 0 || column < 0 || row >= MAX_ROWS || column >= MAX_COLUMNS ? null : `${corner!.columnAbsolute ? '$' : ''}${columnName(column)}${corner!.rowAbsolute ? '$' : ''}${row + 1}`;
    });
    const body = shifted.some(part => part === null) ? '#REF!' : `${shifted.join(':')}${piece.spill ? '#' : ''}`;
    // The reference names its sheet when the cells now sit on another sheet than the formula's.
    const prefix = body === '#REF!' ? '' : toSheet.toLowerCase() !== formulaSheet.toLowerCase() || piece.sheet !== null ? sheetPrefix(toSheet) : '';
    edits.push({ start: piece.start, end: piece.end, text: prefix + body });
  }
  return replacePieces(text, edits);
}

/** A formula pasted transposed (rows become columns): a reference whose row and column are both relative keeps its
 * place relative to the cell with the two distances swapped, so references inside the copied block point at the same
 * cells of the turned block. A reference with an absolute part ($A1, A$1, $A$1), a whole row or column, or a spill moves
 * as a plain paste does. `from` is the cell the formula was copied from, `to` the cell it is pasted to. */
export function transposeFormula(text: string, from: { row: number; column: number }, to: { row: number; column: number }): string {
  const pieces = referencePieces(text);
  if (!pieces) return text;
  const edits: Array<{ start: number; end: number; text: string }> = [];
  for (const piece of pieces) {
    const corners = piece.text.split(':').map(cellPart);
    const turns = !piece.spill && corners.length > 0 && corners.every(corner => corner && !corner.rowAbsolute && !corner.columnAbsolute);
    let body: string | null;
    if (turns) {
      const turned = corners.map(corner => {
        const row = to.row + (corner!.column - from.column), column = to.column + (corner!.row - from.row);
        return row < 0 || column < 0 || row >= MAX_ROWS || column >= MAX_COLUMNS ? null : `${columnName(column)}${row + 1}`;
      });
      body = turned.some(part => part === null) ? null : turned.join(':');
    } else {
      const moved = moveReference(piece.text, to.row - from.row, to.column - from.column);
      body = moved === null ? null : `${moved}${piece.spill ? '#' : ''}`;
    }
    // A reference that leaves the sheet becomes #REF! with its sheet name, as when moved.
    edits.push(body === null ? { start: piece.start, end: piece.end, text: '#REF!' } : { start: piece.at, end: piece.end, text: body });
  }
  return replacePieces(text, edits);
}

/** F4 on a reference: A1 → $A$1 → A$1 → $A1 → A1 (both suites). An area changes both its corners alike. */
export function cycleAbsolute(reference: string): string {
  const parts = reference.split(':');
  const first = /^(\$?)([A-Za-z]{1,3})(\$?)(\d+)$/.exec(parts[0]);
  if (!first) return reference;
  const state = (first[1] ? 2 : 0) + (first[3] ? 1 : 0);
  // 0 = A1, 3 = $A$1, 1 = A$1, 2 = $A1.
  const next = state === 0 ? 3 : state === 3 ? 1 : state === 1 ? 2 : 0;
  return parts.map(part => {
    const match = /^(\$?)([A-Za-z]{1,3})(\$?)(\d+)$/.exec(part);
    return match ? `${next & 2 ? '$' : ''}${match[2]}${next & 1 ? '$' : ''}${match[4]}` : part;
  }).join(':');
}
