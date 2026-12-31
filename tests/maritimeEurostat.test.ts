import assert from 'node:assert/strict';
import {
  EUROSTAT_MARITIME_MAX_BYTES, EUROSTAT_MARITIME_POLICY, EUROSTAT_MARITIME_PORTS,
  EUROSTAT_MARITIME_TIMEOUT_MS, eurostatMaritimeUrl, parseEurostatMaritime, readEurostatMaritime, readEurostatMaritimeWithOriginal,
} from '../src/features/world-map/server/maritime/eurostat';

// Synthetic JSON-stat cube: deliberately permuted axes so fixed positional parsing gives wrong answers.
// The number is a count of arrivals, and the same vessel can call more than once.
const category = (index: Record<string, number>, label: Record<string, string>) => ({ category: { index, label } });
const fixture = {
  class: 'dataset', source: 'ESTAT', updated: '2026-12-18T23:00:00+0100', extension: { id: 'MAR_TF_QM' },
  id: ['time', 'rep_mar', 'unit', 'vessel', 'tonnage', 'freq'], size: [3, 2, 1, 3, 1, 1],
  dimension: {
    time: category({ '2025-Q1': 0, '2026-Q1': 1, '2026-Q2': 2 }, { '2025-Q1': '2025-Q1', '2026-Q1': '2026-Q1', '2026-Q2': '2026-Q2' }),
    rep_mar: category({ NL_0NLRTM: 0, FI_0FIHEL: 1 }, { NL_0NLRTM: 'Rotterdam', FI_0FIHEL: 'Helsinki' }),
    unit: category({ NR: 0 }, { NR: 'Number' }),
    vessel: category({ TOTAL: 0, LBK: 1, ODC_CNT: 2 }, { TOTAL: 'Total', LBK: 'Liquid bulk tanker', ODC_CNT: 'Container ship' }),
    tonnage: category({ TOTAL: 0 }, { TOTAL: 'Total' }), freq: category({ Q: 0 }, { Q: 'Quarterly' }),
  },
  value: { '0': 20, '1': 5, '2': 7, '3': 0, '6': 30, '7': 8, '9': 4, '10': 2, '15': 0 },
  status: { '6': 'p', '12': 'u' },
};
const body = JSON.stringify(fixture), at = '2026-12-28T03:00:00.000Z';
const snapshot = parseEurostatMaritime(body, at);
const rotterdam = snapshot.ports.find(port => port.sourceCode === 'NL_0NLRTM')!;
const helsinki = snapshot.ports.find(port => port.sourceCode === 'FI_0FIHEL')!;
assert.equal(rotterdam.id, 'maritime:eurostat:mar_tf_qm:port:NL_0NLRTM');
assert.equal(rotterdam.position, null, 'the statistical reporting code is not a geographic coordinate');
assert.equal(rotterdam.latestQuarter, '2026-Q1', 'missing a later quarter must not create a zero or become the latest count');
assert.deepEqual(rotterdam.periods[1].arrivals, { value: 30, status: 'p' });
assert.deepEqual(rotterdam.periods[2].arrivals, { value: null, status: 'u' }, 'a flagged missing cell remains missing');
assert.deepEqual(rotterdam.periods[0].vesselClasses.map(item => [item.code, item.observation.value]), [['LBK', 5], ['ODC_CNT', 7]]);
assert.deepEqual(rotterdam.yearOverYear, { currentQuarter: '2026-Q1', priorQuarter: '2025-Q1', difference: 10, percent: 50 });
assert.equal(helsinki.latestQuarter, '2026-Q2');
assert.equal(helsinki.periods[2].arrivals.value, 0, 'an explicitly published zero is a real observation');
assert.equal(helsinki.yearOverYear, null, 'no comparison is made if the matching prior quarter is missing');
assert.equal(snapshot.source.publisherUpdatedAt, fixture.updated);
assert.equal(snapshot.source.retrievedAt, at);
assert.equal(snapshot.source.original.bytes, Buffer.byteLength(body));
assert.match(snapshot.source.original.sha256, /^[a-f0-9]{64}$/);
assert.match(snapshot.source.attribution, /Eurostat/);
assert.match(snapshot.source.termsUrl, /copyright-notice/);
assert.equal(snapshot.source.cadence, 'quarterly');
assert.deepEqual(snapshot.unreturnedPortCodes, ['BE_0BE003', 'DE_1DEHAM', 'EL_0GRPIR', 'ES_2ESBCN'], 'omitted selected ports are disclosed, never represented as zero');
assert(snapshot.unavailable.includes('Daily port activity'));
assert(snapshot.unavailable.includes('Chokepoint transits'));

