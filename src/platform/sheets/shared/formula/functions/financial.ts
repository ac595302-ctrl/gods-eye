import { flat, gridOf, numberArg, numbersOf, numeric, optional } from '../args';
import { defineFunctions, type EvalContext } from '../evaluate';
import { roundTo } from '../numbers';
import { errors, FormulaError, isError, type EvalValue, type Scalar } from '../values';

/** Financial functions (F-407 C1). Cash paid out is negative and cash received positive, as in both suites; `type`
 * 0 means payments at the end of each period, 1 at the start. */

const growth = (rate: number, periods: number) => Math.pow(1 + rate, periods);
export function fv(rate: number, nper: number, pmt: number, pv: number, type: number): number {
  if (rate === 0) return -(pv + pmt * nper);
  const g = growth(rate, nper);
  return -(pv * g + pmt * (1 + rate * type) * (g - 1) / rate);
}
export function pv(rate: number, nper: number, pmt: number, fvValue: number, type: number): number {
  if (rate === 0) return -(fvValue + pmt * nper);
  const g = growth(rate, nper);
  return -(fvValue + pmt * (1 + rate * type) * (g - 1) / rate) / g;
}
export function pmt(rate: number, nper: number, pvValue: number, fvValue: number, type: number): number {
  if (rate === 0) return -(pvValue + fvValue) / nper;
  const g = growth(rate, nper);
  return -(rate * (fvValue + pvValue * g)) / ((1 + rate * type) * (g - 1));
}
function ipmt(rate: number, per: number, nper: number, pvValue: number, fvValue: number, type: number): number {
  const payment = pmt(rate, nper, pvValue, fvValue, type);
  const balance = per === 1 ? (type === 1 ? 0 : -pvValue) : (type === 1 ? fv(rate, per - 2, payment, pvValue, 1) - payment : fv(rate, per - 1, payment, pvValue, 0));
  return balance * rate;
}
/** Any type other than 0 counts as 1 (payments at the start). */
const typeOf = (type: number) => (type !== 0 ? 1 : 0);
const finiteOr = (value: number, reason: string): number | FormulaError => Number.isFinite(value) ? value : errors.num(reason);

/** Newton's method with a bisection fallback on [−0.9999, 10] for a rate where f(rate) = 0. */
function solveRate(f: (r: number) => number, df: (r: number) => number, guess: number): number | FormulaError {
  let r = guess;
  for (let i = 0; i < 100; i++) {
    const value = f(r), slope = df(r);
    if (!Number.isFinite(value) || !Number.isFinite(slope) || slope === 0) break;
    const next = r - value / slope;
    if (Math.abs(next - r) < 1e-10) return next;
    r = next;
    if (r <= -1) r = -0.999999;
  }
  // Bisection over a sign change, if there is one.
  let low = -0.999999, high = 10, fl = f(low), fh = f(high);
  if (!Number.isFinite(fl) || !Number.isFinite(fh) || Math.sign(fl) === Math.sign(fh)) return errors.num('The rate did not converge; try another guess.');
  for (let i = 0; i < 300; i++) {
    const mid = (low + high) / 2, fm = f(mid);
    if (Math.abs(fm) < 1e-12 || high - low < 1e-14) return mid;
    if (Math.sign(fm) === Math.sign(fl)) { low = mid; fl = fm; } else { high = mid; fh = fm; }
  }
  return (low + high) / 2;
}

/** Cash flows (numbers only) and their dates, for XNPV and XIRR. */
function datedFlows(valuesArg: EvalValue, datesArg: EvalValue, ctx: EvalContext): { values: number[]; days: number[] } | FormulaError {
  const valueGrid = gridOf(valuesArg, ctx), dateGrid = gridOf(datesArg, ctx);
  if (isError(valueGrid)) return valueGrid; if (isError(dateGrid)) return dateGrid;
  const values = flat(valueGrid), dates = flat(dateGrid);
  if (values.length !== dates.length) return errors.num('There must be one date for each value.');
  const outValues: number[] = [], days: number[] = [];
  for (let i = 0; i < values.length; i++) {
    const v = values[i], d = dates[i];
    if (isError(v)) return v; if (isError(d)) return d;
    if (typeof v !== 'number' || typeof d !== 'number') return errors.value('Values and dates must be numbers.');
    if (d < 0) return errors.num('A date is before 1900.');
    outValues.push(v); days.push(Math.floor(d));
  }
  if (days.some(day => day < days[0])) return errors.num('A date is before the first date.');
  return { values: outValues, days };
}
const hasBothSigns = (values: number[]) => values.some(v => v > 0) && values.some(v => v < 0);

