import { nameTokens, parseFormula, type Node } from './formula/parse';
import { functionSpec } from './formula/evaluate';
import { addressLiteral, sheetLiteral } from './formula/print';
import { MAX_COLUMNS, MAX_ROWS } from './formula/values';
import type { DefinedName, SheetData, SheetDocument } from './sheetDocument';
import type { Area } from './sheetGeometry';
import type { CellChange, SheetPatch } from './sheetOps';
import { allTables } from './sheetTables';

/** Named ranges in the Sheet (F-407 C1d-3c), as both suites make them: a name stands for cells (or a value or a
 * formula) and formulas use the name: =SUM(Sales) rather than =SUM(Sheet1!$B$2:$B$40). A name is for the whole workbook
 * or for one sheet (Excel's scope; a sheet's own name wins on that sheet). Typing a new name in the name box names the
 * selected cells (Excel); Data > Named ranges lists, adds, changes and deletes them (Excel's Name Manager, Google
 * Sheets' Named ranges). Renaming rewrites every formula that uses the name; deleting leaves those formulas showing
 * #NAME? until the name is added again, as in both suites. Rules come from the suites' published help. */

export const NAME_RULE = 'A name starts with a letter, an underscore or a backslash, then has only letters, digits, periods and underscores (no spaces), up to 255 characters. It cannot look like a cell (A1, R1C1), be C or R, or be TRUE or FALSE.';
export const NAME_MOST_CHARACTERS = 255;

/** The names people see and manage: not hidden, and not the file formats' own (print areas, filter areas). */
export const shownNames = (doc: SheetDocument): DefinedName[] => doc.names.filter(item => !item.hidden && !/^_xlnm\./i.test(item.name));
const same = (a: string | undefined, b: string | undefined) => (a ?? '').toLowerCase() === (b ?? '').toLowerCase();
/** The same defined name: its text and its scope. */
export const sameName = (a: Pick<DefinedName, 'name' | 'sheet'>, b: Pick<DefinedName, 'name' | 'sheet'>) => same(a.name, b.name) && same(a.sheet, b.sheet);

/** Why a text cannot be a new name for this scope (a sheet's name, or none for the workbook), or null. `except` is the
 * name being changed. */
export function nameProblem(doc: SheetDocument, text: string, scope?: string, except?: Pick<DefinedName, 'name' | 'sheet'>): string | null {
  const name = text.trim();
  if (!name) return 'Type a name.';
  if (!/^[A-Za-z_\\][A-Za-z0-9_.\\]*$/.test(name) || name.length > NAME_MOST_CHARACTERS || /^[cr]$/i.test(name) || /^(TRUE|FALSE)$/i.test(name)
    || /^\$?[A-Za-z]{1,3}\$?\d+$/.test(name) || /^R\d*C\d*$/i.test(name)) return NAME_RULE;
  if (allTables(doc).some(({ table }) => same(table.name, name))) return `There is a table called “${name}”. A name and a table cannot have the same name.`;
  const clash = doc.names.find(item => same(item.name, name) && same(item.sheet, scope) && !(except && sameName(item, except)));
  if (clash) return scope ? `The sheet “${scope}” already has a name “${clash.name}”.` : `The workbook already has a name “${clash.name}”.`;
  return null;
}

/** The name a formula on a sheet reads for a text: the sheet's own name first, then the workbook's. */
export function findName(doc: SheetDocument, text: string, sheetName: string): DefinedName | undefined {
  const name = text.trim();
  return doc.names.find(item => same(item.name, name) && same(item.sheet, sheetName)) ?? doc.names.find(item => same(item.name, name) && !item.sheet);
}

// ---------- what a name stands for ----------
export type NameTarget = { sheet: SheetData; area: Area };
const targetCache = new WeakMap<DefinedName, NameTarget>();
/** The cells a name stands for, when it is one cell or one area on a sheet of the workbook; otherwise null (a value,
 * a formula, several areas, or a sheet that is gone). */
