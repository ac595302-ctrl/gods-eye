import { parseFormula, type CellAddress, type Node } from '../formula/parse';
import { FUTURE_FUNCTIONS, numberLiteral, printFormula, sheetLiteral } from '../formula/print';
import { columnName, ERROR_CODES } from '../formula/values';

/** OpenFormula (OASIS ODF 1.2/1.3 Part 2/4), the formula language of OpenDocument spreadsheets, translated to and from
 * our A1 formulas (F-407 C1b). OpenFormula writes references in brackets ([.A1], [Sheet2.A1:.B3]), separates
 * arguments with ";", array rows with "|", uses "!" for intersection and "~" for union, writes TRUE() and FALSE() as
 * functions, and marks functions from other suites with a namespace (COM.MICROSOFT.XLOOKUP). Written from the
 * published standard. */

/** Functions the 2007 spreadsheet format lacks that OpenFormula itself defines (written without a namespace). */
const OPENFORMULA_NATIVE = new Set([
  'ACOT', 'ACOTH', 'ARABIC', 'BASE', 'BITAND', 'BITLSHIFT', 'BITOR', 'BITRSHIFT', 'BITXOR', 'COMBINA', 'COT', 'COTH', 'CSC',
  'CSCH', 'DAYS', 'DECIMAL', 'GAMMA', 'GAUSS', 'IFNA', 'ISFORMULA', 'ISOWEEKNUM', 'MUNIT', 'NUMBERVALUE', 'PDURATION',
  'PERMUTATIONA', 'PHI', 'RRI', 'SEC', 'SECH', 'SHEET', 'SHEETS', 'UNICHAR', 'UNICODE', 'XOR', 'IMCOT', 'IMCSC', 'IMCSCH',
  'IMSEC', 'IMSECH', 'IMSINH', 'IMTAN', 'IMCOSH', 'FORMULATEXT',
]);
/** Same function, other name: ours → OpenFormula. */
const RENAMED: Record<string, string> = { FORMULATEXT: 'FORMULA' };
const RENAMED_BACK: Record<string, string> = Object.fromEntries(Object.entries(RENAMED).map(([ours, theirs]) => [theirs, ours]));

// ---------- reading ----------
/** A cell range address as OpenFormula and table:cell-range-address write it ("$Sheet1.$A$1:.B3", ".A1",
 * "'My Sheet'.A:.A"): the sheet (null when not given) and one or two corners. Null when it is not one, or when its
 * corners name two sheets (a 3-D reference, not supported yet). */
export function parseRangeAddress(inner: string): { sheet: string | null; start: string; end?: string } | null {
  const parts: string[] = [];
  let current = '', quoted = false;
  for (const char of inner.trim()) {
    if (char === "'") quoted = !quoted;
    if (char === ':' && !quoted) { parts.push(current); current = ''; continue; }
    current += char;
  }
  parts.push(current);
  if (parts.length > 2) return null;
  const pieces: Array<{ sheet: string | null; address: string }> = [];
  for (const part of parts) {
    const match = /^\$?('(?:[^']|'')*'|[^']*?)?\.(\$?[A-Za-z]{1,3}\$?\d+|\$?[A-Za-z]{1,3}|\$?\d+)$/.exec(part);
    if (!match) return null;
    const raw = match[1];
    pieces.push({ sheet: raw ? (raw.startsWith("'") ? raw.slice(1, -1).replace(/''/g, "'") : raw) : null, address: match[2].toUpperCase() });
  }
  const [first, second] = pieces;
  if (second?.sheet && second.sheet.toLowerCase() !== (first.sheet ?? '').toLowerCase()) return null;
  return { sheet: first.sheet, start: first.address, ...(second ? { end: second.address } : {}) };
}

/** One bracketed OpenFormula reference ("$Sheet1.$A$1:.B3") as our reference text ("Sheet1!$A$1:B3"); null when it
 * is not one we read (a 3-D reference or another file). */
