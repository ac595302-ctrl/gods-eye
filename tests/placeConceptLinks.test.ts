import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Sub-entities form their own connections (owner, 28 Nov 2026). News is tagged with curated place topics ("Tehran");
 * the reviewed table joins each topic to the registry place it names by identifier (a `refers_to` link), so the city's
 * own record, and its country through the hierarchy, reach that news, each article labelled with how. Real schema,
 * synthetic records; no network, no model. */
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-place-topics-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world'), GODS_EYE_WORLD_MEMORY_KEY: 'place-topics-disposable-key' });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { linkPlaceConcepts, PLACE_TOPIC_KEY, placeTargetKey } = await import('../src/features/world-map/server/datasets/placeConceptLinks');
const { PLACE_CONCEPT_TARGETS } = await import('../src/shared/placeConceptRegistry');
const { readWorldPlace } = await import('../src/features/world-map/server/worldPlaceRoutes');
const { canonicalObjectId } = await import('../src/platform/memory/server/identity/canonicalObjectId');
const store = new IntelRuntimeStore(path.join(root, 'memory.sqlite')) as any;
try {
  const feed = store.ingestWorldMemoryPacket({ id: 'wm_topics_feed', title: 'Synthetic feed', sourceApp: 'global-feed', sourceKind: 'file_import', scopeKey: 'topics-fixture', text: 'Synthetic', sensitivity: 'public' }, { materializeCanonical: false }).source.id;
  const record = (canonicalKey: string, kind: string, subtype: string, label: string) => store.upsertWorldMemoryObject({ canonicalKey, kind, subtype, displayLabel: label }, { sourceId: feed }).id as string;
  // Registry places: Iran (by ISO code) and Tehran (by GeoNames ID) under it; the topics as the news admits them.
  const iran = record(placeTargetKey(PLACE_CONCEPT_TARGETS.iran), 'location', 'country', 'Iran');
  const tehran = record(placeTargetKey(PLACE_CONCEPT_TARGETS.tehran), 'location', 'locality', 'Tehran');
  assert.equal(iran, canonicalObjectId(placeTargetKey(PLACE_CONCEPT_TARGETS.iran)));
  store.linkWorldMemoryHierarchy({ childId: tehran, parentId: iran, scheme: 'admin', originSourceId: feed, basis: 'registry', level: 'locality' });
  const tehranTopic = record(PLACE_TOPIC_KEY('tehran'), 'location', 'article-place', 'Tehran');
  const iranTopic = record(PLACE_TOPIC_KEY('iran'), 'location', 'article-place', 'Iran');
  const middleEast = record(PLACE_TOPIC_KEY('middle-east'), 'location', 'article-place', 'Middle East');
  const article = (key: string, title: string, topic: string) => { const id = record(`fixture:${key}`, 'evidence', 'news_article', title); store.upsertWorldMemoryRelation({ sourceObjectId: id, targetObjectId: topic, relationType: 'tagged_with', originSourceId: feed }); return id; };
  const cityNews = article('a1', 'Tehran water rationing begins', tehranTopic);
  const countryNews = article('a2', 'Iran budget passes', iranTopic);
  const regionNews = article('a3', 'Middle East shipping costs rise', middleEast);

  // Before the links, the registry places have no news.
  assert.equal(readWorldPlace(store, iran)!.news!.total, 0);

  // Every other table entry too, as on the operator store: all 55 links in one commit (its key stays within the store's
  // 180-character bound; a joined list of topics did not, and the first native pass failed, 28 Nov 2026).
  for (const [conceptId, target] of Object.entries(PLACE_CONCEPT_TARGETS)) {
    if (conceptId === 'iran' || conceptId === 'tehran') continue;
    record(placeTargetKey(target), 'location', target.registry === 'geonames' ? 'locality' : 'country', conceptId);
    record(PLACE_TOPIC_KEY(conceptId), 'location', 'article-place', conceptId);
  }
  const first = linkPlaceConcepts(store);
  assert.equal(first.linked, Object.keys(PLACE_CONCEPT_TARGETS).length, 'every topic in Memory is joined to its place');
  assert.ok(first.topicsNotInMemory === 0 && first.unresolved >= 10);
  const again = linkPlaceConcepts(store);
  assert.deepEqual([again.linked, again.unchanged, again.withdrawn], [0, Object.keys(PLACE_CONCEPT_TARGETS).length, 0], 'a second pass writes nothing');
  const links = store.listWorldMemoryRelations({ objectIds: [tehranTopic], query: 'refers', limit: 10 }).relations.filter((item: any) => item.relationType === 'refers_to');
  assert.deepEqual(links.map((item: any) => [item.targetObjectId, item.status, item.metadata.basis]), [[tehran, 'verified', 'place-concept-registry']]);

  // Tehran's own record reaches its news through the topic; Iran reaches its own and Tehran's, labelled.
  const city = readWorldPlace(store, tehran)!;
  assert.deepEqual(city.news!.items.map(item => [item.objectId, item.via, item.topic]), [[cityNews, null, 'Tehran']]);
  const country = readWorldPlace(store, iran)!;
  assert.deepEqual(new Set(country.news!.items.map(item => item.objectId)), new Set([cityNews, countryNews]));
  assert.deepEqual(country.news!.items.find(item => item.objectId === cityNews)!.via, { objectId: tehran, label: 'Tehran' }, 'news about Tehran is labelled as coming through Tehran');
  assert.equal(country.news!.items.some(item => item.objectId === regionNews), false, 'a region topic with no registry place reaches no country');
  // The shared scope read (Feed place filter, Intel Search, Investigations) sees the same, with the topic it came through.
  const scoped = store.readWorldMemoryRecordsInHierarchyScope({ scope: { objectId: tehran }, relationTypes: ['tagged_with'] });
  assert.deepEqual(scoped.records.map((item: any) => [item.objectId, item.links[0].memberId, item.links[0].through?.objectId]), [[cityNews, tehran, tehranTopic]]);
  // A link that is rejected on review no longer carries news.
  store.upsertWorldMemoryRelation({ ...links[0], status: 'rejected' });
  assert.equal(readWorldPlace(store, tehran)!.news!.total, 0);
  // ...and the next intake pass does not restore it over the review.
  linkPlaceConcepts(store);
  assert.equal(readWorldPlace(store, tehran)!.news!.total, 0, 'a rejected link stays rejected');
} finally { store.close?.(); fs.rmSync(root, { recursive: true, force: true }); }
console.log('Place topics: joined to registry places by identifier, idempotent, news reaches the city and its country labelled, a rejected link stops it.');
