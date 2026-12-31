import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'neural-topic-discovery-'));process.env.GODS_EYE_WORLD_MEMORY_DIR=path.join(root,'memory');process.env.GODS_EYE_DATA_DIR=root;
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const {discoverMemoryTopics,topicDescendants}=await import('../src/platform/memory/server/catalog/topicDiscovery');
const {createWorldMemoryGraphV2Page}=await import('../src/platform/memory/server/worldMemoryGraphV2');
const {neuralSearchRecord,buildNeuralSearchIndex,searchNeuralIndex}=await import('../src/features/neural-map/ui/neuralSearch');
const {neuralSearchFrame}=await import('../src/features/neural-map/ui/neuralSearchFrame');
assert.equal(neuralSearchFrame([{x:NaN,y:0,z:0}],800,600),undefined);
for(const [width,height] of [[1400,850],[420,700]]){
 const points=[{x:-400,y:60,z:120},{x:300,y:-200,z:-80},{x:45,y:350,z:20}],before=JSON.stringify(points),frame=neuralSearchFrame(points,width,height)!;
 assert.equal(JSON.stringify(points),before,'framing preserves original coordinates');
 const tangent=Math.tan(50*Math.PI/360);
 for(const point of points){const depth=frame.position.z-point.z;assert.ok(depth>0);assert.ok(Math.abs(point.x-frame.target.x)/depth/tangent/(width/height)<.82);assert.ok(Math.abs(point.y-frame.target.y)/depth/tangent<.82);}
}
assert.equal(neuralSearchFrame([{x:0,y:0,z:0}],800,600)?.position.z,180,'single-node views keep a readable minimum distance');
assert.equal(discoverMemoryTopics('tech')[0]?.label,'Technology');
assert.ok(topicDescendants('technology').some(t=>t.slug==='ai'));
assert.ok(!topicDescendants('technology').some(t=>t.slug==='finance'));
assert.equal(discoverMemoryTopics('nonsenseunregistered').length,0);
const store=new IntelRuntimeStore(':memory:');
try{
 const db=(store as any).db;
 db.prepare("INSERT INTO intel_world_memory_sources(id,title,source_app,source_kind,scope_key,sensitivity,encryption_state,content_hash,created_at,updated_at) VALUES('fixture','Fixture','test','fixture','discovery','internal','plaintext','hash','2026-01-01','2026-01-01')").run();
 const add=(id:string,label:string,kind:any='evidence',extra:any={})=>store.upsertWorldMemoryObject({id,displayLabel:label,kind,reviewStatus:'verified',...extra},{sourceId:'fixture'});
 add('ai-topic','AI','entity',{subtype:'topic',metadata:{canonicalTopicUri:'https://gods-eye.local/article-concept/ai'}});
 add('ai-report','New neural network architecture');add('unrelated','Treasury auctions finish');
 add('mention','AI is briefly mentioned in another story');
 store.upsertWorldMemoryRelation({id:'classification',sourceObjectId:'ai-report',targetObjectId:'ai-topic',relationType:'tagged_with',status:'verified'});
 store.upsertWorldMemoryRelation({id:'mere-mention',sourceObjectId:'mention',targetObjectId:'ai-topic',relationType:'mentions',status:'verified'});
 let page=createWorldMemoryGraphV2Page(store,{query:'topic:Technology',limit:1});const seen=new Set(page.seedNodes.map(n=>n.id));
 while(page.cursor){page=createWorldMemoryGraphV2Page(store,{query:'topic:Technology',limit:1,cursor:page.cursor});page.seedNodes.forEach(n=>seen.add(n.id));}
 assert.deepEqual(seen,new Set(['ai-report','ai-topic']),'hierarchy traverses topic definitions, not arbitrary graph mentions');
 const scoped=createWorldMemoryGraphV2Page(store,{query:'topic:Technology',limit:100});assert.ok(![...scoped.seedNodes,...scoped.contextNodes].some(n=>n.id==='mention'),'context cannot bypass the topic classification scope');
 assert.equal(createWorldMemoryGraphV2Page(store,{query:'topic:No such concept',limit:50}).seedNodes.length,0,'unknown topics do not broaden to all records');
 add('legacy-finance','Finance','entity',{subtype:'concept'});
 assert.ok(createWorldMemoryGraphV2Page(store,{query:'topic:Finance',limit:50}).seedNodes.some(n=>n.id==='legacy-finance'),'legacy named concept remains discoverable');
 add('machine','Machine learning improves weather forecasts');add('short-noise','Chairman said markets are stable');add('short-ai','New AI-powered forecast model');
 const words=store.listWorldMemoryObjects({query:'AI',wordSearch:true,includeTotal:false,limit:40});assert.ok(words.objects.some(o=>o.id==='short-ai'));assert.ok(!words.objects.some(o=>o.id==='short-noise'));
 assert.ok(createWorldMemoryGraphV2Page(store,{query:'text:machine learning',limit:50}).seedNodes.some(n=>n.id==='machine'));
 assert.equal(store.listWorldMemoryObjects({query:'AI',wordSearch:true,sourceIds:[],limit:40}).objects.length,0);
 const index=await buildNeuralSearchIndex([neuralSearchRecord({id:'bad',name:'Chairman said markets are stable'}),neuralSearchRecord({id:'good',name:'New AI-powered model'})]);
 assert.deepEqual((await searchNeuralIndex(index,'AI')).ids,['good']);
 store.upsertWorldMemoryRelation({id:'classification',sourceObjectId:'ai-report',targetObjectId:'ai-topic',relationType:'tagged_with',status:'rejected'});
 const rejected=createWorldMemoryGraphV2Page(store,{query:'topic:Technology',limit:50});assert.ok(![...rejected.seedNodes,...rejected.contextNodes].some(n=>n.id==='ai-report'),'rejected classification cannot supply a seed or context topic match');
 const express=(await import('express')).default,{registerNeuralDiscoveryRoutes}=await import('../src/features/neural-map/server/neuralDiscoveryRoutes');
 const {WorldMemoryReadService}=await import('../src/platform/memory/server/worldMemoryReadService');const reads=new WorldMemoryReadService(store),app=express();app.use(express.json());let guards=0;
 registerNeuralDiscoveryRoutes(app,(_q,_r,next)=>{guards++;next();},reads);
 const server=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.once('listening',resolve));
 try{const url='http://127.0.0.1:'+(server.address() as any).port+'/api/world-memory/discovery',send=(body:unknown)=>fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const result=await send({query:'machine learning'});assert.equal(result.status,200);const body=await result.json();assert.ok(body.records.some((r:any)=>r.id==='machine'));assert.ok(body.records.length<=8);
  assert.equal((await send({query:'x'})).status,400);assert.equal((await send({query:'tech',sourceIds:Array(801).fill('fixture')})).status,400);assert.equal(guards,3);
 }finally{reads.close();server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}
}finally{store.close();fs.rmSync(root,{recursive:true,force:true});}
console.log('Topic hierarchy, legacy concepts, complete acronyms, text filters, scope/policy and real discovery endpoint passed.');
