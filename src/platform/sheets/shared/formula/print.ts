import './functions';
import { functionSpec } from './evaluate';
import { parseFormula, type CellAddress, type Node, type StructuredItem, type StructuredNode } from './parse';
import { columnName } from './values';

/** Formulas back to text (F-407 C1b). Two forms:
 * - display: what a person types and reads (=XLOOKUP(…), A1#, @A1:A9, LET(x, …)).
 * - file: what SpreadsheetML stores (ECMA-376 Part 1, 18.17, and the published notes on functions added after the
 *   2007 file format): newer functions carry the "_xlfn." prefix (FILTER and SORT "_xlfn._xlws."), LET and LAMBDA
 *   parameter names carry "_xlpm.", A1# is _xlfn.ANCHORARRAY(A1) and @x is _xlfn.SINGLE(x).
 * Parentheses are written only where the order of operations needs them. */

const WORKSHEET_FUNCTIONS = new Set(['FILTER', 'SORT']);
/** Functions written with the _xlfn. prefix: those the 2007 file format does not list. */
export const FUTURE_FUNCTIONS: ReadonlySet<string> = new Set([
  'ACOT', 'ACOTH', 'AGGREGATE', 'ANCHORARRAY', 'ARABIC', 'ARRAYTOTEXT', 'BASE', 'BETA.DIST', 'BETA.INV', 'BINOM.DIST',
  'BINOM.DIST.RANGE', 'BINOM.INV', 'BITAND', 'BITLSHIFT', 'BITOR', 'BITRSHIFT', 'BITXOR', 'BYCOL', 'BYROW', 'CEILING.MATH',
  'CEILING.PRECISE', 'CHISQ.DIST', 'CHISQ.DIST.RT', 'CHISQ.INV', 'CHISQ.INV.RT', 'CHISQ.TEST', 'CHOOSECOLS', 'CHOOSEROWS',
  'COMBINA', 'CONCAT', 'CONFIDENCE.NORM', 'CONFIDENCE.T', 'COT', 'COTH', 'COVARIANCE.P', 'COVARIANCE.S', 'CSC', 'CSCH',
  'DAYS', 'DECIMAL', 'DROP', 'ENCODEURL', 'ERF.PRECISE', 'ERFC.PRECISE', 'EXPAND', 'EXPON.DIST', 'F.DIST', 'F.DIST.RT',
  'F.INV', 'F.INV.RT', 'F.TEST', 'FIELDVALUE', 'FILTER', 'FILTERXML', 'FLOOR.MATH', 'FLOOR.PRECISE', 'FORECAST.ETS',
  'FORECAST.ETS.CONFINT', 'FORECAST.ETS.SEASONALITY', 'FORECAST.ETS.STAT', 'FORECAST.LINEAR', 'FORMULATEXT', 'GAMMA',
  'GAMMA.DIST', 'GAMMA.INV', 'GAMMALN.PRECISE', 'GAUSS', 'GROUPBY', 'HSTACK', 'HYPGEOM.DIST', 'IFNA', 'IFS', 'IMAGE',
  'IMCOSH', 'IMCOT', 'IMCSC', 'IMCSCH', 'IMSEC', 'IMSECH', 'IMSINH', 'IMTAN', 'ISFORMULA', 'ISOMITTED', 'ISOWEEKNUM',
  'LAMBDA', 'LET', 'LOGNORM.DIST', 'LOGNORM.INV', 'MAKEARRAY', 'MAP', 'MAXIFS', 'MINIFS', 'MODE.MULT', 'MODE.SNGL',
  'MUNIT', 'NEGBINOM.DIST', 'NETWORKDAYS.INTL', 'NORM.DIST', 'NORM.INV', 'NORM.S.DIST', 'NORM.S.INV', 'NUMBERVALUE',
  'PDURATION', 'PERCENTILE.EXC', 'PERCENTILE.INC', 'PERCENTOF', 'PERCENTRANK.EXC', 'PERCENTRANK.INC', 'PERMUTATIONA',
  'PHI', 'PIVOTBY', 'POISSON.DIST', 'QUARTILE.EXC', 'QUARTILE.INC', 'RANDARRAY', 'RANK.AVG', 'RANK.EQ', 'REDUCE',
  'REGEXEXTRACT', 'REGEXREPLACE', 'REGEXTEST', 'RRI', 'SCAN', 'SEC', 'SECH', 'SEQUENCE', 'SHEET', 'SHEETS', 'SINGLE',
  'SKEW.P', 'SORT', 'SORTBY', 'STDEV.P', 'STDEV.S', 'STOCKHISTORY', 'SWITCH', 'T.DIST', 'T.DIST.2T', 'T.DIST.RT', 'T.INV',
  'T.INV.2T', 'T.TEST', 'TAKE', 'TEXTAFTER', 'TEXTBEFORE', 'TEXTJOIN', 'TEXTSPLIT', 'TOCOL', 'TOROW', 'TRIMRANGE',
  'UNICHAR', 'UNICODE', 'UNIQUE', 'VALUETOTEXT', 'VAR.P', 'VAR.S', 'VSTACK', 'WEBSERVICE', 'WEIBULL.DIST', 'WORKDAY.INTL',
  'WRAPCOLS', 'WRAPROWS', 'XLOOKUP', 'XMATCH', 'XOR', 'Z.TEST',
]);

