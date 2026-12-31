import { flat, gridOf, lifted, numberArg, numeric, optional, scalarArg } from '../args';
import { dateTimeFromText, toNumber, toText } from '../coerce';
import { defineFunctions, type EvalContext } from '../evaluate';
import { dateSerial, errors, FormulaError, isError, serialParts, serialSeconds, type EvalValue, type Scalar } from '../values';

/** Date and time functions (F-407 C1) in the 1900 date system. A date is a serial number of days; its fraction is
 * the time of day. Text that reads as a date counts as one. */

const LAST_SERIAL = 2_958_465; // 9999-12-31
const dateOk = (serial: number) => serial >= 0 && serial <= LAST_SERIAL + 0.99999;
const badDate = () => errors.num('The date is outside 1900-01-01 to 9999-12-31.');
const isLeap = (year: number) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
const monthDays = (year: number, month: number) => month === 2 ? (isLeap(year) || year === 1900 ? 29 : 28) : [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];

/** A date argument as a whole serial day, or the error. */
function day(value: Scalar): number | FormulaError {
  const n = toNumber(value);
  if (isError(n)) return n;
  return dateOk(n) ? Math.floor(n) : badDate();
}
/** DATE's rules: years 0-1899 add 1900, months and days roll over. */
function makeDate(year: number, month: number, dayOfMonth: number): number | FormulaError {
  let y = Math.trunc(year);
  if (y < 0 || y >= 10000) return errors.num('The year must be from 0 to 9999.');
  if (y < 1900) y += 1900;
  const serial = dateSerial(y, Math.trunc(month), Math.trunc(dayOfMonth));
  return dateOk(serial) ? serial : badDate();
}
/** Adds months, keeping the day but not past the month's end (EDATE, EOMONTH). */
function addMonths(serial: number, months: number, endOfMonth: boolean): number | FormulaError {
  const { year, month, day: d } = serialParts(serial);
  const total = year * 12 + (month - 1) + Math.trunc(months);
  const y = Math.floor(total / 12), m = total % 12 + 1;
  if (y < 1900 || y > 9999) return badDate();
  const last = monthDays(y, m);
  const result = dateSerial(y, m, endOfMonth ? last : Math.min(d, last));
  return dateOk(result) ? result : badDate();
}

/** WEEKDAY's return types: which day is 1 and whether numbering starts at 0. */
const WEEKDAY_TYPES: Record<number, { first: number; zero: boolean }> = {
  1: { first: 1, zero: false }, 2: { first: 2, zero: false }, 3: { first: 2, zero: true },
  11: { first: 2, zero: false }, 12: { first: 3, zero: false }, 13: { first: 4, zero: false }, 14: { first: 5, zero: false },
  15: { first: 6, zero: false }, 16: { first: 7, zero: false }, 17: { first: 1, zero: false },
};
/** Sunday = 1 … Saturday = 7 for a serial (the 1900 system counts 1900-01-01 as a Sunday). */
const weekdayOf = (serial: number) => serialParts(serial).weekday;

function isoWeek(serial: number): number {
  const { year } = serialParts(serial);
  // The Monday of ISO week 1 is the Monday on or before 4 January.
  const mondayOfWeekOne = (y: number) => { const jan4 = dateSerial(y, 1, 4); return jan4 - ((weekdayOf(jan4) + 5) % 7); };
  let start = mondayOfWeekOne(year + 1);
  if (serial >= start) return 1;
  start = mondayOfWeekOne(year);
  if (serial < start) start = mondayOfWeekOne(year - 1);
  return Math.floor((serial - start) / 7) + 1;
}

/** A weekend as seven flags, Monday first (NETWORKDAYS.INTL, WORKDAY.INTL). */
function weekendMask(value: Scalar | undefined): boolean[] | FormulaError {
  if (value === undefined || value === null) return [false, false, false, false, false, true, true];
  if (typeof value === 'string') {
    if (!/^[01]{7}$/.test(value)) return errors.value('A weekend string has seven 0s and 1s, Monday first.');
    if (value === '1111111') return errors.value('Every day cannot be a weekend.');
    return [...value].map(char => char === '1');
  }
  const n = toNumber(value);
  if (isError(n)) return n;
  const code = Math.trunc(n);
  const mask = new Array(7).fill(false);
  if (code >= 1 && code <= 7) { mask[(code + 4) % 7] = true; mask[(code + 5) % 7] = true; return mask; }
  if (code >= 11 && code <= 17) { mask[(code - 11 + 6) % 7] = true; return mask; }
  return errors.num('The weekend number is not one of 1-7 or 11-17.');
}
/** Monday = 0 … Sunday = 6. */
const mondayIndex = (serial: number) => (weekdayOf(serial) + 5) % 7;

