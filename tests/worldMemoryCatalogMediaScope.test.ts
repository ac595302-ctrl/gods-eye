import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import { retainRadioStations } from '../src/features/global-feed/server/radio/radioMemory';
import type { WorldMemoryCatalogInput } from '../src/platform/memory/server/catalog/readCatalog';
import { objectIdsInSourceScopeSql } from '../src/platform/memory/server/memoryProvenanceSql';

const root=fs.mkdtempSync(path.join(os.tmpdir(),'media-catalog-scope-'));
process.env.GODS_EYE_WORLD_MEMORY_DIR=path.join(root,'world');
const store=new IntelRuntimeStore(path.join(root,'memory.sqlite'));
const db=(store as any).db;

try {
  const now=new Date(Date.now()-60_000).toISOString();
  const station=(id:string,name:string)=>({
    schema:'gods-eye.radio-station/v1' as const,id,name,stream:'https://example.test/live',
    homepage:'https://example.test',favicon:'',tags:[],country:'Cuba',countryCode:'CU',language:'Spanish',
    codec:'MP3',bitrate:64,
  });
  const stations=retainRadioStations(store,[
    station('11111111-2222-3333-4444-555555555555','Harbor Radio'),
    station('22222222-3333-4444-5555-666666666666','Preharbor Radio'),
    station('33333333-4444-5555-6666-777777777777','Harbor Weather'),
    station('44444444-5555-6666-7777-888888888888','Harbor Removed'),
  ],now);
  const [radio,fragment,rejected,quarantined]=[...stations.values()];
  const radioSource=store.getWorldMemoryObject(radio)!.metadata.originSourceId as string;
  const makeSource=(id:string,app:string,kind:'feed_item'|'app_data')=>
    store.ingestWorldMemoryPacket({id,title:id,sourceApp:app,sourceKind:kind,text:'Fixture source',sensitivity:'public'}, {materializeCanonical:false}).source.id;
  const wrongApp=makeSource('fixture-wrong-app','notes','feed_item');
  const wrongKind=makeSource('fixture-wrong-kind','global-feed','app_data');
  const wrong=store.upsertWorldMemoryObject({id:'wrong-media',kind:'evidence',subtype:'video',displayLabel:'Harbor Video',
    sensitivity:'public',reviewStatus:'verified',metadata:{sourceApp:'global-feed'}},{sourceId:wrongApp,role:'supported_by'});
  store.upsertWorldMemoryObject({...wrong},{sourceId:wrongKind,role:'supported_by'});
  const noReceipt=store.upsertWorldMemoryObject({id:'no-receipt',kind:'evidence',subtype:'video',displayLabel:'Harbor Unlinked Video',
    metadata:{sourceApp:'global-feed'},sensitivity:'public',reviewStatus:'verified'});
  // The catalog has to check both review and quarantine. These fixture-only
  // mutations mark the real retained media rows before either read path sees them.
  db.prepare("UPDATE intel_world_memory_objects SET review_status='rejected' WHERE id=?").run(rejected);
  db.prepare("UPDATE intel_world_memory_objects SET quarantine_status='locked' WHERE id=?").run(quarantined);

  const observation=store.ingestCanonicalNewsObservation({provider:'rss',producerId:'fixture-media-scope',
    url:'https://example.test/harbor-story',title:'Harbor Ferry Service',summary:'Synthetic publication.',
    publisher:'Fixture Wire',topic:'world',publishedAt:now});
  store.reviewCanonicalNewsProjection(observation.projection.id,{decision:'approve'});
  const projection=store.promoteCanonicalNewsProjection(observation.projection.id,{});
  const articleSource=projection.item.projection.worldMemorySourceId!;
  const reference=store.resolveCanonicalFeedReferences([{id:observation.article.id,url:'',includeMemorySource:true}])[0];
  assert.equal(reference.status,'available');
  assert.ok(reference.status==='available'&&reference.objectId);
  const publication=reference.objectId;

  const provenance={app:'global-feed',kind:'feed_item'};
  const scope:WorldMemoryCatalogInput={provenance,subtypes:['video','social_post','radio_station'],
    includeTotal:false,includeRelations:false,policyProfile:'operator-catalog',limit:48};
  const ids=(input:WorldMemoryCatalogInput)=>store.listWorldMemoryObjects(input).objects.map(row=>row.id);
  const allObjectIds=[radio,fragment,rejected,quarantined,wrong.id,noReceipt.id,publication];
  const expected=[radio,fragment,rejected,quarantined].sort();
  assert.deepEqual(ids({...scope,objectIds:allObjectIds}).sort(),expected,'the operator catalog preserves reviewable rows but requires a live matching receipt');
  assert.deepEqual(ids({...scope,objectIds:allObjectIds,policyProfile:'investigative'}).sort(),[radio,fragment].sort(),'investigative policy still rejects held or rejected objects');
  assert.deepEqual(ids({...scope,query:'Harbor'}).sort(),expected,'substring matches survive the sparse full-text fallback');
  assert.deepEqual(ids({...scope,query:'Unknown'}),[]);
  assert.deepEqual(ids({...scope,provenance:{...provenance,apps:[]}}),[],'explicitly empty source scope stays closed');
  assert.deepEqual(ids({...scope,objectIds:[],provenance}),[]);
  const projected={objectIds:[publication],provenance,includeTotal:false,policyProfile:'operator-catalog' as const};
  assert.deepEqual(ids(projected),[publication],'reviewed news promotion membership counts without a direct source receipt');
  const ordered=store.listWorldMemoryObjects({...scope,includeTotal:true,limit:1});
  const oldOrdered=store.listWorldMemoryObjects({...scope,sourceIds:[radioSource,articleSource],includeTotal:true,limit:1});
  assert.deepEqual(ordered,oldOrdered,'materialized and candidate-driven scopes keep page, ordering, counts and metadata');
  assert.equal(ordered.total,4);
  assert.equal(ordered.hasMore,true);
  assert.deepEqual(ids({...scope,offset:1,limit:1}),ids({...scope,sourceIds:[radioSource,articleSource],offset:1,limit:1}));

  // Examine the actual statements issued by both normal catalog entry points.
  // A small type or exact-ID read must start at object/target receipts, not at
  // every Feed receipt followed by a global object-ID UNION.
  const prepare=db.prepare.bind(db);
  const plans:string[]=[];
  db.prepare=(sql:string)=>{
    const statement=prepare(sql);
    return new Proxy(statement,{get(target,key){
      const value=Reflect.get(target,key);
      if(key==='all'||key==='get')return (...args:unknown[])=>{
        if(sql.includes('FROM intel_world_memory_objects o')||sql.includes('matching_sources'))
          plans.push(...prepare('EXPLAIN QUERY PLAN '+sql).all(...args).map((row:any)=>row.detail));
        return value.apply(target,args);
      };
      return typeof value==='function'?value.bind(target):value;
    }});
  };
  try {
    assert.deepEqual(ids({...scope,objectIds:allObjectIds}).sort(),expected);
    assert.deepEqual(ids({...scope,query:'Harbor'}).sort(),expected);
    assert.deepEqual(ids(projected),[publication]);
  } finally {db.prepare=prepare;}
  assert.ok(plans.some(line=>line.includes('idx_memory_library_subtype')));
  assert.ok(plans.some(line=>line.includes('o_provenance')&&line.includes('id=?')));
  assert.ok(plans.some(line=>line.includes('membership')&&line.includes('object_id=?')));
  assert.ok(plans.some(line=>line.includes('source_decision')&&line.includes('canonical_target_id=?')));
  assert.ok(!plans.some(line=>/MATERIALIZE matching_(objects|sources)/.test(line)),'no app-wide provenance materialization for bounded media or exact IDs');

  assert.ok(store.deleteWorldMemorySource(articleSource,{reason:'fixture withdrawal'}));
  assert.deepEqual(ids(projected),[]);
  assert.ok(store.restoreWorldMemorySource(articleSource));
  assert.deepEqual(ids(projected),[publication]);
  assert.ok(store.deleteWorldMemorySource(radioSource,{reason:'fixture withdrawal'}));
  assert.deepEqual(ids({...scope,objectIds:allObjectIds}),[]);
  assert.deepEqual(ids({...scope,query:'Harbor'}),[]);
  assert.ok(store.restoreWorldMemorySource(radioSource));
  assert.deepEqual(ids({...scope,query:'Harbor'}).sort(),expected);

  const scopeCount=(filter:WorldMemoryCatalogInput['provenance'],sourceIds?:string[],limit?:number)=>{
    const params:unknown[]=[];
    const sql=objectIdsInSourceScopeSql(filter,sourceIds,params,limit);
    return (db.prepare(`SELECT count(*) AS n FROM (${sql})`).get(...params) as {n:number}).n;
  };
  // Cap the DISTINCT union, not the receipt count. Include overlap between
  // direct memberships and the real publication's reviewed projection.
  const repeatReceipt=db.prepare(`INSERT INTO intel_world_memory_object_sources(object_id,source_id,role,created_at,updated_at)
    VALUES (?,?,'fixture_repeat',?,?)`);
  repeatReceipt.run(radio,radioSource,now,now);
  repeatReceipt.run(publication,articleSource,now,now);
  const checkProbe=()=>{
    for(const sourceIds of [undefined,[radioSource],[articleSource],[radioSource,articleSource],[]]){
      for(const filter of [provenance,{...provenance,apps:[]}]){
        const exact=scopeCount(filter,sourceIds);
        for(const limit of [1,2,4,2001])assert.equal(scopeCount(filter,sourceIds,limit),Math.min(exact,limit));
      }
    }
  };
  checkProbe();

  // Grow the requested subtypes beyond the catalog's 2,000-record sparse
  // threshold. These rows are synthetic scale fixtures copied from a real
  // object and retain real source IDs. No provider or background work is used.
  const template=db.prepare('SELECT * FROM intel_world_memory_objects WHERE id=?').get(radio) as Record<string,unknown>;
  const columns=Object.keys(template), insert=db.prepare(`INSERT INTO intel_world_memory_objects(${columns.join(',')})
    VALUES (${columns.map(()=>'?').join(',')})`);
  db.transaction(()=>{
    for(let i=0;i<2200;i++){
      const id='dense-media-'+i, label='Dense Video '+i.toString().padStart(4,'0');
      const row:Record<string,unknown>={...template,id,canonical_key:id,kind:'evidence',subtype:'video',
        display_label:label,normalized_label:label.toLowerCase(),description:'Fixture media',metadata_json:'{}'};
      insert.run(...columns.map(column=>row[column]));
      repeatReceipt.run(id,i<2100?radioSource:wrongApp,now,now);
    }
  })();
  checkProbe();
  assert.equal(scopeCount(provenance,undefined,2001),2001);
  const materialized={...scope,sourceIds:[radioSource,articleSource]};
  for(const query of ['Harbor','Unknown','Dense']){
    const candidate=store.listWorldMemoryObjects({...scope,query});
    const baseline=store.listWorldMemoryObjects({...materialized,query});
    assert.deepEqual(candidate,baseline,'dense text query preserves scope, order, limit and fallback: '+query);
    if(query==='Dense'){
      assert.equal(candidate.objects.length,48);
      assert.equal(candidate.hasMore,true);
      assert.ok(candidate.objects.every(row=>Number(row.id.slice('dense-media-'.length))<2100));
    }else assert.deepEqual(candidate.objects.map(row=>row.id).sort(),query==='Harbor'?expected:[]);
  }
  // Secondary source criteria bind identically in the bounded-candidate plan.
  const filtered={...provenance,query:'Radio stations'};
  assert.deepEqual(store.listWorldMemoryObjects({...scope,query:'Harbor',provenance:filtered}),
    store.listWorldMemoryObjects({...materialized,query:'Harbor',provenance:filtered}));
  const densePlans:string[]=[];
  db.prepare=(sql:string)=>{
    const statement=prepare(sql);
    return new Proxy(statement,{get(target,key){
      const value=Reflect.get(target,key);
      if(key==='all'||key==='get')return (...args:unknown[])=>{
        if(sql.includes('FROM intel_world_memory_objects o')||sql.includes('matching_sources'))
          densePlans.push(...prepare('EXPLAIN QUERY PLAN '+sql).all(...args).map((row:any)=>row.detail));
        return value.apply(target,args);
      };
      return typeof value==='function'?value.bind(target):value;
    }});
  };
  try {assert.deepEqual(ids({...scope,query:'Harbor'}).sort(),expected);}
  finally {db.prepare=prepare;}
  assert.ok(densePlans.some(line=>line.includes('o_provenance')&&line.includes('id=?')));
  assert.ok(!densePlans.some(line=>/MATERIALIZE matching_(objects|sources)/.test(line)),'a sparse text candidate page in a dense type also avoids the whole Feed scope');
} finally {store.close();fs.rmSync(root,{recursive:true,force:true});}
