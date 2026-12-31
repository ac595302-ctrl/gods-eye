import { columnIndex, ERROR_CODES, MAX_COLUMNS, MAX_ROWS, type ErrorCode } from './values';

/** The formula language (F-407 C1): a tokenizer and a precedence parser for the A1 notation both office suites write
 * (ECMA-376 Part 1, 18.17; OpenFormula). The syntax tree keeps relative and absolute references apart, so a formula can be
 * moved or filled and written back as text.
 *
 * Operators, strongest first: the reference operators (range ":", intersection " ", union ","), negation "-", percent
 * "%", power "^", "*" and "/", "+" and "-", "&", comparisons. Negation binds more strongly than power, as both suites
 * define it: =-2^2 is 4. */

export type CellAddress = { row: number; column: number; rowAbsolute: boolean; columnAbsolute: boolean };
export type Node =
  | { type: 'number'; value: number }
  | { type: 'string'; value: string }
  | { type: 'boolean'; value: boolean }
  | { type: 'error'; code: ErrorCode }
  | { type: 'cell'; sheet: string | null; address: CellAddress }
  /** A rectangle: two corners, or whole columns (rows null) or whole rows (columns null). */
  | { type: 'area'; sheet: string | null; start: CellAddress; end: CellAddress; wholeColumns?: boolean; wholeRows?: boolean }
  | { type: 'name'; name: string }
  | { type: 'call'; name: string; args: Node[]; /** The name as written, when not in capitals. */ written?: string }
  /** A function value called where it is written: LAMBDA(x, x*2)(3). */
  | { type: 'invoke'; target: Node; args: Node[] }
  /** The spill of a dynamic array formula: A1#. */
  | { type: 'spill'; sheet: string | null; address: CellAddress }
  | { type: 'unary'; op: '-' | '+'; arg: Node }
  | { type: 'percent'; arg: Node }
  | { type: 'binary'; op: BinaryOp; left: Node; right: Node }
  | { type: 'array'; rows: Node[][] }
  /** An argument left out: IF(A1,,2). */
  | { type: 'missing' }
  | StructuredNode;
/** The parts of a table a structured reference names (ECMA-376 Part 1, 18.17): all of it, its data rows, its header
 * row, its totals row, or the row of the formula ("@", "#This Row"). */
export type StructuredItem = 'all' | 'data' | 'headers' | 'totals' | 'thisRow';
/** A structured reference: Orders[Amount], Orders[[#Headers],[Region]:[Amount]], [@Amount] (the table holding the
 * formula when no table is named). No items and no column is the table's data rows. Column names are kept as their
 * headers read, without the escape marks. */
export type StructuredNode = { type: 'structured'; table: string | null; items: StructuredItem[]; first: string | null; last: string | null };
export type BinaryOp = '+' | '-' | '*' | '/' | '^' | '&' | '=' | '<>' | '<' | '>' | '<=' | '>=' | ':' | ' ' | ',';

export class FormulaSyntaxError extends Error {
  constructor(message: string, readonly at: number) { super(message); }
}

type Token =
  | { kind: 'number'; value: number; at: number }
  | { kind: 'string'; value: string; at: number }
  | { kind: 'error'; code: ErrorCode; at: number }
  /** `refAt` is where the reference itself starts, after any sheet name and "!". */
  | { kind: 'ref'; text: string; sheet: string | null; at: number; refAt: number; spill?: boolean }
  | { kind: 'structured'; node: StructuredNode; at: number; end: number }
  | { kind: 'word'; text: string; at: number }
  | { kind: 'function'; name: string; text: string; at: number }
  | { kind: 'op'; op: string; at: number }
  | { kind: 'space'; at: number }
  | { kind: 'end'; at: number };

