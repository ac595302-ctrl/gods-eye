import assert from 'node:assert/strict';
import {
  SINGAPORE_MARITIME_MAX_BYTES, SINGAPORE_MARITIME_POLICY, SINGAPORE_MARITIME_TIMEOUT_MS,
  parseSingaporeMaritime, readSingaporeMaritimeWithOriginal, singaporeMaritimeUrl,
} from '../src/features/world-map/server/maritime/singapore';

// Synthetic examples in the published API shape; no network, actual maritime data, or operator database.
const totalId = 'd_d48c5a038904f6da3c603cd854b6c191';
const breakdownId = 'd_8f264219109e61fffa87ac64dd5a9a65';
const totalRows = [
  { month: '2026-11', number_of_vessels: '1,200' },
  { month: '2026-10', number_of_vessels: '0' },
  { month: '2026-09', number_of_vessels: null },
  { month: '2025-11', number_of_vessels: '1000' },
  { month: '2025-10', number_of_vessels: '-' },
  { month: '2025-09', number_of_vessels: '800' }, // sentinel, outside 14 retained months
];
const breakdownRows = [
  { month: '2026-10', vessel_type: 'Container', number_of_vessels: '300' },
  { month: '2026-10', vessel_type: 'Tug', number_of_vessels: '50' },
  { month: '2026-10', vessel_type: 'Unfamiliar category', number_of_vessels: '999' },
  { month: '2025-10', vessel_type: 'Container', number_of_vessels: '250' },
  { month: '2025-09', vessel_type: 'Tug', number_of_vessels: 'n/a' },
  { month: '2025-08', vessel_type: 'Tug', number_of_vessels: '10' }, // sentinel
];
const answer = (resource_id: string, records: unknown[], total = records.length) => JSON.stringify({ success: true, result: { resource_id, records, total } });
const totalBody = answer(totalId, totalRows, 25), breakdownBody = answer(breakdownId, breakdownRows, 25);
const at = '2026-12-28T03:00:00.000Z';

const total = parseSingaporeMaritime('total', totalBody, at);
assert.equal(total.latestMonth, '2026-11');
assert.equal(total.periods.length, 14);
assert.equal(total.periods[0].month, '2026-11');
assert.equal(total.periods[13].month, '2025-10');
assert.deepEqual(total.periods[0].arrivals, { value: 1200, status: null });
assert.equal(total.periods[0].preliminary, true);
assert.equal(total.periods[1].preliminary, false);
assert.equal(total.periods[1].arrivals.value, 0, 'a published zero remains zero');
assert.deepEqual(total.periods[2].arrivals, { value: null, status: null });
assert.equal(total.periods[3].coverage, 'missing', 'an omitted month is missing, not a zero');
assert.deepEqual(total.periods[13].arrivals, { value: null, status: '-' });
assert.deepEqual(total.yearOverYear, { currentMonth: '2026-11', priorMonth: '2025-11', difference: 200, percent: 20 });
assert.equal(total.source.retrievedAt, at);
assert.equal(total.source.original?.bytes, Buffer.byteLength(totalBody));
assert.match(total.source.original!.sha256, /^[a-f0-9]{64}$/);
assert.match(total.source.attribution, /Maritime and Port Authority of Singapore/);
assert.match(total.source.termsUrl, /open-data-licence/);
assert(total.source.limitations.some(line => line.includes('gross-tonnage scale')));

const breakdown = parseSingaporeMaritime('breakdown', breakdownBody, at, 'cached');
assert.equal(breakdown.latestMonth, '2026-10', 'the breakdown has its own latest month');
assert.equal(breakdown.periods[0].arrivals.value, null, 'even a set of classes is never added into a total');
assert.deepEqual(breakdown.periods[0].vesselClasses.map(item => [item.label, item.observation.value]), [
  ['Container', 300], ['Tug', 50], ['Unfamiliar category', 999],
]);
assert.equal(breakdown.periods[0].preliminary, true);
assert.equal(breakdown.periods[1].coverage, 'missing');
assert.equal(breakdown.yearOverYear, null, 'the total source alone owns the total comparison');
assert.equal(breakdown.source.state, 'cached');