function holidays(value: EvalValue | undefined, ctx: EvalContext): Set<number> | FormulaError {
  const out = new Set<number>();
  if (value === undefined || value === null) return out;
  const grid = gridOf(value, ctx);
  if (isError(grid)) return grid;
  for (const cell of flat(grid)) {
    if (cell === null) continue;
    const d = day(cell);
    if (isError(d)) return d;
    out.add(d);
  }
  return out;
}

function networkDays(start: number, end: number, mask: boolean[], off: Set<number>): number {
  const sign = end >= start ? 1 : -1;
  const [a, b] = sign > 0 ? [start, end] : [end, start];
  let count = 0;
  // Whole weeks first, then the days left over.
  const workPerWeek = mask.filter(flag => !flag).length;
  const span = b - a + 1;
  const weeks = Math.floor(span / 7);
  count += weeks * workPerWeek;
  for (let d = a + weeks * 7; d <= b; d++) if (!mask[mondayIndex(d)]) count++;
  for (const holiday of off) if (holiday >= a && holiday <= b && !mask[mondayIndex(holiday)]) count--;
  return sign * count;
}
function workday(start: number, days: number, mask: boolean[], off: Set<number>): number | FormulaError {
  if (mask.every(Boolean)) return errors.value('Every day is a weekend.');
  let d = start, left = Math.trunc(days);
  const step = left >= 0 ? 1 : -1;
  while (left !== 0) {
    d += step;
    if (d < 0 || d > LAST_SERIAL) return badDate();
    if (!mask[mondayIndex(d)] && !off.has(d)) left -= step;
  }
  return d;
}

/** DAYS360 with the US (NASD) rules or the European ones. */
function days360(start: number, end: number, european: boolean): number {
  const a = serialParts(start), b = serialParts(end);
  let d1 = a.day, d2 = b.day;
  if (european) { d1 = Math.min(d1, 30); d2 = Math.min(d2, 30); }
  else {
    const lastOfFeb = (p: { year: number; month: number; day: number }) => p.month === 2 && p.day === monthDays(p.year, 2);
    if (lastOfFeb(a)) d1 = 30;
    if (d1 === 31) d1 = 30;
    if (d2 === 31 && d1 >= 30) d2 = 30;
  }
  return (b.year - a.year) * 360 + (b.month - a.month) * 30 + (d2 - d1);
}

/** YEARFRAC's day-count bases: 0 US 30/360, 1 actual/actual, 2 actual/360, 3 actual/365, 4 European 30/360. */
export function yearFraction(startValue: number, endValue: number, basis: number): number | FormulaError {
  let start = Math.floor(startValue), end = Math.floor(endValue);
  if (start > end) [start, end] = [end, start];
  const a = serialParts(start), b = serialParts(end);
  switch (basis) {
    case 0: {
      let d1 = a.day, d2 = b.day;
      const lastFebA = a.month === 2 && a.day === monthDays(a.year, 2), lastFebB = b.month === 2 && b.day === monthDays(b.year, 2);
      if (lastFebA && lastFebB) d2 = 30;
      if (lastFebA) d1 = 30;
      if (d2 === 31 && d1 >= 30) d2 = 30;
      if (d1 === 31) d1 = 30;
      return ((b.year - a.year) * 360 + (b.month - a.month) * 30 + (d2 - d1)) / 360;
    }
    case 1: {
      const days = end - start;
      if (a.year === b.year) return days / (isLeap(a.year) ? 366 : 365);
      const oneYearLater = (() => { const r = addMonths(start, 12, false); return isError(r) ? Infinity : r; })();
      if (end <= oneYearLater) {
        const febA = isLeap(a.year) && start <= dateSerial(a.year, 2, 29);
        const febB = isLeap(b.year) && end >= dateSerial(b.year, 2, 29);
        return days / (febA || febB ? 366 : 365);
      }
      const years = b.year - a.year + 1;
      const total = dateSerial(b.year + 1, 1, 1) - dateSerial(a.year, 1, 1);
      return days / (total / years);
    }
    case 2: return (end - start) / 360;
    case 3: return (end - start) / 365;
    case 4: return days360(start, end, true) / 360;
    default: return errors.num('The basis must be 0 to 4.');
  }
}

