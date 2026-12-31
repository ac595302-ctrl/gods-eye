import './formula/functions';
import { functionSpec } from './formula/evaluate';
import { parseFormula, type CellAddress, type Node } from './formula/parse';
import { FUTURE_FUNCTIONS } from './formula/print';
import { parseAddress, type SheetCell, type SheetDocument, type SheetFormatRule, type SheetValidation } from './sheetDocument';

/** Formulas that ask for something outside the workbook (22 Dec 2026). This app never runs one: its engine reads nothing
 * but the workbook. Another office program would, so in a sheet that other people have written in (`others`) such a
 * formula goes into a file as text. A formula counts as inside only when this app reads the whole of it, knows each of
 * its functions, and finds each sheet and table it names here; so a function that is new to this app counts as outside.
 * What the file holds already stays as it is, because it came from the person's own file, unless another person can turn it
 * to another address by writing in a cell that it reads. */

/** Functions that fetch or start something in other programs: a name of the workbook may not stand in for one. */
const FETCHES = /^(WEBSERVICE|IMAGE|FILTERXML|RTD|DDE|CALL|REGISTER(\.ID)?|EXEC|SQL\.REQUEST|STOCKHISTORY|TRANSLATE|DETECTLANGUAGE|COPILOT|PY|QUERY|IMPORT.*|CUBE.*|GOOGLE.*)$/;
/** `asking`: names of the workbook that ask for something outside themselves, and whether each is a function (LAMBDA). A
 * formula that uses one asks too. */
type Names = { sheets: ReadonlySet<string>; tables: ReadonlySet<string>; names: ReadonlySet<string>; asking: Map<string, boolean> };
const namesOf = (doc: SheetDocument): Names => ({
  sheets: new Set(doc.sheets.map(sheet => sheet.name.toLowerCase())),
  tables: new Set(doc.sheets.flatMap(sheet => (sheet.tables ?? []).map(table => table.name.toLowerCase()))),
  names: new Set(doc.names.map(item => item.name.toUpperCase())), asking: new Map(),
});
const read = (formula: string): Node | null => { try { return parseFormula(formula); } catch { return null; } };
function under(node: Node): Node[] {
  if (node.type === 'call') return node.args;
  if (node.type === 'invoke') return [node.target, ...node.args];
  if (node.type === 'binary') return [node.left, node.right];
  if (node.type === 'unary' || node.type === 'percent') return [node.arg];
  return node.type === 'array' ? node.rows.flat() : [];
}

/** Every part of a formula, and those of them that ask for something outside. */
function parts(start: Node, known: Names): { all: Node[]; asking: Node[] } {
  const bound = new Set<string>(), all: Node[] = [start];
  for (let at = 0; at < all.length; at++) {
    const node = all[at];
    // The names that LET and LAMBDA give in this formula.
    if (node.type === 'call' && (node.name === 'LET' || node.name === 'LAMBDA')) for (const arg of node.args) if (arg.type === 'name') bound.add(arg.name.toUpperCase());
    all.push(...under(node));
  }
  const asking = all.filter(node => {
    if (node.type === 'call') {
      const name = node.name.toUpperCase();
      if (functionSpec(name) || name === 'LET' || name === 'LAMBDA') return false;
      return FETCHES.test(name) || FUTURE_FUNCTIONS.has(name) || known.asking.has(name) || !(bound.has(name) || known.names.has(name));
    }
    if (node.type === 'name') return known.asking.has(node.name.toUpperCase());
    if (node.type === 'cell' || node.type === 'area' || node.type === 'spill') return node.sheet !== null && !known.sheets.has(node.sheet.toLowerCase());
    return node.type === 'structured' && node.table !== null && !known.tables.has(node.table.toLowerCase());
  });
  return { all, asking };
}
function asksOutside(formula: string, known: Names): boolean {
  const start = read(formula);
  return !start || parts(start, known).asking.length > 0;
}
/** Whether what a formula asks for can be turned to another address from a cell. It cannot when each value handed to a
 * function that asks outside is written out, or is text that begins with a whole address ("https://example.org/…"&A1). A
 * name that is a function may hand on what it is given (`params`): the formula that uses the name is looked at too. */
