import assert from 'node:assert/strict';
import { keyReportedEvents } from '../src/features/world-map/runtime/keyReportedEvents';
import type { NewsGeoPoint } from '../src/features/world-map/runtime/geographic-data/newsGeoExtraction';

const now = Date.UTC(2026, 11, 29);
const base: NewsGeoPoint = {
  id: 'source-a', title: 'Flood reported in Lima', source: 'Publisher A', summary: '',
  locationName: 'Lima', timestamp: now, recordDate: '2026-12-28', lat: 0, lng: 0,
  region: 'latin-america', priority: 'high', sourceType: 'flash-wire',
};
const newer = { ...base, id: 'source-b', source: 'Publisher B', recordDate: '2026-12-29' };
const undated = { ...base, id: 'undated', recordDate: null };
const input: NewsGeoPoint[] = [base, newer, undated, { ...base, priority: 'normal' }, { ...base, synthetic: true },
  { ...base, modelGenerated: true }, { ...base, sourceType: 'custom-layer' }, { ...base, privateSourceType: 'email' }, { ...base, source: '' }];
assert.deepEqual(keyReportedEvents(input, '', now), [newer, base, undated]);
assert.deepEqual(keyReportedEvents(input, ' publisher b ', now), [newer]);
assert.deepEqual(keyReportedEvents(input, 'Lima', now), [newer, base, undated]);
assert.deepEqual(keyReportedEvents(input, 'unknown', now), []);
assert.equal(input[0], base);
console.log('keyReportedEvents: ok');