const CELL = /^\$?[A-Za-z]{1,3}\$?\d{1,7}/;
const COLUMNS = /^\$?[A-Za-z]{1,3}:\$?[A-Za-z]{1,3}(?![A-Za-z0-9_.(])/;
const ROWS = /^\$?\d{1,7}:\$?\d{1,7}(?![A-Za-z0-9_.(])/;
const WORD = /^[A-Za-z_\\][A-Za-z0-9_.\\]*/;
const NUMBER = /^(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?/;

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  let at = 0;
  const push = (token: Token) => { tokens.push(token); };
  while (at < text.length) {
    const rest = text.slice(at);
    const char = text[at];
    if (/\s/.test(char)) {
      let end = at;
      while (end < text.length && /\s/.test(text[end])) end++;
      push({ kind: 'space', at }); at = end; continue;
    }
    if (char === '"') {
      let value = '', end = at + 1;
      for (;;) {
        if (end >= text.length) throw new FormulaSyntaxError('A text in quotes is not closed.', at);
        if (text[end] === '"') { if (text[end + 1] === '"') { value += '"'; end += 2; continue; } break; }
        value += text[end++];
      }
      push({ kind: 'string', value, at }); at = end + 1; continue;
    }
    if (char === '#') {
      const code = ERROR_CODES.find(item => rest.toUpperCase().startsWith(item));
      if (!code) throw new FormulaSyntaxError(`“${rest.slice(0, 8)}” is not an error value.`, at);
      push({ kind: 'error', code, at }); at += code.length; continue;
    }
    // A sheet name: 'Quoted sheet'!A1 or Sheet1!A1. What follows the "!" is read as a reference.
    let sheet: string | null = null, sheetEnd = at;
    if (char === "'") {
      let name = '', end = at + 1;
      for (;;) {
        if (end >= text.length) throw new FormulaSyntaxError('A sheet name in quotes is not closed.', at);
        if (text[end] === "'") { if (text[end + 1] === "'") { name += "'"; end += 2; continue; } break; }
        name += text[end++];
      }
      if (text[end + 1] !== '!') throw new FormulaSyntaxError('A sheet name in quotes must be followed by “!”.', at);
      sheet = name; sheetEnd = end + 2;
    } else {
      const word = /^[A-Za-z_][A-Za-z0-9_.]*!/.exec(rest);
      if (word) { sheet = word[0].slice(0, -1); sheetEnd = at + word[0].length; }
    }
    if (sheet !== null) {
      const after = text.slice(sheetEnd);
      // A reference the office app could not keep is written Sheet1!#REF!.
      if (after.toUpperCase().startsWith('#REF!')) { push({ kind: 'error', code: '#REF!', at }); at = sheetEnd + 5; continue; }
      const match = COLUMNS.exec(after) ?? ROWS.exec(after) ?? (CELL.exec(after) && !/^[A-Za-z0-9_.(]/.test(after.slice(CELL.exec(after)![0].length)) ? CELL.exec(after) : null);
      if (!match) throw new FormulaSyntaxError(`After “${sheet}!” a cell or range is needed.`, sheetEnd);
      // A1:B2 after a sheet name is one reference: the sheet applies to both corners.
      let refText = match[0], end = sheetEnd + refText.length;
      if (!COLUMNS.test(after) && !ROWS.test(after) && text[end] === ':') {
        const second = CELL.exec(text.slice(end + 1));
        if (second) { refText += `:${second[0]}`; end += 1 + second[0].length; }
      }
      const spill = !refText.includes(':') && isSpillMark(text, end);
      push({ kind: 'ref', text: refText, sheet, at, refAt: sheetEnd, spill }); at = end + (spill ? 1 : 0); continue;
    }
    const columns = COLUMNS.exec(rest);
    if (columns && isReferenceStart(tokens)) { push({ kind: 'ref', text: columns[0], sheet: null, at, refAt: at }); at += columns[0].length; continue; }
    const rows = ROWS.exec(rest);
    if (rows && isReferenceStart(tokens)) { push({ kind: 'ref', text: rows[0], sheet: null, at, refAt: at }); at += rows[0].length; continue; }
    const cell = CELL.exec(rest);
    if (cell && !/^[A-Za-z0-9_.(]/.test(rest.slice(cell[0].length)) && columnIndex(cell[0].replace(/[$\d]/g, '')) >= 0) {
      const spill = isSpillMark(text, at + cell[0].length);
      push({ kind: 'ref', text: cell[0], sheet: null, at, refAt: at, spill }); at += cell[0].length + (spill ? 1 : 0); continue;
    }
    const number = NUMBER.exec(rest);
    if (number) { push({ kind: 'number', value: Number(number[0]), at }); at += number[0].length; continue; }
    // A structured reference inside the table that holds the formula: [@Amount], [Amount].
    if (char === '[') {
      // [1]Sheet1!A1 is a reference to another workbook (its number in the file's external links).
      if (/^\[\d+\]/.test(rest)) throw new FormulaSyntaxError('References to other workbooks are not read yet.', at);
      const end = bracketEnd(text, at);
      push({ kind: 'structured', node: structuredNode(null, text.slice(at + 1, end - 1), at), at, end }); at = end; continue;
    }
    const word = WORD.exec(rest);
    if (word) {
      const after = at + word[0].length;
      if (text[after] === '(') { push({ kind: 'function', name: word[0].toUpperCase(), text: word[0], at }); at = after + 1; continue; }
      if (text[after] === '[') {
        const end = bracketEnd(text, after);
        push({ kind: 'structured', node: structuredNode(word[0], text.slice(after + 1, end - 1), after), at, end }); at = end; continue;
      }
      push({ kind: 'word', text: word[0], at }); at = after; continue;
    }
    const two = rest.slice(0, 2);
    if (two === '<>' || two === '<=' || two === '>=') { push({ kind: 'op', op: two, at }); at += 2; continue; }
    if ('+-*/^&=<>%(),:;{}@'.includes(char)) { push({ kind: 'op', op: char, at }); at += 1; continue; }
    throw new FormulaSyntaxError(`“${char}” cannot be read here.`, at);
  }
  push({ kind: 'end', at });
  return tokens;
}
// ---------- structured references ----------
const KEYWORDS: Record<string, StructuredItem> = { '#all': 'all', '#data': 'data', '#headers': 'headers', '#totals': 'totals', '#this row': 'thisRow' };
/** The item lists a structured reference may name (ECMA-376 Part 1, 18.17.2, keyword-list): one item, or the header and
 * data rows, or the data and totals rows. "#This Row" stands alone. */
const ITEM_LISTS = new Set(['', 'all', 'data', 'headers', 'totals', 'thisRow', 'headers,data', 'data,totals']);
const ITEM_ORDER: StructuredItem[] = ['all', 'headers', 'data', 'totals', 'thisRow'];

/** Where the bracket opened at `at` closes (the index after it). A "'" keeps the next character as it is. */
function bracketEnd(text: string, at: number): number {
  let depth = 0;
  for (let index = at; index < text.length; index++) {
    const char = text[index];
    if (char === "'") { index++; continue; }
    if (char === '[') depth++;
    else if (char === ']' && --depth === 0) return index + 1;
  }
  throw new FormulaSyntaxError('A “[” is not closed.', at);
}
/** A column name as its header reads: the escape marks removed. */
const unescapeColumn = (text: string) => text.replace(/'(.)/g, '$1');
/** The pieces of a bracketed list split where `separator` stands outside inner brackets. */
function splitOutside(text: string, separator: string): string[] {
  const parts: string[] = [];
  let depth = 0, start = 0;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (char === "'") { index++; continue; }
    if (char === '[') depth++;
    else if (char === ']') depth--;
    else if (char === separator && depth === 0) { parts.push(text.slice(start, index)); start = index + 1; }
  }
  parts.push(text.slice(start));
  return parts;
}
/** "[Region]" or "[Region]:[Amount]" as the first and last column. */
function columnRange(text: string, at: number): [string, string] {
  const sides = splitOutside(text.trim(), ':').map(side => side.trim());
  if (sides.length > 2 || sides.some(side => !side.startsWith('[') || !side.endsWith(']'))) throw new FormulaSyntaxError('A table column is written in brackets: [Amount] or [Region]:[Amount].', at);
  const names = sides.map(side => unescapeColumn(side.slice(1, -1).trim()));
  if (names.some(name => !name)) throw new FormulaSyntaxError('A table column needs its name.', at);
  return [names[0], names[1] ?? names[0]];
}
/** The inside of a structured reference's brackets as a node. */
function structuredNode(table: string | null, body: string, at: number): StructuredNode {
  const items: StructuredItem[] = [];
  let columns: [string, string] | null = null;
  const inner = body.trim();
  const keyword = (text: string) => {
    const item = KEYWORDS[text.trim().toLowerCase().replace(/\s+/g, ' ')];
    if (!item) throw new FormulaSyntaxError(`“${text.trim()}” is not a part of a table (use #All, #Data, #Headers, #Totals or #This Row).`, at);
    items.push(item);
  };
  if (inner.startsWith('@')) {
    items.push('thisRow');
    const rest = inner.slice(1).trim();
    if (rest.startsWith('[')) columns = columnRange(rest, at);
    else if (rest) columns = [unescapeColumn(rest), unescapeColumn(rest)];
  } else if (inner.startsWith('#')) keyword(inner);
  else if (inner.startsWith('[')) {
    for (const part of splitOutside(inner, ',').map(item => item.trim())) {
      if (columns) throw new FormulaSyntaxError('The table column comes last in a structured reference.', at);
      if (/^\[\s*#/.test(part) && part.endsWith(']') && !splitOutside(part, ':').slice(1).length) keyword(part.slice(1, -1));
      else columns = columnRange(part, at);
    }
  } else if (inner) columns = [unescapeColumn(inner), unescapeColumn(inner)];
  items.sort((a, b) => ITEM_ORDER.indexOf(a) - ITEM_ORDER.indexOf(b));
  if (new Set(items).size !== items.length || !ITEM_LISTS.has(items.join(','))) throw new FormulaSyntaxError('These parts of a table cannot be named together (#Headers with #Data, or #Data with #Totals, can).', at);
  return { type: 'structured', table, items, first: columns?.[0] ?? null, last: columns?.[1] ?? null };
}
/** The structured references and plain names in a formula's text with their positions, for renaming a table or a
 * column without rewriting the rest of the person's text. */
export type TableToken = { kind: 'structured'; node: StructuredNode; start: number; end: number } | { kind: 'name'; name: string; start: number; end: number };
export function tableTokens(text: string): TableToken[] {
  return tokenize(text).flatMap((token): TableToken[] => token.kind === 'structured' ? [{ kind: 'structured', node: token.node, start: token.at, end: token.end }]
    : token.kind === 'word' ? [{ kind: 'name', name: token.text, start: token.at, end: token.at + token.text.length }] : []);
}

/** The plain names in a formula's text with their positions, and names called like functions (a defined name that holds
 * a LAMBDA: =Double(4)), for renaming a defined name without rewriting the rest of the person's text. */
export type NameToken = { name: string; start: number; end: number; called: boolean };
export function nameTokens(text: string): NameToken[] {
  return tokenize(text).flatMap((token): NameToken[] => token.kind === 'word' ? [{ name: token.text, start: token.at, end: token.at + token.text.length, called: false }]
    : token.kind === 'function' ? [{ name: token.text, start: token.at, end: token.at + token.text.length, called: true }] : []);
}

/** The references in a formula's text with their positions, for moving and filling formulas without rewriting the
 * rest of the person's text. Text in quotes is never read as a reference. */
export function referenceTokens(text: string): Array<{ text: string; sheet: string | null; at: number; spill: boolean; /** Where the token starts, with its sheet name. */ start: number }> {
  return tokenize(text).flatMap(token => token.kind === 'ref' ? [{ text: token.text, sheet: token.sheet, at: token.refAt, spill: Boolean(token.spill), start: token.at }] : []);
}
/** A "#" right after a cell is the spill operator (A1#), unless it starts an error value. */
const isSpillMark = (text: string, at: number) => text[at] === '#' && !ERROR_CODES.some(code => text.slice(at).toUpperCase().startsWith(code));
/** A:B and 1:3 are references only where an operand may start (not after a number: 1:3 inside TIME text is not read). */
function isReferenceStart(tokens: Token[]): boolean {
  for (let index = tokens.length - 1; index >= 0; index--) {
    const token = tokens[index];
    if (token.kind === 'space') continue;
    return token.kind === 'op' || token.kind === 'function' ? token.kind === 'function' || !['%', ')', '}'].includes((token as { op: string }).op) : false;
  }
  return true;
}

function address(text: string): CellAddress {
  const match = /^(\$?)([A-Za-z]{1,3})(\$?)(\d+)$/.exec(text)!;
  const column = columnIndex(match[2]), row = Number(match[4]) - 1;
  if (column < 0 || row < 0 || row >= MAX_ROWS) throw new FormulaSyntaxError(`${text} is outside the sheet.`, 0);
  return { row, column, columnAbsolute: match[1] === '$', rowAbsolute: match[3] === '$' };
}
function refNode(text: string, sheet: string | null): Node {
  const columns = /^(\$?)([A-Za-z]{1,3}):(\$?)([A-Za-z]{1,3})$/.exec(text);
  if (columns) {
    const left = columnIndex(columns[2]), right = columnIndex(columns[4]);
    if (left < 0 || right < 0) throw new FormulaSyntaxError(`${text} is outside the sheet.`, 0);
    return { type: 'area', sheet, wholeColumns: true,
      start: { row: 0, column: Math.min(left, right), rowAbsolute: true, columnAbsolute: columns[1] === '$' },
      end: { row: MAX_ROWS - 1, column: Math.max(left, right), rowAbsolute: true, columnAbsolute: columns[3] === '$' } };
  }
  const rows = /^(\$?)(\d+):(\$?)(\d+)$/.exec(text);
  if (rows) {
    const top = Number(rows[2]) - 1, bottom = Number(rows[4]) - 1;
    if (top < 0 || bottom < 0 || top >= MAX_ROWS || bottom >= MAX_ROWS) throw new FormulaSyntaxError(`${text} is outside the sheet.`, 0);
    return { type: 'area', sheet, wholeRows: true,
      start: { row: Math.min(top, bottom), column: 0, rowAbsolute: rows[1] === '$', columnAbsolute: true },
      end: { row: Math.max(top, bottom), column: MAX_COLUMNS - 1, rowAbsolute: rows[3] === '$', columnAbsolute: true } };
  }
  if (text.includes(':')) {
    const [first, second] = text.split(':');
    const a = address(first), b = address(second);
    return { type: 'area', sheet, start: a, end: b };
  }
  return { type: 'cell', sheet, address: address(text) };
}

const COMPARISON = new Set(['=', '<>', '<', '>', '<=', '>=']);

/** Parses a formula's text (without its leading "="). Throws FormulaSyntaxError with the position of the problem. */
export function parseFormula(text: string): Node {
  const tokens = tokenize(text);
  let index = 0;
  // Argument lists and array constants read "," and ";" as separators; elsewhere "," is the union operator.
  const separators: Array<'args' | 'array' | 'group'> = [];
  const peek = (skipSpace = true) => { let at = index; while (skipSpace && tokens[at].kind === 'space') at++; return tokens[at]; };
  const next = () => { while (tokens[index].kind === 'space') index++; return tokens[index++]; };
  const isOp = (token: Token, op: string) => token.kind === 'op' && token.op === op;
  const expectOp = (op: string) => { const token = next(); if (!isOp(token, op)) throw new FormulaSyntaxError(`“${op}” is missing.`, token.at); };
  const startsOperand = (token: Token) => token.kind === 'ref' || token.kind === 'structured' || token.kind === 'word' || token.kind === 'function' || isOp(token, '(');

  function comparison(): Node {
    let left = concat();
    for (let token = peek(); token.kind === 'op' && COMPARISON.has(token.op); token = peek()) { next(); left = { type: 'binary', op: token.op as BinaryOp, left, right: concat() }; }
    return left;
  }
  function concat(): Node {
    let left = additive();
    for (let token = peek(); isOp(token, '&'); token = peek()) { next(); left = { type: 'binary', op: '&', left, right: additive() }; }
    return left;
  }
  function additive(): Node {
    let left = multiplicative();
    for (let token = peek(); isOp(token, '+') || isOp(token, '-'); token = peek()) { next(); left = { type: 'binary', op: (token as { op: BinaryOp }).op, left, right: multiplicative() }; }
    return left;
  }
  function multiplicative(): Node {
    let left = power();
    for (let token = peek(); isOp(token, '*') || isOp(token, '/'); token = peek()) { next(); left = { type: 'binary', op: (token as { op: BinaryOp }).op, left, right: power() }; }
    return left;
  }
  function power(): Node {
    let left = percent();
    // Left to right, as both suites evaluate 2^3^2 (= 64).
    for (let token = peek(); isOp(token, '^'); token = peek()) { next(); left = { type: 'binary', op: '^', left, right: percent() }; }
    return left;
  }
  function percent(): Node {
    let arg = unary();
    while (isOp(peek(), '%')) { next(); arg = { type: 'percent', arg }; }
    return arg;
  }
  function unary(): Node {
    const token = peek();
    if (isOp(token, '-') || isOp(token, '+')) { next(); return { type: 'unary', op: (token as { op: '-' | '+' }).op, arg: unary() }; }
    // "@" asks for one value where a range or array stands (implicit intersection); files write it _xlfn.SINGLE(…).
    if (isOp(token, '@')) { next(); return { type: 'call', name: 'SINGLE', args: [unary()] }; }
    return union();
  }
  function union(): Node {
    let left = intersection();
    // Inside parentheses that are not an argument list, "," joins references: SUM((A1:B2,D4)).
    while (separators[separators.length - 1] === 'group' && isOp(peek(), ',')) { next(); left = { type: 'binary', op: ',', left, right: intersection() }; }
    return left;
  }
  function intersection(): Node {
    let left = range();
    // A space between two references is the intersection operator; elsewhere spaces are only spaces.
    while (tokens[index].kind === 'space' && endsReference(left)) {
      let at = index; while (tokens[at].kind === 'space') at++;
      if (!startsOperand(tokens[at]) || tokens[at].kind === 'function' && !REFERENCE_FUNCTIONS.has((tokens[at] as { name: string }).name)) break;
      index = at;
      left = { type: 'binary', op: ' ', left, right: range() };
    }
    return left;
  }
  function range(): Node {
    let left = primary();
    for (let token = peek(false); isOp(token, ':'); token = peek(false)) {
      index++;
      const right = primary();
      // Two cells make one area (A1:B2); anything else (A1:INDEX(…)) stays an operator the evaluator resolves.
      left = left.type === 'cell' && right.type === 'cell' && right.sheet === null
        ? { type: 'area', sheet: left.sheet, start: left.address, end: right.address }
        : { type: 'binary', op: ':', left, right };
    }
    return left;
  }
  function primary(): Node {
    const token = next();
    switch (token.kind) {
      case 'number': return { type: 'number', value: token.value };
      case 'string': return { type: 'string', value: token.value };
      case 'error': return { type: 'error', code: token.code };
      case 'ref': {
        if (token.spill) return { type: 'spill', sheet: token.sheet, address: address(token.text) };
        return refNode(token.text, token.sheet);
      }
      case 'structured': return token.node;
      case 'word': {
        const upper = token.text.toUpperCase();
        if (upper === 'TRUE' || upper === 'FALSE') return { type: 'boolean', value: upper === 'TRUE' };
        // Files write LAMBDA and LET parameters as _xlpm.name.
        return { type: 'name', name: token.text.replace(/^_xlpm\./i, '') };
      }
      case 'function': {
        const written = stripPrefix(token.text);
        let node: Node = { type: 'call', name: stripPrefix(token.name), args: argumentList(stripPrefix(token.name)), ...(written !== written.toUpperCase() ? { written } : {}) };
        // A call that gives a function value can be called again at once: LAMBDA(x, x*2)(3).
        while (isOp(peek(false), '(')) { index++; node = { type: 'invoke', target: node, args: argumentList('the call') }; }
        return node;
      }
      case 'op': {
        if (token.op === '(') {
          separators.push('group');
          const inner = comparison();
          separators.pop();
          expectOp(')');
          return inner;
        }
        if (token.op === '{') return arrayConstant();
        throw new FormulaSyntaxError(token.op === ')' ? 'There is a “)” without its “(”.' : `“${token.op}” cannot start a value.`, token.at);
      }
      case 'end': throw new FormulaSyntaxError('The formula ends too soon.', token.at);
      default: throw new FormulaSyntaxError('This cannot be read here.', token.at);
    }
  }
  /** The arguments after an opening "(", up to and including the closing ")". */
  function argumentList(name: string): Node[] {
    const args: Node[] = [];
    separators.push('args');
    if (isOp(peek(), ')')) { next(); separators.pop(); return args; }
    for (;;) {
      const ahead = peek();
      args.push(isOp(ahead, ',') || isOp(ahead, ')') ? { type: 'missing' } : comparison());
      const after = next();
      if (isOp(after, ')')) break;
      if (!isOp(after, ',')) throw new FormulaSyntaxError(`A “,” or “)” is missing in ${name}.`, after.at);
    }
    separators.pop();
    return args;
  }
  function arrayConstant(): Node {
    separators.push('array');
    const rows: Node[][] = [[]];
    for (;;) {
      const token = next();
      let item: Node;
      const negative = isOp(token, '-');
      const value = negative ? next() : token;
      if (value.kind === 'number') item = { type: 'number', value: negative ? -value.value : value.value };
      else if (value.kind === 'string' && !negative) item = { type: 'string', value: value.value };
      else if (value.kind === 'error' && !negative) item = { type: 'error', code: value.code };
      else if (value.kind === 'word' && !negative && /^(TRUE|FALSE)$/i.test(value.text)) item = { type: 'boolean', value: value.text.toUpperCase() === 'TRUE' };
      else throw new FormulaSyntaxError('An array in braces holds only numbers, text, TRUE/FALSE and errors.', value.at);
      rows[rows.length - 1].push(item);
      const after = next();
      if (isOp(after, '}')) break;
      if (isOp(after, ';')) { rows.push([]); continue; }
      if (!isOp(after, ',')) throw new FormulaSyntaxError('Separate array items with “,” and rows with “;”.', after.at);
    }
    separators.pop();
    if (rows.some(row => row.length !== rows[0].length)) throw new FormulaSyntaxError('Every row of an array must have the same number of items.', 0);
    return { type: 'array', rows };
  }

  const node = comparison();
  const rest = next();
  if (rest.kind !== 'end') throw new FormulaSyntaxError(isOp(rest, ')') ? 'There is a “)” without its “(”.' : 'Something follows the end of the formula.', rest.at);
  return node;
}

/** Functions that return a reference, so a space after them can be an intersection. */
const REFERENCE_FUNCTIONS = new Set(['INDEX', 'OFFSET', 'INDIRECT', 'CHOOSE', 'IF', 'XLOOKUP', 'SINGLE', 'ANCHORARRAY']);
const endsReference = (node: Node) => node.type === 'cell' || node.type === 'spill' || node.type === 'area' || node.type === 'name' || node.type === 'structured' || (node.type === 'call' && REFERENCE_FUNCTIONS.has(node.name)) || (node.type === 'binary' && (node.op === ':' || node.op === ' '));
/** Files keep newer functions with a prefix (_xlfn.XLOOKUP, _xlfn._xlws.SORT); the engine reads the plain name. */
/** A function name without the file prefixes (_xlfn., _xlws., and _xlpm. for a LET or LAMBDA name called as a function). */
export const stripPrefix = (name: string) => name.replace(/^(_XLFN\.)?(_XLWS\.)?/i, '').replace(/^_XLFN\.|^_XLPM\./i, '');
