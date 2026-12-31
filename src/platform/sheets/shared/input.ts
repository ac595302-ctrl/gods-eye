import { dateSerial, ERROR_CODES, FormulaError, type ErrorCode, type Scalar } from './formula/values';

/** What typed text becomes in a cell (F-407 C1b), used by the grid and by CSV files: numbers with grouping, currency,
 * percent and accounting negatives, dates and times in the common written forms, TRUE/FALSE, error values, and text.
 * A recognised form also gives the number format that shows it the way it was typed, as both suites do. Two choices
 * differ from the suites on purpose, so no data is lost: numbers with leading zeros (00123, an identifier) and numbers
 * with more than 15 digits (a card or account number) stay text. */

export type TypedInput = {
  value: Scalar;
  /** A number format that shows the value as typed (a date, a percent, a currency). */
  format?: string;
  /** For text starting with "=" when formulas are allowed: the formula without "=". */
  formula?: string;
  /** Why text that looks like a number stayed text. */
  keptAsText?: 'leading-zeros' | 'long-number' | 'formula-text';
};
export type TypedInputOptions = {
  /** Read text that starts with "=" as a formula (the grid) or keep it as text (data files). */
  formulas?: boolean;
  /** Read 03/04/2026 as 3 April (day first) instead of 4 March. */
  dayFirst?: boolean;
  /** The year for a date typed without one (3/15): this year by default. */
  year?: number;
};

const ERRORS = new Set<string>(ERROR_CODES);
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const monthOf = (word: string) => {
  const lower = word.toLowerCase();
  const index = MONTHS.findIndex(month => lower === month || (lower.length > 3 && 'january february march april may june july august september october november december'.split(' ')[MONTHS.indexOf(month)] === lower) || (lower === 'sept' && month === 'sep'));
  return index < 0 ? 0 : index + 1;
};
const fullYear = (text: string) => (text.length <= 2 ? (Number(text) < 30 ? 2000 : 1900) + Number(text) : Number(text));
const validDay = (year: number, month: number, day: number) => month >= 1 && month <= 12 && day >= 1 && day <= new Date(Date.UTC(year, month, 0)).getUTCDate();

/** A time of day "14:30", "14:30:15", "2:30 PM" as a fraction of a day and its format. */
function readTime(text: string): { fraction: number; format: string } | null {
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}(?:\.\d+)?))?\s*([AaPp][Mm])?$/.exec(text);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2]), second = Number(match[3] ?? 0), half = match[4]?.toUpperCase();
  if (minute > 59 || second >= 60) return null;
  if (half) { if (hour < 1 || hour > 12) return null; hour = (hour % 12) + (half === 'PM' ? 12 : 0); }
  else if (hour > 23) return null;
  const format = half ? (match[3] ? 'h:mm:ss AM/PM' : 'h:mm AM/PM') : match[3] ? 'h:mm:ss' : 'h:mm';
  return { fraction: (hour * 3600 + minute * 60 + second) / 86_400, format };
}

/** A calendar date in the written forms people type, with the format that shows it the same way. */
function readDate(text: string, options: TypedInputOptions): { serial: number; format: string } | null {
  let match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
  if (match) {
    const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
    return validDay(year, month, day) ? { serial: dateSerial(year, month, day), format: 'yyyy-mm-dd' } : null;
  }
  match = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?$/.exec(text);
  if (match) {
    const first = Number(match[1]), second = Number(match[2]);
    const year = match[3] ? fullYear(match[3]) : options.year ?? new Date().getUTCFullYear();
    const [month, day] = options.dayFirst ? [second, first] : [first, second];
    if (!validDay(year, month, day)) return null;
    const format = match[3] ? (options.dayFirst ? 'd/m/yyyy' : 'm/d/yyyy') : 'd-mmm';
    return { serial: dateSerial(year, month, day), format };
  }
  match = /^(\d{1,2})[- ]([A-Za-z]{3,9})\.?[- ](\d{2}|\d{4})$/.exec(text);
  if (match) {
    const month = monthOf(match[2]), day = Number(match[1]), year = fullYear(match[3]);
    if (!month || !validDay(year, month, day)) return null;
    return { serial: dateSerial(year, month, day), format: match[3].length === 2 ? 'd-mmm-yy' : 'd-mmm-yyyy' };
  }
  match = /^([A-Za-z]{3,9})\.? (\d{1,2}),? (\d{4})$/.exec(text);
  if (match) {
    const month = monthOf(match[1]), day = Number(match[2]), year = Number(match[3]);
    if (!month || !validDay(year, month, day)) return null;
    return { serial: dateSerial(year, month, day), format: match[1].length > 3 ? 'mmmm d, yyyy' : 'mmm d, yyyy' };
  }
  return null;
}

