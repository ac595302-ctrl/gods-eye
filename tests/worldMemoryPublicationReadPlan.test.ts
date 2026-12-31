import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {IntelRuntimeStore} from '../src/platform/memory/server/intelRuntimeStore';
import {currentArticleRevisionSql} from '../src/platform/memory/server/currentArticleRevisionSql';
import {liveObjectSourceCountSql, objectSourceMembershipSql, relationProvenanceSql} from '../src/platform/memory/server/memoryProvenanceSql';
import {resolveWorldMemoryReadPolicy} from '../src/features/unified-memory/runtime/worldMemoryReadPolicy';

const root=fs.mkdtempSync(path.join(os.tmpdir(),'memory-publication-plan-'));
process.env.GODS_EYE_WORLD_MEMORY_DIR=path.join(root,'world');
const store=new IntelRuntimeStore(path.join(root,'memory.sqlite'));
const db=(store as any).db;
try {
  const observe=(revision:number)=>store.ingestCanonicalNewsObservation({provider:'rss',producerId:'fixture-read-plan',url:'https://example.com/read-plan',title:'Synthetic publication revision '+revision,summary:'Synthetic revision body '+revision,publisher:'Fixture publisher',topic:'world'});
  const promote=(item:ReturnType<typeof observe>)=>{
    store.reviewCanonicalNewsProjection(item.projection.id,{decision:'approve'});
    return store.promoteCanonicalNewsProjection(item.projection.id,{});
  };
  const first=observe(1); const firstPromoted=promote(first);
  const second=observe(2);
  const visible=()=>store.listWorldMemoryObjects({query:'Synthetic publication',limit:20,includeTotal:false}).objects.filter(row=>row.kind==='evidence');
  const firstObject=visible()[0];
  assert.equal(firstObject.metadata.canonicalRevisionId,first.revision.id,'Unadmitted newer revisions cannot supersede retained evidence');
  const promoted=promote(second);
  const secondObject=visible()[0];
  assert.equal(visible().length,1);
  // F-095: revisions extend the publication's one record; the head names the newest.
  assert.equal(secondObject.id,firstObject.id,'A newer revision extends the same record');
  assert.equal(secondObject.metadata.canonicalRevisionId,second.revision.id);
  assert.equal(store.listWorldMemoryObjects({objectIds:[firstObject.id]}).objects[0].id,firstObject.id,'Exact-ID citations remain addressable');
  const newerSource=promoted.item.projection.worldMemorySourceId!;
  store.deleteWorldMemorySource(newerSource,{reason:'probe'});
  assert.equal(visible()[0].metadata.canonicalRevisionId,first.revision.id,'Withdrawing the newer receipt restores the eligible older revision');
  assert.equal(visible()[0].displayLabel,'Synthetic publication revision 1');
  store.restoreWorldMemorySource(newerSource);
  assert.equal(visible()[0].metadata.canonicalRevisionId,second.revision.id,'Restoring it moves the record forward again');

  const publisher=store.listWorldMemoryObjects({kinds:['source'],policyProfile:'investigative'}).objects[0];
  const scopedEdge=store.upsertWorldMemoryRelation({sourceObjectId:secondObject.id,targetObjectId:publisher.id,relationType:'linked_to',status:'verified',originSourceId:newerSource});
  const prepare=db.prepare.bind(db), scopedPlans:string[]=[];
  db.prepare=(sql:string)=>{
    const statement=prepare(sql);
    return new Proxy(statement,{get(target,key){const value=Reflect.get(target,key);
      if(key==='all')return (...args:unknown[])=>{
        if(sql.includes('FROM intel_world_memory_objects o')||sql.includes('FROM intel_world_memory_relations r'))scopedPlans.push(...prepare('EXPLAIN QUERY PLAN '+sql).all(...args).map((row:any)=>row.detail));
        return value.apply(target,args);
      };
      return typeof value==='function'?value.bind(target):value;
    }});
  };
  try {
    const scoped=store.listWorldMemoryObjects({sourceIds:[firstPromoted.item.projection.worldMemorySourceId!,newerSource],provenance:{app:'global-feed'},includeTotal:false,includeRelations:true,graphProjection:true,compactMetadata:true,policyProfile:'investigative',limit:20});
    assert.ok(scoped.objects.some(row=>row.id===secondObject.id));
    assert.ok(scoped.relations.some(row=>row.id===scopedEdge.id));
  } finally {db.prepare=prepare;}
  assert.ok(scopedPlans.some(line=>line==='MATERIALIZE matching_sources'),'Source selection is computed once per statement');
  assert.ok(scopedPlans.some(line=>line==='MATERIALIZE matching_objects'),'Receipt membership is computed once, not per object/source pair');
  assert.ok(scopedPlans.some(line=>line.includes('membership USING INDEX idx_world_memory_object_sources_source (source_id=?)')));
  assert.ok(!scopedPlans.some(line=>line.startsWith('SEARCH scope_source ')),'Endpoint scope cannot rescan all sources per relation');


  assert.ok(scopedPlans.some(line=>line.includes('counted_source USING INDEX idx_world_memory_sources_live_id')),'Source counts must seek the live-ID index instead of loading retained source payloads');
  const policy=resolveWorldMemoryReadPolicy('investigative'),params:unknown[]=[];
  const revision=currentArticleRevisionSql('o',{policy,params});
  const plan=(sql:string,values:unknown[]=[])=>db.prepare('EXPLAIN QUERY PLAN '+sql).all(...values).map((row:any)=>row.detail as string);
  const revisionPlan=plan('SELECT o.id FROM intel_world_memory_objects o WHERE '+revision,params);
  assert.ok(revisionPlan.some((line:string)=>line.includes('newer_revision USING COVERING INDEX idx_news_revisions_article (article_id=? AND revision_number>?)')));
  assert.ok(revisionPlan.some((line:string)=>line.includes('newer_projection USING INDEX sqlite_autoindex_intel_news_memory_projections_2 (revision_id=?)')));
  assert.ok(!revisionPlan.some((line:string)=>line.includes('idx_news_projections_status')),'Correlated supersession must not scan every projected publication per object');
  assert.ok(scopedPlans.some(line=>line.includes('decision USING COVERING INDEX idx_memory_promotion_batch_target (batch_id=? AND candidate_type=?)')),'Publication scope must not fetch full promotion decision evidence');
  assert.ok(revisionPlan.some(line=>line.includes('newer_decision USING COVERING INDEX idx_memory_promotion_batch_target (batch_id=? AND candidate_type=?)')),'Supersession must use bounded batch/target metadata');
  // 25 Nov 2026: matched sources drive the join through a covering by-source index (was a walk of every projected row).
  assert.ok(scopedPlans.some(line=>line.includes('projection USING COVERING INDEX idx_news_projections_source_promotion (world_memory_source_id=?')),'Source scope must not fetch full publication projection payloads');
  assert.ok(scopedPlans.some(line=>line.includes('r USING COVERING INDEX idx_news_revision_display')),'Display metadata must not fetch full retained revision bodies');
  for(const sql of [
    'SELECT '+liveObjectSourceCountSql('o')+' FROM intel_world_memory_objects o WHERE o.id=?',
    'SELECT o.id FROM intel_world_memory_objects o WHERE o.id=? AND EXISTS(SELECT 1 FROM intel_world_memory_sources s WHERE '+objectSourceMembershipSql('o','s')+')',
  ]) {
    const details=plan(sql,[firstObject.id]);
    assert.ok(details.some((line:string)=>line.includes('source_decision USING COVERING INDEX idx_memory_promotion_target (canonical_target_id=? AND candidate_type=?)')));
    assert.ok(details.some((line:string)=>line.replace('COVERING ','').includes('source_projection USING INDEX idx_news_projection_promotion_batch (promotion_batch_id=?)')));
    assert.ok(!details.some((line:string)=>line.includes('idx_news_projections_status')),'Receipt membership must start at the requested record, not the entire projection corpus');
  }
  const relationParams:unknown[]=[];
  const relationPlan=plan('SELECT r.id FROM intel_world_memory_relations r WHERE '+relationProvenanceSql({app:'global-feed'},'r',relationParams),relationParams);
  assert.ok(relationPlan.some((line:string)=>line.includes('relation_decision USING COVERING INDEX idx_memory_promotion_target (canonical_target_id=? AND candidate_type=?)')));
  assert.ok(relationPlan.some((line:string)=>line.replace('COVERING ','').includes('relation_projection USING INDEX idx_news_projection_promotion_batch (promotion_batch_id=?)')));
  // A source-scoped page can contain a globally high-degree publisher while
  // retaining only a few eligible links. Its unrelated neighbors must neither
  // leak into the page nor make the query walk the whole chronological corpus.
  const hubInput={objectIds:[secondObject.id,publisher.id],sourceIds:[newerSource],includeTotal:false,includeRelations:true,relationLimit:10,graphProjection:true,compactMetadata:true,policyProfile:'investigative' as const};
  const beforeHub=store.listWorldMemoryObjects(hubInput);
  db.transaction(()=>{
    for(let i=0;i<100;i++){
      const noise=store.upsertWorldMemoryObject({id:'synthetic-outside-scope-'+i,kind:'entity',displayLabel:'Unrelated scoped-hub fixture '+i,reviewStatus:'verified'});
      store.upsertWorldMemoryRelation({sourceObjectId:publisher.id,targetObjectId:noise.id,relationType:'linked_to',status:'verified'});
    }
  })();
  const hubPlans:string[]=[];
  db.prepare=(sql:string)=>{
    const statement=prepare(sql);
    return new Proxy(statement,{get(target,key){const value=Reflect.get(target,key);
      if(key==='all')return (...args:unknown[])=>{
        if(sql.includes('FROM intel_world_memory_relations r'))hubPlans.push(...prepare('EXPLAIN QUERY PLAN '+sql).all(...args).map((row:any)=>row.detail));
        return value.apply(target,args);
      };
      return typeof value==='function'?value.bind(target):value;
    }});
  };
  try {
    const afterHub=store.listWorldMemoryObjects(hubInput);
    assert.deepEqual(afterHub.objects.map(row=>row.id),beforeHub.objects.map(row=>row.id));
    assert.deepEqual(afterHub.relations.map(row=>row.id),beforeHub.relations.map(row=>row.id),'Globally unrelated hub links cannot alter the scoped page or its order');
    assert.ok(afterHub.relations.some(row=>row.id===scopedEdge.id));
  }finally{db.prepare=prepare;}
  assert.ok(hubPlans.some(line=>line.includes('r USING INDEX sqlite_autoindex_intel_world_memory_relations_1 (id=?)')),'A source-scoped hub must seek endpoint candidate IDs');
  assert.ok(!hubPlans.some(line=>line==='SCAN r USING INDEX idx_world_memory_relations_live_updated'),'A scoped high-degree hub cannot force a whole-corpus relation scan');
  console.log('Publication reads preserve admission, historical citations, rejection/quarantine/source withdrawal and bounded revision/receipt query plans.');
} finally {store.close();fs.rmSync(root,{recursive:true,force:true});}