export function nameTarget(doc: SheetDocument, item: DefinedName): NameTarget | null {
  const cached = targetCache.get(item);
  if (cached && doc.sheets.includes(cached.sheet)) return cached;
  let target: NameTarget | null = null;
  let node: Node | null = null;
  try { node = parseFormula(item.formula.replace(/^=/, '')); } catch { node = null; }
  if (node && (node.type === 'cell' || node.type === 'area')) {
    const sheetName = node.sheet ?? item.sheet;
    const sheet = sheetName ? doc.sheets.find(entry => same(entry.name, sheetName)) : undefined;
    if (sheet) {
      const area = node.type === 'cell' ? { top: node.address.row, left: node.address.column, bottom: node.address.row, right: node.address.column }
        : { top: Math.min(node.start.row, node.end.row), left: Math.min(node.start.column, node.end.column), bottom: Math.max(node.start.row, node.end.row), right: Math.max(node.start.column, node.end.column) };
      target = { sheet, area };
    }
  }
  if (target) targetCache.set(item, target);
  return target;
}
/** The shown name that stands for exactly these cells of a sheet (the sheet's own name first), for the name box. */
export function nameFor(doc: SheetDocument, sheetName: string, area: Area): DefinedName | undefined {
  let found: DefinedName | undefined;
  for (const item of shownNames(doc)) {
    if (item.sheet && !same(item.sheet, sheetName)) continue;
    const target = nameTarget(doc, item);
    if (!target || !same(target.sheet.name, sheetName)) continue;
    const { area: at } = target;
    if (at.top !== area.top || at.left !== area.left || at.bottom !== area.bottom || at.right !== area.right) continue;
    if (item.sheet) return item;
    found ??= item;
  }
  return found;
}
/** Cells as a name's formula writes them: the sheet and fixed ($) references, Sheet1!$A$1:$B$5 (whole columns
 * Sheet1!$A:$A, whole rows Sheet1!$2:$4). */
export function areaFormula(sheetName: string, area: Area): string {
  const sheet = `${sheetLiteral(sheetName)}!`;
  const corner = (row: number, column: number) => addressLiteral({ row, column, rowAbsolute: true, columnAbsolute: true });
  if (area.top === 0 && area.bottom === MAX_ROWS - 1 && !(area.left === 0 && area.right === MAX_COLUMNS - 1)) {
    const column = (at: number) => corner(0, at).replace(/\$?\d+$/, '');
    return `${sheet}${column(area.left)}:${column(area.right)}`;
  }
  if (area.left === 0 && area.right === MAX_COLUMNS - 1 && !(area.top === 0 && area.bottom === MAX_ROWS - 1)) return `${sheet}$${area.top + 1}:$${area.bottom + 1}`;
  const first = corner(area.top, area.left);
  return area.top === area.bottom && area.left === area.right ? `${sheet}${first}` : `${sheet}${first}:${corner(area.bottom, area.right)}`;
}

function walk(node: Node, visit: (node: Node) => void) {
  visit(node);
  switch (node.type) {
    case 'call': node.args.forEach(arg => walk(arg, visit)); break;
    case 'invoke': walk(node.target, visit); node.args.forEach(arg => walk(arg, visit)); break;
    case 'unary': case 'percent': walk(node.arg, visit); break;
    case 'binary': walk(node.left, visit); walk(node.right, visit); break;
    case 'array': node.rows.forEach(row => row.forEach(item => walk(item, visit))); break;
    default: break;
  }
}
/** What a name stands for as its formula, from what a person typed: one cell or area is written with its sheet and
 * fixed references (the sheet in view when none is given, as Google Sheets does); any other formula must name the
 * sheet of each cell, so the name means the same cells wherever it is used. Throws the problem. */
