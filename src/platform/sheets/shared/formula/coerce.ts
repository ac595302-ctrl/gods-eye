import { sig15 } from './numbers';
import { dateSerial, errors, FormulaError, isError, type Scalar } from './values';

/** How values convert and compare (F-407 C1), as the suites document it: a blank reads as 0 in arithmetic and as "" in
 * text; TRUE is 1; text that reads as a number, a date, a time or a percentage counts as one in arithmetic, any other
 * text gives #VALUE!; text compares without regard to case. */

/** A number written as text: "1,234.5", "$1,000", "-12", "(12)", "50%", "1e3", a date ("2026-12-08", "12/8/2026") or a
 * time ("14:30", "2:30 PM"). Null when the text is not one. */
export function numberFromText(raw: string): number | null {
  const text = raw.trim();
  if (!text) return null;
  const plain = /^([+-])?\(?\$?\s*((\d{1,3}(,\d{3})+|\d+)(\.\d*)?|\.\d+)([eE][+-]?\d+)?\)?(%)?$/.exec(text);
  if (plain) {
    const negativeBrackets = text.startsWith('(') && text.endsWith(')') || /^[+-]?\(/.test(text) && text.endsWith(')');
    if (text.includes('(') !== text.includes(')')) return null;
    let value = Number(`${plain[2].replace(/,/g, '')}${plain[6] ?? ''}`);
    if (!Number.isFinite(value)) return null;
    if (plain[1] === '-' || negativeBrackets) value = -value;
    return plain[7] ? value / 100 : value;
  }
  return dateTimeFromText(text);
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** A date, a time or both, as a serial number: ISO dates, US month/day/year, "8 Dec 2026", "Dec 8, 2026", 24-hour and
 * AM/PM times. Null when it is not one. */
export function dateTimeFromText(text: string): number | null {
  let rest = text.trim(), days = 0, hasDate = false;
  const iso = /^(\d{4})([-/])(\d{1,2})\2(\d{1,2})(?:[T\s]+|$)/.exec(rest);
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})(?:\s+|$)/.exec(rest);
  const named = /^(\d{1,2})[\s-]+([A-Za-z]{3,9})[\s-,]+(\d{4}|\d{2})(?:\s+|$)/.exec(rest);
  const namedFirst = /^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})(?:\s+|$)/.exec(rest);
  const make = (year: number, month: number, day: number) => {
    if (month < 1 || month > 12 || day < 1 || day > 31 || year < 1900 || year > 9999) return null;
    const check = new Date(Date.UTC(year, month - 1, day));
    if (check.getUTCMonth() !== month - 1 && !(year === 1900 && month === 2 && day === 29)) return null;
    return dateSerial(year, month, day);
  };
  const monthOf = (name: string) => { const index = MONTHS.indexOf(name.slice(0, 3).toLowerCase()); return index >= 0 && (name.length === 3 || 'january february march april may june july august september october november december'.split(' ')[index] === name.toLowerCase()) ? index + 1 : -1; };
  // Two-digit years: 00-29 are 2000-2029, 30-99 are 1930-1999 (the suites' default cut-off).
  const fullYear = (text: string) => { const year = Number(text); return text.length === 2 ? (year < 30 ? 2000 + year : 1900 + year) : year; };
  let found: number | null = null;
  if (iso) { found = make(Number(iso[1]), Number(iso[3]), Number(iso[4])); rest = rest.slice(iso[0].length); }
  else if (us) { found = make(fullYear(us[3]), Number(us[1]), Number(us[2])); rest = rest.slice(us[0].length); }
  else if (named) { found = make(fullYear(named[3]), monthOf(named[2]), Number(named[1])); rest = rest.slice(named[0].length); }
  else if (namedFirst) { found = make(Number(namedFirst[3]), monthOf(namedFirst[1]), Number(namedFirst[2])); rest = rest.slice(namedFirst[0].length); }
  if (iso || us || named || namedFirst) { if (found === null) return null; days = found; hasDate = true; }
  if (!rest.trim()) return hasDate ? days : null;
  const time = /^(\d{1,2}):(\d{2})(?::(\d{2}(?:\.\d+)?))?\s*([AaPp][Mm])?(?:Z)?$/.exec(rest.trim());
  if (!time) return null;
  let hours = Number(time[1]);
  const minutes = Number(time[2]), seconds = Number(time[3] ?? 0);
  if (time[4]) { if (hours < 1 || hours > 12) return null; hours = hours % 12 + (/p/i.test(time[4]) ? 12 : 0); }
  if (minutes > 59 || seconds >= 60 || (!hasDate && hours > 9999) || (hasDate && hours > 23)) return null;
  return days + (hours * 3600 + minutes * 60 + seconds) / 86_400;
}

