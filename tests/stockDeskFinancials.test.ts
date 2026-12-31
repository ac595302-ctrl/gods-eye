import assert from 'node:assert/strict';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import { financialsCsv, financialsFileName } from '../src/features/stock-desk/ui/lib/financialsExport';
import { accessionUrl, compactCompanyFacts, financialTable, retainIssuerFinancials, statementLines } from '../src/features/stock-desk/server/market/financials';

// SYNTHETIC registrant "Northwind Semiconductor" (fiscal year = calendar year). Expected values are written out here.
const row = (start: string | undefined, end: string, val: number, accn: string, form: string, filed: string) => ({ ...(start ? { start } : {}), end, val, accn, form, filed });
const record = { cik: 1045810, entityName: 'NORTHWIND SEMICONDUCTOR', facts: { 'us-gaap': {
  Revenues: { units: { USD: [
    row('2023-01-01', '2023-12-31', 800, 'K23', '10-K', '2024-02-20'),
    row('2024-01-01', '2024-03-31', 200, 'Q124', '10-Q', '2024-04-25'), row('2024-04-01', '2024-06-30', 250, 'Q224', '10-Q', '2024-07-25'),
    row('2024-07-01', '2024-09-30', 260, 'Q324', '10-Q', '2024-10-25'), row('2024-01-01', '2024-12-31', 1000, 'K24', '10-K', '2025-02-20'),
    row('2025-01-01', '2025-03-31', 300, 'Q125', '10-Q', '2025-04-24'), row('2025-01-01', '2025-03-31', 310, 'Q225', '10-Q', '2025-07-24'),
    row('2025-04-01', '2025-06-30', 330, 'Q225', '10-Q', '2025-07-24'),
  ] } },
  EarningsPerShareDiluted: { units: { 'USD/shares': [
    row('2023-01-01', '2023-12-31', 5, 'K23', '10-K', '2024-02-20'),
    row('2024-01-01', '2024-12-31', 6, 'K24', '10-K', '2025-02-20'), row('2024-01-01', '2024-12-31', 0.6, 'Q225', '10-Q', '2025-07-24'),
    // A 10-for-1 split restated Q2 2024 in the Q2 2025 report; Q3 2024 was never filed again.
    row('2024-04-01', '2024-06-30', 1.5, 'Q224', '10-Q', '2024-07-25'), row('2024-04-01', '2024-06-30', 0.15, 'Q225', '10-Q', '2025-07-24'),
    row('2024-07-01', '2024-09-30', 1.6, 'Q324', '10-Q', '2024-10-25'), row('2025-04-01', '2025-06-30', 0.17, 'Q225', '10-Q', '2025-07-24'),
  ] } },
  Assets: { units: { USD: [row(undefined, '2025-06-30', 5000, 'Q225', '10-Q', '2025-07-24')] } },
  NetCashProvidedByUsedInOperatingActivities: { units: { USD: [row('2025-01-01', '2025-03-31', 100, 'Q125', '10-Q', '2025-04-24'), row('2025-01-01', '2025-06-30', 180, 'Q225', '10-Q', '2025-07-24')] } },
  PaymentsToAcquirePropertyPlantAndEquipment: { units: { USD: [row('2025-01-01', '2025-03-31', 20, 'Q125', '10-Q', '2025-04-24'), row('2025-01-01', '2025-06-30', 50, 'Q225', '10-Q', '2025-07-24')] } },
  UnrelatedConcept: { units: { USD: [row('2025-01-01', '2025-03-31', 1, 'Q125', '10-Q', '2025-04-24')] } },
} } };
const facts = compactCompanyFacts(record);
assert.deepEqual(Object.keys(facts.concepts).sort(), ['Assets', 'EarningsPerShareDiluted', 'NetCashProvidedByUsedInOperatingActivities', 'PaymentsToAcquirePropertyPlantAndEquipment', 'Revenues'], 'only the concepts the tables use are kept');
const line = (table: ReturnType<typeof financialTable>, id: string) => table.lines.find((entry) => entry.id === id)!;

const annual = financialTable(facts, 'annual', '2025-12-31');
assert.deepEqual(annual.periods.map((period) => period.label), ['FY Dec ’23', 'FY Dec ’24']);
assert.deepEqual(line(annual, 'revenue').cells.map((cell) => cell?.value), [800, 1000]);
const eps = line(annual, 'epsDiluted').cells;
assert.deepEqual([eps[0]?.value, eps[0]?.beforeSplit], [5, 10], 'FY23 EPS was filed before a 10-for-1 split no later filing restated');
assert.deepEqual([eps[1]?.value, eps[1]?.revised], [0.6, { first: 6, firstFiled: '2025-02-20' }]);
// Point in time: before the restatement was filed, FY24 EPS is the first filed value and nothing is marked.
const before = line(financialTable(facts, 'annual', '2025-03-01'), 'epsDiluted').cells;
assert.deepEqual([before[0]?.beforeSplit, before[1]?.value, before[1]?.revised], [undefined, 6, undefined]);

