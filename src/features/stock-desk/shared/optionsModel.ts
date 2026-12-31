import { onOrBeforeTradingDay } from './marketCalendar';
/** Options model (adaptation plan, "options", 24 Nov 2026). No free real-time option quotes exist, so Stock Desk prices
 * options with the Black–Scholes–Merton model from inputs it can source and state: the underlying's real-time price, a
 * rate from the dated Treasury curve, the volatility the operator enters (realized volatility from daily closes is shown
 * as a reference) and an entered dividend yield. Every output is a model value, never a market quote or a probability.
 * European exercise; 100 shares per contract; no fees. */
export type OptionKind = 'call' | 'put';
export type StrategyLeg = { id: string; kind: OptionKind | 'stock'; side: 'long' | 'short'; quantity: number; strike?: number; expiry?: string };
export type Greeks = { delta: number; gamma: number; theta: number; vega: number; rho: number };
export type ModelInputs = { spot: number; volatility: number; dividendYield: number; now: number; rate: (years: number) => number };

export const CONTRACT_SHARES = 100;
const YEAR_MS = 365 * 86_400_000;
const NEW_YORK_HOUR = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' });
/** Options stop trading at the US close: 16:00 New York (20:00 UTC in summer time, 21:00 in winter). A monthly expiry
 * whose third Friday is a market holiday is the trading day before (monthlyExpiry). */
export const expiryTime = (date: string) => {
  for (const hour of [20, 21]) { const at = Date.parse(`${date}T${hour}:00:00Z`); if (Number(NEW_YORK_HOUR.format(at)) === 16) return at; }
  return Date.parse(`${date}T21:00:00Z`);
};
export const yearsTo = (date: string, now: number) => Math.max(0, (expiryTime(date) - now) / YEAR_MS);

/** Standard normal density, and its distribution by Hart's algorithm 5666 as given by West (2005, "Better approximations
 * to cumulative normal functions"): double precision, so model greeks agree with the prices they come from. */
export const normPdf = (x: number) => Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI);
export function normCdf(x: number) {
  const z = Math.abs(x);
  let tail = 0;
  if (z <= 37) {
    const e = Math.exp(-z * z / 2);
    if (z < 7.07106781186547) {
      const n = ((((((0.0352624965998911 * z + 0.700383064443688) * z + 6.37396220353165) * z + 33.912866078383) * z + 112.079291497871) * z + 221.213596169931) * z + 220.206867912376);
      const d = (((((((0.0883883476483184 * z + 1.75566716318264) * z + 16.064177579207) * z + 86.7807322029461) * z + 296.564248779674) * z + 637.333633378831) * z + 793.826512519948) * z + 440.413735824752);
      tail = e * n / d;
    } else {
      tail = e / (z + 1 / (z + 2 / (z + 3 / (z + 4 / (z + 0.65))))) / 2.506628274631;
    }
  }
  return x > 0 ? 1 - tail : tail;
}

/** One option per share: price and greeks (theta per year, vega and rho per 1.00 of volatility or rate). At or after
 * expiry the price is intrinsic and the greeks are those of the exercised position. */
export function blackScholes(kind: OptionKind, spot: number, strike: number, years: number, rate: number, dividendYield: number, volatility: number): { price: number } & Greeks {
  if (years <= 0 || volatility <= 0) {
    const itm = kind === 'call' ? spot > strike : spot < strike;
    return { price: Math.max(0, kind === 'call' ? spot - strike : strike - spot), delta: itm ? (kind === 'call' ? 1 : -1) : 0, gamma: 0, theta: 0, vega: 0, rho: 0 };
  }
  const root = Math.sqrt(years), d1 = (Math.log(spot / strike) + (rate - dividendYield + volatility ** 2 / 2) * years) / (volatility * root), d2 = d1 - volatility * root;
  const carry = Math.exp(-dividendYield * years), discount = Math.exp(-rate * years);
  const gamma = carry * normPdf(d1) / (spot * volatility * root), vega = spot * carry * normPdf(d1) * root;
  if (kind === 'call') return { price: spot * carry * normCdf(d1) - strike * discount * normCdf(d2), delta: carry * normCdf(d1), gamma, vega,
    theta: -spot * carry * normPdf(d1) * volatility / (2 * root) - rate * strike * discount * normCdf(d2) + dividendYield * spot * carry * normCdf(d1), rho: strike * years * discount * normCdf(d2) };
  return { price: strike * discount * normCdf(-d2) - spot * carry * normCdf(-d1), delta: -carry * normCdf(-d1), gamma, vega,
    theta: -spot * carry * normPdf(d1) * volatility / (2 * root) + rate * strike * discount * normCdf(-d2) - dividendYield * spot * carry * normCdf(-d1), rho: -strike * years * discount * normCdf(-d2) };
}