const zeroPrior = { ...fixture, value: { ...fixture.value } };
delete (zeroPrior.value as Record<string, number>)['15'];
const noDivision = parseEurostatMaritime(JSON.stringify(zeroPrior), at).ports.find(port => port.sourceCode === 'FI_0FIHEL')!;
assert.deepEqual(noDivision.yearOverYear, { currentQuarter: '2026-Q1', priorQuarter: '2025-Q1', difference: 4, percent: null });

const query = new URL(eurostatMaritimeUrl());
assert.equal(query.origin, 'https://ec.europa.eu');
assert.deepEqual(query.searchParams.getAll('rep_mar'), [...EUROSTAT_MARITIME_PORTS]);
assert.equal(query.searchParams.get('lastTimePeriod'), '12');
assert.equal(query.searchParams.get('unit'), 'NR');
assert.equal(query.searchParams.get('tonnage'), 'TOTAL');
assert.equal(EUROSTAT_MARITIME_POLICY.minIntervalMs, 12 * 3_600_000);
assert.equal(EUROSTAT_MARITIME_POLICY.maxPer24h, 2);

assert.throws(() => parseEurostatMaritime(JSON.stringify({ ...fixture, extension: { id: 'OTHER' } }), at), /unexpected/);
assert.throws(() => parseEurostatMaritime(JSON.stringify({ ...fixture, value: { '0': -1 } }), at), /invalid vessel count/);
assert.throws(() => parseEurostatMaritime(JSON.stringify({ ...fixture, value: { '18': 5 } }), at), /invalid observation index/);
assert.throws(() => parseEurostatMaritime(JSON.stringify({ ...fixture, updated: 'tomorrow' }), at), /invalid publisher update/);
assert.throws(() => parseEurostatMaritime(' '.repeat(EUROSTAT_MARITIME_MAX_BYTES + 1), at), /size limit/);
assert.throws(() => parseEurostatMaritime(JSON.stringify({ ...fixture, size: [3, 2, 1, 21, 1, 1] }), at), /dimension size/);
assert.throws(() => parseEurostatMaritime(JSON.stringify({ ...fixture, dimension: { ...fixture.dimension,
  time: category({ '2025-Q1': 0, '2026-Q1': 0, '2026-Q2': 2 }, fixture.dimension.time.category.label),
} }), at), /dimension index/);

let reads = 0;
const cache = { read: async (url: string, request: { timeoutMs: number; maxBytes: number; json?: boolean }) => {
  reads += 1;
  assert.equal(url, eurostatMaritimeUrl());
  assert.deepEqual(request, { timeoutMs: EUROSTAT_MARITIME_TIMEOUT_MS, maxBytes: EUROSTAT_MARITIME_MAX_BYTES, json: true });
  return { state: 'stale' as const, answer: { status: 200, contentType: 'application/json', body, fetchedAt: Date.parse(at) },
    nextReadAt: Date.parse(at) + EUROSTAT_MARITIME_POLICY.minIntervalMs, notice: 'Source temporarily unavailable.' };
} };
const fromCache = await readEurostatMaritime(cache);
assert.equal(reads, 1, 'all ports and classes share one batch');
assert.equal(fromCache.source.state, 'stale');
assert.equal(fromCache.source.notice, 'Source temporarily unavailable.');
assert.equal(fromCache.source.retrievedAt, at, 'stale evidence keeps its original retrieval time');
const withOriginal = await readEurostatMaritimeWithOriginal(cache);
assert.equal(withOriginal.originalBody, body, 'canonical retention receives the exact answer used to compute the projection');
assert.equal(withOriginal.snapshot.source.original.sha256, fromCache.source.original.sha256);
await assert.rejects(readEurostatMaritime({ read: async () => ({ state: 'refused', retryAt: 123, notice: 'Wait before retrying.' }) }), /Wait before retrying/);
await assert.rejects(readEurostatMaritime({ read: async () => ({ state: 'upstream_error', answer: { status: 429, contentType: 'application/json', body: '{}', fetchedAt: Date.parse(at) } }) }), /HTTP 429/);
console.log('Maritime Eurostat: sparse quarterly source cells, class flags, source identity, bounded batch and stale/error handling.');
