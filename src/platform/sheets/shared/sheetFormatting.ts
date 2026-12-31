import { formatSections } from './format';
import { cellAddress, parseArea, type BorderLine, type CellStyle, type SheetDocument } from './sheetDocument';
import type { Area } from './sheetGeometry';
import { combinePatches, lineStyle, mergeArea, mergeLoses, sheetById, STYLE_CELL_LIMIT, styleAreas, styleAt, unmergeAreas, writeCells, type SheetPatch } from './sheetOps';

/** Formatting a Sheet's cells (F-407 C1c-3): borders by position, line and colour; copying the look of cells to others
 * (the format painter); and checking a number format code a person writes. */

// ---------- borders ----------
/** Where borders go in the selected area, as both suites offer them. */
export type BorderKind = 'all' | 'inner' | 'horizontal' | 'vertical' | 'outer' | 'left' | 'top' | 'right' | 'bottom' | 'none';
type Side = 'top' | 'right' | 'bottom' | 'left';
/** The line styles both suites offer, in the names files keep them by. */
export const BORDER_LINE_STYLES = [
  { style: 'thin', label: 'Thin' },
  { style: 'medium', label: 'Medium' },
  { style: 'thick', label: 'Thick' },
  { style: 'dotted', label: 'Dotted' },
  { style: 'dashed', label: 'Dashed' },
  { style: 'double', label: 'Double' },
] as const;

/** The sides of one cell a border choice sets, from where the cell is in the area. */
export function borderSides(kind: BorderKind, area: Area, row: number, column: number): Side[] {
  const top = row === area.top, bottom = row === area.bottom, left = column === area.left, right = column === area.right;
  const sides: Side[] = [];
  const outer = (side: Side, edge: boolean) => { if (edge) sides.push(side); };
  const inner = (side: Side, edge: boolean) => { if (!edge) sides.push(side); };
  switch (kind) {
    case 'all': return ['top', 'right', 'bottom', 'left'];
    case 'none': return [];
    case 'outer': outer('top', top); outer('right', right); outer('bottom', bottom); outer('left', left); return sides;
    case 'inner': inner('top', top); inner('right', right); inner('bottom', bottom); inner('left', left); return sides;
    case 'horizontal': inner('top', top); inner('bottom', bottom); return sides;
    case 'vertical': inner('left', left); inner('right', right); return sides;
    case 'top': outer('top', top); return sides;
    case 'bottom': outer('bottom', bottom); return sides;
    case 'left': outer('left', left); return sides;
    case 'right': outer('right', right); return sides;
  }
}

/** Sets borders on areas in one step. No borders clears every side of the area's cells. An area larger than the style
 * limit takes all borders or none through its rows or columns; a border by position needs a smaller area. */
export function borderAreas(doc: SheetDocument, sheetId: string, areas: Area[], kind: BorderKind, line: BorderLine): SheetPatch | null | { problem: string } {
  const sheet = sheetById(doc, sheetId);
  const patches: Array<SheetPatch | null> = [];
  for (const area of areas) {
    const size = (area.bottom - area.top + 1) * (area.right - area.left + 1);
    if (size > STYLE_CELL_LIMIT) {
      if (kind !== 'all' && kind !== 'none') return { problem: `Borders by position work on up to ${STYLE_CELL_LIMIT.toLocaleString('en-US')} cells: select a smaller area, or choose All borders or No borders.` };
      patches.push(styleAreas(doc, sheetId, [area], style => withBorder(style, kind === 'all' ? { top: line, right: line, bottom: line, left: line } : undefined), 'Borders'));
      continue;
    }
    const writes: Parameters<typeof writeCells>[2] = [];
    for (let row = area.top; row <= area.bottom; row++) for (let column = area.left; column <= area.right; column++) {
      const sides = borderSides(kind, area, row, column);
      if (!sides.length && kind !== 'none') continue;
      const cell = sheet.cells[cellAddress(row, column)];
      const s = cell?.s ?? lineStyle(sheet, row, column);
      const style = doc.styles[s ?? 0] ?? {};
      const border = kind === 'none' ? undefined : { ...style.border, ...Object.fromEntries(sides.map(side => [side, line])) };
      writes.push({ row, column, cell: { ...cell, s: styleAt(doc, withBorder(style, border)) || undefined } });
    }
    patches.push(writeCells(doc, sheetId, writes, 'Borders'));
  }
  return combinePatches('Borders', patches);
}
function withBorder(style: CellStyle, border: CellStyle['border']): CellStyle {
  const next = { ...style, border };
  if (!border || !Object.keys(border).length) delete next.border;
  return next;
}

// ---------- copying formatting ----------
/** The look of a block of cells: each cell's style, and the merged areas inside it (from its top-left corner). */
export type FormatPattern = { sheetId: string; rows: number; columns: number; styles: number[][]; merges: Area[] };
/** The format painter copies the look of at most this many cells at once. */
export const PATTERN_CELL_LIMIT = 50_000;