export function refersToFormula(doc: SheetDocument, typed: string, sheetName: string, name?: string): string {
  const text = typed.trim().replace(/^=/, '').trim();
  if (!text) throw new Error('Type what the name stands for: cells such as Sheet1!$A$1:$A$10, a number or a formula.');
  let node: Node;
  try { node = parseFormula(text); } catch (problem) { throw new Error(`“${text}” is not a formula this Sheet reads: ${(problem as Error).message}`); }
  const sheetOf = (written: string | null) => {
    const sheet = doc.sheets.find(entry => same(entry.name, written ?? sheetName));
    if (!sheet) throw new Error(`There is no sheet called “${written ?? sheetName}”.`);
    return sheet;
  };
  if (node.type === 'cell' || node.type === 'area') {
    const sheet = sheetOf(node.sheet);
    const area = node.type === 'cell' ? { top: node.address.row, left: node.address.column, bottom: node.address.row, right: node.address.column }
      : { top: Math.min(node.start.row, node.end.row), left: Math.min(node.start.column, node.end.column), bottom: Math.max(node.start.row, node.end.row), right: Math.max(node.start.column, node.end.column) };
    return areaFormula(sheet.name, area);
  }
  walk(node, part => {
    if (part.type !== 'cell' && part.type !== 'area' && part.type !== 'spill') return;
    if (part.sheet === null) throw new Error('Write the sheet with each cell, for example Sheet1!$A$1, so the name stands for the same cells wherever it is used.');
    sheetOf(part.sheet);
  });
  if (name && nameTokens(text).some(token => same(token.name, name))) throw new Error(`A name cannot stand for itself: take “${name}” out of what it stands for.`);
  return text;
}

// ---------- formulas that use a name ----------
/** LET and LAMBDA names a formula gives itself: inside them a word is the formula's own, not a defined name. */
function boundNames(text: string): Set<string> {
  const bound = new Set<string>();
  let node: Node;
  try { node = parseFormula(text); } catch { return bound; }
  walk(node, part => {
    if (part.type !== 'call' || (part.name !== 'LET' && part.name !== 'LAMBDA')) return;
    part.args.slice(0, -1).forEach((arg, index) => { if (arg.type === 'name' && (part.name === 'LAMBDA' || index % 2 === 0)) bound.add(arg.name.toLowerCase()); });
  });
  return bound;
}
type Use = { start: number; end: number; name: string };
/** The words of a formula that read defined names (a name called like a function only when no function has that name). */
function usesIn(text: string): Use[] {
  let tokens: ReturnType<typeof nameTokens>;
  try { tokens = nameTokens(text); } catch { return []; }
  const uses = tokens.filter(token => !token.called || !functionSpec(token.name));
  if (!uses.length) return uses;
  const bound = tokens.some(token => token.called && /^(LET|LAMBDA)$/i.test(token.name)) ? boundNames(text) : null;
  return bound?.size ? uses.filter(token => !bound.has(token.name.toLowerCase())) : uses;
}
/** Every formula of the workbook with the sheet it is read from: cells, and names (a sheet's own name is read from
 * that sheet; a workbook name from none). */
function* formulas(doc: SheetDocument): Generator<{ text: string; sheet: string | null; cell?: { sheet: SheetData; address: string }; name?: DefinedName }> {
  for (const sheet of doc.sheets) for (const [address, cell] of Object.entries(sheet.cells)) if (cell.f !== undefined) yield { text: cell.f, sheet: sheet.name, cell: { sheet, address } };
  for (const item of doc.names) yield { text: item.formula.replace(/^=/, ''), sheet: item.sheet ?? null, name: item };
}
/** The name a word in a formula read from a sheet (or from no sheet) stands for. */
const readsName = (doc: SheetDocument, word: string, sheet: string | null) => (sheet ? findName(doc, word, sheet) : doc.names.find(item => same(item.name, word) && !item.sheet));

/** How many formulas use each name (cells and other names), in one pass over the workbook. */
export function nameUseCounts(doc: SheetDocument): Map<DefinedName, number> {
  const counts = new Map<DefinedName, number>();
  if (!doc.names.length) return counts;
  const lower = new Set(doc.names.map(item => item.name.toLowerCase()));
  for (const formula of formulas(doc)) {
    const seen = new Set<DefinedName>();
    for (const use of usesIn(formula.text)) {
      if (!lower.has(use.name.toLowerCase())) continue;
      const item = readsName(doc, use.name, formula.sheet);
      if (item && item !== formula.name) seen.add(item);
    }
    for (const item of seen) counts.set(item, (counts.get(item) ?? 0) + 1);
  }
  return counts;
}