function dateDif(start: number, end: number, unit: string): number | FormulaError {
  if (start > end) return errors.num('The start date is after the end date.');
  const a = serialParts(start), b = serialParts(end);
  const months = (b.year - a.year) * 12 + (b.month - a.month) - (b.day < a.day ? 1 : 0);
  switch (unit.toUpperCase()) {
    case 'Y': return Math.floor(months / 12);
    case 'M': return months;
    case 'D': return end - start;
    case 'MD':
      // Both suites compute this as the end date less the start's day in the month before the end month, so it can
      // be negative after a long month (31 January to 1 March gives −2).
      return b.day >= a.day ? b.day - a.day : end - dateSerial(b.year, b.month - 1, a.day);
    case 'YM': return months % 12;
    case 'YD': {
      let anniversary = dateSerial(b.year, a.month, Math.min(a.day, monthDays(b.year, a.month)));
      if (anniversary > end) anniversary = dateSerial(b.year - 1, a.month, Math.min(a.day, monthDays(b.year - 1, a.month)));
      return end - anniversary;
    }
    default: return errors.num('The unit must be Y, M, D, MD, YM or YD.');
  }
}

/** A date function of single values, lifted over arrays, each value read as a date. */
const dateFn = (f: (...days: number[]) => Scalar) => (args: EvalValue[], ctx: EvalContext) => lifted(args, ctx, (...values) => {
  const days: number[] = [];
  for (const value of values) { const d = day(value); if (isError(d)) return d; days.push(d); }
  return f(...days);
});
const timePart = (value: Scalar): number | FormulaError => {
  const n = toNumber(value);
  if (isError(n)) return n;
  return n < 0 ? errors.num('A time cannot be negative.') : serialSeconds(n);
};

