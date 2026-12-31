import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import { compareRevenue, compareToConsensus, consensusForCall, earningsReleaseFiling, keyLines, parseConsensus, releaseDocument, releaseFigures, releaseText, toneOf, webcastLinks } from '../src/features/stock-desk/server/earnings/callRoom';
import { cleanSegments, registerEarningsCallRoutes } from '../src/features/stock-desk/server/earnings/callRoomRoutes';

// Earnings call room (owner, 24 Nov 2026). SYNTHETIC SEC records and press release; no network, no model.
const html = `<html><body><p>EXAMPLE CORP REPORTS THIRD QUARTER RESULTS</p>
<p>Revenue of $12.4 billion, up 9% year over year. GAAP diluted earnings per share were $1.05, compared with $0.98 a year ago.</p>
<p>Non-GAAP diluted earnings per share were $1.32. The board declared a quarterly dividend of $0.25 per share.</p>
<p>For the fourth quarter, the company expects revenue of $12.8 billion to $13.1 billion and non-GAAP earnings per share of $1.40 to $1.45.</p>
<p>Example Corp will host a conference call at 5:00 p.m. ET today. A live webcast will be available at <a href="https://investors.example.com/events">investors.example.com</a>.</p>
<p>Net loss per diluted share in the prior segment was ($0.04).</p></body></html>`;
const text = releaseText(html);
assert.ok(!text.includes('<') && text.includes('Revenue of $12.4 billion'));
const figures = releaseFigures(text);
const eps = figures.filter((figure) => figure.kind === 'eps');
assert.deepEqual(eps.map((figure) => [figure.value, figure.basis]), [[1.05, 'GAAP'], [1.32, 'adjusted'], [-0.04, 'not stated']], 'per-share figures with their basis; a loss in parentheses is negative');
assert.ok(!figures.some((figure) => figure.kind === 'eps' && figure.value === 0.25), 'a dividend per share is not earnings');
assert.deepEqual(figures.filter((figure) => figure.kind === 'revenue').map((figure) => [figure.value, figure.unit]), [[12.4, 'billion']]);
assert.equal(figures.filter((figure) => figure.kind === 'guidance').length, 1, 'the outlook is guidance, never a reported figure');
assert.deepEqual(webcastLinks(html, text), ['https://investors.example.com/events']);
assert.deepEqual([parseConsensus('$1.28'), parseConsensus('1.28'), parseConsensus('($0.05)'), parseConsensus('TBD')], [1.28, 1.28, -0.05, null]);
const comparisons = compareToConsensus(figures, 1.28);
assert.deepEqual(comparisons.map((entry) => [entry.figure.basis, entry.outcome, entry.difference]), [['adjusted', 'beat', 0.04], ['GAAP', 'miss', -0.23]], 'the first adjusted and GAAP figures, adjusted first (consensus is usually adjusted)');
// Shaped on Dell's 24 Nov release as the native room showed it: summary bullets run together on one line, one bullet
// with a GAAP and a non-GAAP value, guidance bullets, and a table row later in the document.
const bulleted = releaseFigures(releaseText(`<p>Third-Quarter Summary • Record revenue of $54.9 billion, up 103% year over year • Record diluted earnings per share (EPS) of $8.82, up 287% year over year, and record non-GAAP diluted EPS of $9.45, up 265% • Record third-quarter cash flow from operations of $4.5 billion • Full-year FY27 revenue guidance of $202.0 billion, up 78% year over year • Full-year FY27 diluted EPS guidance of $28.24 and non-GAAP diluted EPS guidance of $29.68</p>
<table><tr><td>GAAP diluted EPS</td><td>$</td><td>7.90</td><td>134 %</td></tr></table>`));
const dell = compareToConsensus(bulleted, 6.55);
assert.deepEqual(dell.map((entry) => [entry.figure.basis, entry.figure.value]), [['adjusted', 9.45], ['GAAP', 8.82]], 'the summary values, each with its own basis (unqualified beside non-GAAP is GAAP); the table row does not win');
assert.equal(bulleted.filter((figure) => figure.kind === 'guidance').length, 2, 'only the guidance bullets are guidance');
assert.deepEqual(bulleted.filter((figure) => figure.kind === 'revenue').map((figure) => figure.value), [54.9]);
assert.ok(!releaseFigures('GAAP diluted earnings per share were $1.05, compared with $0.98 a year ago.').some((figure) => figure.value === 0.98), 'a prior-period value is not reported as this quarter');
assert.equal(compareToConsensus(figures, 1.32)[0].outcome, 'in line', 'adjusted first');
assert.deepEqual(compareToConsensus(figures, null), []);
const filing = (filedDate: string, items: string[], form = '8-K') => ({ accession: `0000000000-26-${filedDate.replace(/-/g, '').slice(2)}`, form, formLabel: 'Current report', filedDate, acceptedAt: filedDate + 'T21:05:00.000Z', items: items.map((code) => ({ code, label: code })), url: 'https://www.sec.gov/x', indexUrl: 'https://www.sec.gov/Archives/edgar/data/1/000000000026000001/0000000000-26-000001-index.htm' });
assert.equal(earningsReleaseFiling([filing('2026-11-20', ['2.02']), filing('2026-11-24', ['7.01']), filing('2026-11-25', ['2.02', '9.01'])], '2026-11-24')?.filedDate, '2026-11-25', 'an after-close release filed the next day counts');
assert.equal(earningsReleaseFiling([filing('2026-11-20', ['2.02'])], '2026-11-24'), null, 'an older release is a different quarter');
assert.equal(releaseDocument(['0000-index.htm', 'd123d8k.htm', 'd123dex991.htm', 'R1.htm']), 'd123dex991.htm');
assert.equal(releaseDocument(['form8-k.htm', 'ex99-1.htm']), 'ex99-1.htm');
const tone = toneOf('Record revenue and strong growth, despite headwinds and a challenging quarter.');
assert.deepEqual([tone.positive, tone.negative], [3, 2]);
assert.deepEqual(keyLines([{ start: 0, text: 'Thank you, operator.' }, { start: 30, text: 'We are raising our full-year guidance.' }, { start: 60, text: 'Gross margin was 44.5 percent.' }]).map((line) => line.start), [30, 60]);
// Revenue consensus (owner, 24 Nov: build it): read from the calendar provider before the release, for this report only.
const snap = { reportDate: '2026-11-24', epsAverage: 1.28, revenueAverage: 12.1e9, revenueLow: 11.9e9, revenueHigh: 12.3e9, observedAt: '2026-11-24T18:00:00.000Z', source: 'calendar provider (quote summary)' };
assert.equal(consensusForCall(snap, '2026-11-25'), snap, 'an after-close call reported the next morning still matches');
assert.equal(consensusForCall({ ...snap, reportDate: '2027-02-26' }, '2026-11-24'), null, 'after the report the provider describes the next quarter');
const revenueVsConsensus = compareRevenue(figures, snap)!;
assert.deepEqual([revenueVsConsensus.outcome, Math.round(revenueVsConsensus.difference / 1e6)], ['beat', 300], '$12.4B against $12.1B');
assert.equal(compareRevenue(figures, { ...snap, revenueAverage: 12.43e9 })!.outcome, 'in line', 'within half a percent');
assert.equal(compareRevenue(figures, null), null);
assert.equal(cleanSegments([{ start: 0, end: 20, text: 'ok' }, { start: 20, end: 10, text: 'bad' }]), null, 'a passage ending before it starts is refused');
assert.equal(cleanSegments(Array.from({ length: 1501 }, (_, index) => ({ start: index, end: index + 1, text: 'x' }))), null);

