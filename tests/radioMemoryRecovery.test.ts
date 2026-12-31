import assert from 'node:assert/strict';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import { readRetainedRadioStations, retainRadioStations, type RadioMemoryReads } from '../src/features/global-feed/server/radio/radioMemory';
import { radioStationFromDirectory } from '../src/features/global-feed/shared/radio';

// A disposable canonical store exercises the same exact-source read as the route. Nothing reaches a provider.
const memory = new IntelRuntimeStore(':memory:');
const signal = new AbortController().signal;
const station = radioStationFromDirectory({ stationuuid: '11111111-2222-3333-4444-555555555555', name: 'Example News',
  url_resolved: 'https://example.test/live.mp3', homepage: 'https://example.test', favicon: 'https://example.test/logo.png',
  tags: 'news,talk', country: 'Kenya', countrycode: 'KE', language: 'English', codec: 'MP3', bitrate: 128, lastcheckok: 1,
  geo_lat: -1.29, geo_long: 36.82 })!;
const now = Date.now();
const firstAt = new Date(now - 2 * 86_400_000).toISOString();
const latestAt = new Date(now - 86_400_000).toISOString();
const reads: RadioMemoryReads = {
  catalog: async () => memory.listWorldMemoryObjects({ subtypes: ['radio_station'], limit: 60, includeTotal: false,
    includeRelations: false, policyProfile: 'investigative' }).objects,
  record: async (id, sourceId) => memory.readMemoryRecord({ id, sourceId }),
};

try {
  retainRadioStations(memory, [station], firstAt);
  const ids = retainRadioStations(memory, [station], latestAt);
  const id = ids.get(station.id)!;
  const record = memory.getWorldMemoryObject(id)!;
  const sourceId = record.metadata.originSourceId as string;
  const recovered = await readRetainedRadioStations(reads, signal, now);
  assert.equal(recovered.length, 1);
  assert.equal(recovered[0].retained?.knownAt, latestAt, 'the directory observation time survives the return read');
  assert.equal(recovered[0].retained?.recordId, id);
  assert.deepEqual(recovered[0].place, { lat: -1.29, lng: 36.82 });
  assert.equal(recovered[0].sourceArea?.eventLocation, false);
  assert.equal(recovered[0].stream, '', 'old records do not supply a guessed stream');
  assert.equal(recovered[0].votes, undefined, 'a missing vote count is not reported as zero');

  let active = 0, maximum = 0, started = 0;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const many: RadioMemoryReads = {
    catalog: async () => Array(8).fill(record),
    record: async (...args) => {
      active++; started++; maximum = Math.max(maximum, active);
      await gate;
      active--;
      return reads.record(...args);
    },
  };
  const pending = readRetainedRadioStations(many, signal, now);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(started, 4, 'only four Memory detail reads may start at once');
  release();
  await pending;
  assert.equal(maximum, 4);

  const cancelled = new AbortController();
  let cancelRelease!: () => void, cancelStarted = 0;
  const cancelGate = new Promise<void>(resolve => { cancelRelease = resolve; });
  const cancelling: RadioMemoryReads = { ...many, record: async (...args) => {
    cancelStarted++; await cancelGate; return reads.record(...args);
  } };
  const stopped = readRetainedRadioStations(cancelling, cancelled.signal, now);
  await new Promise<void>(resolve => setImmediate(resolve));
  cancelled.abort(); cancelRelease();
  await assert.rejects(stopped);
  assert.equal(cancelStarted, 4, 'aborting prevents the rest of the candidate page from starting');

  const withDetail = (change: (detail: NonNullable<Awaited<ReturnType<RadioMemoryReads['record']>>>) => void): RadioMemoryReads => ({
    ...reads, record: async (...args) => { const detail = await reads.record(...args); if (detail) change(detail); return detail; },
  });
  assert.deepEqual(await readRetainedRadioStations(withDetail(detail => { detail.sourceHasMore = true; }), signal, now), [],
    'an uninspected page of source grants is not silently admitted');
  assert.deepEqual(await readRetainedRadioStations(withDetail(detail => {
    const policy = detail.selectedSourceRecord!.metadata.policyEnvelope as { allowedApplications: string[] };
    policy.allowedApplications = [];
  }), signal, now), [], 'an empty application grant forbids recovery');
  assert.deepEqual(await readRetainedRadioStations(withDetail(detail => {
    const policy = detail.selectedSourceRecord!.metadata.policyEnvelope as { expiresAt: string };
    policy.expiresAt = new Date(now - 1).toISOString();
  }), signal, now), [], 'expired source permission is not reused');
  assert.deepEqual(await readRetainedRadioStations(withDetail(detail => { detail.object.revision += 1; }), signal, now), [],
    'a record changed after the candidate read is not replayed');
  assert.deepEqual(await readRetainedRadioStations({ ...reads, catalog: async () => [{ ...record,
    metadata: { ...record.metadata, tags: ['sports'] } }] }, signal, now), [], 'a non-news record does not enter the default news feed');

  assert.ok(memory.deleteWorldMemorySource(sourceId, { reason: 'test_withdrawal' }));
  assert.ok(memory.getWorldMemoryObject(id), 'the earlier source keeps the canonical object live');
  assert.deepEqual(await readRetainedRadioStations(reads, signal, now), [],
    'another live source does not authorize metadata from the withdrawn latest source');
} finally { memory.close(); }

console.log('radio recovery: exact source, policy, observation time and withdrawal pass');