const sign = (leg: StrategyLeg) => leg.side === 'long' ? 1 : -1;
const units = (leg: StrategyLeg) => leg.kind === 'stock' ? leg.quantity : leg.quantity * CONTRACT_SHARES;
/** A leg's value per share and its greeks at a spot price and moment, with the rate at its own remaining maturity. */
export function legModel(leg: StrategyLeg, spot: number, at: number, inputs: ModelInputs) {
  if (leg.kind === 'stock') return { price: spot, delta: 1, gamma: 0, theta: 0, vega: 0, rho: 0, years: 0 };
  const years = yearsTo(leg.expiry!, at);
  return { ...blackScholes(leg.kind, spot, leg.strike!, years, inputs.rate(years), inputs.dividendYield, inputs.volatility), years };
}
/** The whole position's value at a spot price and moment (legs past expiry at intrinsic value). */
export function positionValue(legs: StrategyLeg[], spot: number, at: number, inputs: ModelInputs) {
  return legs.reduce((sum, leg) => sum + sign(leg) * units(leg) * legModel(leg, spot, at, inputs).price, 0);
}

export type StrategyReport = {
  legs: Array<StrategyLeg & { price: number; greeks: Greeks; years: number }>;
  /** Positive pays (debit), negative receives (credit), in money. */
  netCost: number;
  greeks: Greeks;
  /** The first expiry: the horizon of the payoff and of max profit and loss. */
  horizon: number;
  breakevens: number[];
  maxProfit: number | 'unlimited';
  maxLoss: number | 'unlimited';
  curve: Array<{ spot: number; atHorizon: number; today: number }>;
};

/** Prices the legs today and maps profit and loss at the first expiry and today across a price range. Greeks are for
 * the whole position: delta in shares, gamma in shares per $1, theta in money per day, vega per volatility point and
 * rho per rate point. */
export function analyseStrategy(legs: StrategyLeg[], inputs: ModelInputs): StrategyReport {
  const priced = legs.map((leg) => { const model = legModel(leg, inputs.spot, inputs.now, inputs); const { price, years, ...greeks } = model; return { ...leg, price, years, greeks }; });
  const netCost = priced.reduce((sum, leg) => sum + sign(leg) * units(leg) * leg.price, 0);
  const total = (key: keyof Greeks, scale: number) => priced.reduce((sum, leg) => sum + sign(leg) * units(leg) * leg.greeks[key] * scale, 0);
  const greeks = { delta: total('delta', 1), gamma: total('gamma', 1), theta: total('theta', 1 / 365), vega: total('vega', 1 / 100), rho: total('rho', 1 / 100) };
  const expiries = legs.filter((leg) => leg.kind !== 'stock').map((leg) => expiryTime(leg.expiry!)).filter(Number.isFinite);
  const horizon = expiries.length ? Math.max(inputs.now, Math.min(...expiries)) : inputs.now;
  const strikes = legs.flatMap((leg) => leg.strike ? [leg.strike] : []);
  const low = 0, high = Math.max(inputs.spot, ...strikes) * 2, steps = 400;
  const pnl = (spot: number, at: number) => positionValue(legs, spot, at, inputs) - netCost;
  const curve = Array.from({ length: steps + 1 }, (_, index) => { const spot = low + (high - low) * index / steps; return { spot, atHorizon: pnl(spot, horizon), today: pnl(spot, inputs.now) }; });
  const breakevens: number[] = [];
  for (let index = 1; index < curve.length; index += 1) {
    const [a, b] = [curve[index - 1], curve[index]];
    if (a.atHorizon === 0 && index === 1) breakevens.push(a.spot);
    if ((a.atHorizon < 0 && b.atHorizon >= 0) || (a.atHorizon > 0 && b.atHorizon <= 0)) breakevens.push(a.spot + (b.spot - a.spot) * (0 - a.atHorizon) / (b.atHorizon - a.atHorizon));
  }
  // Beyond the range the payoff is linear: a rising (falling) slope at the top means unlimited profit (loss).
  const slope = pnl(high * 2, horizon) - pnl(high, horizon);
  // A payoff at one horizon is piecewise linear between strikes, so its extremes are at a strike or at zero; the grid
  // alone missed them (Fable review: a straddle's loss was $631 against its $656 premium).
  const values = [...curve.map((point) => point.atHorizon), ...[0, ...strikes].map((spot) => pnl(spot, horizon))];
  return { legs: priced, netCost, greeks, horizon, breakevens: breakevens.filter((value) => value > 0.005),
    maxProfit: slope > 1e-6 ? 'unlimited' : Math.max(...values), maxLoss: slope < -1e-6 ? 'unlimited' : Math.min(...values), curve };
}