/** A plain number with optional grouping, decimals and exponent (no currency or percent): its value, decimals typed
 * and whether it was grouped, or null. */
function readPlainNumber(text: string): { value: number; decimals: number; grouped: boolean; digits: string } | null {
  const match = /^([+-]?)(\d{1,3}(?:,\d{3})+|\d+)?(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(text);
  if (!match || (match[2] === undefined && !match[3])) return null;
  const whole = (match[2] ?? '').replace(/,/g, '');
  const value = Number(`${match[1]}${whole || '0'}.${match[3] ?? ''}${match[4] !== undefined ? `e${match[4]}` : ''}`);
  if (!Number.isFinite(value)) return null;
  return { value, decimals: match[4] !== undefined ? -1 : (match[3] ?? '').length, grouped: (match[2] ?? '').includes(','), digits: `${whole}${match[3] ?? ''}` };
}

/** What typed text becomes in a cell. */
export function readTyped(raw: string, options: TypedInputOptions = {}): TypedInput {
  if (raw === '') return { value: null };
  // A leading apostrophe makes the rest text, as in both suites.
  if (raw.startsWith("'")) return { value: raw.slice(1) };
  if (raw.startsWith('=') && raw.length > 1) return options.formulas ? { value: null, formula: raw.slice(1) } : { value: raw, keptAsText: 'formula-text' };
  const text = raw.trim();
  if (!text) return { value: raw };
  const upper = text.toUpperCase();
  if (upper === 'TRUE' || upper === 'FALSE') return { value: upper === 'TRUE' };
  if (ERRORS.has(upper)) return { value: new FormulaError(upper as ErrorCode) };

  // Numbers: an accounting negative "(1,234)", a currency sign before or after, a percent sign after.
  let body = text, negative = false, currency: string | null = null, percent = false;
  if (/^\(.*\)$/.test(body)) { negative = true; body = body.slice(1, -1).trim(); }
  const lead = /^([+-]?)\s*([$€£¥])\s*(.*)$/.exec(body);
  if (lead) { currency = lead[2]; body = `${lead[1]}${lead[3]}`; }
  else { const trail = /^(.*?)\s*([€£¥$])$/.exec(body); if (trail && trail[1]) { currency = trail[2]; body = trail[1]; } }
  if (body.endsWith('%')) { percent = true; body = body.slice(0, -1).trim(); }
  const number = readPlainNumber(body);
  if (number && !(negative && body.startsWith('-'))) {
    if (/^[+-]?0\d/.test(body) && !currency && !percent && number.decimals <= 0 && !number.grouped) return { value: raw, keptAsText: 'leading-zeros' };
    if (number.digits.replace(/^0+/, '').length > 15 && number.decimals !== -1) return { value: raw, keptAsText: 'long-number' };
    let value = negative ? -number.value : number.value;
    const decimals = Math.max(0, number.decimals);
    const places = decimals ? `.${'0'.repeat(decimals)}` : '';
    if (percent) { value /= 100; return { value, format: `0${places}%` }; }
    if (currency) {
      const symbol = currency === '$' ? '"$"' : currency;
      const leading = lead !== null;
      const shown = `#,##0${places}`;
      const positive = leading ? `${symbol}${shown}` : `${shown} ${symbol}`;
      return { value, format: negative ? `${positive}_);(${positive})` : positive };
    }
    if (number.decimals === -1) return { value, format: '0.00E+00' };
    if (number.grouped) return { value, format: `#,##0${places}` };
    if (negative) return { value, format: `0${places}_);(0${places})` };
    return { value };
  }
  // A mixed fraction "1 1/2".
  const fraction = /^([+-]?)(\d+) (\d+)\/(\d+)$/.exec(text);
  if (fraction && Number(fraction[4]) > 0 && Number(fraction[3]) < Number(fraction[4])) {
    const value = Number(fraction[2]) + Number(fraction[3]) / Number(fraction[4]);
    return { value: fraction[1] === '-' ? -value : value, format: '# ?/?' };
  }
  // A date, a time, or a date with a time.
  const time = readTime(text);
  if (time) return { value: time.fraction, format: time.format };
  const split = /^(.+?)(?:T| +)(\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:\s*[AaPp][Mm])?)$/.exec(text);
  if (split) {
    const date = readDate(split[1], options), clock = readTime(split[2]);
    if (date && clock) return { value: date.serial + clock.fraction, format: `${date.format === 'yyyy-mm-dd' ? 'yyyy-mm-dd' : date.format} ${clock.format.replace(/^h/, date.format === 'yyyy-mm-dd' ? 'hh' : 'h')}` };
  }
  const date = readDate(text, options);
  if (date) return { value: date.serial, format: date.format };
  return { value: raw };
}
