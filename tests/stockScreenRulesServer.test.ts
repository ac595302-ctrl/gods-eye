import assert from 'node:assert/strict';
import express from 'express';
import { createStockDeskRuntime } from '../src/features/stock-desk/server/legacyRuntime';
import { parseRuleInput } from '../src/features/stock-desk/server/market/marketRules';
import { screenFromFilters, screenToFilters } from '../src/features/stock-desk/shared/screenRules';

// Number rules, and/or/not groups, and the counts of a screen at the server (20 Dec 2026). SYNTHETIC companies; every
// expected list is written out by hand. No network.
const company = (symbol: string, fields: Record<string, unknown>) => ({ symbol, shortName: `${symbol} Company`, regularMarketPrice: 50, regularMarketChangePercent: 1, regularMarketVolume: 2_000_000, averageDailyVolume3Month: 1_000_000, exchange: 'NYQ', ...fields });
const companies = [
  company('AAA', { marketCap: 5e10, trailingPE: 10, dividendYield: 3, sector: 'Energy', fiftyTwoWeekHigh: 60, fiftyTwoWeekLow: 40 }),
  company('BBB', { marketCap: 3e9, trailingPE: 14, dividendYield: 2.5, sector: 'Financial Services', fiftyTwoWeekHigh: 50, fiftyTwoWeekLow: 25 }),
  company('CCC', { marketCap: 1e9, trailingPE: 9, dividendYield: 5, sector: 'Financial Services' }),
  company('DDD', { marketCap: 8e10, trailingPE: 15, dividendYield: 4, sector: 'Technology' }),
  company('EEE', { marketCap: 9e10, dividendYield: 4, sector: 'Technology' }),
  company('FFF', { marketCap: 7e10, trailingPE: -4, dividendYield: 4, sector: 'Technology' }),
  company('GGG', { marketCap: 6e10, trailingPE: 8, sector: 'Technology', regularMarketVolume: undefined }),
  company('HHH', { marketCap: 2e11, trailingPE: 30, dividendYield: 0.5, regularMarketPrice: 20, regularMarketChangePercent: -4, exchange: 'NMS' }),
];
let listReads = 0, analysisReads = 0;
const shorts: Record<string, number> = { AAA: 0.02, BBB: 0.12, CCC: 0.09 };
const app = express(); app.use(express.json());
const runtime = createStockDeskRuntime({ getEnv: () => '', requireSensitiveRead: (_q, _s, next) => next(), yahooFinance: {
  screener: async () => { listReads++; return { quotes: companies }; }, quote: async () => [],
  quoteSummary: async (symbol: string) => { analysisReads++; return { financialData: { recommendationMean: symbol === 'AAA' ? 1.6 : 3, currentPrice: 100, targetMeanPrice: symbol === 'BBB' ? 120 : 101 }, majorHoldersBreakdown: { institutionsPercentHeld: 0.6, insidersPercentHeld: 0.01 }, defaultKeyStatistics: shorts[symbol] === undefined ? {} : { shortPercentOfFloat: shorts[symbol] } }; },
} as any, safeExternalFetch: async () => { throw Error('Unexpected external request'); }, readLimitedJson: async () => ({}), getMarketNewsFeed: async () => [], toLegacyMarketArticle: (item: any) => item } as any);
runtime.registerAlcoRoutes(app);
const server = app.listen(0, '127.0.0.1'); await new Promise<void>((resolve) => server.once('listening', resolve));
const { port } = server.address() as { port: number };
const post = (body: unknown) => fetch(`http://127.0.0.1:${port}/api/alco/screener`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const run = async (rules: unknown, rest: Record<string, unknown> = {}, columns: string[] = []) => { const response = await post({ mode: 'normal', columns, filters: { sortBy: 'marketCap', sortDir: 'desc', ...(rules ? { rules: { version: 1, groups: rules } } : {}), ...rest } }); assert.equal(response.status, 200); return response.json() as Promise<any>; };
const symbols = (result: any) => result.results.map((item: any) => item.symbol);
try {
  // Below 15, above 2%, above $2B: DDD is at exactly 15; EEE gives no P/E; FFF has a loss; GGG gives no yield; CCC is too small.
  const drawn = await run([{ match: 'all', rules: [{ field: 'pe', max: 15, maxOpen: true }, { field: 'dividendYield', min: 2, minOpen: true }, { field: 'marketCap', min: 2e9, minOpen: true }] }]);
  assert.deepEqual(symbols(drawn), ['AAA', 'BBB']);
  assert.deepEqual([drawn.diagnostics.universeSize, drawn.diagnostics.evaluatedSize, drawn.diagnostics.matchedSize, drawn.diagnostics.returnedSize, drawn.diagnostics.missingSize], [8, 8, 2, 2, 3], 'gathered, checked on every rule, matched, shown, and left out for a missing number (EEE, FFF, GGG)');
  assert.deepEqual(drawn.points.map((point: any) => [point.symbol, point.match]), [['HHH', false], ['EEE', false], ['DDD', false], ['FFF', false], ['GGG', false], ['CCC', false]], 'the companies that did not pass, largest first');
  assert.equal(drawn.points.find((point: any) => point.symbol === 'FFF').numbers.pe, undefined, 'a loss has no P/E');
  assert.deepEqual(drawn.results[0].numbers, { price: 50, change: 1, belowHigh: (60 - 50) / 60 * 100, aboveLow: 25, range: 50, marketCap: 5e10, pe: 10, dividendYield: 3, volume: 2e6, avgVolume: 1e6, relativeVolume: 2 });
  assert.equal(analysisReads, 0, 'no rule, sort or column needs the per-company reads');
  const reads = listReads;
  assert.deepEqual(symbols(await run([{ match: 'all', rules: [{ field: 'pe', max: 15 }, { field: 'dividendYield', min: 2 }] }])), ['DDD', 'AAA', 'BBB', 'CCC']);
  assert.equal(listReads, reads, 'a changed rule tests the companies that were just read');

  // OR and NOT. HHH has no sector in this data, so "not technology" is not known for it and it does not match.
  assert.deepEqual(symbols(await run([{ match: 'any', rules: [{ field: 'dividendYield', min: 5 }, { field: 'change', max: -3 }] }])), ['HHH', 'CCC']);
  assert.deepEqual(symbols(await run([{ match: 'none', rules: [{ field: 'sector', is: 'technology' }] }])), ['AAA', 'BBB', 'CCC']);
  assert.deepEqual(symbols(await run([{ match: 'all', rules: [{ field: 'pe', max: 20 }] }, { match: 'any', rules: [{ field: 'sector', is: 'technology' }, { field: 'sector', is: 'energy' }] }, { match: 'none', rules: [{ field: 'dividendYield', min: 3.5 }] }])), ['AAA'], 'GGG gives no yield, so it cannot be shown to be under 3.5%');
  assert.deepEqual(symbols(await run([{ match: 'all', rules: [{ field: 'volume', min: 1 }] }])).includes('GGG'), false, 'the average volume never stands in for a missing volume');

  // Values that are read per company: needed, so read; a company without one does not match. Then only as a column.
  const short = await run([{ match: 'all', rules: [{ field: 'shortFloat', min: 8 }] }], { sortBy: 'shortFloat' });
  assert.deepEqual(symbols(short), ['BBB', 'CCC']); assert.ok(analysisReads > 0);
  assert.equal(short.diagnostics.missingSize, 5, 'DDD, EEE, FFF, GGG and HHH report no short share');
  runtime.clearCaches(); analysisReads = 0;
  const column = await run([{ match: 'all', rules: [{ field: 'marketCap', min: 1e11 }] }], {}, ['institutions']);
  assert.deepEqual(symbols(column), ['HHH']); assert.equal(column.results[0].numbers.institutions, 60); assert.equal(analysisReads, 1, 'only the shown row is read for a column');

  // Sorting by any field, missing values last in both directions.
  assert.deepEqual(symbols(await run(undefined, { sortBy: 'dividendYield', sortDir: 'asc' })), ['HHH', 'BBB', 'AAA', 'DDD', 'EEE', 'FFF', 'CCC', 'GGG']);
  // The row limit is reported apart from the matches.
  const limited = await run(undefined, { limit: 10 }); assert.equal(limited.diagnostics.matchedSize, 8); assert.equal(limited.diagnostics.limited, false);

  // A rule that cannot be read stops the screen; it is never dropped.
  const refused = await post({ mode: 'normal', filters: { rules: { groups: [{ match: 'all', rules: [{ field: 'happiness', min: 3 }] }] } } });
  assert.equal(refused.status, 400); assert.match((await refused.json() as any).error, /does not have/);

  // The older menus and their rule form give the same companies.
  for (const filters of [{ valuation: 'value' }, { valuation: 'lowPe', dividend: 'over2' }, { performance: 'losers' }, { performance: 'nearHigh' }, { performance: 'nearLow' }, { marketCap: 'large', sector: 'technology' }, { exchange: 'nyse', price: 'over20' }, { price: 'custom', priceMin: 10, priceMax: 30 },
    { ownership: 'highShortFloat' }, { analyst: 'strongBuy' }, { analyst: 'upside' }, { volume: 'relativeHigh', dividend: 'over4' }, { technical: 'oversold' }]) {
    const sort = { sortBy: 'marketCap', sortDir: 'desc' };
    const before = await (await post({ mode: 'normal', filters: { ...filters, ...sort } })).json() as any, after = await (await post({ mode: 'normal', filters: { ...screenToFilters(screenFromFilters({ ...filters, ...sort })) } })).json() as any;
    // GGG has no volume of its own: the older volume menu used its average, the rule does not.
    assert.deepEqual(symbols(after), symbols(before), JSON.stringify(filters));
  }

  // A screen alert keeps the groups, and refuses rules that it cannot read.
  const groups = [{ match: 'all', rules: [{ field: 'pe', max: 15, maxOpen: true }] }, { match: 'none', rules: [{ field: 'sector', is: 'technology' }] }];
  const alert = parseRuleInput({ kind: 'screen', name: 'Low P/E', filters: { universe: 'broad', rules: { version: 1, groups } } }) as any;
  assert.deepEqual(alert.filters, { universe: 'broad', rules: { version: 1, groups } });
  assert.deepEqual((await runtime.screenMembers(alert.filters)).symbols, ['AAA', 'BBB', 'CCC'].filter((symbol) => symbol));
  assert.throws(() => parseRuleInput({ kind: 'screen', name: 'Broken', filters: { rules: { groups: [{ match: 'all', rules: [{ field: 'x', min: 1 }] }] } } }), /does not have/);
  console.log('Screen rules at the server: strict numbers, groups, counts, missing values, kept lists, columns, older menus and alerts.');
} finally { runtime.clearCaches(); await new Promise<void>((resolve) => server.close(() => resolve())); }