/** Treasury yields (percent, bond-equivalent, compounded twice a year) to a continuously compounded rate at any maturity:
 * linear in years between the curve's points, flat beyond its ends. */
export function rateFromCurve(points: Array<{ years: number; value: number }>) {
  const sorted = [...points].filter((point) => Number.isFinite(point.value)).sort((a, b) => a.years - b.years);
  return (years: number) => {
    if (!sorted.length) return 0;
    const at = years <= sorted[0].years ? sorted[0].value : years >= sorted.at(-1)!.years ? sorted.at(-1)!.value : (() => {
      const upper = sorted.findIndex((point) => point.years >= years), a = sorted[upper - 1], b = sorted[upper];
      return a.value + (b.value - a.value) * (years - a.years) / (b.years - a.years);
    })();
    return 2 * Math.log(1 + at / 200);
  };
}

/** Annualised realized volatility from daily closes: the sample deviation of log returns over the last `days`. */
export function realizedVolatility(closes: number[], days: number) {
  const recent = closes.slice(-(days + 1)).filter((close) => close > 0);
  if (recent.length < Math.min(days, 20) + 1) return null;
  const returns = recent.slice(1).map((close, index) => Math.log(close / recent[index]));
  const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length;
  return Math.sqrt(returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (returns.length - 1) * 252);
}

/** The third Friday of a month. */
export function thirdFriday(year: number, month: number) {
  const first = new Date(Date.UTC(year, month, 1)), offset = (5 - first.getUTCDay() + 7) % 7;
  return new Date(Date.UTC(year, month, 1 + offset + 14)).toISOString().slice(0, 10);
}
/** The standard monthly expiry: the third Friday, or the trading day before it when that Friday is a market holiday
 * (Good Friday; Juneteenth on 19 June 2026). Found missing 24 Nov 2026. */
export const monthlyExpiry = (year: number, month: number) => onOrBeforeTradingDay(thirdFriday(year, month));
/** The next standard monthly expiry at least `minDays` away. */
export function nextMonthlyExpiry(now: number, minDays = 21) {
  const date = new Date(now);
  for (let step = 0; step < 24; step += 1) {
    const candidate = monthlyExpiry(date.getUTCFullYear(), date.getUTCMonth() + step);
    if (expiryTime(candidate) - now >= minDays * 86_400_000) return candidate;
  }
  return monthlyExpiry(date.getUTCFullYear() + 1, date.getUTCMonth());
}
/** A strike step that suits the price: $0.50 under $5, $1 under $50, $2.50 under $100, $5 under $500, $10 above. */
export const strikeStep = (spot: number) => spot < 5 ? 0.5 : spot < 50 ? 1 : spot < 100 ? 2.5 : spot < 500 ? 5 : 10;
/** The nearest listed-style strike, never below one step (a $1.20 stock's iron condor once got strikes of −1 and 0). */
export const roundStrike = (value: number, spot: number) => { const step = strikeStep(spot); return Math.max(step, Math.round(value / step) * step); };