const zeroBaseline = parseSingaporeMaritime('total', answer(totalId, [
  { month: '2026-11', number_of_vessels: '5' }, { month: '2025-11', number_of_vessels: '0' },
]), at);
assert.deepEqual(zeroBaseline.yearOverYear, { currentMonth: '2026-11', priorMonth: '2025-11', difference: 5, percent: null });
const cutOff = parseSingaporeMaritime('breakdown', answer(breakdownId, [
  { month: '2026-11', vessel_type: 'Container', number_of_vessels: '5' },
  { month: '2025-10', vessel_type: 'Tanker', number_of_vessels: '6' },
], 3), at);
assert.equal(cutOff.periods[13].coverage, 'partial');
assert.deepEqual(cutOff.periods[13].vesselClasses, [], 'a possibly cut-off month does not present a partial class set as complete');
assert.equal(cutOff.periods[0].vesselClasses[0].observation.value, 5, 'earlier complete months remain usable');

assert.throws(() => parseSingaporeMaritime('total', answer(totalId, [...totalRows].reverse()), at), /not sorted/);
assert.throws(() => parseSingaporeMaritime('total', answer(totalId, [{ month: '2027-02', number_of_vessels: '7' }]), at), /future/);
assert.throws(() => parseSingaporeMaritime('total', answer(totalId, [{ month: '2026-11', number_of_vessels: '-1' }]), at), /invalid vessel count/);
assert.throws(() => parseSingaporeMaritime('total', answer(breakdownId, totalRows), at), /unexpected dataset/);
assert.throws(() => parseSingaporeMaritime('breakdown', answer(breakdownId, [breakdownRows[0], breakdownRows[0]]), at), /duplicate/);
assert.throws(() => parseSingaporeMaritime('total', ' '.repeat(SINGAPORE_MARITIME_MAX_BYTES + 1), at), /size limit/);

const totalQuery = new URL(singaporeMaritimeUrl('total')), breakdownQuery = new URL(singaporeMaritimeUrl('breakdown'));
assert.equal(totalQuery.searchParams.get('resource_id'), totalId);
assert.equal(breakdownQuery.searchParams.get('resource_id'), breakdownId);
assert.equal(totalQuery.searchParams.get('sort'), 'month desc');
assert.equal(totalQuery.searchParams.get('limit'), '15');
assert.equal(breakdownQuery.searchParams.get('limit'), '200');
assert.equal(SINGAPORE_MARITIME_POLICY.maxPer24h, 4);

let calls = 0;
const answerFor = (body: string) => ({ state: 'fresh' as const, answer: { status: 200, contentType: 'application/json', body, fetchedAt: Date.parse(at) }, nextReadAt: Date.parse(at) + 1 });
const cache = { read: async (url: string, request: { timeoutMs: number; maxBytes: number; json?: boolean }) => {
  calls += 1;
  assert.deepEqual(request, { timeoutMs: SINGAPORE_MARITIME_TIMEOUT_MS, maxBytes: SINGAPORE_MARITIME_MAX_BYTES, json: true });
  if (url === singaporeMaritimeUrl('total')) return answerFor(totalBody);
  assert.equal(url, singaporeMaritimeUrl('breakdown'));
  return answerFor(breakdownBody);
} };
const loaded = await readSingaporeMaritimeWithOriginal(cache);
assert.equal(calls, 2, 'one bounded query for each publisher dataset');
assert.equal(loaded.snapshot.total.latestMonth, '2026-11');
assert.equal(loaded.snapshot.breakdown.latestMonth, '2026-10');
assert(loaded.originalBody.includes(`=== Singapore MPA monthly arrivals: total ===\n${totalBody}`));
assert(loaded.originalBody.includes(`=== Singapore MPA monthly arrivals: breakdown ===\n${breakdownBody}`));
assert.notEqual(loaded.snapshot.total.source.original?.sha256, loaded.snapshot.breakdown.source.original?.sha256);

const partial = await readSingaporeMaritimeWithOriginal({ read: async (url: string) => url === singaporeMaritimeUrl('total')
  ? { state: 'upstream_error' as const, answer: { status: 429, contentType: 'application/json', body: '{}', fetchedAt: Date.parse(at) } }
  : answerFor(breakdownBody) });
assert.equal(partial.snapshot.total.source.state, 'unavailable');
assert.match(partial.snapshot.total.source.error!, /429/);
assert.equal(partial.snapshot.total.source.original, null);
assert.equal(partial.snapshot.breakdown.source.state, 'fresh');
assert.equal(partial.snapshot.breakdown.latestMonth, '2026-10');
assert(!partial.originalBody.includes('monthly arrivals: total'));
assert(partial.originalBody.includes(breakdownBody));

const cancelled = new AbortController();
cancelled.abort();
await assert.rejects(readSingaporeMaritimeWithOriginal(cache, cancelled.signal));
console.log('Singapore maritime: independently sourced monthly totals and classes, preliminary status, bounded responses and partial failure.');
