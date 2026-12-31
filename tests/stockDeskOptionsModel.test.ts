import assert from 'node:assert/strict';
import { analyseStrategy, blackScholes, expiryTime, nextMonthlyExpiry, normCdf, presetLegs, rateFromCurve, realizedVolatility, roundStrike, thirdFriday, type ModelInputs } from '../src/features/stock-desk/shared/optionsModel';

// Options model (24 Nov 2026). Reference values: Hull, "Options, Futures and Other Derivatives", Example 15.6 (S 42,
// K 40, r 10%, σ 20%, T 0.5): call 4.76, put 0.81. Other expectations are written out from the definitions.
const near = (actual: number, expected: number, tolerance: number, label = '') => assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} ≠ ${expected}`);
near(normCdf(0), 0.5, 1e-7); near(normCdf(1.96), 0.9750021, 2e-7); near(normCdf(-1.96), 0.0249979, 2e-7);
const call = blackScholes('call', 42, 40, 0.5, 0.1, 0, 0.2), put = blackScholes('put', 42, 40, 0.5, 0.1, 0, 0.2);
near(call.price, 4.76, 0.005, 'Hull call'); near(put.price, 0.81, 0.005, 'Hull put');
near(call.price - put.price, 42 - 40 * Math.exp(-0.1 * 0.5), 1e-6, 'put–call parity');
near(call.delta - put.delta, 1, 1e-9, 'call delta less put delta is 1 without dividends');
near(call.gamma, put.gamma, 1e-12); near(call.vega, put.vega, 1e-12);
// Greeks against finite differences of the price.
const h = 1e-4, bump = (spot: number, years = 0.5, vol = 0.2, rate = 0.1) => blackScholes('call', spot, 40, years, rate, 0, vol).price;
near(call.delta, (bump(42 + h) - bump(42 - h)) / (2 * h), 1e-6, 'delta');
near(call.gamma, (bump(42 + h) - 2 * bump(42) + bump(42 - h)) / (h * h), 1e-3, 'gamma');
near(call.vega, (bump(42, 0.5, 0.2 + h) - bump(42, 0.5, 0.2 - h)) / (2 * h), 1e-5, 'vega');
near(call.rho, (bump(42, 0.5, 0.2, 0.1 + h) - bump(42, 0.5, 0.2, 0.1 - h)) / (2 * h), 1e-5, 'rho');
near(call.theta, -(bump(42, 0.5 + h) - bump(42, 0.5 - h)) / (2 * h), 1e-5, 'theta is the price change as time passes');
assert.deepEqual([blackScholes('call', 50, 40, 0, 0.05, 0, 0.3).price, blackScholes('put', 50, 40, 0, 0.05, 0, 0.3).price], [10, 0], 'at expiry: intrinsic');

// Rates: linear between the curve's maturities, flat beyond, continuously compounded.
const rate = rateFromCurve([{ years: 0.25, value: 4 }, { years: 1, value: 3.5 }, { years: 10, value: 4.2 }]);
// Bond-equivalent yields compound twice a year: r = 2 ln(1 + y/2).
near(rate(0.1), 2 * Math.log(1.02), 1e-12); near(rate(0.625), 2 * Math.log(1 + 0.0375 / 2), 1e-12); near(rate(30), 2 * Math.log(1.021), 1e-12);

// Strategies. Fixed clock: 1 Jan 2026; expiry 15 Jan 2027 (just over a year).
const now = Date.parse('2026-01-01T21:00:00Z'), expiry = '2027-01-15';
const inputs: ModelInputs = { spot: 100, volatility: 0.25, dividendYield: 0, now, rate: () => 0.04 };
const longCall = analyseStrategy([{ id: 'a', kind: 'call', side: 'long', quantity: 2, strike: 100, expiry }], inputs);
const premium = blackScholes('call', 100, 100, (expiryTime(expiry) - now) / (365 * 86_400_000), 0.04, 0, 0.25).price;
near(longCall.netCost, premium * 200, 1e-6, 'two contracts are 200 shares');
assert.equal(longCall.maxProfit, 'unlimited');
near(longCall.maxLoss as number, -premium * 200, 1e-6, 'the most a long call loses is its premium');
near(longCall.breakevens[0], 100 + premium, 0.05, 'break-even at the strike plus the premium');
near(longCall.greeks.delta, 200 * longCall.legs[0].greeks.delta, 1e-9, 'delta in shares');
const spread = analyseStrategy(presetLegs('bull-call-spread', 100, expiry), inputs);
const [lower, upper] = spread.legs.map((leg) => leg.strike!);
near(spread.maxProfit as number, (upper - lower) * 100 - spread.netCost, 0.01, 'a debit spread earns at most its width less its cost');
near(spread.maxLoss as number, -spread.netCost, 0.01);
const covered = analyseStrategy(presetLegs('covered-call', 100, expiry), inputs);
near(covered.greeks.delta, 100 - 100 * covered.legs[1].greeks.delta, 1e-9, 'stock delta less the call');
assert.notEqual(covered.maxProfit, 'unlimited'); assert.notEqual(covered.maxLoss, 'unlimited');
assert.equal(analyseStrategy([{ id: 'a', kind: 'call', side: 'short', quantity: 1, strike: 100, expiry }], inputs).maxLoss, 'unlimited', 'a naked short call');
const condor = analyseStrategy(presetLegs('iron-condor', 100, expiry), inputs);
assert.ok(condor.netCost < 0, 'an iron condor is a credit'); assert.equal(condor.breakevens.length, 2);
assert.equal(presetLegs('straddle', 100, expiry).length, 2);
// Extremes sit at strikes: a long straddle loses at most its premium; a butterfly earns at most its wing less its cost.
const straddle = analyseStrategy(presetLegs('straddle', 102.3, expiry), { ...inputs, spot: 102.3 });
near(straddle.maxLoss as number, -straddle.netCost, 1e-6, 'straddle max loss is the premium (grid alone gave less)');
const butterfly = analyseStrategy([{ id: 'a', kind: 'call', side: 'long', quantity: 1, strike: 95, expiry }, { id: 'b', kind: 'call', side: 'short', quantity: 2, strike: 100, expiry }, { id: 'c', kind: 'call', side: 'long', quantity: 1, strike: 105, expiry }], inputs);
near(butterfly.maxProfit as number, 500 - butterfly.netCost, 1e-6, 'butterfly max profit at the middle strike');
assert.ok(presetLegs('iron-condor', 1.2, expiry).every((leg) => !leg.strike || leg.strike >= 0.5), 'no zero or negative strikes for a low-priced stock');
assert.equal(expiryTime('2026-07-17'), Date.parse('2026-07-17T20:00:00Z'), 'summer close is 20:00 UTC');
assert.equal(expiryTime('2026-12-18'), Date.parse('2026-12-18T21:00:00Z'), 'winter close is 21:00 UTC');

// Dates and strikes.
assert.equal(thirdFriday(2026, 11), '2026-12-18');
assert.equal(nextMonthlyExpiry(Date.parse('2026-11-24T12:00:00Z')), '2026-12-18', 'at least three weeks away');
assert.equal(nextMonthlyExpiry(Date.parse('2026-12-01T12:00:00Z')), '2027-01-15');
assert.equal(roundStrike(182.37, 182.37), 180); assert.equal(roundStrike(23.6, 23.6), 24); assert.equal(roundStrike(612, 612), 610); assert.equal(roundStrike(1.2, 1.2), 1); assert.equal(roundStrike(-1, 1.2), 0.5);
// Realized volatility: alternating ±1% log moves → σ_daily = 1% (sample), annualised × √252.
const closes = [100]; for (let index = 1; index <= 40; index += 1) closes.push(closes[index - 1] * Math.exp(index % 2 ? 0.01 : -0.01));
near(realizedVolatility(closes, 30)!, 0.01 * Math.sqrt(30 / 29) * Math.sqrt(252), 1e-9);
assert.equal(realizedVolatility([100, 101], 30), null, 'too few closes');
console.log('Options model: Black–Scholes prices match the textbook, greeks match finite differences, strategies give cost, payoff, break-evens and bounded or unlimited outcomes.');