/** A value as a number, or the error it is (text that is not a number gives #VALUE!). */
export function toNumber(value: Scalar): number | FormulaError {
  if (value === null) return 0;
  if (typeof value === 'number') return value;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (isError(value)) return value;
  const number = numberFromText(value);
  // The reason quotes short text whole and names long text by its length, never a cut-off piece of it.
  return number === null ? errors.value(value.length <= 60 ? `“${value}” is not a number.` : `A text of ${value.length} characters is not a number.`) : number;
}

/** A value as text: numbers as General shows them (up to 15 significant digits), TRUE/FALSE in capitals, blank as "". */
export function toText(value: Scalar): string | FormulaError {
  if (value === null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (isError(value)) return value;
  return generalNumber(value);
}

/** A number as the General format writes it in text: 15 significant digits, no trailing zeros, E notation for very
 * large or very small numbers ("1E+20", "1.5E-11"). */
export function generalNumber(value: number): string {
  if (!Number.isFinite(value)) return '#NUM!';
  if (value === 0) return '0';
  const rounded = Number(value.toPrecision(15));
  const exponent = Math.floor(Math.log10(Math.abs(rounded)));
  if (exponent >= 15 || exponent < -9) {
    const [mantissa, power] = rounded.toExponential(14).split('e');
    const digits = mantissa.replace(/\.?0+$/, '');
    const sign = power.startsWith('-') ? '-' : '+';
    return `${digits}E${sign}${power.replace(/^[+-]/, '').padStart(2, '0')}`;
  }
  // Fixed notation without float noise: at most 15 significant digits.
  const decimals = Math.max(0, 14 - exponent);
  return rounded.toFixed(Math.min(decimals, 20)).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
}

/** A value as TRUE/FALSE: numbers are TRUE unless 0; "TRUE"/"FALSE" text counts; other text gives #VALUE!. */
export function toBoolean(value: Scalar): boolean | FormulaError {
  if (value === null) return false;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (isError(value)) return value;
  const upper = value.trim().toUpperCase();
  if (upper === 'TRUE') return true;
  if (upper === 'FALSE') return false;
  return errors.value(`“${value}” is not TRUE or FALSE.`);
}

const typeRank = (value: Exclude<Scalar, null | FormulaError>) => typeof value === 'number' ? 0 : typeof value === 'string' ? 1 : 2;
const collator = new Intl.Collator('en', { sensitivity: 'accent', numeric: false });
/** Compares two values as "=", "<" and ">" do: numbers before text before TRUE/FALSE; a blank equals 0, "" and FALSE;
 * text ignores case. -1, 0 or 1. Errors are handled by the caller. */
export function compareValues(a: Exclude<Scalar, FormulaError>, b: Exclude<Scalar, FormulaError>): number {
  if (a === null && b === null) return 0;
  if (a === null) a = typeof b === 'number' ? 0 : typeof b === 'string' ? '' : false;
  if (b === null) b = typeof a === 'number' ? 0 : typeof a === 'string' ? '' : false;
  const rankA = typeRank(a), rankB = typeRank(b);
  if (rankA !== rankB) return rankA < rankB ? -1 : 1;
  if (typeof a === 'string') { const order = collator.compare(a, b as string); return order < 0 ? -1 : order > 0 ? 1 : 0; }
  // Numbers compare at 15 significant digits, as the suites do (0.1+0.2 = 0.3 is TRUE).
  const x = typeof a === 'number' ? sig15(a) : Number(a), y = typeof b === 'number' ? sig15(b) : Number(b);
  return x < y ? -1 : x > y ? 1 : 0;
}
