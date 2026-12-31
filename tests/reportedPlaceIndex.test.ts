import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type Database from 'better-sqlite3';
import type { ArticlePlaceResult } from '../src/features/world-map/runtime/geographic-data/articlePlace';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ge-place-index-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world'),GODS_EYE_WORLD_MEMORY_KEY:'disposable-synthetic-place-index'});
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { recomputeCanonicalNewsRevisionPlaces } = await import('../src/platform/memory/server/articlePlaceMaintenance');
const { createWorldMemoryGraphV2Page } = await import('../src/platform/memory/server/worldMemoryGraphV2');
const { unifiedMemorySearch } = await import('../src/platform/memory/server/search/unifiedMemorySearch');
const { FeedResearchSourceIndex } = await import('../src/features/ask-ai/server/research/feedSources');

const file=path.join(root,'fixture.sqlite');
let store=new IntelRuntimeStore(file);
const connection=()=>(store as unknown as {db:Database.Database}).db;
const publish=(article:string,title:string)=>{
  const result=store.ingestCanonicalNewsObservation({provider:'rss',producerId:'synthetic',url:'https://example.test/'+article,
    title,summary:title,publisher:'Synthetic Daily',topic:'WORLD',metadata:{articlePlace:{resolverVersion:'provider-claim'}}});
  store.reviewCanonicalNewsProjection(result.projection.id,{decision:'approve',reason:'Synthetic fixture.'});
  const promotion=store.promoteCanonicalNewsProjection(result.projection.id);
  return {articleId:result.article.id, revisionId:result.revision.id,sourceId:promotion.item.projection.worldMemorySourceId!};
};
const catalog=(query:string)=>store.listWorldMemoryObjects({query,limit:20,collection:'sources',policyProfile:'operator-catalog'});
const ids=(query:string)=>catalog(query).objects.map(row=>row.metadata.canonicalRevisionId).sort();
const sweep=()=>recomputeCanonicalNewsRevisionPlaces(store,{dryRun:false,limit:25});
let feed: InstanceType<typeof FeedResearchSourceIndex> | undefined;
try {
  const first=publish('storm','Ana Ruiz speaks in Los Angeles, California');
  const bay=publish('bay','Ana Ruiz visits ships in Guantánamo Bay');
  const island=publish('island','New exchange rates in Cuba');
  const south=publish('harbour','Ship traffic in Cartagena, Colombia');
  const spain=publish('ships','Harbour repairs in Cartagena, Spain');
  publish('unknown','No known place');
  assert.equal(store.readCanonicalNewsRevisionPlace(first.revisionId),null,'A provider cannot supply the local path');
  // Start with an older resolver result and an actual populated pre-index database.
  const db=connection();
  db.prepare("UPDATE intel_news_article_revisions SET metadata_json=json_set(cold_text(metadata_json),'$.articlePlace',json(?)) WHERE id=?")
    .run(JSON.stringify({resolverVersion:'news-geo-2026-10-31'}),first.revisionId);
  const receipts=()=>connection().prepare('SELECT id,observation_fingerprint,revision_id,cold_text(metadata_json) AS details FROM intel_news_observations ORDER BY id').all();
  const previous=receipts();
  assert.match(JSON.stringify(previous),/provider-claim/,'Provider metadata stays in its receipt only');
  db.exec('DROP TABLE intel_news_place_index; DELETE FROM intel_schema_migrations WHERE version=81');
  store.close();
  store=new IntelRuntimeStore(file);
  assert.equal(ids('place:California').length,0,'The migration itself does no backfill');
  assert.equal((await sweep()).updated,6);
  assert.equal((await sweep()).updated,0);
  connection().prepare('DELETE FROM intel_news_place_index WHERE revision_id=? AND depth=1').run(first.revisionId);
  assert.deepEqual(ids('place:Los Angeles County'),[]);
  assert.equal((await recomputeCanonicalNewsRevisionPlaces(store,{dryRun:false,onlyMissing:true,limit:25})).updated,1,'A partial index is repaired');
  assert.equal((await sweep()).updated,0);
  const stale=store.readCanonicalNewsRevisionPlace(first.revisionId) as ArticlePlaceResult;
  store.writeCanonicalNewsRevisionPlaces([{revisionId:bay.revisionId,articlePlace:stale}]);
  assert.deepEqual(ids('place:Los Angeles County'),[first.revisionId],'A path cannot be transferred between publications');
  assert.deepEqual(receipts(),previous);
  assert.deepEqual(ids('place:Cuba'),[island.revisionId,bay.revisionId].sort());
  assert.deepEqual(ids('place-exact:Cuba'),[island.revisionId]);
  assert.deepEqual(ids('place-exact:Guantanamo Bay'),[bay.revisionId]);
  assert.deepEqual(ids('place:Bolivar'),[south.revisionId]);
  assert.deepEqual(ids('place:Cartagena, Colombia'),[south.revisionId]);
  assert.deepEqual(ids('place:Cartagena, Spain'),[spain.revisionId]);
  assert.deepEqual(ids('place:Cartagena, France'),[]);
  assert.deepEqual(ids('place:registry:geonames:5368381'),[first.revisionId]);
  assert.equal(catalog('place:Los Angeles County').total,1);
  assert.deepEqual(ids('place-exact:California'),[]);
  assert.deepEqual(ids('text:Los Angeles County'),[]);
  assert.equal(store.listWorldMemoryObjects({query:'place:Cuba',provenance:{apps:['notepad']}}).objects.length,0);
  const record=catalog('place:California').objects[0];
  assert.equal(store.readMemoryRecord({id:record.id})?.reportedPlace?.place?.placePath?.[1].label,'Los Angeles County');
  const graph=createWorldMemoryGraphV2Page(store,{query:'place:California',limit:20});
  assert.deepEqual(graph.seedNodes.map(node=>node.nodeKey),['object:'+record.id]);
  assert.equal(graph.contextNodes.length,0);
  const result=await unifiedMemorySearch({
    catalog:async query=>store.listWorldMemoryObjects(query),resolveRedirects:()=>new Map(),
    lexical:()=>{throw Error('Geographic lookup cannot expand to a keyword search');},
  },{query:'place:California'});
  assert.deepEqual(result.hits.map(hit=>hit.object.id),[record.id]);
  const person=store.upsertWorldMemoryObject({kind:'entity',subtype:'person',canonicalKey:'fixture:ana',displayLabel:'Ana Ruiz'});
  for (const item of [record,catalog('place:Guantanamo Bay').objects[0]]) {
    store.upsertWorldMemoryRelation({sourceObjectId:item.id,targetObjectId:person.id,relationType:'mentions'});
  }
  store.close();
  store=new IntelRuntimeStore(file);
  feed=new FeedResearchSourceIndex(':memory:',()=>store);
  const research=async(query:string)=>(await feed!.search(query,32,true,false)).map(row=>row.canonicalRevisionId).sort();
  assert.deepEqual(await research('place:registry:iso3166_1_alpha3:CUB'),[bay.revisionId,island.revisionId].sort());
  assert.deepEqual(await research('place:California'),[first.revisionId]);
  const next=publish('storm','Ana Ruiz speaks in Havana, Cuba');
  assert.equal(next.articleId,first.articleId);
  assert.equal((await sweep()).updated,1);
  assert.deepEqual(await research('place:California'),[]);
  assert.deepEqual(ids('place:California'),[]);
  assert.deepEqual(ids('place-exact:Havana'),[next.revisionId]);
  assert.equal(catalog('place:Havana').objects[0].id,record.id);
  assert.equal(store.readMemoryRecord({id:record.id,sourceId:first.sourceId})?.reportedPlace?.place?.label,'Los Angeles');
  assert.equal(store.getWorldMemoryObject(person.id)?.displayLabel,'Ana Ruiz');
  assert.equal(store.readMemoryRecord({id:person.id})?.reportedPlace,undefined);
  store.deleteWorldMemorySource(next.sourceId,{reason:'synthetic withdrawal'});
  assert.deepEqual(ids('place:Havana'),[]);
  assert.deepEqual(ids('place:California'),[first.revisionId]);
  assert.deepEqual(await research('place:Havana'),[]);
  assert.equal(store.readCanonicalNewsRevisionPlaces([next.revisionId]).size,0);
  store.restoreWorldMemorySource(next.sourceId);
  assert.deepEqual(ids('place:California'),[]);
  assert.deepEqual(ids('place:Havana'),[next.revisionId]);
  assert.deepEqual(await research('place:Havana'),[next.revisionId]);
  const expire=connection().prepare("UPDATE intel_world_memory_sources SET metadata_json=json_set(metadata_json,'$.policyEnvelope.expiresAt','2000-01-01T00:00:00Z') WHERE id=?");
  expire.run(next.sourceId);
  assert.deepEqual(ids('place:Havana'),[]);
  assert.deepEqual(await research('place:Havana'),[]);
  assert.equal(store.readCanonicalNewsRevisionPlaces([next.revisionId]).size,0);
  console.log('Old profile upgrade, exact vs enclosing place lookup, graph, research, Feed, identity, revision and withdrawal passed.');
} finally {
  feed?.close();
  store.close();
  fs.rmSync(root,{recursive:true,force:true});
}
