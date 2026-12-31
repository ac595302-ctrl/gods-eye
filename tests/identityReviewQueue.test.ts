import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';

// B4 identity review (owner, 20 Nov 2026). Measures the deterministic candidate rule on labelled fixtures
// (namesakes, aliases, shared identifiers, a spelling variant, unrelated names) and checks the review
// lifecycle: candidates are review-only, Merge is audited, Keep separate and Undo are respected by the queue.

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-identity-review-'));
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(directory, 'world-memory');
const store = new IntelRuntimeStore(path.join(directory, 'runtime.sqlite'));

type Mention = { key: string; name: string; type: 'person' | 'organization'; truth: string; aliases?: string[]; identifiers?: Record<string, string>; context: string };
const packet = (mention: Mention) => {
  const schemaVersion = 'reader-knowledge/v1';
  const local = `${mention.key}-local`;
  return {
    id: `${mention.key}-source`, title: mention.context, sourceApp: 'identity-fixture', sourceKind: 'feed_item' as const,
    text: JSON.stringify({ schemaVersion, source: { id: `${mention.key}-source`, kind: 'article', title: mention.context, publisher: 'Fixture' },
      entities: [{ id: local, identityScope: 'source', name: mention.name, type: mention.type, aliases: mention.aliases || [], identifiers: mention.identifiers || {}, classifiers: [], confidence: 0.7, evidenceIds: [] }],
      events: [], connections: [], causalLinks: [], evidence: [] }),
    metadata: { knowledgeExtractionVersion: schemaVersion, objects: [{ id: local, identityScope: 'source', type: mention.type, label: mention.name, aliases: mention.aliases || [] }] },
  };
};

// truth: mentions with the same truth value are the same real-world entity.
const mentions: Mention[] = [
  { key: 'exact-a', name: 'Harbor Transit Authority', type: 'organization', truth: 'harbor', context: 'Harbor Transit Authority raises fares' },
  { key: 'exact-b', name: 'Harbor Transit Authority', type: 'organization', truth: 'harbor', context: 'Harbor Transit Authority adds night buses' },
  { key: 'alias-a', name: 'International Business Machines', type: 'organization', truth: 'ibm', aliases: ['IBM'], context: 'International Business Machines reports earnings' },
  { key: 'alias-b', name: 'IBM', type: 'organization', truth: 'ibm', context: 'IBM opens a lab' },
  { key: 'id-a', name: 'Northwind Holdings', type: 'organization', truth: 'northwind', identifiers: { wikidata: 'Q900001' }, context: 'Northwind Holdings files results' },
  { key: 'id-b', name: 'Northwind Holdings plc', type: 'organization', truth: 'northwind', identifiers: { wikidata: 'Q900001' }, context: 'Northwind Holdings plc appoints a chair' },
  { key: 'namesake-a', name: 'John Smith', type: 'person', truth: 'smith-mayor', context: 'Mayor John Smith opens a bridge' },
  { key: 'namesake-b', name: 'John Smith', type: 'person', truth: 'smith-striker', context: 'Striker John Smith scores twice' },
  { key: 'variant-a', name: 'Volodymyr Zelenskyy', type: 'person', truth: 'zelenskyy', context: 'Volodymyr Zelenskyy addresses parliament' },
  { key: 'variant-b', name: 'Volodymyr Zelensky', type: 'person', truth: 'zelenskyy', context: 'Volodymyr Zelensky meets envoys' },
  { key: 'other-a', name: 'Riverside Hospital', type: 'organization', truth: 'riverside', context: 'Riverside Hospital expands' },
  { key: 'other-b', name: 'Lakeside Clinic', type: 'organization', truth: 'lakeside', context: 'Lakeside Clinic closes' },
];

