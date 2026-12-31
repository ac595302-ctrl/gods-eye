import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Disposable canonical stores, synthetic providers and a fixed clock; no network or operator data.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-upcoming-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world'), GODS_EYE_WORLD_MEMORY_KEY: 'upcoming-fixture-key' });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { AlcoMarketStore } = await import('../src/features/stock-desk/server/market/store');
const { retainMarketReadEvidence } = await import('../src/features/stock-desk/server/market/workspaceMemory');
const { retainSportsMatches, sportsKeys, sportsMemoryId } = await import('../src/features/global-feed/server/sports/sportsMemory');
const { normalizeEvent, SPORTS_LEAGUES } = await import('../src/features/global-feed/server/sports/service');
const { readUpcomingMemory } = await import('../src/features/global-feed/server/timeline/upcomingProjection');
const { validDay, validInstant } = await import('../src/features/global-feed/shared/timeline/upcoming');
const memory = new IntelRuntimeStore(path.join(root, 'memory.sqlite')) as any;
const market = new AlcoMarketStore(path.join(root, 'market.sqlite'));
const now = Date.parse('2026-12-28T12:00:00Z');
try {
  assert.equal(validDay('2026-02-29'), false);
  assert.equal(validDay('2028-02-29'), true);
  assert.equal(validInstant('2026-12-29T10:00:00'), false, 'an unknown time zone is not an instant');
  assert.equal(validInstant('2026-12-29T10:00:00Z'), true);

  const earnings = retainMarketReadEvidence({ endpoint: '/calendar/earnings', data: [
    { symbol: 'EXMP', name: 'Example Systems', isoDate: '2026-12-29', source: 'Fixture earnings provider', retrievedAt: '2026-12-28T10:00:00Z', time: 'after close', epsEst: '$1.00', padding: 'x'.repeat(260_000) },
    { symbol: 'BAD', name: 'Invalid date', isoDate: '2027-02-30', source: 'Fixture earnings provider' },
    { symbol: 'FAKE', name: 'Fallback', isoDate: '2026-12-29', source: 'Fixture', isFallback: true },
  ] }, market, memory);
  assert.equal(memory.getWorldMemoryObject(earnings.snapshotId).metadata.payloadNamespace, 'large-market-packet', 'the complete multipart response is retained');
  retainMarketReadEvidence({ endpoint: '/calendar/ipo', data: [
    { symbol: 'NEW', name: 'New Fixture', isoDate: '2027-01-04', status: 'upcoming', dateBasis: 'Expected pricing', source: 'Fixture IPO provider' },
    { symbol: 'OLD', name: 'Priced Fixture', isoDate: '2027-01-04', status: 'priced', source: 'Fixture IPO provider' },
  ] }, market, memory);
  retainMarketReadEvidence({ endpoint: '/alt/economic-calendar', data: { source: 'BLS release schedule; figures from ALFRED', retrievedAt: '2026-12-28T09:00:00Z', releases: [
    { name: 'Consumer Price Index', at: '2027-01-12T13:30:00Z', status: 'upcoming', figures: [] },
    { name: 'Old release', at: '2026-12-27T13:30:00Z', status: 'released', figures: [] },
  ] } }, market, memory);
  // Private watchlist endpoint is excluded even when its source packet is in Memory.
  retainMarketReadEvidence({ endpoint: '/calendar/earnings/watched?symbols=PRIVATE', data: { rows: [{ symbol: 'PRIVATE', name: 'Private Fixture', isoDate: '2026-12-29', source: 'Fixture' }] } }, market, memory);

  const league = SPORTS_LEAGUES.NFL;
  const raw = { id: 'game-1', date: '2027-01-03T18:00:00Z', competitions: [{ timeValid: false, status: { type: { state: 'pre', shortDetail: 'TBD' } }, competitors: [
    { homeAway: 'home', team: { id: 'home', displayName: 'Fixture Home' } }, { homeAway: 'away', team: { id: 'away', displayName: 'Fixture Away' } },
  ] }] };
  const game = normalizeEvent(raw, league)!;
  assert.equal(game.timeSet, false);
  retainSportsMatches(memory, [game], () => league);
  const sportsId = sportsMemoryId(sportsKeys.match(league, game.id));
  assert.equal(memory.getWorldMemoryObject(sportsId).metadata.timeSet, false);
  const reads = {
    list: async (type: string, limit: number) => memory.listWorldMemoryObjects({ subtypes: [type], ...(type === 'market_workspace_snapshot' ? { query: 'Market calendar' } : {}), limit, includeTotal: false }).objects,
    listBound: async (ids: string[], sourceId: string) => memory.listWorldMemoryObjects({ objectIds: ids, provenance: { sourceId, app: 'global-feed', kind: 'feed_item' }, limit: ids.length, includeTotal: false }).objects,
    record: async (id: string, sourceId: string, namespace?: string) => memory.readMemoryRecord({ id, sourceId, ...(namespace ? { payloadNamespace: namespace } : {}) }),
  };
  const signal = new AbortController().signal;
  const first = await readUpcomingMemory(reads as any, 'ALL', signal, now);
  assert.deepEqual(first.observations.map(row => row.kind).sort(), ['earnings', 'economic-release', 'ipo', 'sports']);
  assert.equal(first.observations.find(row => row.kind === 'earnings')?.status, 'provider-estimate');
  assert.equal(first.observations.find(row => row.kind === 'earnings')?.sourceId, earnings.sourceId);
  assert.equal(first.observations.find(row => row.kind === 'sports')?.status, 'needs-review');
  assert.equal(first.observations.some(row => JSON.stringify(row).includes('PRIVATE')), false);
  assert.equal(first.observations.some(row => JSON.stringify(row).includes('260_000') || JSON.stringify(row).includes('xxxxx')), false, 'source packets do not leave as bulk payload');

  const fixed = normalizeEvent({ ...raw, competitions: [{ ...raw.competitions[0], timeValid: true, status: { type: { state: 'pre', shortDetail: '1:00 PM' } } }] }, league)!;
  retainSportsMatches(memory, [fixed], () => league);
  assert.equal(memory.getWorldMemoryObject(sportsId).metadata.timeSet, true, 'a precision change revises the existing event');
  assert.equal((await readUpcomingMemory(reads as any, 'SPORTS', signal, now)).observations[0].status, 'provider-schedule');
  const unknown = { ...fixed, timeSet: undefined };
  retainSportsMatches(memory, [unknown], () => league);
  assert.equal(memory.getWorldMemoryObject(sportsId).metadata.timeSet, 'unknown', 'a later unknown value does not retain stale precision');
  assert.equal((await readUpcomingMemory(reads as any, 'SPORTS', signal, now)).observations[0].status, 'needs-review');
  retainSportsMatches(memory, [{ ...unknown, statusDetail: 'Postponed' }], () => league);
  assert.equal((await readUpcomingMemory(reads as any, 'SPORTS', signal, now)).observations.length, 0, 'a postponed fixture does not stay scheduled');
  retainSportsMatches(memory, [unknown], () => league);
  assert.equal((await readUpcomingMemory(reads as any, 'SPORTS', signal, now)).observations.length, 1, 'a return to an earlier schedule revises the event');
  retainSportsMatches(memory, [{ ...unknown, startTime: undefined }], () => league);
  assert.equal(memory.getWorldMemoryObject(sportsId).metadata.startTime, 'unknown');
  assert.equal((await readUpcomingMemory(reads as any, 'SPORTS', signal, now)).observations.length, 0, 'a missing new start cannot reuse an older time');
  memory.deleteWorldMemorySource(earnings.sourceId, { reason: 'synthetic withdrawal' });
  assert.equal((await readUpcomingMemory(reads as any, 'FINANCE', signal, now)).observations.some(row => row.kind === 'earnings'), false, 'withdrawn source is never revived by a cached packet');
  console.log('Global Feed upcoming: canonical source bindings, complete retained packets, date precision, withdrawal and public schedule filtering.');
} finally {
  memory.close(); market.close(); fs.rmSync(root, { recursive: true, force: true });
}
