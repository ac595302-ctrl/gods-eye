import assert from 'node:assert/strict';
import { acceptedWireEvents, dedupeWireEvents, type WireEvent } from '../src/store/useFlashWireStore';

const event = (id: string, url: string, timestamp: number, source = 'OpenSecrets'): WireEvent => ({
  id, title: `Event ${id}`, summary: 'Provenance must survive a refresh.', source, sourceType: 'financial', url, timestamp,
  metadata: { source: source.toLowerCase() },
});

const prior = event('prior', 'https://example.test/article?utm_source=old', 10, 'Recorded source');
const duplicate = event('replacement', 'https://example.test/article', 20, 'New source');
const newEvent = event('new', 'https://example.test/new', 30);
const accepted = acceptedWireEvents([duplicate, newEvent], [prior]);

assert.deepEqual(accepted.map((item) => item.id), ['new'], 'staged enrichment admits only new identities');
const merged = dedupeWireEvents([...accepted, prior]);
assert.equal(merged.find((item) => item.id === 'prior')?.source, 'Recorded source', 'prior event provenance is retained');

console.log('Flash Wire staging contracts passed.');
