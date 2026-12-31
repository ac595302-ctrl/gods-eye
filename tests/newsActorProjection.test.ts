import assert from 'node:assert/strict';
import {stagingBatchResult} from '../src/platform/memory/server/storage/stagingBatchPayloads';
import {encodePayload} from '../src/platform/memory/server/storage/payloadCodec';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import { extractNewsActorMentions } from '../src/features/global-feed/server/canonical/newsActorMentions';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'news-actor-projection-'));
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(root, 'world');
let store = new IntelRuntimeStore(path.join(root, 'fixture.sqlite'));
const db = () => (store as any).db;
let counter = 0;
function publication(title: string, summary = title) {
    const observed = store.ingestCanonicalNewsObservation({ provider: 'rss', producerId: 'synthetic-actor-review', url: `https://example.com/news-actor/${++counter}`, title, summary, content: summary, publisher: 'Synthetic Actor Fixture', topic: 'WORLD' });
    store.reviewCanonicalNewsProjection(observed.projection.id, { decision: 'approve', reason: 'Synthetic actor qualification.' });
    const promoted = store.promoteCanonicalNewsProjection(observed.projection.id, { reason: 'Exercise the real source admission path.' });
    return { observed, promoted, id: observed.projection.id, actor: store.projectCanonicalNewsActors(observed.projection.id) };
}
const liveLinks = (sourceId: string) => db().prepare("SELECT r.* FROM intel_world_memory_relations r JOIN intel_world_memory_relation_sources rs ON rs.relation_id=r.id WHERE rs.source_id=? AND r.deleted_at IS NULL AND json_extract(r.metadata_json,'$.relationContext')='actor_mention'").all(sourceId);
try {
    const first = publication('President Donald J. Trump discusses policy at the White House');
    const second = publication('President Trump announces data center policy');
    assert.equal(first.actor.resolved, 1);
    assert.equal(second.actor.resolved, 1);
    const a = store.projectCanonicalNewsActors(first.id), b = store.projectCanonicalNewsActors(second.id);
    assert.equal(a.links![0].objectId, b.links![0].objectId, 'supported name variants share one canonical actor');
    const personId = a.links![0].objectId;
    const neighborhood=store.readWorldMemoryEntityEvidence([personId]).entities[0];assert.equal(neighborhood.urls.length,2);assert.equal(neighborhood.sourceCount,2,'actor retrieval retains two publication receipts without counting the publisher twice');
    const publicationBatch = stagingBatchResult(db(),db().prepare('SELECT result_json,result_z FROM intel_world_memory_staging_batches WHERE id=?').get(first.promoted.promotionBatchId));
    const before = { objects: db().prepare('SELECT count(*) n FROM intel_world_memory_objects').get().n, relations: db().prepare('SELECT count(*) n FROM intel_world_memory_relations').get().n, revision: store.getWorldMemoryObject(personId)!.revision };
    store.promoteCanonicalNewsProjection(first.id, {});
    assert.deepEqual({ objects: db().prepare('SELECT count(*) n FROM intel_world_memory_objects').get().n, relations: db().prepare('SELECT count(*) n FROM intel_world_memory_relations').get().n, revision: store.getWorldMemoryObject(personId)!.revision }, before, 'replay does not create records or churn entity revisions');
    assert.equal(stagingBatchResult(db(),db().prepare('SELECT result_json,result_z FROM intel_world_memory_staging_batches WHERE id=?').get(first.promoted.promotionBatchId)), publicationBatch, 'actor extension preserves the original immutable article batch');
    const evidence = store.getWorldMemoryRelation(a.links![0].relationId)!.evidence[0] as any;
    assert.equal(first.observed.revision.title.slice(evidence.start, evidence.end), evidence.rawText);
    assert.equal(evidence.field, 'title');
    assert.equal(evidence.canonicalRevisionId, first.observed.revision.id);
    const family = publication('President Donald Trump Jr. meets Ivanka Trump about Trump Organization');
    assert.equal(family.actor.resolved, 0, 'family and organization names do not resolve to the senior person');
    const ambiguous = publication('Trump attends a local gathering');
    assert.equal(ambiguous.actor.resolved, 0);
    assert.ok(ambiguous.actor.pending > 0);
    const namesake = publication('Donald Trump wins a local baking competition');
    assert.equal(namesake.actor.resolved, 0, 'a full name without identity context is not proof');
    const foreignRole=publication('President Biden congratulates baker Donald Trump');assert.equal(foreignRole.actor.resolved,0,'another person’s office is not identity context for a namesake');
    const mixed=publication('US President Donald Trump congratulates a local baker','US President Donald Trump met baker Donald Trump.');assert.ok(mixed.actor.mentions.some(m=>m.status==='review'&&m.rawText==='Donald Trump'),'a namesake in the same publication still needs its own source review');
    const queue = store.listCanonicalNewsActorReview();
    assert.ok(queue.records.some(row => row.projectionId === ambiguous.id));
    const sameName = store.upsertWorldMemoryObject({ canonicalKey: 'fixture:other-trump', kind: 'entity', subtype: 'person', displayLabel: 'Donald Trump', identifiers: { wikidata: 'Q900000001' }, description: 'A separately reviewed fictional namesake.', sensitivity: 'public', reviewStatus: 'verified' });
    const mention = store.projectCanonicalNewsActors(ambiguous.id).mentions[0];
    const reviewed = store.reviewCanonicalNewsActorMention(ambiguous.id, { mentionKey: mention.key!, decision: 'resolve', objectId: sameName.id, reason: 'The retained source concerns this fictional namesake.' });
    assert.equal(reviewed.links![0].objectId, sameName.id);
    assert.equal(store.getWorldMemoryObject(sameName.id)!.description, 'A separately reviewed fictional namesake.');
    assert.equal(store.getWorldMemoryObject(sameName.id)!.reviewStatus, 'verified');
    assert.ok(!store.getWorldMemoryObject(sameName.id)!.aliases.includes('Trump'), 'reviewing one mention does not create a global surname alias');
    // Correct an already resolved mention, retain the decision history, and allow an explicit reversal.
    const rejected = store.reviewCanonicalNewsActorMention(ambiguous.id, { mentionKey: mention.key!, decision: 'reject', reason: 'This occurrence is not an actor reference.' });
    assert.equal(rejected.resolved, 0);
    assert.equal(liveLinks(ambiguous.promoted.item.projection.worldMemorySourceId!).length, 0);
    const restored = store.reviewCanonicalNewsActorMention(ambiguous.id, { mentionKey: mention.key!, decision: 'resolve', objectId: sameName.id, reason: 'Rechecked the original source reference.' });
    assert.equal(restored.resolved, 1);
    assert.equal(liveLinks(ambiguous.promoted.item.projection.worldMemorySourceId!).length, 1, 'returning to an earlier decision restores its source contribution');
    assert.equal(db().prepare('SELECT count(*) n FROM intel_news_actor_review_decisions WHERE projection_id=?').get(ambiguous.id).n, 3);
    const privateEntity = store.upsertWorldMemoryObject({ canonicalKey: 'fixture:restricted-person', kind: 'entity', subtype: 'person', displayLabel: 'Private Person', sensitivity: 'restricted' });
    assert.throws(() => store.reviewCanonicalNewsActorMention(namesake.id, { mentionKey: store.projectCanonicalNewsActors(namesake.id).mentions[0].key!, decision: 'resolve', objectId: privateEntity.id, reason: 'Invalid privacy expansion.' }), /eligible/);
    store.reviewCanonicalNewsProjection(ambiguous.id, { decision: 'revoke', reason: 'Withdraw synthetic source.' });
    assert.throws(() => store.reviewCanonicalNewsActorMention(ambiguous.id, { mentionKey: mention.key!, decision: 'resolve', objectId: personId, reason: 'Cannot resolve withdrawn sources.' }), /active projected/);
    assert.equal(store.projectCanonicalNewsActors(ambiguous.id).status, 'unavailable');
    // All operator-approved full aliases, beyond the curated actor registry, use the same path.
    const alice = store.upsertWorldMemoryObject({ canonicalKey: 'fixture:alice', kind: 'entity', subtype: 'person', displayLabel: 'Alice Mercer', sensitivity: 'public' });
    store.approveWorldMemoryEntityAlias(alice.id, 'Alice Mercer');
    assert.equal(publication('Alice Mercer presents her research').actor.links![0].objectId, alice.id);
    store.approveWorldMemoryEntityAlias(alice.id, 'Mercer');
    assert.equal(publication('Mercer presents her research').actor.resolved, 0, 'approved surname alone still lacks referent context');
    const alice2 = store.upsertWorldMemoryObject({ canonicalKey: 'fixture:alice2', kind: 'entity', subtype: 'person', displayLabel: 'Alice Mercer', identifiers: { wikidata: 'Q900000002' }, sensitivity: 'public' });
    store.approveWorldMemoryEntityAlias(alice2.id, 'Alice Mercer');
    assert.equal(publication('Alice Mercer presents a new research project').actor.resolved, 0, 'multiple approved targets require review rather than row-order selection');
    // Model-produced QIDs never enroll themselves as identity authority.
    const model = store.upsertWorldMemoryObject({ canonicalKey: 'fixture:model-qid', kind: 'entity', subtype: 'person', displayLabel: 'Invented model person', identifiers: { wikidata: 'Q22686' }, metadata: { originClass: 'model_extraction' } });
    assert.notEqual(model.id, personId);
    assert.throws(() => store.commitWorldMemoryPromotionBatch({ producerId: 'canonical-news-actor-project', idempotencyKey: 'client-actor-bypass', objects: [], relations: [] }), /server-only/);
    // Reference coverage is independent of editorial topic membership.
    const musk=publication('Tesla CEO Elon Musk discusses electric cars');
    const musk2=publication('SpaceX founder Elon Reeve Musk discusses rockets');
    assert.equal(musk.actor.resolved,2);assert.equal(musk.actor.links![0].objectId,musk2.actor.links![0].objectId);
    assert.equal(store.getWorldMemoryObject(musk.actor.links![0].objectId)!.subtype,'person');
    const bakerMusk=publication('Tesla CEO Jane Example congratulates baker Elon Musk');
    assert(!bakerMusk.actor.mentions.some(m=>m.label==='Elon Musk'&&m.status==='resolved'),'another actor company role cannot qualify a namesake');
    // Any retained full-name candidate can become an explicitly reviewed person.
    const unknown=publication('Mira Solano explains a new research finding');
    const candidate=unknown.actor.mentions.find(m=>m.rawText==='Mira Solano')!;
    assert.equal(candidate.status,'review');assert.equal(unknown.actor.resolved,0);
    const olderUnknown=publication('Mira Solano presents her research');
    const created=store.createCanonicalNewsMentionPerson(unknown.id,{mentionKey:candidate.key!,reason:'Reviewed the retained source and confirmed this is the named researcher.',approveFullName:true});
    assert.equal(created.object!.kind,'entity');assert.equal(created.object!.subtype,'person');
    assert.equal(store.createCanonicalNewsMentionPerson(unknown.id,{mentionKey:candidate.key!,reason:'Idempotent repeated review.'}).object!.id,created.object!.id);
    assert.equal(publication('Mira Solano publishes another finding').actor.links![0].objectId,created.object!.id,'approved full names work outside the curated list');
    assert.equal((await store.repairCanonicalNewsActors({limit:25})).processed,1,'new reviewed aliases reopen earlier unresolved source receipts');
    assert.equal(store.projectCanonicalNewsActors(olderUnknown.id).links![0].objectId,created.object!.id);
    assert.equal(publication('Solano publishes another finding').actor.resolved,0,'first/surname alone is not an identity approval');
    const oldCoverage=db().prepare('SELECT result_json FROM intel_news_actor_projections WHERE projection_id=?').get(musk.id);
    const priorResult=JSON.parse(oldCoverage.result_json);delete priorResult.coverageVersion;
    // A receipt written before the coverage column (migration 74) carries its version only in its JSON.
    db().prepare('UPDATE intel_news_actor_projections SET result_json=?,coverage_version=NULL WHERE projection_id=?').run(JSON.stringify(priorResult),musk.id);
    assert.equal((await store.repairCanonicalNewsActors({limit:25})).processed,1,'existing completed receipts are revisited when deterministic coverage expands');
    assert.equal(db().prepare('SELECT coverage_version v FROM intel_news_actor_projections WHERE projection_id=?').get(musk.id).v,5,'a rewritten receipt records its coverage in the column');
    // A packed receipt with an older coverage is revisited too: the repair query reads the column, never the packed JSON.
    db().prepare('UPDATE intel_news_actor_projections SET result_json=?,coverage_version=2 WHERE projection_id=?').run(encodePayload(JSON.stringify({...priorResult,coverageVersion:2})),musk.id);
    assert.equal((await store.repairCanonicalNewsActors({limit:25})).processed,1,'a packed receipt with older coverage is revisited');
    assert.equal(store.projectCanonicalNewsActors(musk.id).links![0].objectId,musk.actor.links![0].objectId);
    // A later build packs these results (coldJson.ts, 2 Dec 2026): every reader takes a packed value as the same text.
    {
      const plain=db().prepare('SELECT result_json FROM intel_news_actor_projections WHERE projection_id=?').get(musk.id).result_json as string;
      db().prepare('UPDATE intel_news_actor_projections SET result_json=? WHERE projection_id=?').run(encodePayload(plain),musk.id);
      assert.ok(Buffer.isBuffer(db().prepare('SELECT result_json FROM intel_news_actor_projections WHERE projection_id=?').get(musk.id).result_json));
      const replay=store.projectCanonicalNewsActors(musk.id);
      assert.equal(replay.replayed,true,'a packed result replays');
      assert.equal(replay.links![0].objectId,musk.actor.links![0].objectId);
      assert.ok(store.listCanonicalNewsActorReview({includeResolved:true,limit:200}).records.some((record:any)=>record.projectionId===musk.id),'the review list reads a packed result');
      assert.ok(store.listCanonicalNewsActorReview({includeResolved:true,limit:200,query:'elon musk'}).records.some((record:any)=>record.projectionId===musk.id),'the review search looks inside a packed result');
      assert.equal((await store.repairCanonicalNewsActors({limit:25})).processed,0,'a packed current receipt is neither an error nor revisited');
      db().prepare('UPDATE intel_news_actor_projections SET result_json=? WHERE projection_id=?').run(plain,musk.id);
    }
    // A newly approved full name reopens a packed receipt that left it for review, and leaves that receipt packed.
    {
      const pending=publication('Tomas Reyna outlines a harbour plan');
      const packed=encodePayload(db().prepare('SELECT result_json FROM intel_news_actor_projections WHERE projection_id=?').get(pending.id).result_json);
      db().prepare('UPDATE intel_news_actor_projections SET result_json=? WHERE projection_id=?').run(packed,pending.id);
      const tomas=store.upsertWorldMemoryObject({canonicalKey:'fixture:tomas',kind:'entity',subtype:'person',displayLabel:'Tomas Reyna',sensitivity:'public'});
      store.approveWorldMemoryEntityAlias(tomas.id,'Tomas Reyna');
      const reopened=db().prepare('SELECT result_json,coverage_version FROM intel_news_actor_projections WHERE projection_id=?').get(pending.id);
      assert.equal(reopened.coverage_version,0);assert.ok(Buffer.isBuffer(reopened.result_json),'enrolment changes the column only');
      assert.equal((await store.repairCanonicalNewsActors({limit:25})).processed,1);
      assert.equal(store.projectCanonicalNewsActors(pending.id).links![0].objectId,tomas.id);
    }
    // Historical repair: dry run is read-only; bounded writes resume after cancellation/restart.
    const historical = [publication('President Trump discusses infrastructure'), publication('US President Donald Trump discusses energy'), publication('Trump speaks at an unidentified local meeting')];
    for (const row of historical)
        db().prepare('DELETE FROM intel_news_actor_projections WHERE projection_id=?').run(row.id);
    const counts = () => [db().prepare('SELECT count(*) n FROM intel_news_actor_projections').get().n, db().prepare('SELECT count(*) n FROM intel_world_memory_staging_batches').get().n, store.getWorldMemoryObject(personId)!.revision];
    const dryBefore = counts();
    const dry = await store.repairCanonicalNewsActors({ dryRun: true, limit: 2 });
    assert.equal(dry.processed, 2);
    assert.ok(dry.nextCursor);
    assert.deepEqual(counts(), dryBefore);
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(store.repairCanonicalNewsActors({ signal: controller.signal }), /abort/i);
    const repair = await store.repairCanonicalNewsActors({ limit: 2 });
    assert.equal(repair.processed, 2);
    assert.equal(repair.remaining, 1);
    store.close();
    store = new IntelRuntimeStore(path.join(root, 'fixture.sqlite'));
    const resumed = await store.repairCanonicalNewsActors({ limit: 2 });
    assert.equal(resumed.processed, 1);
    assert.equal(resumed.remaining, 0);
    assert.equal((await store.repairCanonicalNewsActors({ limit: 2 })).processed, 0);
    assert.equal(store.projectCanonicalNewsActors(second.id).links![0].objectId, personId);
    // A changed revision is retained separately, but default backfill selects the current one.
    const old = publication('President Trump discusses transport policy');
    db().prepare('DELETE FROM intel_news_actor_projections WHERE projection_id=?').run(old.id);
    store.ingestCanonicalNewsObservation({ provider: 'rss', producerId: 'synthetic-actor-review', url: old.observed.article.normalizedUrl!, title: 'Updated transport policy briefing', summary: 'New source text.', publisher: 'Synthetic Actor Fixture', topic: 'WORLD' });
    assert.equal((await store.repairCanonicalNewsActors()).processed, 0, 'backfill does not project obsolete publication revisions');
    // Source hard deletion removes extension receipts and all private review decisions.
    const hard = publication('Trump attends a private local meeting');
    store.reviewCanonicalNewsActorMention(hard.id, { mentionKey: hard.actor.mentions[0].key!, decision: 'reject', reason: 'Synthetic rejection.' });
    store.deleteWorldMemorySource(hard.promoted.item.projection.worldMemorySourceId!, { hard: true });
    assert.equal(db().prepare('SELECT count(*) n FROM intel_news_actor_review_decisions WHERE projection_id=?').get(hard.id).n, 0);
    assert.equal(db().prepare('SELECT count(*) n FROM intel_news_actor_projections WHERE projection_id=?').get(hard.id).n, 0);
    assert.ok(extractNewsActorMentions({ title: 'President Trump and Donald Trump Jr.', summary: '' }).mentions.every(m => m.rawText !== 'Donald Trump'), 'the junior suffix is not swallowed by a later surname pass');
    // Open-world people and their organizational roles converge without a reference roster.
    const exec=publication('Cedarworks CEO Amina Reyna outlines a plan', 'A new plan for next year.');
    const exec2=publication('Amina Reyna, CEO of Cedarworks, explains a new project', 'The project opens next month.');
    const sister=publication('Cedarworks president Angela Reyna discusses policy');
    const actorId=(result: typeof exec.actor, label:string)=>result.links!.map(link=>store.getWorldMemoryObject(link.objectId)!).find(object=>object.displayLabel===label)!.id;
    const person=actorId(exec.actor,'Amina Reyna'), org=actorId(exec.actor,'Cedarworks');
    assert.equal(actorId(exec2.actor,'Amina Reyna'),person);
    assert.equal(actorId(exec2.actor,'Cedarworks'),org);
    assert.notEqual(actorId(sister.actor,'Angela Reyna'),person);
    assert.equal(store.getWorldMemoryObject(person)!.reviewStatus,'unreviewed');
    const foundPeople=store.listWorldMemoryObjects({query:'Amina Reyna',collection:'people',wordStarts:true,limit:50,includeTotal:false,includeRelations:false,policyProfile:'operator-catalog'});
    assert.ok(foundPeople.objects.some(object=>object.id===person),'the Library keyword index returns the new person');
    const personRecord=store.readMemoryRecord({id:person})!;
    assert.equal(personRecord.object.id,person);assert.ok(personRecord.relations.some(link=>link.targetObjectId===org),'the canonical inspector returns the role affiliation');

    const role=store.getWorldMemoryRelation(exec.actor.roleLinks![0].relationId)!;
    const companyRecord = store.readMemoryRecord({id:org})!;
    assert.ok(companyRecord.hierarchy?.children.links.some(link=>link.relationId===role.id && link.childId===person && link.scheme==='affiliation'), 'the company lists its reported member under Affiliated people');
    assert.ok(personRecord.hierarchy?.parents.links.some(link=>link.relationId===role.id && link.parentId===org), 'person and organization share the same affiliation');
    assert.equal(role.sourceObjectId,person);assert.equal(role.targetObjectId,org);
    assert.equal(role.relationType,'member_of');assert.equal(role.status,'draft');
    assert.equal(role.epistemicStatus,'provisional');
    assert.equal(role.id,exec2.actor.roleLinks![0].relationId,'the same explicit role aggregates its source observations');
    const roleSource=role.evidence.find(e=>e.sourceId===exec.promoted.item.projection.worldMemorySourceId)!;
    assert.equal(exec.observed.revision[roleSource.field as 'title'].slice(Number(roleSource.start),Number(roleSource.end)),roleSource.rawText);
    const unrelated=publication('Baker Amina Reyna wins a local competition');
    assert.equal(unrelated.actor.resolved,0);
    const differentCompanyNamesake=publication('Northbridge CEO Amina Reyna announces a ferry contract');
    assert.notEqual(actorId(differentCompanyNamesake.actor,'Amina Reyna'),person,'same name at a different firm is not automatically merged');
    const weak1=publication('Cedarworks’s Amina Reyna comments on technology');
    assert.equal(weak1.actor.resolved,0,'fewer than four distinct qualifying article titles do not resolve weak affiliation');
    const weak2=publication('Cedarworks’s Amina Reyna presents a proposal for research');
    assert.equal(actorId(weak2.actor,'Amina Reyna'),person,'four compatible distinct headlines enable local affiliation mention resolution');
    const previousWeak=store.projectCanonicalNewsActors(weak1.id);
    assert.equal(actorId(previousWeak,'Amina Reyna'),person,'the earlier weak receipt is reopened lazily when material reaches the threshold');
    assert.equal(weak2.actor.roleLinks?.length||0,0,'a weak context does not claim the executive role as stated in this article');
    const otherName=publication('Cedarworks’s Angela Reyna speaks');
    assert.equal(otherName.actor.resolved,0,'another name at the same organization still requires its own recurrence');
    const oldRole=store.projectCanonicalNewsActors(exec.id).mentions.find(mention=>mention.field==='title'&&mention.rawText==='Amina Reyna')!;
    store.reviewCanonicalNewsActorMention(exec.id,{mentionKey:oldRole.key!,decision:'reject',reason:'Excluding title occurrence for source correction.'});
    const latestRole=store.getWorldMemoryRelation(role.id)!;
    assert.ok(latestRole.evidence.some(e=>e.sourceId===exec2.promoted.item.projection.worldMemorySourceId),'reviewing one mention retains the other source contribution');

    const containsMember=()=>store.readMemoryRecord({id:org})!.hierarchy?.children.links.some(link=>link.childId===person);
    assert.equal(containsMember(),true,'a second publication still supports the affiliation');
    const secondRole=store.projectCanonicalNewsActors(exec2.id).mentions.find(mention=>mention.field==='title'&&mention.rawText==='Amina Reyna')!;
    store.reviewCanonicalNewsActorMention(exec2.id,{mentionKey:secondRole.key!,decision:'reject',reason:'Exclude the second reported role.'});
    assert.equal(containsMember(),false,'without either supporting span the hierarchy loses the role');
    assert.ok(store.readMemoryRecord({id:org})!.hierarchy?.children.links.some(link=>link.childId===actorId(sister.actor,'Angela Reyna')),'the namesake remains independently linked');
}
finally {
    store.close();
    fs.rmSync(root, { recursive: true, force: true });
    delete process.env.GODS_EYE_WORLD_MEMORY_DIR;
}
    console.log('News actor projection, review, restart, withdrawal, bounded backfill and source-span tests passed.');