export type PrintMode = 'display' | 'file';
/** LET and LAMBDA names in reach: upper-case name → the name as it was bound. */
type Scope = ReadonlyMap<string, string>;
export type PrintOptions = {
  mode: PrintMode;
  /** More function names a file wrote with _xlfn. (kept when written back). */
  future?: ReadonlySet<string>;
  /** The table that holds the formula's cell: a file names it in every structured reference, and the display form
   * leaves it out of this-row references to it ([@Amount]). */
  table?: string;
};

// ---------- structured references ----------
const KEYWORD_TEXT: Record<StructuredItem, string> = { all: '#All', data: '#Data', headers: '#Headers', totals: '#Totals', thisRow: '#This Row' };
/** Characters a column name keeps only with a "'" before it (the help page on structured references). */
const ESCAPED = /[[\]#'@]/g;
/** Characters that make a column name need brackets of its own: Sales[[Total $ Amount]]. The same page's list. */
const BRACKETED = /[\t\n\r,:.[\]#'"{}$^&*+=\-><\/@\\!()%?`;~_]|^\s|\s$/;
const escapeColumn = (name: string) => name.replace(ESCAPED, "'$&");
/** A column in its own brackets: [Amount], ['#Units]. */
const columnPart = (name: string) => `[${escapeColumn(name)}]`;
/** A structured reference as text. The display form is what Excel shows (Orders[Amount], [@Amount],
 * [@[Sales Amount]]); the file form names the table and writes "@" as [#This Row] (ECMA-376 Part 1, 18.17). */
export function structuredText(node: StructuredNode, mode: PrintMode, ownTable?: string): string {
  const thisRow = node.items.includes('thisRow');
  const table = node.table ?? (mode === 'file' ? ownTable : undefined);
  if (mode === 'file' && !table) throw new Error('A structured reference in a file names its table.');
  // In the display form a this-row reference to the formula's own table leaves the table out.
  const prefix = mode === 'display' && thisRow && ownTable && table?.toLowerCase() === ownTable.toLowerCase() ? '' : table ?? '';
  const columns = node.first === null ? null : node.first.toLowerCase() === node.last!.toLowerCase() ? [node.first] : [node.first, node.last!];
  const range = columns ? columns.map(columnPart).join(':') : '';
  if (mode === 'display' && thisRow) {
    if (!columns) return `${prefix}[@]`;
    return columns.length === 1 && !BRACKETED.test(columns[0]) && !/\s/.test(columns[0]) ? `${prefix}[@${escapeColumn(columns[0])}]` : `${prefix}[@${range}]`;
  }
  const items = node.items.map(item => `[${KEYWORD_TEXT[item]}]`);
  if (!items.length && !columns) return `${prefix}[]`;
  if (!items.length && columns!.length === 1) return BRACKETED.test(columns![0]) ? `${prefix}[${range}]` : `${prefix}[${escapeColumn(columns![0])}]`;
  if (items.length === 1 && !columns) return `${prefix}${items[0]}`;
  return `${prefix}[${[...items, ...(range ? [range] : [])].join(',')}]`;
}

const PRECEDENCE: Record<string, number> = { ':': 10, ' ': 9, ',': 8, '^': 5, '*': 4, '/': 4, '+': 3, '-': 3, '&': 2, '=': 1, '<>': 1, '<': 1, '>': 1, '<=': 1, '>=': 1 };
const UNARY = 7, PERCENT = 6, ATOM = 11;
function precedence(node: Node, mode: PrintMode): number {
  if (node.type === 'binary') return PRECEDENCE[node.op];
  if (node.type === 'unary') return UNARY;
  if (node.type === 'percent') return PERCENT;
  if (mode === 'display' && node.type === 'call' && node.name === 'SINGLE' && node.args.length === 1) return UNARY;
  return ATOM;
}

/** A number as a formula writes it: the shortest text that reads back to the same value, with a capital E. */
export const numberLiteral = (value: number) => String(value).toUpperCase();
/** A sheet name, quoted when it is not a plain word or could be read as a cell or a value. */
export function sheetLiteral(name: string): string {
  const plain = /^[A-Za-z_][A-Za-z0-9_.]*$/.test(name) && !/^[A-Za-z]{1,3}\d+$/.test(name) && !/^R\d*C\d*$/i.test(name) && !/^(TRUE|FALSE)$/i.test(name);
  return plain ? name : `'${name.replace(/'/g, "''")}'`;
}
export const addressLiteral = (address: CellAddress) => `${address.columnAbsolute ? '$' : ''}${columnName(address.column)}${address.rowAbsolute ? '$' : ''}${address.row + 1}`;

/** A syntax tree as formula text, without the leading "=". */
export function printFormula(node: Node, options: PrintOptions): string {
  const { mode } = options;
  const future = (name: string) => FUTURE_FUNCTIONS.has(name) || options.future?.has(name);
  const print = (item: Node, scope: Scope): string => {
    switch (item.type) {
      case 'number': return numberLiteral(item.value);
      case 'string': return `"${item.value.replace(/"/g, '""')}"`;
      case 'boolean': return item.value ? 'TRUE' : 'FALSE';
      case 'error': return item.code;
      case 'missing': return '';
      case 'cell': return `${item.sheet !== null ? `${sheetLiteral(item.sheet)}!` : ''}${addressLiteral(item.address)}`;
      case 'area': {
        const prefix = item.sheet !== null ? `${sheetLiteral(item.sheet)}!` : '';
        if (item.wholeColumns)
          return `${prefix}${item.start.columnAbsolute ? '$' : ''}${columnName(item.start.column)}:${item.end.columnAbsolute ? '$' : ''}${columnName(item.end.column)}`;
        if (item.wholeRows)
          return `${prefix}${item.start.rowAbsolute ? '$' : ''}${item.start.row + 1}:${item.end.rowAbsolute ? '$' : ''}${item.end.row + 1}`;
        return `${prefix}${addressLiteral(item.start)}:${addressLiteral(item.end)}`;
      }
      case 'spill': {
        const cell = `${item.sheet !== null ? `${sheetLiteral(item.sheet)}!` : ''}${addressLiteral(item.address)}`;
        return mode === 'file' ? `_xlfn.ANCHORARRAY(${cell})` : `${cell}#`;
      }
      case 'name': return mode === 'file' && scope.has(item.name.toUpperCase()) ? `_xlpm.${item.name}` : item.name;
      case 'structured': return structuredText(item, mode, options.table);
      case 'array': return `{${item.rows.map(row => row.map(value => print(value, scope)).join(',')).join(';')}}`;
      case 'unary': return `${item.op}${wrap(item.arg, precedence(item.arg, mode) < UNARY, scope)}`;
      case 'percent': return `${wrap(item.arg, precedence(item.arg, mode) < PERCENT, scope)}%`;
      case 'binary': {
        if (item.op === ',') return `(${print(item.left, scope)},${print(item.right, scope)})`;
        const own = PRECEDENCE[item.op];
        const left = wrap(item.left, precedence(item.left, mode) < own, scope);
        const right = wrap(item.right, precedence(item.right, mode) <= own && item.op !== ':' && item.op !== ' ', scope);
        return item.op === ' ' ? `${left} ${right}` : `${left}${item.op}${right}`;
      }
      case 'invoke': return `${wrap(item.target, item.target.type !== 'call' && item.target.type !== 'name' && item.target.type !== 'invoke', scope)}(${item.args.map(arg => argument(arg, scope)).join(',')})`;
      case 'call': {
        if (mode === 'display' && item.name === 'SINGLE' && item.args.length === 1) return `@${wrap(item.args[0], precedence(item.args[0], mode) < UNARY, scope)}`;
        if (mode === 'display' && item.name === 'ANCHORARRAY' && item.args.length === 1 && item.args[0].type === 'cell') return `${print(item.args[0], scope)}#`;
        // A LET or LAMBDA name that holds a function is called with the case it was bound with: LET(f, …, f(1)).
        const bound = scope.get(item.name);
        const name = bound !== undefined ? (mode === 'file' ? `_xlpm.${bound}` : bound)
          : mode === 'file' && future(item.name) ? `_xlfn.${WORKSHEET_FUNCTIONS.has(item.name) ? '_xlws.' : ''}${item.name}`
          : item.written && !functionSpec(item.name) ? item.written : item.name;
        // LET binds a name before each value; LAMBDA binds all but its last argument. Those names are parameters.
        const inner = new Map(scope);
        const args = item.args.map((arg, index) => {
          const last = index === item.args.length - 1;
          const binds = (item.name === 'LET' && index % 2 === 0 && !last) || (item.name === 'LAMBDA' && !last);
          if (binds && arg.type === 'name') { inner.set(arg.name.toUpperCase(), arg.name); return mode === 'file' ? `_xlpm.${arg.name}` : arg.name; }
          return argument(arg, item.name === 'LET' || item.name === 'LAMBDA' ? inner : scope);
        });
        return `${name}(${args.join(',')})`;
      }
    }
  };
  const argument = (item: Node, scope: Scope) => print(item, scope);
  const wrap = (item: Node, needed: boolean, scope: Scope) => needed ? `(${print(item, scope)})` : print(item, scope);
  return print(node, new Map());
}

/** A formula from a file (without "=") as a person reads it: the file prefixes removed, ANCHORARRAY and SINGLE as "#"
 * and "@". The person's own spacing is kept when nothing but prefixes changes. */
export function displayFormula(fileText: string): string {
  if (/_xlfn\.(ANCHORARRAY|SINGLE)\s*\(/i.test(fileText)) {
    try { return printFormula(parseFormula(fileText), { mode: 'display' }); } catch { /* fall through to the plain cleanup */ }
  }
  return fileText.split('"').map((part, index) => index % 2 ? part : part.replace(/_xlfn\.|_xlws\.|_xlpm\./gi, '')).join('"');
}

/** A formula a person wrote (without "=") as a file stores it; null when it does not parse (the caller keeps the value). */
export function fileFormula(text: string, future?: ReadonlySet<string>, table?: string): string | null {
  try { return printFormula(parseFormula(text), { mode: 'file', future, table }); } catch { return null; }
}
