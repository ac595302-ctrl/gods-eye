import assert from 'node:assert/strict';
import { listPredictions, predictionAttention } from '../src/features/predictions/server/predictionReads';

// Every open prediction is read, however old (24 Dec 2026): only the newest hundred were, so an older one whose day had
// come was never named as due. SYNTHETIC records behind a store that only answers these reads; no network, no model.
const COUNT = 130, NOW = Date.now(), iso = (days: number) => new Date(NOW + days * 86_400_000).toISOString();
let payloads = 0;
const data = new Map(Array.from({ length: COUNT }, (_, index) => [`source-${index}`, { kind: 'prediction', runId: `run-${index}`, status: 'committed', subjectId: 'subject', subjectLabel: 'Harbor', cutoff: iso(-40 - index), outcome: 'yes',
  question: { text: `Question ${index}`, horizon: iso(index === COUNT - 1 ? -1 : 30), outcomes: [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' }] }, probabilities: { yes: 0.6, no: 0.4 } }]));
const objects = [...data.keys()].map((id, index) => ({ id: `object-${index}`, createdAt: iso(-40 - index), metadata: { originSourceId: id } }));
const store = {
  predictionAudienceAllows: (ids:string[])=>ids.every(id=>data.has(id)),
  listWorldMemoryObjects: ({ provenance, limit }: { provenance: { topic: string }; limit: number }) => ({ objects: provenance.topic === 'prediction' ? objects.slice(0, limit) : [] }),
  getWorldMemorySourceById: (id: string) => data.has(id) ? { id, contentHash: id } : null,
  readStructuredMemoryPayload: (id: string) => { payloads += 1; return { content: { data: data.get(id) } }; },
  evidenceLearnedSince: () => ({ count: 0, items: [] }), readEvidencePack: () => null, getWorldMemoryObject: () => null, readMemoryRecord: () => null,
} as never;
const rows = listPredictions(store);
assert.equal(rows.length, COUNT);
const last = rows.at(-1)!; assert.equal(last.question, `Question ${COUNT - 1}`); assert.deepEqual(last.attention, ['due'], 'the oldest one is due and says so');
assert.equal(rows.filter(row => row.attention?.includes('due')).length, 1);
assert.ok(payloads <= COUNT * 2, `each record is opened once for the list (${payloads} reads for ${COUNT})`);
assert.equal(typeof predictionAttention(store).watched, 'number');
console.log('predictionsDue: all predictions are read, the oldest due one is named');
