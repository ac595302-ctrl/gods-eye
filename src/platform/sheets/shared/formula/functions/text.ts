import { formatValue } from '../../format';
import { argumentValues, flat, gridOf, lifted, numberArg, optional, scalarArg, textArg, wildcardTest } from '../args';
import { numberFromText, toBoolean, toNumber, toText } from '../coerce';
import { defineFunctions, type EvalContext } from '../evaluate';
import { roundTo } from '../numbers';
import { array, errors, FormulaError, isError, type EvalValue, type Scalar } from '../values';

/** Text functions (F-407 C1). Lengths and positions count UTF-16 units, as both suites do; a result longer than
 * 32,767 characters is #VALUE!, the cell limit. */

const MAX_TEXT = 32_767;
const capped = (text: string): Scalar => text.length > MAX_TEXT ? errors.value('The text is longer than 32,767 characters.') : text;

/** A text function of single values, lifted over arrays: arguments are read as text or numbers by position. */
function textFn(kinds: string, f: (...values: Array<string | number | boolean>) => Scalar) {
  return (args: EvalValue[], ctx: EvalContext) => lifted(args, ctx, (...values) => {
    const read: Array<string | number | boolean> = [];
    for (let i = 0; i < values.length; i++) {
      const kind = kinds[i] ?? kinds[kinds.length - 1];
      const value = values[i];
      const converted = kind === 't' ? toText(value) : kind === 'n' ? toNumber(value) : toBoolean(value);
      if (isError(converted)) return converted;
      read.push(converted);
    }
    return f(...read);
  });
}

// Windows-1252 characters for codes 128-159 (CHAR and CODE); other codes are Latin-1.
const CP1252: Record<number, string> = { 128: '€', 130: '‚', 131: 'ƒ', 132: '„', 133: '…', 134: '†', 135: '‡', 136: 'ˆ', 137: '‰', 138: 'Š', 139: '‹', 140: 'Œ', 142: 'Ž', 145: '‘', 146: '’', 147: '“', 148: '”', 149: '•', 150: '–', 151: '—', 152: '˜', 153: '™', 154: 'š', 155: '›', 156: 'œ', 158: 'ž', 159: 'Ÿ' };
const CP1252_CODES = new Map(Object.entries(CP1252).map(([code, char]) => [char, Number(code)]));

function proper(text: string): string {
  let out = '', previousLetter = false;
  for (const char of text) {
    const letter = char.toLowerCase() !== char.toUpperCase();
    out += letter ? (previousLetter ? char.toLowerCase() : char.toUpperCase()) : char;
    previousLetter = letter;
  }
  return out;
}

/** Finds the n-th occurrence (negative n counts from the end) of a delimiter; -1 when absent. */
function nthIndex(text: string, delimiters: string[], instance: number, ignoreCase: boolean): { at: number; length: number } | null {
  const haystack = ignoreCase ? text.toLowerCase() : text;
  const needles = delimiters.map(d => ignoreCase ? d.toLowerCase() : d).filter(d => d !== '');
  if (!needles.length) return instance > 0 ? { at: 0, length: 0 } : { at: text.length, length: 0 };
  const hits: { at: number; length: number }[] = [];
  for (let at = 0; at < haystack.length;) {
    const match = needles.map(n => ({ at: haystack.indexOf(n, at), length: n.length })).filter(m => m.at >= 0).sort((a, b) => a.at - b.at || b.length - a.length)[0];
    if (!match) break;
    hits.push(match);
    at = match.at + Math.max(match.length, 1);
  }
  const hit = instance > 0 ? hits[instance - 1] : hits[hits.length + instance];
  return hit ?? null;
}
function delimiterList(value: EvalValue, ctx: EvalContext): string[] | FormulaError {
  const grid = gridOf(value, ctx);
  if (isError(grid)) return grid;
  const out: string[] = [];
  for (const cell of flat(grid)) { const text = toText(cell); if (isError(text)) return text; out.push(text); }
  return out;
}
function textAround(args: EvalValue[], ctx: EvalContext, before: boolean): Scalar | ReturnType<typeof array> {
  const delimiters = delimiterList(args[1], ctx);
  if (isError(delimiters)) return delimiters;
  const instance = optional(args, 2, v => numberArg(v, ctx), 1);
  const mode = optional(args, 3, v => numberArg(v, ctx), 0);
  const matchEnd = optional(args, 4, v => numberArg(v, ctx), 0);
  for (const value of [instance, mode, matchEnd]) if (isError(value)) return value;
  const n = Math.trunc(instance as number);
  return lifted([args[0]], ctx, value => {
    const text = toText(value);
    if (isError(text)) return text;
    if (n === 0 || Math.abs(n) > text.length + 1) return errors.value('The instance must not be 0 or longer than the text.');
    let hit = nthIndex(text, delimiters, n, mode === 1);
    if (!hit && matchEnd) hit = n > 0 ? { at: text.length, length: 0 } : { at: 0, length: 0 };
    if (!hit) return args.length > 5 ? scalarArg(args[5], ctx) : errors.na('The delimiter is not in the text.');
    return before ? text.slice(0, hit.at) : text.slice(hit.at + hit.length);
  });
}