// The routes over HTTP: waiting until the 8-K appears, then the release in Memory, then the transcript in Memory.
const memory = new IntelRuntimeStore(':memory:');
const secCalls: string[] = [];
let filed = false;
const app = express();
const allow: express.RequestHandler = (_req, _res, next) => next();
let providerSnapshot: any = snap; const consensusReads: string[] = [];
registerEarningsCallRoutes(app, { read: allow, mutate: allow, memory: () => memory,
  consensus: async (symbol) => { consensusReads.push(symbol); return providerSnapshot; },
  registration: async (symbol) => symbol === 'EXMP' ? { cik: '0000000001', name: 'Example Corp', tickers: ['EXMP'], exchanges: ['Nasdaq'], formerNames: [], url: 'https://www.sec.gov/', retrievedAt: new Date().toISOString() } as any : null,
  secJson: async (url) => {
    secCalls.push(url);
    if (url.endsWith('index.json')) return { directory: { item: [{ name: 'd8k.htm' }, { name: 'dex991.htm' }] } };
    return { cik: '1', filings: { recent: filed
      ? { form: ['8-K'], filingDate: ['2026-11-24'], acceptanceDateTime: ['2026-11-24T21:05:11.000Z'], accessionNumber: ['0000000001-26-000042'], items: ['2.02,9.01'], primaryDocument: ['d8k.htm'], reportDate: ['2026-11-24'], primaryDocDescription: ['8-K'] }
      : { form: [], filingDate: [], acceptanceDateTime: [], accessionNumber: [], items: [], primaryDocument: [], reportDate: [], primaryDocDescription: [] } } };
  },
  secText: async (url) => { secCalls.push(url); return html; } });