export function formatPattern(doc: SheetDocument, sheetId: string, area: Area): FormatPattern | { problem: string } {
  const rows = area.bottom - area.top + 1, columns = area.right - area.left + 1;
  if (rows * columns > PATTERN_CELL_LIMIT) return { problem: `Copy formatting copies the look of up to ${PATTERN_CELL_LIMIT.toLocaleString('en-US')} cells: select a smaller area first.` };
  const sheet = sheetById(doc, sheetId);
  const styles: number[][] = [];
  for (let r = 0; r < rows; r++) {
    const line: number[] = [];
    for (let c = 0; c < columns; c++) line.push(sheet.cells[cellAddress(area.top + r, area.left + c)]?.s ?? lineStyle(sheet, area.top + r, area.left + c) ?? 0);
    styles.push(line);
  }
  const merges = (sheet.merges ?? []).map(text => parseArea(text)).filter((merge): merge is Area => Boolean(merge)
    && merge.top >= area.top && merge.bottom <= area.bottom && merge.left >= area.left && merge.right <= area.right)
    .map(merge => ({ top: merge.top - area.top, bottom: merge.bottom - area.top, left: merge.left - area.left, right: merge.right - area.left }));
  return { sheetId, rows, columns, styles, merges };
}

/** The area a pattern paints from a target: the target, at least the pattern's size (a single cell takes the whole
 * pattern from there); a larger target repeats it. */
export function paintedArea(target: Area, pattern: FormatPattern): Area {
  return {
    top: target.top, left: target.left,
    bottom: target.top + Math.max(target.bottom - target.top + 1, pattern.rows) - 1,
    right: target.left + Math.max(target.right - target.left + 1, pattern.columns) - 1,
  };
}

/** Gives the target the pattern's look in one step: styles cell by cell (contents stay), merged cells as in the
 * pattern where merging loses nothing (the count of those left unmerged comes back). */
export function paintPattern(doc: SheetDocument, sheetId: string, target: Area, pattern: FormatPattern, maxRow: number, maxColumn: number):
  { patch: SheetPatch | null; area: Area; skippedMerges: number } | { problem: string } {
  const wanted = paintedArea(target, pattern);
  const area = { ...wanted, bottom: Math.min(wanted.bottom, maxRow), right: Math.min(wanted.right, maxColumn) };
  if ((area.bottom - area.top + 1) * (area.right - area.left + 1) > STYLE_CELL_LIMIT) {
    return { problem: `Copy formatting covers up to ${STYLE_CELL_LIMIT.toLocaleString('en-US')} cells at once: select a smaller area to copy to.` };
  }
  const sheet = sheetById(doc, sheetId);
  const writes: Parameters<typeof writeCells>[2] = [];
  for (let row = area.top; row <= area.bottom; row++) for (let column = area.left; column <= area.right; column++) {
    const s = pattern.styles[(row - area.top) % pattern.rows][(column - area.left) % pattern.columns];
    writes.push({ row, column, cell: { ...sheet.cells[cellAddress(row, column)], s: s || undefined } });
  }
  const patches: Array<SheetPatch | null> = [writeCells(doc, sheetId, writes, 'Copy formatting')];
  // Merged cells: those inside the painted area give way to the pattern's (both suites copy merging with the look).
  const inside = (sheet.merges ?? []).map(text => parseArea(text)).filter((merge): merge is Area => Boolean(merge)
    && merge.top >= area.top && merge.bottom <= area.bottom && merge.left >= area.left && merge.right <= area.right);
  if (inside.length) patches.push(unmergeAreas(doc, sheetId, inside));
  let skippedMerges = 0;
  for (let top = area.top; top <= area.bottom; top += pattern.rows) for (let left = area.left; left <= area.right; left += pattern.columns) {
    for (const merge of pattern.merges) {
      const placed = { top: top + merge.top, bottom: top + merge.bottom, left: left + merge.left, right: left + merge.right };
      if (placed.bottom > area.bottom || placed.right > area.right) continue;
      if (mergeLoses(sheet, placed)) { skippedMerges++; continue; }
      patches.push(mergeArea(doc, sheetId, placed));
    }
  }
  return { patch: combinePatches('Copy formatting', patches), area, skippedMerges };
}

// ---------- number format codes ----------
const BRACKET = /^(?:black|blue|cyan|green|magenta|red|white|yellow|color\s*\d{1,2}|(?:<=|>=|<>|<|>|=)\s*-?\d+(?:\.\d+)?|h+|m+|s+|\$[^\]]*)$/i;
/** What is wrong with a number format code a person wrote, or null when the Sheet can show it (and both suites read it). */
export function formatCodeProblem(code: string): string | null {
  if (!code.trim()) return 'Type a format code, such as #,##0.00 or d mmm yyyy.';
  let quoted = false, sections = 1;
  for (let i = 0; i < code.length; i++) {
    const char = code[i];
    if (char === '\\' && !quoted) { i++; continue; }
    if (char === '"') { quoted = !quoted; continue; }
    if (quoted) continue;
    if (char === '[') {
      const end = code.indexOf(']', i);
      if (end < 0) return 'A bracket “[” is not closed with “]”.';
      const inner = code.slice(i + 1, end);
      if (!BRACKET.test(inner.trim())) return `“[${inner}]” is not a colour, a condition such as [>100], an elapsed time such as [h] or a currency such as [$€].`;
      i = end;
      continue;
    }
    if (char === ';') sections++;
  }
  if (quoted) return 'A quotation mark (") is not closed.';
  if (sections > 4) return 'A format has at most four parts split by “;”: positive numbers; negative numbers; zero; text.';
  for (const section of formatSections(code)) {
    const text = section.tokens.filter(token => token.kind === 'text').length;
    if (text > 1) return 'Each part shows the text (@) at most once.';
    if (text && section.tokens.some(token => token.kind === 'digits' || token.kind === 'general')) return 'A part cannot show both text (@) and number places (0, # or ?).';
  }
  return null;
}
