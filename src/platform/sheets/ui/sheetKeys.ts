import type { Direction, SheetController } from '../client/sheetController';

/** The keys of a Sheet (F-407 C1c) as both office suites use them, for the grid and the formula bar. Pure, so the whole
 * map is tested without a browser. A key the map does not take is left to the browser (typing, the caret, the
 * clipboard events). */

export type KeyLike = { key: string; code?: string; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; altKey: boolean; isComposing?: boolean };
/** `defined`: the items that are the workbook's names (written as they are, with no bracket after them). */
export type Completion = { start: number; end: number; prefix: string; items: string[]; defined?: string[] };
export type KeyContext = {
  /** Rows in one screen, for Page Up and Page Down. */
  page: number;
  mac: boolean;
  completion: Completion | null;
  pick: number;
  setPick(index: number): void;
  dismissCompletion(): void;
  /** The commands the editor owns (the clipboard reads that need permission, next sheet). */
  pasteValues(): void;
  /** Paste formats only (Cmd+Option+V on a Mac, Google Sheets' key). */
  pasteFormats?(): void;
  /** The Paste special dialog (Excel's Ctrl+Alt+V; Ctrl+Cmd+V on a Mac). */
  openPasteSpecial?(): void;
  nextSheet(step: 1 | -1): void;
  /** The menu at the active cell: its actions (Shift+F10, the menu key), or the choice of what to insert or delete. */
  openMenu(kind: 'cells' | 'insert' | 'delete'): void;
  /** The filter menu of a column (Alt+Down on the filter's header cell): the sheet's filter, or the named table's. */
  openFilter?(column: number, table?: string): void;
  /** Find (Cmd/Ctrl+F), or find and replace (Ctrl+H; Cmd+Shift+H on a Mac). */
  openFind?(replace: boolean): void;
  /** The next or previous match of the last search (Cmd+G and Shift+Cmd+G on a Mac, F3 and Shift+F3 elsewhere). */
  findAgain?(backwards: boolean): boolean;
  /** Shows or hides the argument hints while a formula is written (Shift+F1, Google Sheets' key). */
  toggleFormulaHelp?(): void;
  /** Insert > Table (Cmd/Ctrl+T, Excel's key; Cmd/Ctrl+Alt+T, Google Sheets' key). */
  makeTable?(): void;
  /** The note on the active cell, to write or edit (Shift+F2, both suites' key). */
  openNote?(): void;
  /** The list of the active cell when its rule is a list (Alt+Down Arrow, both suites); false when it has none. */
  openList?(): boolean;
};

const ARROWS: Record<string, Direction> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
/** Ctrl/Cmd+Shift+1…6 (both suites): number, time, date, currency, percent, scientific. */
export const FORMAT_KEYS: Record<string, { code: string; label: string }> = {
  Digit1: { code: '#,##0.00', label: 'Number' },
  Digit2: { code: 'h:mm AM/PM', label: 'Time' },
  Digit3: { code: 'd-mmm-yy', label: 'Date' },
  Digit4: { code: '$#,##0.00', label: 'Currency' },
  Digit5: { code: '0%', label: 'Percent' },
  Digit6: { code: '0.00E+00', label: 'Scientific' },
};
/** After these a formula expects a value, so a function name may start there. */
const NAME_AFTER = new Set(['=', '(', ',', ';', '+', '-', '*', '/', '^', '&', '<', '>', ':', '{']);

/** The functions (and the workbook's names, first: they are the person's own) that start with the name being typed at
 * the caret of a formula, or null. */