// ---------- changes ----------
const namesPatch = (label: string, doc: SheetDocument, names: DefinedName[], cells: CellChange[] = []): SheetPatch =>
  ({ label, cells, doc: { before: { names: doc.names }, after: { names } }, reload: true });

export type NameInput = { name: string; refersTo: string; sheet?: string };
/** Adds a name (throws the problem). `sheetName` is the sheet in view, for cells typed without a sheet. */
export function addName(doc: SheetDocument, input: NameInput, sheetName: string): { patch: SheetPatch; item: DefinedName } {
  const name = input.name.trim();
  const problem = nameProblem(doc, name, input.sheet);
  if (problem) throw new Error(problem);
  if (input.sheet && !doc.sheets.some(sheet => sheet.name === input.sheet)) throw new Error(`There is no sheet called “${input.sheet}”.`);
  const item: DefinedName = { name, formula: refersToFormula(doc, input.refersTo, sheetName, name), ...(input.sheet ? { sheet: input.sheet } : {}) };
  return { patch: namesPatch('Add name', doc, [...doc.names, item]), item };
}

export type NameChange = { patch: SheetPatch | null; item: DefinedName; renamed: number; kept: number };
/** Changes a name's text or what it stands for (its scope stays, as in Excel). A new text is written into every
 * formula that uses the name; a formula that gives itself the new text as a LET or LAMBDA name is left as it is and
 * counted in `kept`. Throws the problem. */
export function changeName(doc: SheetDocument, old: DefinedName, next: { name: string; refersTo: string }, sheetName: string): NameChange {
  const at = doc.names.findIndex(item => sameName(item, old));
  if (at < 0) throw new Error(`The name “${old.name}” is no longer in this workbook.`);
  const current = doc.names[at];
  const name = next.name.trim();
  const problem = nameProblem(doc, name, current.sheet, current);
  if (problem) throw new Error(problem);
  const formula = refersToFormula(doc, next.refersTo, current.sheet ?? sheetName, name);
  const item: DefinedName = { ...current, name, formula };
  if (item.name === current.name && item.formula === current.formula) return { patch: null, item: current, renamed: 0, kept: 0 };
  const cells: CellChange[] = [];
  const names = doc.names.slice();
  names[at] = item;
  let renamed = 0, kept = 0;
  if (name !== current.name) {
    for (const formula of formulas(doc)) {
      const uses = usesIn(formula.text).filter(use => same(use.name, current.name) && readsName(doc, use.name, formula.sheet) === current);
      if (formula.name === current || !uses.length) continue;
      // The formula gives itself the new text as a LET or LAMBDA name: the name would not reach it, so it stays.
      if (boundNames(formula.text).has(name.toLowerCase())) { kept++; continue; }
      let text = formula.text;
      for (const use of [...uses].reverse()) text = text.slice(0, use.start) + name + text.slice(use.end);
      renamed++;
      if (formula.cell) {
        const before = formula.cell.sheet.cells[formula.cell.address];
        cells.push({ sheet: formula.cell.sheet.id, address: formula.cell.address, before, after: { ...before, f: text } });
      } else if (formula.name) {
        const index = doc.names.indexOf(formula.name);
        if (index >= 0) names[index] = { ...formula.name, formula: text };
      }
    }
  }
  const label = name !== current.name ? 'Rename name' : 'Change name';
  return { patch: namesPatch(label, doc, names, cells), item, renamed, kept };
}

/** Deletes names. Formulas that use them stay as they are and show #NAME? until a name with that text is added again
 * (both suites). */
export function deleteNames(doc: SheetDocument, items: ReadonlyArray<DefinedName>): SheetPatch | null {
  const names = doc.names.filter(item => !items.some(gone => sameName(item, gone)));
  return names.length === doc.names.length ? null : namesPatch(items.length === 1 ? 'Delete name' : 'Delete names', doc, names);
}