const quarterly = financialTable(facts, 'quarterly', '2025-12-31');
assert.deepEqual(quarterly.periods.map((period) => `${period.label}${period.basis === 'q4-derived' ? '*' : ''}`), ['Q Mar ’24', 'Q Jun ’24', 'Q Sep ’24', 'Q Dec ’24*', 'Q Mar ’25', 'Q Jun ’25']);
const revenue = line(quarterly, 'revenue').cells;
assert.equal(revenue[3]?.value, 290, 'Q4 = 1000 − (200 + 250 + 260)');
assert.equal(revenue[3]?.derived, 'Annual value less Q1–Q3 as reported');
assert.deepEqual([revenue[4]?.value, revenue[4]?.revised?.first], [310, 300], 'Q1 2025 restated from 300 to 310');
assert.equal(line(quarterly, 'epsDiluted').cells[3], null, 'EPS does not subtract into a Q4');
// The split is dated by its restating filing, not by column order: Q3 2024 comes after the restated Q2 2024 but was filed
// before the split, so it is marked (native finding, 24 Nov 2026); Q2 2025 was filed after it.
assert.deepEqual(line(quarterly, 'epsDiluted').cells.map((cell) => cell ? [cell.value, cell.beforeSplit || 0] : null),
  [null, [0.15, 0], [1.6, 10], null, null, [0.17, 0]]);
// One period changing by a whole factor is a correction, not a split: nothing else is marked.
const corrected = compactCompanyFacts({ cik: 1, entityName: 'X', facts: { 'us-gaap': {
  Revenues: { units: { USD: [row('2023-01-01', '2023-12-31', 9, 'A', '10-K', '2024-02-01'), row('2024-01-01', '2024-12-31', 9, 'B', '10-K', '2025-02-01')] } },
  EarningsPerShareDiluted: { units: { 'USD/shares': [row('2023-01-01', '2023-12-31', 0.02, 'A', '10-K', '2024-02-01'), row('2024-01-01', '2024-12-31', 0.04, 'B', '10-K', '2025-02-01'), row('2024-01-01', '2024-12-31', 0.02, 'C', '10-K/A', '2025-03-01')] } } } } });
assert.deepEqual(line(financialTable(corrected, 'annual', '2025-12-31'), 'epsDiluted').cells.map((cell) => cell?.beforeSplit), [undefined, undefined]);
// A 1-for-10 reverse split (found missing 24 Nov 2026): the FY25 10-K restates FY23 and FY24 EPS tenfold upward and share
// counts tenfold downward. Values filed before it are marked with the factor 0.1 and read "1-for-10"; nothing is rescaled.
const reverse = compactCompanyFacts({ cik: 2, entityName: 'Y', facts: { 'us-gaap': {
  Revenues: { units: { USD: [row('2023-01-01', '2023-12-31', 9, 'A', '10-K', '2024-02-01'), row('2024-01-01', '2024-12-31', 9, 'B', '10-K', '2025-02-01'), row('2025-01-01', '2025-12-31', 9, 'C', '10-K', '2026-02-01')] } },
  EarningsPerShareDiluted: { units: { 'USD/shares': [row('2023-01-01', '2023-12-31', 0.05, 'A', '10-K', '2024-02-01'), row('2024-01-01', '2024-12-31', 0.07, 'B', '10-K', '2025-02-01'),
    row('2023-01-01', '2023-12-31', 0.5, 'C', '10-K', '2026-02-01'), row('2024-01-01', '2024-12-31', 0.7, 'C', '10-K', '2026-02-01'), row('2025-01-01', '2025-12-31', 0.9, 'C', '10-K', '2026-02-01')] } },
} } });
assert.deepEqual(line(financialTable(reverse, 'annual', '2026-06-30'), 'epsDiluted').cells.map((cell) => cell ? [cell.value, cell.beforeSplit || 0] : null),
  [[0.5, 0], [0.7, 0], [0.9, 0]], 'restated values are as filed after the split and unmarked');
const unrestated = compactCompanyFacts({ cik: 2, entityName: 'Y', facts: { 'us-gaap': {
  Revenues: { units: { USD: [row('2022-01-01', '2022-12-31', 9, 'Z', '10-K', '2023-02-01'), row('2023-01-01', '2023-12-31', 9, 'A', '10-K', '2024-02-01'), row('2024-01-01', '2024-12-31', 9, 'B', '10-K', '2025-02-01')] } },
  EarningsPerShareDiluted: { units: { 'USD/shares': [row('2022-01-01', '2022-12-31', 0.04, 'Z', '10-K', '2023-02-01'), row('2023-01-01', '2023-12-31', 0.05, 'A', '10-K', '2024-02-01'),
    row('2024-01-01', '2024-12-31', 0.07, 'B', '10-K', '2025-02-01'), row('2023-01-01', '2023-12-31', 0.5, 'C', '10-K', '2026-02-01'), row('2024-01-01', '2024-12-31', 0.7, 'C', '10-K', '2026-02-01')] } },
} } });
const reverseCells = line(financialTable(unrestated, 'annual', '2026-06-30'), 'epsDiluted').cells;
assert.deepEqual(reverseCells.map((cell) => cell ? [cell.value, cell.beforeSplit || 0] : null), [[0.04, 0.1], [0.5, 0], [0.7, 0]], 'FY22 EPS, never restated, is marked 1-for-10');
assert.ok(financialsCsv({ symbol: 'Y', cik: '2', entityName: 'Y', view: 'annual', asOf: '2026-06-30', source: 'SEC', periods: financialTable(unrestated, 'annual', '2026-06-30').periods,
  lines: [line(financialTable(unrestated, 'annual', '2026-06-30'), 'epsDiluted')] }).includes(',1-for-10,'), 'the CSV writes the reverse ratio');