function canBeTurned(formula: string, known: Names, isName: boolean): boolean {
  const start = read(formula);
  if (!start) return /[A-Z.]\s*\(/i.test(formula);
  const params = new Set(isName && start.type === 'call' && start.name === 'LAMBDA' ? start.args.slice(0, -1).flatMap(arg => (arg.type === 'name' ? [arg.name.toUpperCase()] : [])) : []);
  const writtenOut = (node: Node): boolean => {
    if (node.type === 'name') return params.has(node.name.toUpperCase());
    if (node.type === 'cell' || node.type === 'area' || node.type === 'spill' || node.type === 'structured' || node.type === 'call' || node.type === 'invoke') return false;
    return under(node).every(writtenOut);
  };
  const begins = (node: Node): boolean => (node.type === 'binary' && node.op === '&' ? begins(node.left) : node.type === 'string' && /^[a-z][a-z0-9+.-]*:\/\/[^/?#\\]+[/?#]/i.test(node.value));
  // A function that asks, given to another function (MAP(A1:A9, GETIT)), gets what that one hands it.
  return parts(start, known).asking.some(node => (node.type === 'call' ? !node.args.every(arg => writtenOut(arg) || begins(arg)) : node.type === 'name' && known.asking.get(node.name.toUpperCase()) === true));
}
/** The formula as it reads from its own cell, so that it is found again after rows were put in or it was filled down. Rows
 * put in on this sheet do not move what it reads on another one, filling down does: so there are two readings. */
function fromItsCell(formula: string, address: string): string[] {
  const node = read(formula), own = parseAddress(address);
  if (!node || !own) return [formula];
  const near = (at: CellAddress) => [at.rowAbsolute ? `$${at.row}` : at.row - own.row, at.columnAbsolute ? `$${at.column}` : at.column - own.column];
  const reading = (elsewhereToo: boolean) => JSON.stringify(node, function (this: { sheet?: string | null }, key, value) {
    return (key === 'address' || key === 'start' || key === 'end') && value && typeof value === 'object' && (elsewhereToo || !this.sheet) ? near(value as CellAddress) : value;
  });
  return [`filled ${reading(true)}`, `moved ${reading(false)}`];
}

const given = (texts: Array<string | undefined>) => texts.filter((text): text is string => text !== undefined);
const ruleTexts = (rule: SheetValidation) => given([rule.source, rule.first, rule.second]);
function formatTexts(rule: SheetFormatRule): string[] {
  if (rule.kind === 'cells') return rule.test.kind === 'value' ? given([rule.test.first, rule.test.second]) : rule.test.kind === 'formula' ? [rule.test.formula] : [];
  const points = rule.kind === 'scale' ? rule.points : rule.kind === 'bar' ? [rule.min, rule.max] : rule.steps;
  return given(points.map(point => (point.type === 'formula' ? point.value : undefined)));
}
/** The longest text a cell of the file formats holds. */
const MOST_LETTERS = 32_767;

/** The document as a file may hold it, and what to say about it (null when nothing changed). `file`: the file it is
 * written into, read only when it is needed. */
export function outsideAsText(doc: SheetDocument, file?: () => SheetDocument): { doc: SheetDocument; said: string | null } {
  if (!doc.others) return { doc, said: null };
  const known = namesOf(doc), checked = new Map<string, boolean>();
  const asks = (formula: string) => {
    let answer = checked.get(formula);
    if (answer === undefined) { answer = asksOutside(formula, known); checked.set(formula, answer); }
    return answer;
  };
  let had: { cells: Set<string>; rest: Set<string> } | null = null;
  const inFile = () => {
    if (had) return had;
    const own = file?.(), cells = new Set<string>(), rest = new Set<string>();
    for (const sheet of own?.sheets ?? []) {
      for (const [address, cell] of Object.entries(sheet.cells)) if (cell.f !== undefined) for (const reading of fromItsCell(cell.f, address)) cells.add(reading);
      for (const text of [...(sheet.validations ?? []).flatMap(ruleTexts), ...(sheet.formatRules ?? []).flatMap(formatTexts)]) rest.add(text);
    }
    for (const item of own?.names ?? []) rest.add(`${item.name.toLowerCase()}=${item.formula}`);
    had = { cells, rest };
    return had;
  };
  const places: string[] = [];
  let left = 0;
  for (let before = -1; before !== known.asking.size;) {
    before = known.asking.size;
    for (const item of doc.names) if (asks(item.formula)) known.asking.set(item.name.toUpperCase(), /^\s*(_xl\w*\.)*LAMBDA\s*\(/i.test(item.formula));
    checked.clear();
  }
  /** A name or a rule cannot be text: it stays, or it is left out. */
  const stays = (texts: string[], name?: string) => {
    const good = texts.every(text => !asks(text) || (inFile().rest.has(name ? `${name}=${text}` : text) && !canBeTurned(text, known, Boolean(name))));
    if (!good) left++;
    return good;
  };
  const names = doc.names.filter(item => stays([item.formula], item.name.toLowerCase()));
  const sheets = doc.sheets.map(sheet => {
    const texts: Array<[string, SheetCell]> = [];
    for (const [address, cell] of Object.entries(sheet.cells)) {
      if (cell.f === undefined || !asks(cell.f) || (fromItsCell(cell.f, address).some(reading => inFile().cells.has(reading)) && !canBeTurned(cell.f, known, false))) continue;
      const { f, legacy: _legacy, kept: _kept, ...rest } = cell;
      texts.push([address, { ...rest, v: f.length < MOST_LETTERS ? `=${f}` : { e: '#NAME?' } }]);
      places.push(doc.sheets.length > 1 ? `${sheet.name}!${address}` : address);
    }
    const validations = sheet.validations?.filter(rule => stays(ruleTexts(rule)));
    const formatRules = sheet.formatRules?.filter(rule => stays(formatTexts(rule)));
    if (!texts.length && validations?.length === sheet.validations?.length && formatRules?.length === sheet.formatRules?.length) return sheet;
    return { ...sheet, cells: texts.length ? { ...sheet.cells, ...Object.fromEntries(texts) } : sheet.cells, ...(validations ? { validations } : {}), ...(formatRules ? { formatRules } : {}) };
  });
  if (!places.length && !left) return { doc, said: null };
  const one = places.length === 1, shown = places.length > 5 ? `${places.slice(0, 5).join(', ')} and ${places.length - 5} more` : places.join(', ');
  const said = ['This sheet was edited together.'];
  if (places.length) said.push(`${one ? 'A formula asks' : `${places.length} formulas ask`} for something outside it (${shown}): the file holds ${one ? 'it' : 'them'} as text, so no other program runs ${one ? 'it' : 'them'}.`);
  if (left) said.push(left === 1 ? 'A name or rule that asks for something outside it is left out.' : `${left} names or rules that ask for something outside it are left out.`);
  return { doc: { ...doc, names, sheets }, said: said.join(' ') };
}
