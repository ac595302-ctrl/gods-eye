import assert from 'node:assert/strict';
import { curveProvenance, filingsProvenance, financialsProvenance, licenceLabel, macroProvenance, profileProvenance, quoteProvenance } from '../src/features/stock-desk/ui/lib/provenance';

// Stock Desk provenance (24 Nov 2026): every number's source, licence, delay, event time and known time come from the
// read itself; nothing is guessed. Expected values are written out here. SYNTHETIC quotes and series.
const receivedAt = Date.parse('2026-11-20T20:59:30Z');
const live = quoteProvenance({ c: 182.1, d: 1, dp: 0.5, pc: 181.1, sourceQuality: 'live', source: 'Nasdaq Last Sale (real-time)', attribution: 'Nasdaq', licence: 'personal-use',
  marketTimestamp: Date.parse('2026-11-20T20:59:58Z') / 1000, receivedAt }, receivedAt + 1000)!;
assert.deepEqual([live.source, live.licence, live.quality, live.eventTime, live.knownTime], ['Nasdaq Last Sale (real-time)', 'personal-use', 'live', '2026-11-20T20:59:58.000Z', '2026-11-20T20:59:30.000Z'],
  'market timestamps in seconds and receipt times in milliseconds both become ISO times');
assert.match(live.delay, /^Real-time/);
assert.match(live.short, /^Real-time · Nasdaq · /);
assert.equal(licenceLabel(live.licence), 'Personal use only; not for redistribution');
// Five minutes later without a fresh read during trading hours the same quote is stale, and says so.
assert.equal(quoteProvenance({ c: 1, d: 0, dp: 0, pc: 1, sourceQuality: 'live', receivedAt }, receivedAt + 5 * 60_000)!.quality, 'stale');
const bare = quoteProvenance({ c: 1, d: 0, dp: 0, pc: 1, sourceQuality: 'final', source: 'Final session values' }, receivedAt)!;
assert.deepEqual([bare.licence, bare.eventTime, bare.knownTime], ['', undefined, undefined], 'a field the source does not send stays absent');
assert.equal(licenceLabel(bare.licence), 'Not stated by the source');
assert.equal(quoteProvenance(null), null);

const vix = macroProvenance({ id: 'VIXCLS', label: 'VIX close', unit: 'index points', frequency: 'Daily close', why: '', source: 'Cboe', sourceUrl: 'https://fred.stlouisfed.org/series/VIXCLS',
  status: 'available', licence: 'personal-use', retrievedAt: '2026-11-21T14:00:00.000Z', latest: { date: '2026-11-20', value: 17.2 }, observations: [] });
assert.deepEqual([vix.source, vix.licence, vix.eventTime, vix.knownTime, vix.quality, vix.url], ['Cboe via FRED (series VIXCLS)', 'personal-use', '2026-11-20', '2026-11-21T14:00:00.000Z', 'official', 'https://fred.stlouisfed.org/series/VIXCLS']);
assert.match(vix.delay, /once a business day/);
const cpi = macroProvenance({ id: 'CPIAUCSL', label: 'Consumer prices', unit: 'index', frequency: 'Monthly · seasonally adjusted', why: '', source: 'BLS CPI', sourceUrl: '', status: 'available', licence: 'public-domain', latest: { date: '2026-10-01', value: 330 }, observations: [] });
assert.match(cpi.delay, /monthly/i);
assert.equal(licenceLabel(cpi.licence), 'Public domain (US government work)');

const curve = curveProvenance({ curves: [{ label: 'Latest', date: '2026-11-20', points: [] }, { label: 'A month earlier', date: '2026-10-20', points: [] }], spreads: [], source: 'Federal Reserve H.15 via FRED',
  sourceUrl: 'https://fred.stlouisfed.org/', note: '', retrievedAt: '2026-11-21T14:00:00.000Z', licence: 'public-domain' });
assert.deepEqual([curve.eventTime, curve.knownTime, curve.licence], ['2026-11-20', '2026-11-21T14:00:00.000Z', 'public-domain'], 'the curve is dated by its newest complete date');

const statements = financialsProvenance({ source: 'SEC EDGAR XBRL company facts (public domain)', asOf: '2026-11-24', retrievedAt: '2026-11-24T04:00:00.000Z',
  periods: [{ end: '2026-04-26' }, { end: '2026-07-26' }], lines: [{ cells: [{ filed: '2026-05-28' }, null] }, { cells: [{ filed: '2026-08-27' }, { filed: '2026-08-26' }] }] });
assert.deepEqual([statements.eventTime, statements.knownTime, statements.licence, statements.quality], ['2026-07-26', '2026-08-27', 'public-domain', 'filed'], 'known time is the newest filing among the values');
const filings = filingsProvenance({ source: 'SEC EDGAR submissions (public domain)', retrievedAt: '2026-11-24T04:00:00.000Z', filings: [{ filedDate: '2026-11-19' }, { filedDate: '2026-08-27' }] });
assert.deepEqual([filings.eventTime, filings.knownTime], ['2026-11-19', '2026-11-24T04:00:00.000Z']);
const profile = profileProvenance({ country: 'US', currency: 'USD', exchange: 'NMS', ipo: '', marketCapitalization: 1, name: 'X', phone: '', shareOutstanding: 1, ticker: 'X', weburl: '', logo: '', finnhubIndustry: '',
  source: 'Yahoo Finance company profile', retrievedAt: '2026-11-24T04:00:00.000Z' } as any);
assert.deepEqual([profile.short, profile.licence, profile.eventTime], ['Yahoo Finance', 'personal-use', undefined], 'the provider does not date its share count');
console.log('Provenance: quotes, macro series, the Treasury curve, SEC statements and filings, and company facts each carry source, licence, delay, event and known time from the read.');