function depreciationDb(cost: number, salvage: number, life: number, period: number, month: number): Scalar {
  if (cost < 0 || salvage < 0 || life <= 0 || period <= 0 || month < 1 || month > 12 || period > life + (month < 12 ? 1 : 0)) return errors.num('DB needs positive cost, life and period, and 1-12 months.');
  if (cost === 0) return 0;
  const rate = roundTo(1 - Math.pow(salvage / cost, 1 / life), 3, 'half');
  let total = 0, depreciation = 0;
  for (let p = 1; p <= Math.trunc(period); p++) {
    if (p === 1) depreciation = cost * rate * month / 12;
    else if (p === Math.trunc(life) + 1) depreciation = (cost - total) * rate * (12 - month) / 12;
    else depreciation = (cost - total) * rate;
    total += depreciation;
  }
  return depreciation;
}
function depreciationDdb(cost: number, salvage: number, life: number, period: number, factor: number): Scalar {
  if (cost < 0 || salvage < 0 || life <= 0 || period <= 0 || factor <= 0 || period > life) return errors.num('DDB needs positive cost, life, period and factor, with the period within the life.');
  let total = 0, depreciation = 0;
  for (let p = 1; p <= Math.ceil(period); p++) {
    depreciation = Math.max(0, Math.min((cost - total) * factor / life, cost - salvage - total));
    total += depreciation;
  }
  return depreciation;
}