try {
  // Each fixture mention resolves to its record through the store's own mention-to-object lookup.
  const truthByObject = new Map<string, string>();
  const ingest = (mention: Mention) => {
    const result = store.ingestWorldMemoryPacket(packet(mention));
    const object = (store as unknown as { findWorldMemoryObjectForCandidateMention(sourceId: string, localRef: string): { id: string } | null })
      .findWorldMemoryObjectForCandidateMention(result.source.id, `${mention.key}-local`);
    assert.ok(object, `fixture mention ${mention.key} resolves to a record`);
    truthByObject.set(object!.id, mention.truth);
    return object!.id;
  };
  for (const mention of mentions) ingest(mention);
  const page = store.getWorldMemoryIdentityCandidatePage({ status: 'review', limit: 250 });
  const truthOf = (_label: string, objectId: string) => truthByObject.get(objectId) || `unknown:${objectId}`;
  const predicted = page.candidates.map((candidate) => ({ candidate, same: truthOf(candidate.leftLabel, candidate.leftObjectId) === truthOf(candidate.rightLabel, candidate.rightObjectId) }));
  const truePairs = new Set<string>();
  mentions.forEach((left, i) => mentions.slice(i + 1).forEach((right) => { if (left.truth === right.truth) truePairs.add(left.truth); }));
  const found = new Set(predicted.filter((row) => row.same).map((row) => truthOf(row.candidate.leftLabel, row.candidate.leftObjectId)));
  const truePositives = predicted.filter((row) => row.same).length;
  const precision = predicted.length ? truePositives / predicted.length : 1;
  const recall = truePairs.size ? found.size / truePairs.size : 1;

  // Expected behaviour of deterministic-blocking-v1 on this fixture.
  assert.ok(found.has('harbor'), 'an exact name and type match becomes a review candidate');
  assert.ok(found.has('ibm'), 'a recorded alias becomes a review candidate');
  assert.ok(found.has('northwind'), 'a shared strong identifier becomes a candidate even when names differ');
  // F-259 (7 Dec 2026): a person's name in another romanization is a review candidate, ranked below an exact name.
  assert.ok(found.has('zelenskyy'), 'a spelling variant of a person name becomes a review candidate');
  const variant = predicted.find((row) => row.candidate.blockingMethod === 'spelling_variant_and_type');
  assert.ok(variant && variant.same && variant.candidate.candidateScore < predicted.find((row) => row.candidate.leftLabel === 'Harbor Transit Authority')!.candidate.candidateScore,
    'the spelling rule ranks below an exact normalized name');
  const namesake = predicted.find((row) => row.candidate.leftLabel === 'John Smith' && row.candidate.rightLabel === 'John Smith');
  assert.ok(namesake && !namesake.same, 'namesakes are queued for review, never merged automatically');
  assert.ok(!predicted.some((row) => [row.candidate.leftLabel, row.candidate.rightLabel].includes('Lakeside Clinic')), 'unrelated names are not paired');
  const strong = predicted.find((row) => row.candidate.blockingMethod === 'strong_identifier');
  assert.ok(strong && predicted.every((row) => row.candidate.candidateScore <= strong.candidate.candidateScore), 'a shared identifier ranks first');
  assert.ok(page.candidates.every((candidate) => candidate.calibratedProbability === false && candidate.status === 'review'), 'scores are rule strengths, not probabilities; nothing merges without review');
  console.log(`identity fixture (deterministic-blocking-v1 + spelling-variant-v1): ${predicted.length} candidates, precision ${precision.toFixed(2)}, recall ${recall.toFixed(2)} over ${truePairs.size} true pairs`);
  // Five candidates: the four true pairs and the John Smith namesakes (queued, never merged).
  assert.equal(predicted.length, 5); assert.equal(precision, 0.8); assert.equal(recall, 1);

  // Keep separate is a lasting decision: the pair leaves the queue.
  store.reviewWorldMemoryIdentityCandidate(namesake!.candidate.id, 'rejected');
  assert.ok(!store.listWorldMemoryIdentityCandidates({ status: 'review', limit: 250 }).some((candidate) => candidate.id === namesake!.candidate.id));

  // Merge is audited and reversible; after Undo the pair stays separate and does not return to the queue.
  const harbor = predicted.find((row) => row.candidate.leftLabel === 'Harbor Transit Authority')!.candidate;
  const merged = store.mergeWorldMemoryIdentityCandidate(harbor.id);
  const mergeId = String(merged.report.mergeId);
  assert.ok(mergeId, 'a merge returns its audit id for Undo');
  assert.equal(store.getWorldMemoryObject(harbor.rightObjectId)?.id, merged.object.id);
  store.reverseWorldMemoryMerge(mergeId, { reason: 'fixture undo' });
  assert.notEqual(store.getWorldMemoryObject(harbor.rightObjectId)?.id, store.getWorldMemoryObject(harbor.leftObjectId)?.id, 'Undo restores two records');
  assert.ok(!store.listWorldMemoryIdentityCandidates({ status: 'review', limit: 250 }).some((candidate) => candidate.id === harbor.id), 'an undone merge is kept separate, not re-queued');

  // New reporting about a kept-separate pair does not re-open it.
  ingest({ key: 'namesake-c', name: 'John Smith', type: 'person', truth: 'smith-mayor', context: 'Mayor John Smith cuts a ribbon' });
  const reopened = store.listWorldMemoryIdentityCandidates({ status: 'review', limit: 250 })
    .filter((candidate) => candidate.leftLabel === 'John Smith' && candidate.rightLabel === 'John Smith')
    .filter((candidate) => [candidate.leftObjectId, candidate.rightObjectId].sort().join('|') === [namesake!.candidate.leftObjectId, namesake!.candidate.rightObjectId].sort().join('|'));
  assert.equal(reopened.length, 0, 'a kept-separate pair stays out of the queue when new mentions arrive');
} finally {
  store.close();
  fs.rmSync(directory, { recursive: true, force: true });
  delete process.env.GODS_EYE_WORLD_MEMORY_DIR;
}
console.log('Identity review queue tests passed.');
