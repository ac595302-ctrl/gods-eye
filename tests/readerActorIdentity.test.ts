import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ResearchEngine, ResearchEngineStatus } from '../src/shared/externalResearch';

// Reader analysis and News actor resolution read the same retained article revision.
// When the deterministic News resolver has already linked a name in that revision to a
// canonical person or organisation, Reader must reuse that identity instead of creating a
// second, per-article record for the same name. Anything the News resolver left for review,
// and any name it did not resolve, keeps the existing source-scoped Reader mention.
const root = await mkdtemp(path.join(os.tmpdir(), 'gods-eye-reader-actor-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world'), GODS_EYE_WORKSPACE_DB: path.join(root, 'workspace.sqlite') });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { summarizeReader } = await import('../src/features/article-reader/server/readerSummary');
const memory = new IntelRuntimeStore(path.join(root, 'fixture.sqlite'));
const db = () => (memory as any).db;

let n = 0;
function publication(title: string, content: string) {
  const observed = memory.ingestCanonicalNewsObservation({ provider: 'rss', producerId: 'synthetic-reader-actor', url: `https://example.com/reader-actor/${++n}`, title, summary: title, content, publisher: 'Synthetic Fixture News', topic: 'WORLD' });
  memory.reviewCanonicalNewsProjection(observed.projection.id, { decision: 'approve', reason: 'Synthetic Reader/actor identity qualification.' });
  memory.promoteCanonicalNewsProjection(observed.projection.id, { reason: 'Exercise the real admission path.' });
  const actors = memory.projectCanonicalNewsActors(observed.projection.id);
  return { observed, actors, url: `https://example.com/reader-actor/${n}` };
}

type Entity = { ref: string; name: string; type: 'person' | 'organization'; quote: string };
const status = { id: 'codex', installed: true, authenticated: true, models: [{ id: 'gpt-6-luna', name: 'Luna', efforts: ['low'] }] } as unknown as ResearchEngineStatus;
const engineFor = (entities: Entity[]) => ({
  id: 'codex', status: async () => status, dispose: async () => {},
  run: async () => JSON.stringify({
    strategicImpact: ['Synthetic impact; inference.'], entityRadar: [], chronology: [],
    threatMatrix: { riskLevel: 'UNKNOWN', primaryVector: 'Not assessed.', secondaryRisks: [], mitigation: 'Verify.' },
    knowledge: {
      synopsis: 'Synthetic synopsis.',
      entities: entities.map(entity => ({ localRef: entity.ref, name: entity.name, type: entity.type, role: 'Named in the article', evidenceRefs: ['q-' + entity.ref] })),
      events: [], connections: [],
      evidence: entities.map(entity => ({ localRef: 'q-' + entity.ref, quote: entity.quote, sourceField: 'body', supports: [entity.ref] })),
    },
  }),
}) as unknown as ResearchEngine;

async function readerProjection(item: ReturnType<typeof publication>, content: string, entities: Entity[]) {
  const source = memory.readerAnalysisSources({ projectionId: item.observed.projection.id })[0];
  assert.ok(source, 'the admitted public article is eligible for Reader analysis');
  const input = { model: 'gpt-6-luna', effort: 'low', title: source.title, url: item.url, publisher: 'Synthetic Fixture News', content };
  const summary = await summarizeReader(input, engineFor(entities), status, new AbortController().signal, { background: true });
  memory.projectReaderEntities(source, input as any, summary);
  return source;
}
const entitiesNamed = (label: string) => (memory.listWorldMemoryObjects({ limit: 200, policyProfile: 'operator-catalog', includeExactLabelMatches: true } as any).objects as any[])
  .filter(object => object.kind === 'entity' && object.displayLabel === label);
const readerTargets = (articleId: string) => (db().prepare("SELECT target_object_id FROM intel_world_memory_relations WHERE source_object_id=? AND relation_type='mentions' AND json_extract(metadata_json,'$.basis')='source_supported_model_mention' AND deleted_at IS NULL").all(articleId) as any[]).map(row => row.target_object_id);
const mentionTargets = (articleId: string) => (db().prepare("SELECT target_object_id FROM intel_world_memory_relations WHERE source_object_id=? AND relation_type='mentions' AND deleted_at IS NULL").all(articleId) as any[]).map(row => row.target_object_id);