defineFunctions({
  FV: { min: 3, max: 5, call: numeric((rate, nper, payment, present = 0, type = 0) => finiteOr(fv(rate, nper, payment, present, typeOf(type)), 'The future value is not a finite number.')) },
  PV: { min: 3, max: 5, call: numeric((rate, nper, payment, future = 0, type = 0) => finiteOr(pv(rate, nper, payment, future, typeOf(type)), 'The present value is not a finite number.')) },
  PMT: { min: 3, max: 5, call: numeric((rate, nper, present, future = 0, type = 0) => nper === 0 ? errors.num('The number of periods cannot be 0.') : finiteOr(pmt(rate, nper, present, future, typeOf(type)), 'The payment is not a finite number.')) },
  NPER: { min: 3, max: 5, call: numeric((rate, payment, present, future = 0, type = 0) => {
    const t = typeOf(type);
    if (rate === 0) return payment === 0 ? errors.num('With no rate and no payment there is no number of periods.') : -(present + future) / payment;
    const numerator = payment * (1 + rate * t) - future * rate, denominator = payment * (1 + rate * t) + present * rate;
    if (numerator / denominator <= 0) return errors.num('These values never reach the future value.');
    return Math.log(numerator / denominator) / Math.log(1 + rate);
  }) },
  RATE: { min: 3, max: 6, call: numeric((nper, payment, present, future = 0, type = 0, guess = 0.1) => {
    const t = typeOf(type);
    const f = (r: number) => r === 0 ? present + payment * nper + future : present * growth(r, nper) + payment * (1 + r * t) * (growth(r, nper) - 1) / r + future;
    const df = (r: number) => (f(r + 1e-7) - f(r - 1e-7)) / 2e-7;
    return solveRate(f, df, guess);
  }) },
  IPMT: { min: 4, max: 6, call: numeric((rate, per, nper, present, future = 0, type = 0) => per < 1 || per > nper ? errors.num('The period must be from 1 to the number of periods.') : finiteOr(ipmt(rate, per, nper, present, future, typeOf(type)), 'The interest is not a finite number.')) },
  PPMT: { min: 4, max: 6, call: numeric((rate, per, nper, present, future = 0, type = 0) => per < 1 || per > nper ? errors.num('The period must be from 1 to the number of periods.') : finiteOr(pmt(rate, nper, present, future, typeOf(type)) - ipmt(rate, per, nper, present, future, typeOf(type)), 'The principal is not a finite number.')) },
  CUMIPMT: { min: 6, max: 6, call: numeric((rate, nper, present, start, end, type) => cumulative(rate, nper, present, start, end, type, true)) },
  CUMPRINC: { min: 6, max: 6, call: numeric((rate, nper, present, start, end, type) => cumulative(rate, nper, present, start, end, type, false)) },
  ISPMT: { min: 4, max: 4, call: numeric((rate, per, nper, present) => nper === 0 ? errors.div0('The number of periods cannot be 0.') : present * rate * (per / nper - 1)) },
  NPV: { min: 2, max: 255, call: (args, ctx) => {
    const rate = numberArg(args[0], ctx);
    if (isError(rate)) return rate;
    if (rate === -1) return errors.div0('A rate of −100 % divides by zero.');
    const values = numbersOf(args.slice(1), ctx);
    if (isError(values)) return values;
    return values.reduce((total, value, i) => total + value / growth(rate, i + 1), 0);
  } },
  XNPV: { min: 3, max: 3, call: (args, ctx) => {
    const rate = numberArg(args[0], ctx);
    if (isError(rate)) return rate;
    if (rate <= -1) return errors.num('The rate must be above −100 %.');
    const flows = datedFlows(args[1], args[2], ctx);
    if (isError(flows)) return flows;
    return flows.values.reduce((total, value, i) => total + value / growth(rate, (flows.days[i] - flows.days[0]) / 365), 0);
  } },
  IRR: { min: 1, max: 2, call: (args, ctx) => {
    const values = numbersOf([args[0]], ctx);
    if (isError(values)) return values;
    if (!hasBothSigns(values)) return errors.num('IRR needs at least one positive and one negative value.');
    const guess = optional(args, 1, v => numberArg(v, ctx), 0.1);
    if (isError(guess)) return guess;
    const f = (r: number) => values.reduce((total, value, i) => total + value / growth(r, i), 0);
    const df = (r: number) => values.reduce((total, value, i) => total - i * value / growth(r, i + 1), 0);
    return solveRate(f, df, guess);
  } },
  XIRR: { min: 2, max: 3, call: (args, ctx) => {
    const flows = datedFlows(args[0], args[1], ctx);
    if (isError(flows)) return flows;
    if (!hasBothSigns(flows.values)) return errors.num('XIRR needs at least one positive and one negative value.');
    const guess = optional(args, 2, v => numberArg(v, ctx), 0.1);
    if (isError(guess)) return guess;
    const years = flows.days.map(d => (d - flows.days[0]) / 365);
    const f = (r: number) => flows.values.reduce((total, value, i) => total + value / growth(r, years[i]), 0);
    const df = (r: number) => flows.values.reduce((total, value, i) => total - years[i] * value / growth(r, years[i] + 1), 0);
    return solveRate(f, df, guess);
  } },
  MIRR: { min: 3, max: 3, call: (args, ctx) => {
    const values = numbersOf([args[0]], ctx);
    if (isError(values)) return values;
    const financeRate = numberArg(args[1], ctx), reinvestRate = numberArg(args[2], ctx);
    if (isError(financeRate)) return financeRate; if (isError(reinvestRate)) return reinvestRate;
    if (!hasBothSigns(values)) return errors.div0('MIRR needs at least one positive and one negative value.');
    const n = values.length;
    const positive = values.reduce((total, value, i) => total + (value > 0 ? value / growth(reinvestRate, i) : 0), 0);
    const negative = values.reduce((total, value, i) => total + (value < 0 ? value / growth(financeRate, i) : 0), 0);
    return Math.pow(-positive * growth(reinvestRate, n - 1) / negative, 1 / (n - 1)) - 1;
  } },
  SLN: { min: 3, max: 3, call: numeric((cost, salvage, life) => life === 0 ? errors.div0('The life cannot be 0.') : (cost - salvage) / life) },
  SYD: { min: 4, max: 4, call: numeric((cost, salvage, life, per) => life <= 0 || per <= 0 || per > life ? errors.num('SYD needs a positive life and a period within it.') : (cost - salvage) * (life - per + 1) * 2 / (life * (life + 1))) },
  DB: { min: 4, max: 5, call: numeric((cost, salvage, life, period, month = 12) => depreciationDb(cost, salvage, life, period, Math.trunc(month))) },
  DDB: { min: 4, max: 5, call: numeric((cost, salvage, life, period, factor = 2) => depreciationDdb(cost, salvage, life, period, factor)) },
  EFFECT: { min: 2, max: 2, call: numeric((nominal, npery) => { const n = Math.trunc(npery); return nominal <= 0 || n < 1 ? errors.num('EFFECT needs a positive rate and 1 or more periods a year.') : growth(nominal / n, n) - 1; }) },
  NOMINAL: { min: 2, max: 2, call: numeric((effect, npery) => { const n = Math.trunc(npery); return effect <= 0 || n < 1 ? errors.num('NOMINAL needs a positive rate and 1 or more periods a year.') : n * (Math.pow(1 + effect, 1 / n) - 1); }) },
  FVSCHEDULE: { min: 2, max: 2, call: (args, ctx) => {
    const principal = numberArg(args[0], ctx);
    if (isError(principal)) return principal;
    const grid = gridOf(args[1], ctx);
    if (isError(grid)) return grid;
    let total = principal;
    for (const rate of flat(grid)) {
      if (isError(rate)) return rate;
      if (rate === null) continue;
      if (typeof rate !== 'number') return errors.value('The schedule must hold numbers.');
      total *= 1 + rate;
    }
    return total;
  } },
  PDURATION: { min: 3, max: 3, call: numeric((rate, present, future) => rate <= 0 || present <= 0 || future <= 0 ? errors.num('PDURATION needs a positive rate and values.') : (Math.log(future) - Math.log(present)) / Math.log(1 + rate)) },
  RRI: { min: 3, max: 3, call: numeric((nper, present, future) => nper <= 0 || present === 0 ? errors.num('RRI needs a positive number of periods and a present value.') : Math.pow(future / present, 1 / nper) - 1) },
});

function cumulative(rate: number, nper: number, present: number, start: number, end: number, type: number, interest: boolean): Scalar {
  const s = Math.ceil(start), e = Math.floor(end);
  if (rate <= 0 || nper <= 0 || present <= 0 || s < 1 || e < s || e > nper || (type !== 0 && type !== 1)) return errors.num('Check the rate, periods, present value, start, end and type.');
  let total = 0;
  for (let per = s; per <= e; per++) {
    const i = ipmt(rate, per, nper, present, 0, type);
    total += interest ? i : pmt(rate, nper, present, 0, type) - i;
  }
  return total;
}