defineFunctions({
  DATE: { min: 3, max: 3, call: numeric((y, m, d) => makeDate(y, m, d)) },
  DATEVALUE: { min: 1, max: 1, call: (args, ctx) => lifted(args, ctx, value => {
    const text = toText(value);
    if (isError(text)) return text;
    if (typeof value !== 'string') return errors.value('DATEVALUE needs a date written as text.');
    const serial = dateTimeFromText(text);
    return serial === null ? errors.value(`“${text}” is not a date.`) : Math.floor(serial);
  }) },
  TIME: { min: 3, max: 3, call: numeric((h, m, s) => {
    const seconds = Math.trunc(h) * 3600 + Math.trunc(m) * 60 + Math.trunc(s);
    if (h > 32767 || seconds < 0) return errors.num('The time is outside what TIME can make.');
    return (seconds % 86_400) / 86_400;
  }) },
  TIMEVALUE: { min: 1, max: 1, call: (args, ctx) => lifted(args, ctx, value => {
    if (typeof value !== 'string') return errors.value('TIMEVALUE needs a time written as text.');
    const serial = dateTimeFromText(value);
    return serial === null ? errors.value(`“${value}” is not a time.`) : serial - Math.floor(serial);
  }) },
  TODAY: { min: 0, max: 0, volatile: true, call: (_args, ctx) => Math.floor(ctx.now()) },
  NOW: { min: 0, max: 0, volatile: true, call: (_args, ctx) => ctx.now() },
  YEAR: { min: 1, max: 1, call: dateFn(d => serialParts(d).year) },
  MONTH: { min: 1, max: 1, call: dateFn(d => serialParts(d).month) },
  DAY: { min: 1, max: 1, call: dateFn(d => serialParts(d).day) },
  HOUR: { min: 1, max: 1, call: (args, ctx) => lifted(args, ctx, value => { const s = timePart(value); return isError(s) ? s : Math.floor(s / 3600); }) },
  MINUTE: { min: 1, max: 1, call: (args, ctx) => lifted(args, ctx, value => { const s = timePart(value); return isError(s) ? s : Math.floor(s / 60) % 60; }) },
  SECOND: { min: 1, max: 1, call: (args, ctx) => lifted(args, ctx, value => { const s = timePart(value); return isError(s) ? s : s % 60; }) },
  WEEKDAY: { min: 1, max: 2, call: (args, ctx) => lifted(args, ctx, (value, typeValue = 1) => {
    const d = day(value); if (isError(d)) return d;
    const type = toNumber(typeValue); if (isError(type)) return type;
    const rule = WEEKDAY_TYPES[Math.trunc(type)];
    if (!rule) return errors.num('The return type must be 1, 2, 3 or 11-17.');
    const position = (weekdayOf(d) - rule.first + 7) % 7;
    return rule.zero ? position : position + 1;
  }) },
  WEEKNUM: { min: 1, max: 2, call: (args, ctx) => lifted(args, ctx, (value, typeValue = 1) => {
    const d = day(value); if (isError(d)) return d;
    const type = toNumber(typeValue); if (isError(type)) return type;
    const t = Math.trunc(type);
    if (t === 21) return isoWeek(d);
    const first = t === 1 ? 1 : t === 2 ? 2 : t >= 11 && t <= 17 ? WEEKDAY_TYPES[t].first : 0;
    if (!first) return errors.num('The return type must be 1, 2, 11-17 or 21.');
    const jan1 = dateSerial(serialParts(d).year, 1, 1);
    const offset = (weekdayOf(jan1) - first + 7) % 7;
    return Math.floor((d - jan1 + offset) / 7) + 1;
  }) },
  ISOWEEKNUM: { min: 1, max: 1, call: dateFn(d => isoWeek(d)) },
  EDATE: { min: 2, max: 2, call: (args, ctx) => lifted(args, ctx, (start, months) => { const d = day(start); if (isError(d)) return d; const m = toNumber(months); return isError(m) ? m : addMonths(d, m, false); }) },
  EOMONTH: { min: 2, max: 2, call: (args, ctx) => lifted(args, ctx, (start, months) => { const d = day(start); if (isError(d)) return d; const m = toNumber(months); return isError(m) ? m : addMonths(d, m, true); }) },
  DATEDIF: { min: 3, max: 3, call: (args, ctx) => lifted(args, ctx, (start, end, unit) => {
    const a = day(start), b = day(end); if (isError(a)) return a; if (isError(b)) return b;
    const u = toText(unit); return isError(u) ? u : dateDif(a, b, u);
  }) },
  DAYS: { min: 2, max: 2, call: dateFn((end, start) => end - start) },
  DAYS360: { min: 2, max: 3, call: (args, ctx) => lifted(args, ctx, (start, end, method = false) => {
    const a = day(start), b = day(end); if (isError(a)) return a; if (isError(b)) return b;
    return days360(a, b, Boolean(method) && method !== 0);
  }) },
  NETWORKDAYS: { min: 2, max: 3, call: (args, ctx) => {
    const a = day(scalarArg(args[0], ctx)), b = day(scalarArg(args[1], ctx));
    if (isError(a)) return a; if (isError(b)) return b;
    const off = holidays(args[2], ctx); if (isError(off)) return off;
    return networkDays(a, b, [false, false, false, false, false, true, true], off);
  } },
  'NETWORKDAYS.INTL': { min: 2, max: 4, call: (args, ctx) => {
    const a = day(scalarArg(args[0], ctx)), b = day(scalarArg(args[1], ctx));
    if (isError(a)) return a; if (isError(b)) return b;
    const mask = weekendMask(args.length > 2 ? scalarArg(args[2], ctx) : undefined); if (isError(mask)) return mask;
    const off = holidays(args[3], ctx); if (isError(off)) return off;
    return networkDays(a, b, mask, off);
  } },
  WORKDAY: { min: 2, max: 3, call: (args, ctx) => {
    const a = day(scalarArg(args[0], ctx)); if (isError(a)) return a;
    const n = numberArg(args[1], ctx); if (isError(n)) return n;
    const off = holidays(args[2], ctx); if (isError(off)) return off;
    return workday(a, n, [false, false, false, false, false, true, true], off);
  } },
  'WORKDAY.INTL': { min: 2, max: 4, call: (args, ctx) => {
    const a = day(scalarArg(args[0], ctx)); if (isError(a)) return a;
    const n = numberArg(args[1], ctx); if (isError(n)) return n;
    const mask = weekendMask(args.length > 2 ? scalarArg(args[2], ctx) : undefined); if (isError(mask)) return mask;
    const off = holidays(args[3], ctx); if (isError(off)) return off;
    return workday(a, n, mask, off);
  } },
  YEARFRAC: { min: 2, max: 3, call: (args, ctx) => {
    const a = day(scalarArg(args[0], ctx)), b = day(scalarArg(args[1], ctx));
    if (isError(a)) return a; if (isError(b)) return b;
    const basis = optional(args, 2, v => numberArg(v, ctx), 0); if (isError(basis)) return basis;
    return yearFraction(a, b, Math.trunc(basis));
  } },
});
