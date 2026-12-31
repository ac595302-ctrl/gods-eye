import assert from 'node:assert/strict';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import { parseSecSubmissions, retainIssuerFilings } from '../src/features/stock-desk/server/market/filings';

// Recorded shape of an SEC submissions record (synthetic registrant "Northwind Semiconductor", CIK 1045810 format).
const record = { cik: '1045810', name: 'NORTHWIND SEMICONDUCTOR', filings: { recent: {
  accessionNumber: ['0001696841-26-000016', '0001045810-26-000090', '0001921094-26-001223', '0001045810-26-000088', '0001045810-26-000084', '0001045810-25-000001'],
  filingDate: ['2026-11-23', '2026-11-23', '2026-11-19', '2026-11-17', '2026-11-16', '2024-01-05'],
  reportDate: ['2026-11-19', '2026-11-22', '', '2026-11-17', '2026-09-30', '2023-12-31'],
  acceptanceDateTime: ['2026-11-23T21:54:28.000Z', '2026-11-23T13:57:54.000Z', '2026-11-19T21:45:59.000Z', '2026-11-17T21:20:51.000Z', '2026-11-16T21:41:59.000Z', '2024-01-05T12:00:00.000Z'],
  form: ['4', '8-K', '144', '8-K', 'NT 10-K', '10-K'],
  items: ['', '5.02,9.01', '', '2.02,7.01,9.01', '', ''],
  primaryDocument: ['xslF345X06/wk-form4.xml', 'nwnd-20261122.htm', 'xsl144X01/primary_doc.xml', 'nwnd-20261117.htm', 'primary_doc.xml', 'nwnd-10k.htm'],
  primaryDocDescription: ['FORM 4', '8-K', '', '8-K', '', '10-K'],
} } };

const filings = parseSecSubmissions(record, new Date('2026-11-24T00:00:00Z'));
assert.deepEqual(filings.map((filing) => filing.form), ['4', '8-K', '144', '8-K'], 'unlisted forms and filings older than 550 days are left out');
const officerChange = filings[1];
assert.deepEqual(officerChange.items, [{ code: '5.02', label: 'Director or officer change' }], 'item 9.01 (exhibits) describes no event');
assert.equal(officerChange.reportDate, '2026-11-22');
assert.equal(officerChange.acceptedAt, '2026-11-23T13:57:54.000Z');
assert.equal(officerChange.url, 'https://www.sec.gov/Archives/edgar/data/1045810/000104581026000090/nwnd-20261122.htm');
assert.equal(filings[2].reportDate, undefined, 'a blank period stays missing');
assert.deepEqual(filings[3].items.map((item) => item.code), ['2.02', '7.01']);

const memory = new IntelRuntimeStore(':memory:');
const issuer = memory.upsertWorldMemoryObject({ kind: 'entity', subtype: 'organization', displayLabel: 'Northwind Semiconductor', canonicalKey: 'market-issuer:stock-desk:NWND' });
const first = retainIssuerFilings(memory, issuer, '1045810', filings);
assert.ok(first.sourceId);
assert.equal(first.filings.length, 4);
assert.ok(first.filings.every((filing) => filing.objectId));
assert.equal(first.filings[1].eventIds.length, 1, 'one event for item 5.02');
assert.equal(first.filings[3].eventIds.length, 1, 'item 2.02 is an event; 7.01 is the publication itself');

const filingRecord = memory.getWorldMemoryObject(first.filings[1].objectId)!;
assert.equal(filingRecord.kind, 'evidence'); assert.equal(filingRecord.subtype, 'sec_filing');
assert.equal(filingRecord.identifiers.secAccession, '0001045810-26-000090');
assert.equal(filingRecord.metadata.knownAt, '2026-11-23T13:57:54.000Z', 'known time is the SEC acceptance time');
const earnings = memory.getWorldMemoryObject(first.filings[3].eventIds[0])!;
assert.equal(earnings.kind, 'event'); assert.equal(earnings.subtype, 'earnings_release');
assert.equal(earnings.metadata.occurredAt, '2026-11-17');

// Replaying the same filings is idempotent: same records, no duplicates.
const replay = retainIssuerFilings(memory, issuer, '1045810', filings);
assert.deepEqual(replay.filings.map((filing) => filing.objectId), first.filings.map((filing) => filing.objectId));

// The issuer's journey lists the filings and events in date order (operational-records rule 5).
const dossier = memory.readRecordDossier(issuer.id) as any;
const labels = (dossier.journey?.dated || []).map((entry: any) => entry.label);
assert.ok(labels.includes('Northwind Semiconductor: Results of operations (earnings release)'), 'the earnings release is on the journey');
assert.ok(labels.some((label: string) => label.includes('Current report (8-K) · 2026-11-23')), 'the filing is on the journey');
const isos = (dossier.journey?.dated || []).map((entry: any) => entry.time.iso);
assert.deepEqual(isos, [...isos].sort(), 'journey entries are in date order');
console.log('SEC filings: parsed, retained as filing evidence and 8-K events on the issuer, idempotent, and on the issuer journey.');
