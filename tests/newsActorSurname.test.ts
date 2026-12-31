import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// In-document surname references for people outside the curated list. A person the
// operator approved (or reviewed) by full name is named in full, then by surname. The
// surname joins that person only inside the same revision, and only when nothing in
// the revision makes the surname ambiguous. No alias is created and nothing crosses
// documents. All names below are fictional fixtures.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'news-actor-surname-'));
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(root, 'world');
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const store = new IntelRuntimeStore(path.join(root, 'fixture.sqlite'));
const db = () => (store as any).db;
let counter = 0;
function publication(title: string, content: string) {
  const observed = store.ingestCanonicalNewsObservation({ provider: 'rss', producerId: 'synthetic-actor-surname', url: `https://example.com/surname/${++counter}`, title, summary: title, content, publisher: 'Synthetic Surname Fixture', topic: 'WORLD' });
  store.reviewCanonicalNewsProjection(observed.projection.id, { decision: 'approve', reason: 'Synthetic surname qualification.' });
  store.promoteCanonicalNewsProjection(observed.projection.id, { reason: 'Exercise the real source admission path.' });
  return { id: observed.projection.id, actor: store.projectCanonicalNewsActors(observed.projection.id) };
}
function person(label: string) {
  const object = store.upsertWorldMemoryObject({ canonicalKey: 'fixture-person:' + label, kind: 'entity', subtype: 'person', displayLabel: label, sensitivity: 'public', description: 'Fictional fixture person.' } as any);
  store.approveWorldMemoryEntityAlias(object.id, label);
  return object.id;
}
const surnameMentions = (result: { mentions: any[] }, raw: string) => result.mentions.filter(mention => mention.rawText === raw && mention.basis === 'in_document_surname');
const filler = ' The plan covers schedules, budgets and public consultation over the next year.'.repeat(2);

try {
  const okafor = person('Amara Okafor');

  // 1. Full name, then surname: the surname joins the approved person in this article.
  const first = publication('Amara Okafor outlines a port budget', 'Amara Okafor presented the plan on Monday. Okafor said the harbour needs dredging.' + filler);
  const joined = surnameMentions(first.actor, 'Okafor');
  assert.equal(joined.length, 1, 'the bare surname in the body is one resolved mention');
  assert.equal(joined[0].status, 'resolved');
  assert.equal(joined[0].label, 'Amara Okafor');
  assert.deepEqual(first.actor.links!.map(link => link.objectId), [okafor], 'one link to the approved person, no second record');
  const evidence = store.getWorldMemoryRelation(first.actor.links![0].relationId)!.evidence as any[];
  assert.ok(evidence.some(row => row.rawText === 'Okafor' && row.identityBasis === 'in_document_surname'), 'the surname span is kept as evidence and names its basis');
  assert.ok(!store.getWorldMemoryObject(okafor)!.aliases.includes('Okafor'), 'no global surname alias');
  assert.equal(db().prepare("SELECT count(*) n FROM intel_world_memory_identity_anchors WHERE object_id=? AND scheme='approved_alias' AND value='okafor'").get(okafor).n, 0, 'no approved surname anchor');

  // 2. Surname without the full name in the same revision: nothing is resolved.
  const bare = publication('Okafor speaks at the harbour', 'Okafor said the harbour needs dredging.' + filler);
  assert.equal(surnameMentions(bare.actor, 'Okafor').length, 0);
  assert.ok(!(bare.actor.links || []).some(link => link.objectId === okafor), 'a bare surname alone never reaches the person');

  // 3. Two people with the surname in one article: the surname abstains.
  const pair = publication('Amara Okafor and Chidi Okafor discuss the port', 'Amara Okafor and Chidi Okafor met on Monday. Okafor said the plan was ready.' + filler);
  assert.equal(surnameMentions(pair.actor, 'Okafor').length, 0, 'two people share the surname, so it stays unresolved');

  // 4. A surname that is also an ordinary word in the text abstains.
  person('Lena Young');
  const word = publication('Lena Young meets voters', 'Lena Young met young voters on Monday. Young said turnout matters.' + filler);
  assert.equal(surnameMentions(word.actor, 'Young').length, 0, 'an ordinary lowercase word blocks the surname');

  // 5. A family suffix in the same article blocks the surname.
  person('Paul Brandt');
  const family = publication('Paul Brandt praises his son', 'Paul Brandt praised Paul Brandt Jr. on Monday. Brandt said the business would grow.' + filler);
  assert.equal(surnameMentions(family.actor, 'Brandt').length, 0, 'a Jr. in the article makes the surname ambiguous');

  // 6. Titles are allowed; a different preceding first name is not.
  const titled = publication('Amara Okafor visits the harbour', 'Amara Okafor visited on Monday. Minister Okafor said work starts soon. Later, Ngozi Okafor spoke.' + filler);
  assert.equal(surnameMentions(titled.actor, 'Okafor').length, 0, 'an unresolved full name with the surname still blocks it');
  const titledOnly = publication('Amara Okafor visits the dock', 'Amara Okafor visited on Monday. Minister Okafor said work starts soon.' + filler);
  assert.equal(surnameMentions(titledOnly.actor, 'Okafor').length, 1, 'a title before the surname is allowed');

  // 7. The operator can exclude one surname occurrence; the full-name link stays.
  const target = surnameMentions(first.actor, 'Okafor')[0];
  const excluded = store.reviewCanonicalNewsActorMention(first.id, { mentionKey: target.key, decision: 'reject', reason: 'Fixture: this occurrence refers to someone else.' });
  assert.equal(excluded.mentions.find((mention: any) => mention.key === target.key)?.status, 'rejected');
  assert.deepEqual(excluded.links!.map(link => link.objectId), [okafor]);
  const after = store.getWorldMemoryRelation(excluded.links![0].relationId)!.evidence as any[];
  assert.ok(!after.some(row => row.rawText === 'Okafor'), 'the excluded surname is no longer evidence');

  // 8. Replay is stable: the same projection does not add a second surname mention.
  const replay = store.projectCanonicalNewsActors(titledOnly.id);
  assert.equal(surnameMentions(replay, 'Okafor').length, 1);
  console.log('newsActorSurname ok');
} finally {
  store.close();
  fs.rmSync(root, { recursive: true, force: true });
}
