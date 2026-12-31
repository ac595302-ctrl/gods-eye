import assert from 'node:assert/strict';
import { CompanyPeersReader, addedPeers, companyProfile, peerQuote, peerSymbol, relatedSymbols, OFFICER_LIMIT, PEER_LIMIT } from '../src/features/stock-desk/server/companyPeers';
import { validStockList, stockListItem } from '../src/features/stock-desk/ui/lib/stockListsMemory';

assert.equal(peerSymbol(' xom '), 'XOM'); assert.equal(peerSymbol('bad symbol'), null); assert.equal(peerSymbol(3), null);
assert.deepEqual(addedPeers('cvx, XOM ,bp,cvx,??', 'XOM'), ['CVX', 'BP'], 'never the company itself, once each');
assert.equal(addedPeers(Array.from({ length: 30 }, (_, index) => 'P' + index).join(','), 'XOM').length, PEER_LIMIT);
assert.deepEqual(relatedSymbols({ recommendedSymbols: [{ symbol: 'CVX', score: 0.3 }, { symbol: 'XOM', score: 0.2 }, { symbol: 'bp', score: 0.1 }, { symbol: '' }] }, 'XOM'), ['CVX', 'BP']);
assert.deepEqual(relatedSymbols(null, 'XOM'), []);

// A quote keeps the provider's values and currency; a missing value stays missing.
assert.deepEqual(peerQuote({ symbol: 'SHEL.L', shortName: 'Shell plc', currency: 'GBp', fullExchangeName: 'LSE', regularMarketPrice: 2650.5, regularMarketChangePercent: -0.41, marketCap: 1.6e11, trailingPE: 12.4 }),
  { symbol: 'SHEL.L', name: 'Shell plc', currency: 'GBP', exchange: 'LSE', price: 2650.5, changePercent: -0.41, marketCap: 1.6e11, trailingPE: 12.4 });
assert.deepEqual(peerQuote({ symbol: 'NEW', regularMarketPrice: Number.NaN, forwardPE: { raw: 9.5 } }), { symbol: 'NEW', name: 'NEW', forwardPE: 9.5 });
assert.equal(peerQuote({ shortName: 'No symbol' }), null);

const officers = Array.from({ length: 12 }, (_, index) => ({ name: 'Officer ' + index, title: 'Title ' + index, totalPay: 1 }));
const profile = companyProfile({ assetProfile: { industry: 'Oil & Gas Integrated', sector: 'Energy', companyOfficers: [{ name: 'No title' }, ...officers] } })!;
assert.equal(profile.industry, 'Oil & Gas Integrated'); assert.equal(profile.sector, 'Energy');
assert.equal(profile.officers.length, OFFICER_LIMIT); assert.deepEqual(profile.officers[0], { name: 'Officer 0', title: 'Title 0' }, 'name and title only');
assert.equal(companyProfile({}), null);

// Reader: one batched quote read for the company, related and added peers; kept reads; a failed related read leaves the table.
let relatedReads = 0, quoteReads: string[][] = [], profileReads = 0, failRelated = false, clock = Date.UTC(2026, 11, 7, 15);
const quotes: Record<string, unknown> = { XOM: { symbol: 'XOM', shortName: 'Exxon', currency: 'USD', regularMarketPrice: 110 }, CVX: { symbol: 'CVX', shortName: 'Chevron', currency: 'USD', regularMarketPrice: 150 }, BP: { symbol: 'BP', shortName: 'BP', currency: 'USD', regularMarketPrice: 35 } };
const reader = new CompanyPeersReader({
  related: async () => { relatedReads++; if (failRelated) throw Error('HTTP 429'); return { recommendedSymbols: [{ symbol: 'CVX' }] }; },
  quotes: async symbols => { quoteReads.push(symbols); return symbols.map(symbol => quotes[symbol]).filter(Boolean); },
  profile: async () => { profileReads++; return { assetProfile: { industry: 'Oil & Gas Integrated', companyOfficers: [] } }; },
}, () => new Date(clock));
const signal = new AbortController().signal;
const first = await reader.read('XOM', ['BP', 'ZZZZ'], signal);
assert.deepEqual(first.rows.map(row => row.symbol), ['XOM', 'CVX', 'BP']);
assert.deepEqual(first.related, ['CVX']); assert.deepEqual(first.added, ['BP', 'ZZZZ']); assert.deepEqual(first.missing, ['ZZZZ']);
assert.deepEqual(quoteReads, [['XOM', 'CVX', 'BP', 'ZZZZ']], 'one batched read');
assert.equal(first.profile?.industry, 'Oil & Gas Integrated');
await reader.read('XOM', ['BP'], signal);
assert.equal(quoteReads.length, 1, 'quotes are kept for ten minutes'); assert.equal(relatedReads, 1); assert.equal(profileReads, 1);
clock += 10 * 60_000 + 1;
await reader.read('XOM', ['BP'], signal);
assert.equal(quoteReads.length, 2); assert.equal(relatedReads, 1, 'related symbols are kept for a day');
failRelated = true;
const other = await reader.read('BP', [], signal);
assert.deepEqual(other.related, []); assert.deepEqual(other.rows.map(row => row.symbol), ['BP'], 'a failed related read leaves the company row');
const down = new CompanyPeersReader({ related: async () => ({}), profile: async () => ({}), quotes: async () => { throw Error('HTTP 500'); } });
await assert.rejects(down.read('XOM', [], signal), /HTTP 500/);

// The operator's peers are a Stock Desk list in Unified Memory, with exact bounds.
assert.ok(validStockList('peer-lists', [{ symbol: 'XOM', peers: ['CVX', 'BP'] }]));
assert.equal(validStockList('peer-lists', [{ symbol: 'XOM', peers: ['XOM'] }]), null, 'not its own peer');
assert.equal(validStockList('peer-lists', [{ symbol: 'XOM', peers: ['CVX', 'CVX'] }]), null);
assert.equal(validStockList('peer-lists', [{ symbol: 'XOM', peers: [] }, { symbol: 'XOM', peers: [] }]), null, 'one list per company');
assert.equal(validStockList('peer-lists', [{ symbol: 'XOM', peers: Array.from({ length: 13 }, (_, index) => 'P' + index) }]), null);
const item = stockListItem('peer-lists', [{ symbol: 'XOM', peers: ['CVX'] }], 1);
assert.deepEqual((item.content as any).data.instruments.map((row: any) => row.symbol), ['XOM', 'CVX']);
assert.equal((item.content as any).title, 'Stock Desk peer lists (1)');
console.log('Company peers: related and added peers, one batched quote read, own currencies, officers by name and title, kept reads.');

// An analysis reply that is not a complete snapshot is refused at the boundary (it crashed the whole asset page).
const { isMarketAnalysisSnapshot, buildMarketAnalysisSnapshot } = await import('../src/features/stock-desk/ui/lib/marketAnalysis');
assert.equal(isMarketAnalysisSnapshot({ items: [], articles: [] }), false);
assert.equal(isMarketAnalysisSnapshot({ error: 'Provider unavailable' }), false);
assert.equal(isMarketAnalysisSnapshot(null), false);
assert.equal(isMarketAnalysisSnapshot(buildMarketAnalysisSnapshot({ symbol: 'xom', result: {} } as never)), true, 'a built snapshot, even with no provider modules, is drawable');
console.log('Analysis replies are checked before the asset page draws them.');