export function functionCompletion(text: string, caret: number, names: readonly string[], defined: readonly string[] = []): Completion | null {
  if (!text.startsWith('=') || (!names.length && !defined.length)) return null;
  const before = text.slice(0, caret);
  // Not inside a quoted string.
  if ((before.match(/"/g)?.length ?? 0) % 2) return null;
  const match = /[A-Za-z_][A-Za-z0-9_.]*$/.exec(before);
  if (!match) return null;
  const start = caret - match[0].length;
  const prior = before.slice(0, start).replace(/\s+$/, '').at(-1) ?? '';
  if (!NAME_AFTER.has(prior)) return null;
  // A reference being typed (A1, $B$2) is not a function name.
  if (/^[A-Za-z]{1,3}\d+$/.test(match[0])) return null;
  if (text[caret] === '(' || /^[A-Za-z0-9_.]/.test(text.slice(caret))) return null;
  const prefix = match[0].toUpperCase();
  // A name typed in full is the person's own: nothing to complete (Enter writes the formula).
  if (defined.some(name => name.toUpperCase() === prefix)) return null;
  const found = names.filter(name => name.startsWith(prefix));
  const rank = (name: string) => (name === prefix ? -1 : COMMON_RANK.get(name) ?? COMMON.length);
  const own = defined.filter(name => name.toUpperCase().startsWith(prefix)).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' })).slice(0, 8);
  const items = [...own, ...found.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)).filter(name => !own.some(item => item.toUpperCase() === name))].slice(0, 8);
  const kept = own.filter(name => items.includes(name));
  return items.length ? { start, end: caret, prefix, items, ...(kept.length ? { defined: kept } : {}) } : null;
}
/** Functions most people reach for come first in the list (an exact name first of all); the rest follow A to Z. */
const COMMON = ['SUM', 'AVERAGE', 'COUNT', 'COUNTA', 'COUNTIF', 'COUNTIFS', 'IF', 'IFERROR', 'IFS', 'MAX', 'MIN', 'ROUND',
  'SUMIF', 'SUMIFS', 'AVERAGEIF', 'AVERAGEIFS', 'XLOOKUP', 'VLOOKUP', 'INDEX', 'MATCH', 'XMATCH', 'FILTER', 'SORT', 'UNIQUE',
  'TODAY', 'NOW', 'DATE', 'YEAR', 'MONTH', 'DAY', 'TEXT', 'CONCAT', 'TEXTJOIN', 'LEFT', 'RIGHT', 'MID', 'LEN', 'TRIM',
  'UPPER', 'LOWER', 'AND', 'OR', 'NOT', 'ABS', 'MEDIAN', 'STDEV', 'PRODUCT', 'ROUNDUP', 'ROUNDDOWN'] as const;
const COMMON_RANK = new Map<string, number>(COMMON.map((name, index) => [name, index]));
/** The formula with a function chosen from the list: its name and an opening bracket, the caret after it. */
export function acceptCompletion(text: string, completion: Completion, name: string): { text: string; caret: number } {
  if (completion.defined?.includes(name)) return { text: `${text.slice(0, completion.start)}${name}${text.slice(completion.end)}`, caret: completion.start + name.length };
  const opened = text[completion.end] === '(';
  const next = `${text.slice(0, completion.start)}${name}${opened ? '' : '('}${text.slice(completion.end)}`;
  return { text: next, caret: completion.start + name.length + 1 };
}

/** One key in the grid or the formula bar. True when it was handled (the caller stops the browser's default). */
export function sheetKey(controller: SheetController, event: KeyLike, context: KeyContext): boolean {
  if (event.isComposing || event.key === 'Process' || event.key === 'Dead') return false;
  const primary = context.mac ? event.metaKey : event.ctrlKey;
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  const edit = controller.edit;

  if (edit) {
    const completion = context.completion;
    if (completion && (key === 'ArrowDown' || key === 'ArrowUp') && !primary && !event.shiftKey) {
      const step = key === 'ArrowDown' ? 1 : -1;
      context.setPick((context.pick + step + completion.items.length) % completion.items.length);
      return true;
    }
    if (completion && (key === 'Tab' || (key === 'Enter' && !event.altKey && !primary)) && !event.shiftKey) {
      const accepted = acceptCompletion(edit.text, completion, completion.items[Math.min(context.pick, completion.items.length - 1)]);
      controller.setEditText(accepted.text, accepted.caret);
      return true;
    }
    if (key === 'Escape') {
      if (completion) { context.dismissCompletion(); return true; }
      controller.cancelEdit();
      return true;
    }
    if (key === 'Enter') {
      // Alt+Enter (Option+Enter, or Ctrl+Option+Enter on a Mac) starts a new line in the cell.
      if (event.altKey) {
        const text = edit.text.slice(0, edit.caret) + '\n' + edit.text.slice(edit.caret);
        controller.setEditText(text, edit.caret + 1);
        return true;
      }
      if (primary) { controller.commitEdit(null, { all: true }); return true; }
      controller.commitEdit(event.shiftKey ? 'up' : 'down');
      return true;
    }
    if (key === 'Tab') { controller.commitEdit(event.shiftKey ? 'left' : 'right'); return true; }
    // Shift+F2 keeps what is written and opens the cell's note (Excel).
    if (key === 'F2' && event.shiftKey && !primary && !event.altKey && context.openNote) { if (controller.commitEdit(null)) context.openNote(); return true; }
    if (key === 'F2') { controller.toggleEditMode(); return true; }
    if (key === 'F4') return controller.cycleReference();
    if (key === 'F1' && event.shiftKey && !primary && !event.altKey && context.toggleFormulaHelp) { context.toggleFormulaHelp(); return true; }
    // Fill keys do nothing while writing; taking them keeps Ctrl/Cmd+R from reloading the window mid-edit.
    if (primary && !event.altKey && !event.shiftKey && (key === 'd' || key === 'r')) return true;
    const direction = ARROWS[key];
    if (direction && !event.altKey) {
      if (!primary && controller.pointMove(direction, event.shiftKey)) return true;
      // Enter mode (writing started by typing): an arrow writes the cell and moves, as in both suites.
      if (edit.mode === 'enter' && edit.source === 'cell' && !primary) { controller.commitEdit(direction); return true; }
      return false;
    }
    return false;
  }

  const direction = ARROWS[key];
  // Alt+Down on a filter's header cell (the sheet's filter, or a table's buttons) opens that column's menu (both suites).
  if (key === 'ArrowDown' && event.altKey && !primary && !event.shiftKey) {
    const at = controller.selection.active, view = controller.filterAt(at.row, at.column);
    if (view && at.row === view.area.top) { context.openFilter?.(at.column, view.table); return true; }
    return context.openList?.() ?? false;
  }
  if (direction && !event.altKey) { controller.move(direction, { extend: event.shiftKey, jump: event.metaKey || event.ctrlKey }); return true; }
  if (key === 'Enter' && !primary && !event.altKey) { controller.advance(event.shiftKey ? 'up' : 'down'); return true; }
  if (key === 'Tab' && !primary && !event.altKey) { controller.advance(event.shiftKey ? 'left' : 'right'); return true; }
  if (key === 'F2' && event.shiftKey && !primary && !event.altKey && context.openNote) { context.openNote(); return true; }
  if (key === 'F2') { controller.beginEdit({ mode: 'edit' }); return true; }
  if (key === 'Backspace' || key === 'Delete') { controller.clear('contents'); return true; }
  if (key === 'Escape') { controller.clearMarquee(); controller.clearMessage(); return true; }
  const active = controller.selection.active;
  if (key === 'Home') {
    controller.select(primary ? { row: 0, column: 0 } : { row: active.row, column: 0 }, { extend: event.shiftKey });
    return true;
  }
  if (key === 'End' && primary) {
    const used = controller.extent();
    controller.select({ row: Math.max(0, used.rows - 1), column: Math.max(0, used.columns - 1) }, { extend: event.shiftKey });
    return true;
  }
  if ((key === 'PageDown' || key === 'PageUp') && event.ctrlKey) { context.nextSheet(key === 'PageDown' ? 1 : -1); return true; }
  if (key === 'ContextMenu' || (key === 'F10' && event.shiftKey && !primary && !event.altKey)) { context.openMenu('cells'); return true; }
  // Insert and delete (Google Sheets' keys): Ctrl+Alt+= and Ctrl+Alt+- (Cmd+Option on a Mac). Whole rows or columns
  // change at once; otherwise a menu asks which way the cells move. Excel's Ctrl++ and Ctrl+- zoom the window here.
  // Where Ctrl+Alt types a character (AltGr on many keyboards), the character is typed instead.
  const structureKey = primary && event.altKey && (event.code === 'Equal' || event.code === 'Minus')
    && (context.mac || event.key.length !== 1 || ['=', '+', '-', '_'].includes(event.key));
  // Paste special: the dialog is Excel's Ctrl+Alt+V (Ctrl+Cmd+V on a Mac); formats only is Google Sheets' Cmd+Option+V
  // on a Mac. Option changes the letter a Mac reports, so the key's place is read; where Ctrl+Alt types a character
  // (AltGr on many keyboards), the character is typed instead.
  if ((event.code === 'KeyV' || key === 'v' || key === 'V') && !event.shiftKey) {
    if (context.mac && event.metaKey && event.ctrlKey && !event.altKey && context.openPasteSpecial) { context.openPasteSpecial(); return true; }
    if (context.mac && event.metaKey && event.altKey && !event.ctrlKey && context.pasteFormats) { context.pasteFormats(); return true; }
    if (!context.mac && event.ctrlKey && event.altKey && !event.metaKey && (event.key.length !== 1 || event.key.toLowerCase() === 'v') && context.openPasteSpecial) { context.openPasteSpecial(); return true; }
  }
  if (structureKey) {
    const insert = event.code === 'Equal';
    if (controller.isWholeRows()) { if (insert) controller.insertLines('rows', 'before'); else controller.deleteLines('rows'); }
    else if (controller.isWholeColumns()) { if (insert) controller.insertLines('columns', 'before'); else controller.deleteLines('columns'); }
    else context.openMenu(insert ? 'insert' : 'delete');
    return true;
  }
  if (key === 'PageDown' || key === 'PageUp') {
    const step = key === 'PageDown' ? context.page : -context.page;
    const focus = event.shiftKey ? controller.selection.focus : active;
    if (event.altKey) controller.select({ row: focus.row, column: Math.max(0, focus.column + Math.sign(step) * 10) }, { extend: event.shiftKey });
    else controller.select({ row: Math.max(0, focus.row + step), column: focus.column }, { extend: event.shiftKey });
    return true;
  }
  // Ctrl+Space: whole columns; Shift+Space: whole rows (both suites).
  if (key === ' ' && event.ctrlKey && !event.shiftKey) { const range = controller.range; controller.selectColumns(range.left, range.right); return true; }
  if (key === ' ' && event.shiftKey && !event.ctrlKey && !event.metaKey) { const range = controller.range; controller.selectRows(range.top, range.bottom); return true; }
  // Find and replace: Cmd/Ctrl+F (both suites); Ctrl+H (both suites on Windows, Excel on a Mac) and Cmd+Shift+H (Google
  // Sheets on a Mac), because Cmd+H hides the app on a Mac. The next match: the system's usual keys.
  if (context.openFind && !event.altKey) {
    if (primary && !event.shiftKey && key === 'f') { context.openFind(false); return true; }
    if (key === 'h' && event.ctrlKey && !event.metaKey && !event.shiftKey) { context.openFind(true); return true; }
    if (context.mac && key === 'h' && event.metaKey && event.shiftKey && !event.ctrlKey) { context.openFind(true); return true; }
  }
  if (context.findAgain && !event.altKey && ((context.mac && event.metaKey && !event.ctrlKey && key === 'g') || (!context.mac && !primary && key === 'F3'))) {
    return context.findAgain(event.shiftKey);
  }
  // Make a table: Cmd/Ctrl+T (Excel), Cmd/Ctrl+Alt+T (Google Sheets). With Alt a Mac types another character, so the
  // key's place is read.
  if (context.makeTable && primary && !event.shiftKey && (key === 't' || event.code === 'KeyT')) { context.makeTable(); return true; }
  if (primary && !event.altKey) {
    if (key === 'z') { if (event.shiftKey) controller.redo(); else controller.undo(); return true; }
    if (key === 'y') { controller.redo(); return true; }
    if (key === 'a') { controller.selectAll(); return true; }
    if (key === 'b' && !event.shiftKey) { controller.toggleFont('bold'); return true; }
    if (key === 'i' && !event.shiftKey) { controller.toggleFont('italic'); return true; }
    if (key === 'u' && !event.shiftKey) { controller.toggleFont('underline'); return true; }
    if (key === 'x' && event.shiftKey) { controller.toggleFont('strike'); return true; }
    // A larger or smaller font: Cmd/Ctrl+Shift+. and , (both suites; Shift makes them > and < on many keyboards).
    if (event.shiftKey && (event.code === 'Period' || key === '>')) { controller.stepFontSize(1); return true; }
    if (event.shiftKey && (event.code === 'Comma' || key === '<')) { controller.stepFontSize(-1); return true; }
    if (key === 'v' && event.shiftKey) { context.pasteValues(); return true; }
    // Make or remove a filter (Excel's Ctrl+Shift+L; Cmd+Shift+L on a Mac).
    if (key === 'l' && event.shiftKey) { controller.toggleFilter(); return true; }
    // Fill down and fill right (both suites).
    if (key === 'd' && !event.shiftKey) { controller.fill('down'); return true; }
    if (key === 'r' && !event.shiftKey) { controller.fill('right'); return true; }
  }
  // AutoSum: Alt+= (Excel), Alt+Shift+= (Sheets), Cmd+Shift+T (Excel on a Mac).
  if ((event.altKey && !primary && event.code === 'Equal') || (context.mac && event.metaKey && event.shiftKey && key === 't')) { controller.autoSum(); return true; }
  // Ctrl+5 strikes through on Windows (Excel).
  if (!context.mac && event.ctrlKey && !event.shiftKey && event.code === 'Digit5') { controller.toggleFont('strike'); return true; }
  if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.code && FORMAT_KEYS[event.code]) {
    const format = FORMAT_KEYS[event.code];
    controller.setNumberFormat(format.code, format.label);
    return true;
  }
  return false;
}