assert.deepEqual(line(quarterly, 'operatingCashFlow').cells.slice(4).map((cell) => cell?.value), [100, 180], 'cash flow is year to date');
assert.deepEqual(line(quarterly, 'freeCashFlow').cells.slice(4).map((cell) => cell?.value), [80, 130]);
assert.equal(line(quarterly, 'assets').cells[5]?.value, 5000);
assert.deepEqual(financialTable(facts, 'quarterly', '2025-05-01').periods.map((period) => period.label).slice(-1), ['Q Mar ’25'], 'a quarter filed later is not known yet');
assert.equal(accessionUrl('1045810', '0001045810-26-000075'), 'https://www.sec.gov/Archives/edgar/data/1045810/000104581026000075/');

// Memory: one source per newest filing and one statements record on the issuer, revised in place.
const memory = new IntelRuntimeStore(':memory:');
const issuer = memory.upsertWorldMemoryObject({ kind: 'entity', subtype: 'organization', displayLabel: 'Northwind Semiconductor', canonicalKey: 'market-issuer:stock-desk:NWND' });
const first = retainIssuerFinancials(memory, issuer, '1045810', facts)!;
assert.equal(first.newestAccession, 'Q225');
const again = retainIssuerFinancials(memory, issuer, '1045810', facts)!;
assert.equal(again.objectId, first.objectId, 'retaining the same filing set again (the other view) keeps one record');
const statements = memory.getWorldMemoryObject(first.objectId!)!;
assert.equal(statements.subtype, 'sec_financials');
assert.match(statements.displayLabel, /Financial statements as filed/);
const source = memory.getWorldMemorySourceById(first.sourceId)!;
assert.deepEqual([source.metadata.basis, source.metadata.newestAccession, source.sensitivity], ['sec_xbrl_facts', 'Q225', 'public']);
const text = statementLines(facts).lines;
assert.ok(text.includes('Quarter ending 2024-12-31 · Revenue · 0.0M USD · Annual value less Q1–Q3 as reported'), 'a derived value says how it was calculated');
assert.ok(text.includes('Year ending 2023-12-31 · Diluted EPS · 5.00 · 10-K K23 filed 2024-02-20 · filed before a 10-for-1 split'));
assert.ok(text.includes('Quarter ending 2025-03-31 · Revenue · 0.0M USD · 10-Q Q225 filed 2025-07-24 · revised from 0.0M USD first filed 2025-04-24'));
// CSV export: one row per value with its filing and notes; formula-like text is neutralised, numbers stay numbers.
const csv = financialsCsv({ symbol: 'NWND', cik: '1045810', entityName: '=HYPERLINK("x")', view: 'quarterly', asOf: '2025-12-31', source: 'SEC EDGAR XBRL company facts (public domain)', periods: quarterly.periods, lines: quarterly.lines }).split('\r\n');
assert.equal(csv[0], 'symbol,cik,entity,statement,line,unit,period_start,period_end,period_basis,value,form,accession,filed,revised_from,revised_first_filed,filed_before_split,derived,filing_url,known_on,source,licence');
const q4 = csv.find((line) => line.includes('2024-12-31') && line.includes(',Revenue,'))!;
assert.match(q4, /,quarter \(derived\),290,10-K,K24,2025-02-20,,,,Annual value less Q1–Q3 as reported,https:\/\/www\.sec\.gov\/Archives\/edgar\/data\/1045810\/K24\/,2025-12-31,/);
assert.ok(csv.find((line) => line.includes(',310,'))!.includes(',300,2025-04-24,'), 'revised values keep the first filed value and date');
assert.ok(csv[1].startsWith('NWND,1045810,"\'=HYPERLINK(""x"")",'), 'formula-like text is prefixed and quoted');
assert.equal(financialsFileName({ symbol: 'NWND', view: 'annual', asOf: '2026-11-24' }), 'NWND-financial-statements-annual-known-2026-11-24.csv');
console.log('Financials: as-filed values with accessions, point-in-time cut-offs, restatements and splits marked, derived Q4 and free cash flow labelled, retained once on the issuer.');