export type StrategyPreset = 'long-call' | 'long-put' | 'covered-call' | 'protective-put' | 'bull-call-spread' | 'bear-put-spread' | 'straddle' | 'iron-condor';
export const STRATEGY_PRESETS: Array<{ id: StrategyPreset; label: string }> = [
  { id: 'long-call', label: 'Long call' }, { id: 'long-put', label: 'Long put' }, { id: 'covered-call', label: 'Covered call' }, { id: 'protective-put', label: 'Protective put' },
  { id: 'bull-call-spread', label: 'Bull call spread' }, { id: 'bear-put-spread', label: 'Bear put spread' }, { id: 'straddle', label: 'Straddle' }, { id: 'iron-condor', label: 'Iron condor' },
];
/** A preset's legs around the current price at one expiry. */
export function presetLegs(preset: StrategyPreset, spot: number, expiry: string): StrategyLeg[] {
  const atm = roundStrike(spot, spot), step = strikeStep(spot), wide = (n: number) => roundStrike(spot + n * Math.max(step, spot * 0.05), spot);
  const leg = (id: string, kind: StrategyLeg['kind'], side: StrategyLeg['side'], strike?: number, quantity = 1): StrategyLeg => ({ id, kind, side, quantity, ...(kind === 'stock' ? {} : { strike, expiry }) });
  switch (preset) {
    case 'long-call': return [leg('a', 'call', 'long', atm)];
    case 'long-put': return [leg('a', 'put', 'long', atm)];
    case 'covered-call': return [leg('s', 'stock', 'long', undefined, 100), leg('a', 'call', 'short', wide(1))];
    case 'protective-put': return [leg('s', 'stock', 'long', undefined, 100), leg('a', 'put', 'long', wide(-1))];
    case 'bull-call-spread': return [leg('a', 'call', 'long', atm), leg('b', 'call', 'short', wide(1))];
    case 'bear-put-spread': return [leg('a', 'put', 'long', atm), leg('b', 'put', 'short', wide(-1))];
    case 'straddle': return [leg('a', 'call', 'long', atm), leg('b', 'put', 'long', atm)];
    case 'iron-condor': return [leg('a', 'put', 'long', wide(-2)), leg('b', 'put', 'short', wide(-1)), leg('c', 'call', 'short', wide(1)), leg('d', 'call', 'long', wide(2))];
  }
}

/** A saved scenario: the legs and the operator's model inputs (the price and rate are read again when it reopens). */
export type OptionScenario = { id: string; name: string; symbol: string; legs: StrategyLeg[]; volatility: number; dividendYield: number; savedAt: number };
export const MAX_LEGS = 8;
const LEG_SYMBOL = /^[A-Z0-9.\-^=]{1,24}$/;
export const validLeg = (leg: StrategyLeg) => Boolean(leg) && typeof leg.id === 'string' && ['call', 'put', 'stock'].includes(leg.kind) && ['long', 'short'].includes(leg.side)
  && Number.isFinite(leg.quantity) && leg.quantity > 0 && leg.quantity <= 1e6
  && (leg.kind === 'stock' || (Number.isFinite(leg.strike) && leg.strike! > 0 && typeof leg.expiry === 'string' && Number.isFinite(expiryTime(leg.expiry))));
/** Saved scenarios as Memory stores them: exact, bounded shapes only. */
export function validOptionScenarios(value: unknown): OptionScenario[] | null {
  return Array.isArray(value) && value.length <= 100 && value.every((item: OptionScenario) => item && typeof item.id === 'string' && typeof item.name === 'string' && item.name.trim() && item.name.length <= 60
    && LEG_SYMBOL.test(item.symbol) && Array.isArray(item.legs) && item.legs.length > 0 && item.legs.length <= MAX_LEGS && item.legs.every(validLeg)
    && item.volatility > 0 && item.volatility <= 5 && item.dividendYield >= 0 && item.dividendYield < 1 && Number.isFinite(item.savedAt)) ? value as OptionScenario[] : null;
}
