import assert from 'node:assert/strict';
import { MIN_SHARED_DAYS, portfolioRisk, sharedReturns } from '../src/features/stock-desk/shared/portfolioRisk';
import { fillPending, orderProblem, paperBook, paperDayChange, placeOrder, validPaperAccount, type PaperAccount } from '../src/features/stock-desk/shared/paperLedger';
import { csvNumber, parseHoldingsCsv, validHoldings } from '../src/features/stock-desk/ui/lib/holdingsCsv';

// Portfolio risk, paper trading and holdings import (24 Nov 2026). SYNTHETIC prices; expected values written out here.
const near = (actual: number, expected: number, tolerance = 1e-9, label = '') => assert.ok(Math.abs(actual - expected) <= tolerance, `${label} ${actual} ≠ ${expected}`);
const DAY = 86400;
const closes = (values: number[], start = Date.parse('2026-01-05T21:00:00Z') / 1000) => values.map((close, index) => ({ time: start + index * DAY, close }));

// Concentration: values 60 / 30 / 10 → weights .6 .3 .1, HHI .46, effective positions 1/.46.
const concentrated = portfolioRisk([{ symbol: 'A', value: 60 }, { symbol: 'B', value: 30 }, { symbol: 'C', value: 10 }], {});
near(concentrated.hhi, 0.46); near(concentrated.effectivePositions, 1 / 0.46); near(concentrated.largestWeight, 0.6);
assert.equal(concentrated.history, null);
assert.match(concentrated.historyGap!, /daily closes/);

// History: A alternates +1% / −1%; B is flat. 50/50 weights → portfolio returns ±0.5%.
const days = 120, a = [100], b = [50];
for (let index = 1; index <= days; index += 1) { a.push(a[index - 1] * (index % 2 ? 1.01 : 0.99)); b.push(50); }
const report = portfolioRisk([{ symbol: 'A', value: 500 }, { symbol: 'B', value: 500 }], { A: closes(a), B: closes(b) }, { symbol: 'SPY', closes: closes(a) });
const history = report.history!;
assert.equal(history.days, days);
near(history.var95, 0.005, 1e-12, 'VaR is the 5th-percentile daily loss');
near(history.var95Value, 5, 1e-9, 'in money on a 1,000 portfolio');
near(history.es95, 0.005, 1e-12, 'expected shortfall');
near(history.beta!.value, 0.5, 1e-9, 'half the portfolio is the benchmark');
assert.equal(history.correlation.matrix[0][0], 1);
near(history.correlation.matrix[0][1], 0, 1e-12, 'a flat series is uncorrelated');
// +0.5% then −0.5% loses a little each pair of days: the peak is day 1 and the low is the last day.
near(history.maxDrawdown, 1 - (1.005 ** 60 * 0.995 ** 60) / 1.005, 1e-12, 'drawdown from the day-1 peak');
assert.ok(history.annualVolatility > 0.079 && history.annualVolatility < 0.08, 'σ ≈ 0.5% × √252');
// Dates one source lacks are dropped for all, never filled.
const gap = sharedReturns({ A: closes([1, 2, 3, 4]), B: closes([1, 2, 3, 4]).filter((_, index) => index !== 2) }, ['A', 'B']);
assert.equal(gap.dates.length, 3);
// A position without enough history is named and left out; the rest are measured.
const partial = portfolioRisk([{ symbol: 'A', value: 500 }, { symbol: 'NEW', value: 500 }], { A: closes(a), NEW: closes([10, 11]) });
assert.deepEqual(partial.history!.excluded, ['NEW']);
near(partial.history!.var95Value, 0.01 * 500, 1e-9, 'VaR covers the measured half only');
assert.match(portfolioRisk([{ symbol: 'A', value: 1 }], { A: closes(a.slice(0, MIN_SHARED_DAYS)) }).historyGap!, /daily closes/);