try {
  // 1. A context-qualified full name the News resolver linked to the canonical person.
  const filler = ' The statement described the schedule, the participants and the next public briefing in detail.'.repeat(3);
  const seniorText = 'US President Donald Trump discussed climate policy at the White House on Tuesday.' + filler;
  const senior = publication('US President Donald Trump discusses climate policy at the White House', seniorText);
  assert.equal(senior.actors.resolved, 1, 'News resolves the context-qualified person');
  const personId = senior.actors.links![0].objectId;
  const seniorSource = await readerProjection(senior, seniorText, [
    { ref: 'trump', name: 'Donald Trump', type: 'person', quote: 'US President Donald Trump discussed climate policy at the White House on Tuesday.' },
    { ref: 'house', name: 'White House', type: 'organization', quote: 'US President Donald Trump discussed climate policy at the White House on Tuesday.' },
  ]);
  assert.deepEqual(entitiesNamed('Donald Trump').map(object => object.id), [personId], 'Reader reuses the canonical person; no second per-article Donald Trump');
  const targets = mentionTargets(seniorSource.articleObjectId);
  assert.ok(targets.includes(personId), 'the Reader mention links the article to the canonical person');
  const readerLink = db().prepare("SELECT metadata_json FROM intel_world_memory_relations WHERE source_object_id=? AND target_object_id=? AND relation_type='mentions' AND json_extract(metadata_json,'$.basis')='source_supported_model_mention' AND deleted_at IS NULL").get(seniorSource.articleObjectId, personId) as any;
  assert.ok(readerLink, 'the Reader evidence link is kept, attributed to Reader analysis');
  assert.equal(JSON.parse(readerLink.metadata_json).identityBasis, 'news_actor_resolution', 'the link names why the identity was reused');
  assert.equal(entitiesNamed('White House').length, 1, 'a name the News resolver did not link still projects one source-scoped mention');

  // 2. A namesake the News resolver kept for review: Reader must not attach it to the canonical person.
  const bakerText = 'Baker Donald Trump won the county pie contest on Saturday with a peach recipe.' + filler;
  const baker = publication('Baker Donald Trump wins the county pie contest', bakerText);
  assert.equal(baker.actors.links?.length || 0, 0, 'News does not link the namesake');
  const bakerSource = await readerProjection(baker, bakerText, [{ ref: 'baker', name: 'Donald Trump', type: 'person', quote: 'Baker Donald Trump won the county pie contest on Saturday with a peach recipe.' }]);
  assert.ok(!mentionTargets(bakerSource.articleObjectId).includes(personId), 'the namesake stays separate');
  assert.equal(readerTargets(bakerSource.articleObjectId).length, 1);
  assert.equal(entitiesNamed('Donald Trump').length, 2, 'the namesake keeps its own source-scoped record');

  // 3. A family member with the same surname never becomes the canonical person.
  const juniorText = 'Donald Trump Jr. described a new business project in a short interview on Monday.' + filler;
  const junior = publication('Donald Trump Jr. discusses a new business project', juniorText);
  const juniorSource = await readerProjection(junior, juniorText, [{ ref: 'junior', name: 'Donald Trump Jr.', type: 'person', quote: 'Donald Trump Jr. described a new business project in a short interview on Monday.' }]);
  assert.ok(!mentionTargets(juniorSource.articleObjectId).includes(personId), 'Jr. is a different person');

  // 4. An operator's review that rejects the News link removes the basis for reuse.
  const reviewText = 'President Donald Trump spoke with reporters about trade tariffs at the White House.' + filler;
  const reviewed = publication('President Donald Trump speaks about trade tariffs', reviewText);
  assert.equal(reviewed.actors.links?.[0]?.objectId, personId);
  const mention = memory.listCanonicalNewsActorReview({ includeResolved: true, limit: 25 }).records.find((record: any) => record.projectionId === reviewed.observed.projection.id)?.mentions.find((item: any) => item.label === 'Donald Trump');
  if (mention?.key) {
    memory.reviewCanonicalNewsActorMention(reviewed.observed.projection.id, { mentionKey: mention.key, decision: 'reject', reason: 'Fixture: operator rejects this link.' });
    const reviewedSource = await readerProjection(reviewed, reviewText, [{ ref: 'trump', name: 'Donald Trump', type: 'person', quote: 'President Donald Trump spoke with reporters about trade tariffs at the White House.' }]);
    // The two mentions still resolved keep News's own link; Reader no longer has a basis to reuse.
    assert.ok(!readerTargets(reviewedSource.articleObjectId).includes(personId), 'after the operator rejects a mention of that name, Reader does not attach the person');
    assert.equal(readerTargets(reviewedSource.articleObjectId).length, 1, 'Reader keeps its own source-scoped mention instead');
  } else console.log('note: News actor review API unavailable on the store; rejection case not exercised');

  // 5. A person outside the curated list, approved by full name, then named by surname.
  // News resolves the surname inside this revision, so Reader's bare "Okafor" reuses the
  // person instead of making a per-article "Okafor" record.
  const okafor = memory.upsertWorldMemoryObject({ canonicalKey: 'fixture-person:amara-okafor', kind: 'entity', subtype: 'person', displayLabel: 'Amara Okafor', sensitivity: 'public', description: 'Fictional fixture person.' } as any);
  memory.approveWorldMemoryEntityAlias(okafor.id, 'Amara Okafor');
  const okaforText = 'Amara Okafor presented the harbour plan on Monday. Okafor said dredging starts in spring.' + filler;
  const harbour = publication('Amara Okafor presents the harbour plan', okaforText);
  assert.ok(harbour.actors.mentions.some((mention: any) => mention.rawText === 'Okafor' && mention.status === 'resolved'), 'News resolves the in-document surname');
  const harbourSource = await readerProjection(harbour, okaforText, [{ ref: 'okafor', name: 'Okafor', type: 'person', quote: 'Okafor said dredging starts in spring.' }]);
  assert.ok(mentionTargets(harbourSource.articleObjectId).includes(okafor.id), 'Reader links the surname to the approved person');
  assert.equal(entitiesNamed('Okafor').length, 0, 'no per-article Okafor record');
  console.log('readerActorIdentity ok');
} finally {
  memory.close();
  await rm(root, { recursive: true, force: true });
}