function regexOf(pattern: string, caseInsensitive: boolean, global: boolean): RegExp | FormulaError {
  try { return new RegExp(pattern, `${caseInsensitive ? 'i' : ''}${global ? 'g' : ''}u`); }
  catch { return errors.value('The pattern is not a valid regular expression.'); }
}

/** VALUETOTEXT and ARRAYTOTEXT: format 0 is plain, 1 is strict (text quoted, as a formula would write it). */
function valueText(value: Scalar, strict: boolean): string {
  if (value === null) return '';
  if (isError(value)) return value.code;
  if (typeof value === 'string') return strict ? `"${value.replace(/"/g, '""')}"` : value;
  return toText(value) as string;
}

defineFunctions({
  CONCATENATE: { min: 1, max: 255, call: (args, ctx) => lifted(args, ctx, (...values) => {
    let out = '';
    for (const value of values) { const text = toText(value); if (isError(text)) return text; out += text; }
    return capped(out);
  }) },
  CONCAT: { min: 1, max: 253, call: (args, ctx) => {
    let out = '';
    for (const { value } of argumentValues(args, ctx)) { const text = toText(value); if (isError(text)) return text; out += text; if (out.length > MAX_TEXT) break; }
    return capped(out);
  } },
  TEXTJOIN: { min: 3, max: 252, call: (args, ctx) => {
    const delimiters = delimiterList(args[0], ctx);
    if (isError(delimiters)) return delimiters;
    const ignoreEmpty = toBoolean(scalarArg(args[1], ctx));
    if (isError(ignoreEmpty)) return ignoreEmpty;
    const parts: string[] = [];
    for (const { value } of argumentValues(args.slice(2), ctx)) {
      const text = toText(value);
      if (isError(text)) return text;
      if (ignoreEmpty && text === '') continue;
      parts.push(text);
    }
    let out = '';
    parts.forEach((part, index) => { out += (index > 0 ? (delimiters.length ? delimiters[(index - 1) % delimiters.length] : '') : '') + part; });
    return capped(out);
  } },
  LEFT: { min: 1, max: 2, call: textFn('tn', (text, n = 1) => (n as number) < 0 ? errors.value('LEFT needs a count of 0 or more.') : (text as string).slice(0, Math.trunc(n as number))) },
  RIGHT: { min: 1, max: 2, call: textFn('tn', (text, n = 1) => { const count = Math.trunc(n as number); return count < 0 ? errors.value('RIGHT needs a count of 0 or more.') : count === 0 ? '' : (text as string).slice(-count); }) },
  MID: { min: 3, max: 3, call: textFn('tnn', (text, start, n) => { const s = Math.trunc(start as number), count = Math.trunc(n as number); return s < 1 || count < 0 ? errors.value('MID needs a start of 1 or more and a count of 0 or more.') : (text as string).slice(s - 1, s - 1 + count); }) },
  LEN: { min: 1, max: 1, call: textFn('t', text => (text as string).length) },
  LOWER: { min: 1, max: 1, call: textFn('t', text => (text as string).toLowerCase()) },
  UPPER: { min: 1, max: 1, call: textFn('t', text => (text as string).toUpperCase()) },
  PROPER: { min: 1, max: 1, call: textFn('t', text => proper(text as string)) },
  TRIM: { min: 1, max: 1, call: textFn('t', text => (text as string).replace(/ +/g, ' ').replace(/^ | $/g, '')) },
  CLEAN: { min: 1, max: 1, call: textFn('t', text => (text as string).replace(/[\x00-\x1f]/g, '')) },
  SUBSTITUTE: { min: 3, max: 4, call: textFn('tttn', (text, old, replacement, instance) => {
    const t = text as string, o = old as string, r = replacement as string;
    if (o === '') return t;
    if (instance === undefined) return capped(t.split(o).join(r));
    const n = Math.trunc(instance as number);
    if (n < 1) return errors.value('The instance must be 1 or more.');
    let at = -1;
    for (let k = 0; k < n; k++) { at = t.indexOf(o, at + 1); if (at < 0) return t; }
    return capped(t.slice(0, at) + r + t.slice(at + o.length));
  }) },
  REPLACE: { min: 4, max: 4, call: textFn('tnnt', (text, start, n, replacement) => {
    const s = Math.trunc(start as number), count = Math.trunc(n as number);
    if (s < 1 || count < 0) return errors.value('REPLACE needs a start of 1 or more and a count of 0 or more.');
    const t = text as string;
    return capped(t.slice(0, s - 1) + (replacement as string) + t.slice(s - 1 + count));
  }) },
  FIND: { min: 2, max: 3, call: textFn('ttn', (find, within, start = 1) => {
    const s = Math.trunc(start as number), w = within as string;
    if (s < 1 || s > w.length + 1) return errors.value('The start is outside the text.');
    const at = w.indexOf(find as string, s - 1);
    return at < 0 ? errors.value('The text is not found.') : at + 1;
  }) },
  SEARCH: { min: 2, max: 3, call: textFn('ttn', (find, within, start = 1) => {
    const s = Math.trunc(start as number), w = within as string, f = find as string;
    if (s < 1 || s > w.length + 1) return errors.value('The start is outside the text.');
    if (!/[*?~]/.test(f)) { const at = w.toLowerCase().indexOf(f.toLowerCase(), s - 1); return at < 0 ? errors.value('The text is not found.') : at + 1; }
    // With wildcards, the first position where the pattern matches a prefix of the rest.
    for (let at = s - 1; at <= w.length; at++) {
      for (let end = at; end <= w.length; end++) if (wildcardTest(f)(w.slice(at, end))) return at + 1;
    }
    return errors.value('The text is not found.');
  }) },
  EXACT: { min: 2, max: 2, call: textFn('tt', (a, b) => a === b) },
  REPT: { min: 2, max: 2, call: textFn('tn', (text, n) => { const count = Math.trunc(n as number); if (count < 0) return errors.value('REPT needs a count of 0 or more.'); if ((text as string).length * count > MAX_TEXT) return errors.value('The text would be longer than 32,767 characters.'); return (text as string).repeat(count); }) },
  TEXT: { min: 2, max: 2, call: (args, ctx) => lifted(args, ctx, (value, format) => {
    if (isError(value)) return value;
    const code = toText(format);
    if (isError(code)) return code;
    // Text that reads as a number is formatted as that number.
    const subject = typeof value === 'string' ? numberFromText(value) ?? value : typeof value === 'boolean' ? value : value;
    return formatValue(subject === null ? 0 : subject, code).text;
  }) },
  VALUE: { min: 1, max: 1, call: (args, ctx) => lifted(args, ctx, value => {
    if (typeof value === 'number' || isError(value)) return value;
    if (value === null) return 0;
    if (typeof value === 'boolean') return errors.value('VALUE needs text that reads as a number.');
    const n = numberFromText(value);
    return n === null ? errors.value(`“${value}” is not a number.`) : n;
  }) },
  NUMBERVALUE: { min: 1, max: 3, call: textFn('ttt', (text, decimal = '.', group = ',') => {
    const d = (decimal as string)[0] ?? '.', g = (group as string)[0] ?? ',';
    if (d === g) return errors.value('The decimal and group separators must differ.');
    let t = (text as string).replace(/\s/g, '');
    if (t === '') return 0;
    const percents = (t.match(/%+$/) ?? [''])[0].length;
    t = t.slice(0, t.length - percents);
    const decimalAt = t.indexOf(d);
    if (decimalAt >= 0 && t.indexOf(d, decimalAt + 1) >= 0) return errors.value('There are two decimal separators.');
    const [whole, fraction = ''] = decimalAt >= 0 ? [t.slice(0, decimalAt), t.slice(decimalAt + 1)] : [t];
    if (fraction.includes(g)) return errors.value('A group separator follows the decimal separator.');
    const normal = `${whole.split(g).join('')}${decimalAt >= 0 ? `.${fraction}` : ''}`;
    if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(normal)) return errors.value('This is not a number.');
    return Number(normal) / 100 ** percents;
  }) },
  FIXED: { min: 1, max: 3, call: (args, ctx) => lifted(args, ctx, (value, decimalsValue = 2, noCommas = false) => {
    const n = toNumber(value); if (isError(n)) return n;
    const decimals = toNumber(decimalsValue); if (isError(decimals)) return decimals;
    const plain = toBoolean(noCommas); if (isError(plain)) return plain;
    const places = Math.min(127, Math.trunc(decimals));
    const rounded = roundTo(n, places, 'half');
    const text = Math.abs(rounded).toFixed(Math.max(0, places));
    const [whole, fraction] = text.split('.');
    const grouped = plain ? whole : whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return `${rounded < 0 ? '-' : ''}${grouped}${fraction !== undefined ? `.${fraction}` : ''}`;
  }) },
  DOLLAR: { min: 1, max: 2, call: (args, ctx) => lifted(args, ctx, (value, decimalsValue = 2) => {
    const n = toNumber(value); if (isError(n)) return n;
    const decimals = toNumber(decimalsValue); if (isError(decimals)) return decimals;
    const places = Math.min(127, Math.trunc(decimals));
    const rounded = roundTo(n, places, 'half');
    const [whole, fraction] = Math.abs(rounded).toFixed(Math.max(0, places)).split('.');
    const text = `$${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${fraction !== undefined ? `.${fraction}` : ''}`;
    return rounded < 0 ? `(${text})` : text;
  }) },
  CHAR: { min: 1, max: 1, call: textFn('n', n => { const code = Math.trunc(n as number); return code < 1 || code > 255 ? errors.value('CHAR takes 1 to 255.') : CP1252[code] ?? String.fromCharCode(code); }) },
  CODE: { min: 1, max: 1, call: textFn('t', text => { const t = text as string; if (!t) return errors.value('CODE needs some text.'); return CP1252_CODES.get(t[0]) ?? (t.charCodeAt(0) <= 255 ? t.charCodeAt(0) : 63); }) },
  UNICHAR: { min: 1, max: 1, call: textFn('n', n => { const code = Math.trunc(n as number); return code < 1 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff) ? errors.value('UNICHAR needs a valid character number.') : String.fromCodePoint(code); }) },
  UNICODE: { min: 1, max: 1, call: textFn('t', text => (text as string) ? (text as string).codePointAt(0)! : errors.value('UNICODE needs some text.')) },
  TEXTBEFORE: { min: 2, max: 6, call: (args, ctx) => textAround(args, ctx, true) },
  TEXTAFTER: { min: 2, max: 6, call: (args, ctx) => textAround(args, ctx, false) },
  TEXTSPLIT: { min: 2, max: 6, call: (args, ctx) => {
    const text = textArg(args[0], ctx);
    if (isError(text)) return text;
    const columnDelims = args[1] === null ? [] : delimiterList(args[1], ctx);
    const rowDelims = args.length > 2 && args[2] !== null ? delimiterList(args[2], ctx) : [];
    if (isError(columnDelims)) return columnDelims; if (isError(rowDelims)) return rowDelims;
    const ignoreEmpty = optional(args, 3, v => toBoolean(scalarArg(v, ctx)), false);
    const mode = optional(args, 4, v => numberArg(v, ctx), 0);
    if (isError(ignoreEmpty)) return ignoreEmpty; if (isError(mode)) return mode;
    const pad = args.length > 5 ? scalarArg(args[5], ctx) : errors.na('This row has fewer parts than the longest.');
    const split = (value: string, delims: string[]) => {
      const live = delims.filter(d => d !== '');
      if (!live.length) return [value];
      const escaped = live.sort((a, b) => b.length - a.length).map(d => d.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
      const parts = value.split(new RegExp(escaped.join('|'), mode === 1 ? 'i' : ''));
      return ignoreEmpty ? parts.filter(part => part !== '') : parts;
    };
    const rows = split(text, rowDelims).map(row => split(row, columnDelims));
    const width = Math.max(...rows.map(row => row.length), 1);
    if (!rows.length) return errors.calc('There is nothing left after removing empty parts.');
    return array(rows.map(row => Array.from({ length: width }, (_, c) => c < row.length ? row[c] : pad)));
  } },
  VALUETOTEXT: { min: 1, max: 2, call: (args, ctx) => lifted(args, ctx, (value, format = 0) => valueText(value, toNumber(format) === 1)) },
  ARRAYTOTEXT: { min: 1, max: 2, call: (args, ctx) => {
    const grid = gridOf(args[0], ctx);
    if (isError(grid)) return grid;
    const strict = optional(args, 1, v => numberArg(v, ctx), 0);
    if (isError(strict)) return strict;
    if (strict === 1) return capped(`{${grid.map(row => row.map(value => valueText(value, true)).join(',')).join(';')}}`);
    return capped(grid.flat().map(value => valueText(value, false)).join(', '));
  } },
  REGEXTEST: { min: 2, max: 3, call: textFn('ttn', (text, pattern, caseMode = 0) => { const regex = regexOf(pattern as string, caseMode === 1, false); return isError(regex) ? regex : regex.test(text as string); }) },
  REGEXREPLACE: { min: 3, max: 5, call: textFn('tttnn', (text, pattern, replacement, occurrence = 0, caseMode = 0) => {
    const regex = regexOf(pattern as string, caseMode === 1, true);
    if (isError(regex)) return regex;
    const n = Math.trunc(occurrence as number);
    const t = text as string, r = (replacement as string).replace(/\$(\d+)/g, '$$$1');
    if (n === 0) return capped(t.replace(regex, r));
    const matches = [...t.matchAll(regex)];
    const match = n > 0 ? matches[n - 1] : matches[matches.length + n];
    if (!match) return t;
    const single = regexOf(pattern as string, caseMode === 1, false) as RegExp;
    return capped(t.slice(0, match.index) + match[0].replace(single, r) + t.slice(match.index! + match[0].length));
  }) },
  REGEXEXTRACT: { min: 2, max: 4, call: (args, ctx) => {
    const text = textArg(args[0], ctx), pattern = textArg(args[1], ctx);
    if (isError(text)) return text; if (isError(pattern)) return pattern;
    const mode = optional(args, 2, v => numberArg(v, ctx), 0), caseMode = optional(args, 3, v => numberArg(v, ctx), 0);
    if (isError(mode)) return mode; if (isError(caseMode)) return caseMode;
    const regex = regexOf(pattern, caseMode === 1, mode === 1);
    if (isError(regex)) return regex;
    if (mode === 1) { const all = [...text.matchAll(regex)].map(m => m[0]); return all.length ? array(all.map(item => [item])) : errors.na('The pattern does not match.'); }
    const match = regex.exec(text);
    if (!match) return errors.na('The pattern does not match.');
    if (mode === 2) return match.length > 1 ? array([match.slice(1).map(group => group ?? '')]) : errors.na('The pattern has no groups.');
    return match[0];
  } },
  ENCODEURL: { min: 1, max: 1, call: textFn('t', text => encodeURIComponent(text as string)) },
});