// Paper ledger: fills only at live prices; average cost; realized P&L; no margin; no shorting; pending fills later.
let account: PaperAccount = { startingCash: 10_000, createdAt: 1, trades: [] };
const live = (price: number) => ({ price, live: true, at: 1000, source: 'Fixture last sale' });
const step = (result: ReturnType<typeof placeOrder>) => { assert.ok('account' in result, 'error' in result ? result.error : ''); account = (result as any).account; return (result as any).trade; };
step(placeOrder(account, { symbol: 'NVDA', side: 'buy', quantity: 10, fee: 1 }, live(100), 10, 't1'));
step(placeOrder(account, { symbol: 'NVDA', side: 'buy', quantity: 10, fee: 1 }, live(120), 20, 't2'));
let book = paperBook(account);
near(book.positions[0].averageCost, (1000 + 1 + 1200 + 1) / 20, 1e-9, 'average cost includes buy fees'); near(book.cash, 10_000 - 1000 - 1 - 1200 - 1);
step(placeOrder(account, { symbol: 'NVDA', side: 'sell', quantity: 5, fee: 1 }, live(130), 30, 't3'));
book = paperBook(account);
near(book.realized, (130 - 110.1) * 5 - 1, 1e-9); near(book.positions[0].quantity, 15); near(book.positions[0].averageCost, 110.1, 1e-9, 'a sale keeps average cost');
assert.match((placeOrder(account, { symbol: 'NVDA', side: 'sell', quantity: 16, fee: 0 }, live(130), 40, 'x') as any).error, /do not sell short/);
assert.match((placeOrder(account, { symbol: 'AMD', side: 'buy', quantity: 1000, fee: 0 }, live(100), 40, 'x') as any).error, /no margin/);
// Market closed: the order waits, then fills at the first live price; one that no longer fits is cancelled with a reason.
const pending = step(placeOrder(account, { symbol: 'AMD', side: 'buy', quantity: 10, fee: 0 }, { price: 50, live: false, at: 50, source: 'Close' }, 50, 't4'));
assert.equal(pending.status, 'pending');
assert.equal(fillPending(account, { AMD: { price: 51, live: false, at: 60, source: 'Close' } }, 60), account, 'no live price, no change');
account = fillPending(account, { AMD: live(52) }, 70);
assert.deepEqual(account.trades.find((trade) => trade.id === 't4')!.fill, { price: 52, at: 70, source: 'Fixture last sale' });
step(placeOrder(account, { symbol: 'TSLA', side: 'buy', quantity: 100, fee: 0 }, undefined, 80, 't5'));
account = fillPending(account, { TSLA: live(1000) }, 90);
assert.equal(account.trades.find((trade) => trade.id === 't5')!.status, 'cancelled');
assert.match(account.trades.find((trade) => trade.id === 't5')!.reason!, /no margin/);
assert.equal(orderProblem(account, { symbol: 'not a symbol', side: 'buy', quantity: 1, fee: 0 }), 'Enter a market symbol.');
assert.deepEqual(validPaperAccount(account), account);
assert.equal(validPaperAccount({ ...account, trades: [{ ...account.trades[0], status: 'filled', fill: undefined }] }), null, 'a filled trade needs its fill');

// "Today" for paper positions, computed by hand. Equities: 10 shares held from yesterday (basis 100), 5 bought today at
// 110 (same basis), 4 sold today at 115. Price 120 now, 11 held:
// 120*11 - 100*10 - 110*5 + 115*4 = 1320 - 1000 - 550 + 460 = 230.
const priorAt = Date.parse('2026-12-24T15:01:00Z'), todayAt = Date.parse('2026-12-28T15:01:00Z');
const day0: PaperAccount = { startingCash: 10_000, createdAt: 0, trades: [
  { id: 'a', symbol: 'NVDA', side: 'buy', quantity: 10, fee: 0, placedAt: 1, status: 'filled', fill: { price: 90, at: priorAt, source: 'x', basis: 100 } },
  { id: 'b', symbol: 'NVDA', side: 'buy', quantity: 5, fee: 1, placedAt: 2, status: 'filled', fill: { price: 110, at: todayAt, source: 'x', basis: 100 } },
  { id: 'c', symbol: 'NVDA', side: 'sell', quantity: 4, fee: 1, placedAt: 3, status: 'filled', fill: { price: 115, at: todayAt + 60_000, source: 'x', basis: 100.001 } },
] };
near(paperDayChange(day0, 'NVDA', { price: 120, basis: 100, continuous: false, at: todayAt + 120_000 }), 230);
// Bought now at the current price: nothing gained or lost today (the native defect: it showed the 24-hour move).
const fresh = placeOrder({ startingCash: 1000, createdAt: 0, trades: [] }, { symbol: 'BTC-USD', side: 'buy', quantity: 0.01, fee: 0 }, { price: 60_000, live: true, at: 5e9, source: 'Coinbase', basis: 61_000 }, 5e9, 'f') as any;
assert.equal(fresh.trade.fill.basis, 61_000, 'the fill keeps its change basis');
near(paperDayChange(fresh.account, 'BTC-USD', { price: 60_000, basis: 61_000, continuous: true, at: 5e9 }), 0);
// Crypto: a lot older than 24 hours moves from the 24-hour open; a newer one from its fill.
near(paperDayChange(fresh.account, 'BTC-USD', { price: 59_000, basis: 61_000, continuous: true, at: 5e9 + 86_400_001 }), (59_000 - 61_000) * 0.01);
near(paperDayChange(fresh.account, 'BTC-USD', { price: 59_000, basis: 61_000, continuous: true, at: 5e9 + 3_600_000 }), (59_000 - 60_000) * 0.01);
// The execution timestamp dates legacy fills that predate basis recording.
const legacy: PaperAccount = { startingCash: 1000, createdAt: 0, trades: [{ id: 'l', symbol: 'AMD', side: 'buy', quantity: 2, fee: 0, placedAt: 1, status: 'filled', fill: { price: 50, at: priorAt, source: 'x' } }] };
near(paperDayChange(legacy, 'AMD', { price: 55, basis: 52, continuous: false, at: todayAt }), 6);
assert.equal(validPaperAccount({ ...legacy, trades: [{ ...legacy.trades[0], fill: { ...legacy.trades[0].fill!, basis: -1 } }] }), null, 'a basis must be a price');