const server = app.listen(0);
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const call = (route: string, init?: RequestInit) => fetch(base + route, init).then(async (response) => ({ status: response.status, body: await response.json() as any }));
try {
  assert.equal((await call('/api/stock-desk/earnings/exmp/room?date=bad')).status, 400);
  const waiting = await call('/api/stock-desk/earnings/EXMP/room?date=2026-11-24&consensus=%241.28');
  assert.deepEqual([waiting.body.release.state, waiting.body.company, waiting.body.consensus], ['waiting', 'Example Corp', 1.28]);
  assert.equal(waiting.body.consensusSnapshot.revenueAverage, 12.1e9, 'while waiting, the revenue consensus is read and shown');
  const kept = memory.listWorldMemoryObjects({ subtypes: ['earnings_call'], limit: 10, includeTotal: false }).objects.find((object) => object.canonicalKey === 'earnings-call:EXMP:2026-11-24');
  assert.equal((kept?.metadata as any)?.consensusSnapshot?.revenueAverage, 12.1e9, 'and kept on the call record in Memory');
  providerSnapshot = { ...snap, reportDate: '2027-02-26', revenueAverage: 99e9 };
  await call('/api/stock-desk/earnings/EXMP/room?date=2026-11-24&consensus=1.28');
  assert.equal(secCalls.length, 1, 'SEC is read at most once per 45 seconds per registrant');
  await call('/api/stock-desk/earnings/EXMP/room?date=2026-12-01'); const asked = consensusReads.length;
  await call('/api/stock-desk/earnings/EXMP/room?date=2026-12-01');
  assert.equal(consensusReads.length, asked, 'a provider with no consensus for a call is not asked again at once');
  assert.equal((await call('/api/stock-desk/earnings/NOPE/room?date=2026-11-24')).body.release.state, 'no_registration');

  filed = true;
  const later = registerLater();
  const found = await later('/api/stock-desk/earnings/EXMP/room?date=2026-11-24&consensus=1.28');
  assert.equal(found.body.release.state, 'found');
  assert.equal(found.body.release.document, 'https://www.sec.gov/Archives/edgar/data/1/000000000126000042/dex991.htm', 'the press release exhibit is read, not the 8-K cover');
  assert.deepEqual(found.body.release.comparisons.map((entry: any) => entry.outcome), ['beat', 'miss']);
  assert.deepEqual(found.body.release.webcasts, ['https://investors.example.com/events']);
  assert.deepEqual([found.body.release.revenue.outcome, found.body.release.revenue.consensus], ['beat', 12.1e9], 'after the provider moved on, the kept snapshot is used, not the next quarter');
  assert.ok(found.body.release.objectId && found.body.release.callId, 'the release figures and the call are Memory records');
  const figuresRecord = memory.getWorldMemoryObject(found.body.release.objectId)!;
  assert.deepEqual((figuresRecord.metadata as any).comparison.results.map((entry: any) => [entry.basis, entry.outcome]), [['adjusted', 'beat'], ['GAAP', 'miss']], 'the Memory record keeps each basis with its outcome');

  // Opening a call that was read before: what Memory holds answers without one provider request (20 Dec 2026).
  const secBefore = secCalls.length, consensusBefore = consensusReads.length;
  const atOnce = await call('/api/stock-desk/earnings/EXMP/room?date=2026-11-24&consensus=1.28&kept=1');
  assert.deepEqual([atOnce.status, atOnce.body.kept, atOnce.body.release.state, atOnce.body.release.objectId], [200, true, 'found', found.body.release.objectId]);
  assert.deepEqual(atOnce.body.release.comparisons.map((entry: any) => [entry.figure.basis, entry.outcome, entry.difference]), [['adjusted', 'beat', 0.04], ['GAAP', 'miss', -0.23]]);
  assert.deepEqual([atOnce.body.release.revenue.outcome, atOnce.body.release.filing.accession], ['beat', '0000000001-26-000042']);
  assert.equal((await call('/api/stock-desk/earnings/NEWCO/room?date=2026-11-24&kept=1')).body.release.state, 'reading', 'a call with nothing kept says that it is being read, not that there is no release');
  assert.deepEqual([secCalls.length, consensusReads.length], [secBefore, consensusBefore], 'no provider is read for the kept answer');

  const segments = [{ start: 0, end: 20, text: 'Good afternoon and welcome to the Example Corp third quarter call.' }, { start: 20, end: 40, text: 'Revenue grew 9 percent and we are raising our full-year guidance.' }];
  const saved = await call('/api/stock-desk/earnings/EXMP/transcript', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ date: '2026-11-24', company: 'Example Corp', consensus: '1.28', provider: 'Local Whisper', segments }) });
  assert.equal(saved.status, 200);
  const again = await call('/api/stock-desk/earnings/EXMP/transcript', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ date: '2026-11-24', company: 'Example Corp', provider: 'Local Whisper', segments: [...segments, { start: 40, end: 60, text: 'Gross margin was 44.5 percent.' }] }) });
  assert.equal(again.body.objectId, saved.body.objectId, 'a longer transcript revises the same record');
  const record = memory.getWorldMemoryObject(saved.body.objectId)!;
  assert.deepEqual([record.subtype, record.sensitivity, (record.metadata as any).segments.length, (record.metadata as any).machineTranscript], ['call_transcript', 'internal', 3, true]);
  const reopened = await registerLater()('/api/stock-desk/earnings/EXMP/room?date=2026-11-24&consensus=1.28');
  assert.equal(reopened.body.transcript.segments.length, 3, 'reopening the room reads the transcript back from Memory');
  assert.equal((await call('/api/stock-desk/earnings/EXMP/transcript', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ date: '2026-11-24', segments: [] }) })).status, 400);
  console.log('Earnings call room: release found on SEC EDGAR, figures with their sentences and basis, beat or miss per basis, webcast links, release and transcript kept and read back from Memory.');
} finally { server.close(); memory.close?.(); }

/** A second app over the same Memory with a fresh SEC cache, as a later page refresh would see after 45 seconds. */
function registerLater() {
  const next = express();
  registerEarningsCallRoutes(next, { read: allow, mutate: allow, memory: () => memory,
    registration: async () => ({ cik: '0000000001', name: 'Example Corp', tickers: ['EXMP'], exchanges: [], formerNames: [], url: '', retrievedAt: '' }) as any,
    secJson: async (url) => url.endsWith('index.json') ? { directory: { item: [{ name: 'd8k.htm' }, { name: 'dex991.htm' }] } }
      : { cik: '1', filings: { recent: { form: ['8-K'], filingDate: ['2026-11-24'], acceptanceDateTime: ['2026-11-24T21:05:11.000Z'], accessionNumber: ['0000000001-26-000042'], items: ['2.02,9.01'], primaryDocument: ['d8k.htm'], reportDate: ['2026-11-24'], primaryDocDescription: ['8-K'] } } },
    secText: async () => html });
  const listener = next.listen(0);
  const address = `http://127.0.0.1:${(listener.address() as AddressInfo).port}`;
  return (route: string) => fetch(address + route).then(async (response) => ({ status: response.status, body: await response.json() as any })).finally(() => listener.close());
}