export function translateReference(inner: string): string | null {
  if (/#REF!/i.test(inner)) return '#REF!';
  const range = parseRangeAddress(inner);
  if (!range) return null;
  return `${range.sheet !== null ? `${sheetLiteral(range.sheet)}!` : ''}${range.start}${range.end ? `:${range.end}` : ''}`;
}

/** An OpenFormula ("of:=SUM([.A1:.A3])") as our display formula ("SUM(A1:A3)"), or null when it uses something not
 * translated yet (a 3-D reference). Formulas written in the other suite's own syntax ("msoxl:=") are returned as they are. */
export function fromOpenFormula(source: string): string | null {
  const prefixed = /^\s*([a-z]+):=/i.exec(source);
  if (prefixed && prefixed[1].toLowerCase() === 'msoxl') return source.slice(prefixed[0].length);
  const text = prefixed ? source.slice(prefixed[0].length) : source.replace(/^\s*=/, '');
  type Frame = { call: boolean; argStart: number; union: boolean };
  const frames: Frame[] = [];
  const top: Frame = { call: false, argStart: 0, union: false };
  let out = '';
  let arrayDepth = 0;
  const frame = () => frames[frames.length - 1] ?? top;
  const closeArgument = () => {
    const current = frame();
    if (current.union && current.call) out = `${out.slice(0, current.argStart)}(${out.slice(current.argStart)})`;
    current.union = false;
  };
  for (let at = 0; at < text.length;) {
    const char = text[at];
    if (char === '"') {
      let end = at + 1;
      while (end < text.length) { if (text[end] === '"') { if (text[end + 1] === '"') { end += 2; continue; } break; } end++; }
      out += text.slice(at, end + 1); at = end + 1; continue;
    }
    if (char === '[') {
      let end = at + 1, quoted = false;
      while (end < text.length && (text[end] !== ']' || quoted)) { if (text[end] === "'") quoted = !quoted; end++; }
      const reference = translateReference(text.slice(at + 1, end));
      if (reference === null) return null;
      out += reference; at = end + 1; continue;
    }
    // White space between the parts of an OpenFormula has no meaning (intersection is "!"): it is left out.
    if (char === '#') {
      // An error value is one word: its "!" is not an intersection.
      const error = ERROR_CODES.find(code => text.slice(at, at + code.length).toUpperCase() === code);
      if (error) { out += error; at += error.length; continue; }
    }
    if (char === ' ' || char === '\t' || char === '\n' || char === '\r') { at++; continue; }
    if (char === '{') { arrayDepth++; out += '{'; at++; continue; }
    if (char === '}') { arrayDepth = Math.max(0, arrayDepth - 1); out += '}'; at++; continue; }
    if (arrayDepth) { out += char === ';' ? ',' : char === '|' ? ';' : char; at++; continue; }
    if (char === ';') { closeArgument(); out += ','; frame().argStart = out.length; at++; continue; }
    if (char === '~') { frame().union = true; out += ','; at++; continue; }
    if (char === '!') { out += ' '; at++; continue; }
    if (char === '(') { frames.push({ call: /[A-Za-z0-9_.]$/.test(out), argStart: out.length + 1, union: false }); out += '('; at++; continue; }
    if (char === ')') { closeArgument(); frames.pop(); out += ')'; at++; continue; }
    const word = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(text.slice(at));
    if (word) {
      const after = at + word[0].length;
      let name = word[0];
      if (text[after] === '(') {
        const upper = name.toUpperCase();
        if (/^(TRUE|FALSE)$/.test(upper) && text[after + 1] === ')') { out += upper; at = after + 2; continue; }
        // OpenFormula's own CEILING and FLOOR take a mode: they are read below as the matching functions here.
        name = upper === 'CEILING' || upper === 'FLOOR' ? `ODF.${upper}` : upper.replace(/^COM\.MICROSOFT\.|^LEGACY\.|^_XLFN\./, '');
        name = RENAMED_BACK[name] ?? name;
      }
      out += name; at = after; continue;
    }
    out += char; at++;
  }
  if (top.union) out = `(${out})`;
  if (!/ODF\.(CEILING|FLOOR)\(/.test(out)) return out;
  try { return printFormula(roundingModes(parseFormula(out)), { mode: 'display' }); } catch { return null; }
}

/** OpenFormula CEILING(N; S; Mode) and FLOOR(N; S; Mode) as the functions here. Without a mode (or with 0) they round
 * toward plus or minus infinity whatever the sign of S: CEILING.MATH and FLOOR.MATH. With a mode other than 0, a
 * negative N with a negative S rounds away from zero (CEILING) or toward zero (FLOOR): CEILING and FLOOR of the other
 * suite. A mode that is not a constant is not read yet. */
function roundingModes(node: Node): Node {
  const visit = (item: Node): Node => {
    switch (item.type) {
      case 'call': {
        const args = item.args.map(visit);
        const marker = /^ODF\.(CEILING|FLOOR)$/.exec(item.name);
        if (!marker) return { ...item, args };
        const [number, significance, mode] = args;
        const math = `${marker[1]}.MATH`;
        const hasSignificance = significance !== undefined && significance.type !== 'missing';
        const constantMode = mode === undefined || mode.type === 'missing' ? 0 : mode.type === 'number' ? mode.value : mode.type === 'boolean' ? Number(mode.value) : null;
        if (constantMode === null) throw new Error('A rounding mode that is not a constant is not read yet.');
        if (constantMode === 0) return { type: 'call', name: math, args: hasSignificance ? [number, significance] : [number] };
        return hasSignificance ? { type: 'call', name: marker[1], args: [number, significance] } : { type: 'call', name: math, args: [number, { type: 'number', value: 1 }, { type: 'number', value: 1 }] };
      }
      case 'invoke': return { ...item, target: visit(item.target), args: item.args.map(visit) };
      case 'unary': case 'percent': return { ...item, arg: visit(item.arg) };
      case 'binary': return { ...item, left: visit(item.left), right: visit(item.right) };
      case 'array': return { ...item, rows: item.rows.map(row => row.map(visit)) };
      default: return item;
    }
  };
  return visit(node);
}

// ---------- writing ----------
const PRECEDENCE: Record<string, number> = { ':': 10, ' ': 9, ',': 8, '^': 5, '*': 4, '/': 4, '+': 3, '-': 3, '&': 2, '=': 1, '<>': 1, '<': 1, '>': 1, '<=': 1, '>=': 1 };
const UNARY = 7, PERCENT = 6, ATOM = 11;
const precedenceOf = (node: Node) => (node.type === 'binary' ? PRECEDENCE[node.op] : node.type === 'unary' ? UNARY : node.type === 'percent' ? PERCENT : ATOM);
const odfSheet = (name: string) => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? name : `'${name.replace(/'/g, "''")}'`);
const odfAddress = (address: CellAddress) => `${address.columnAbsolute ? '$' : ''}${columnName(address.column)}${address.rowAbsolute ? '$' : ''}${address.row + 1}`;

class NotWritable extends Error {}

/** Our formula (display form, without "=") as OpenFormula with its "of:=" prefix; null when it uses something
 * OpenFormula cannot say (a spill reference A1#, a function value called at once). */
export function toOpenFormula(text: string): string | null {
  let node: Node;
  try { node = parseFormula(text); } catch { return null; }
  try { return `of:=${printOpen(node)}`; } catch (problem) { if (problem instanceof NotWritable) return null; throw problem; }
}

function printOpen(node: Node): string {
  const wrap = (item: Node, needed: boolean) => (needed ? `(${printOpen(item)})` : printOpen(item));
  switch (node.type) {
    case 'number': return numberLiteral(node.value);
    case 'string': return `"${node.value.replace(/"/g, '""')}"`;
    case 'boolean': return node.value ? 'TRUE()' : 'FALSE()';
    case 'error': return node.code === '#N/A' ? 'NA()' : node.code;
    case 'missing': return '';
    case 'cell': return `[${node.sheet !== null ? odfSheet(node.sheet) : ''}.${odfAddress(node.address)}]`;
    case 'area': {
      const sheet = node.sheet !== null ? odfSheet(node.sheet) : '';
      if (node.wholeColumns) return `[${sheet}.${node.start.columnAbsolute ? '$' : ''}${columnName(node.start.column)}:.${node.end.columnAbsolute ? '$' : ''}${columnName(node.end.column)}]`;
      if (node.wholeRows) return `[${sheet}.${node.start.rowAbsolute ? '$' : ''}${node.start.row + 1}:.${node.end.rowAbsolute ? '$' : ''}${node.end.row + 1}]`;
      return `[${sheet}.${odfAddress(node.start)}:.${odfAddress(node.end)}]`;
    }
    case 'spill': case 'invoke': throw new NotWritable();
    case 'name': return node.name;
    case 'array': return `{${node.rows.map(row => row.map(printOpen).join(';')).join('|')}}`;
    case 'unary': return `${node.op}${wrap(node.arg, precedenceOf(node.arg) < UNARY)}`;
    case 'percent': return `${wrap(node.arg, precedenceOf(node.arg) < PERCENT)}%`;
    case 'binary': {
      const own = PRECEDENCE[node.op];
      const op = node.op === ' ' ? '!' : node.op === ',' ? '~' : node.op;
      const left = wrap(node.left, precedenceOf(node.left) < own);
      const right = wrap(node.right, precedenceOf(node.right) <= own && node.op !== ':' && node.op !== ' ' && node.op !== ',');
      return `${left}${op}${right}`;
    }
    case 'call': {
      // @x (one value from x) is how OpenFormula reads x where one value is wanted.
      if (node.name === 'SINGLE' && node.args.length === 1) return printOpen(node.args[0]);
      if (node.name === 'ANCHORARRAY') throw new NotWritable();
      // CEILING and FLOOR here round as OpenFormula's do with a mode other than 0.
      if ((node.name === 'CEILING' || node.name === 'FLOOR') && node.args.length === 2) return `${node.name}(${node.args.map(printOpen).join(';')};1)`;
      const renamed = RENAMED[node.name] ?? node.name;
      const name = FUTURE_FUNCTIONS.has(node.name) && !OPENFORMULA_NATIVE.has(node.name) ? `COM.MICROSOFT.${renamed}` : node.written && !/^[A-Z0-9_.]+$/.test(node.written) && !FUTURE_FUNCTIONS.has(node.name) ? node.written : renamed;
      return `${name}(${node.args.map(printOpen).join(';')})`;
    }
  }
}