// Holdings CSV: named columns after account lines, lots combined, totals divided, non-positions skipped with a reason.
const csv = ['"Account Summary",,,', '', 'Symbol,Description,Quantity,Average Cost,Market Value', 'NVDA,NVIDIA,10,"$100.00","$1,800.00"', 'NVDA,NVIDIA,10,$120.00,$1800', 'BRK.B,Berkshire,"1,000",(5.00),x', 'Cash & Cash Investments,,,,"$2,000"', 'TSLA,Tesla,-5,200,', 'Account Total,,,,9999'].join('\n');
const imported = parseHoldingsCsv(csv) as any;
assert.deepEqual(imported.holdings, [{ symbol: 'NVDA', quantity: 20, costBasis: 110 }, { symbol: 'BRK.B', quantity: 1000 }], 'a negative cost is not a cost');
assert.deepEqual(imported.skipped.map((row: any) => row.reason), ['Not a market symbol (cash, a total or a note).', 'A short position; only long holdings are read.', 'Not a market symbol (cash, a total or a note).']);
assert.deepEqual(imported.columns, { symbol: 'Symbol', quantity: 'Quantity', cost: 'Average Cost' });
const totals = parseHoldingsCsv('Ticker,Shares,Cost Basis Total\nAAPL,4,"$600.00"') as any;
assert.deepEqual(totals.holdings, [{ symbol: 'AAPL', quantity: 4, costBasis: 150 }]);
assert.match((parseHoldingsCsv('Name,Amount\nx,1') as any).error, /Symbol/);
assert.match((parseHoldingsCsv('Symbol,Quantity\n') as any).error,/unchanged/);
assert.match((parseHoldingsCsv('Ticker,Shares\nXYZ,-1') as any).error,/unchanged/);
assert.match((parseHoldingsCsv('Ticker,Shares\nXYZ,1,500') as any).error,/unchanged/);
assert.match((parseHoldingsCsv('Ticker,Shares\n'+Array.from({length:401},(_,i)=>'X'+i+',1').join('\n')) as any).error,/401/);
for (const unsupported of ['1,7', '(-3)', '(,-2', '1,00,000', '1 2', '1$2', '(5', '5)', '9'.repeat(512)])assert.ok(Number.isNaN(csvNumber(unsupported)));
assert.equal(validHoldings([{symbol:'NVDA',quantity:1},{symbol:'NVDA',quantity:2}]),null);
near(csvNumber('$1,234.50'), 1234.5); near(csvNumber('(12.00)'), -12); assert.ok(Number.isNaN(csvNumber('--')));
assert.deepEqual(validHoldings([{ symbol: 'NVDA', quantity: 2 }]), [{ symbol: 'NVDA', quantity: 2 }]);
assert.equal(validHoldings([{ symbol: 'NVDA', quantity: -2 }]), null);
console.log('Portfolio: concentration, historical VaR, shortfall, drawdown, correlation and beta from shared daily closes; paper fills only at live prices with average cost and no margin or shorts; holdings CSV read by column names.');
