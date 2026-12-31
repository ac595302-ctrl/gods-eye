import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import express from 'express';
import {once} from 'node:events';
import {editorRef,emptyEditorPersonal,validEntityDate,type EditorType,type EditorAction,type EditorSave} from '../src/shared/entityEditing';

const root=await mkdtemp(path.join(os.tmpdir(),'godseye-entity-edits-'));
const file=path.join(root,'workspace.sqlite');
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORKSPACE_DB:file,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world'),GODS_EYE_WORLD_MEMORY_KEY:'disposable-editor-fixture'});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const {registerIntelRuntimeRoutes}=await import('../src/features/intel-search/server/runtime/intelRuntimeRoutes');
let store=new IntelRuntimeStore(file);
const app=express();
app.use(express.json({limit:'1mb'}));
const permit:express.RequestHandler=(req,res,next)=>req.get('x-fixture-operator')==='yes'?next():void res.status(401).end();
registerIntelRuntimeRoutes(app,{store,requireLocalMutation:permit,requireSensitiveRead:permit});
const server=app.listen(0,'127.0.0.1');
await once(server,'listening');
const address=server.address();
assert.ok(address&&typeof address!=='string');
const url='http://127.0.0.1:'+address.port+'/api/world-memory/entity-editor/';
const request=(api:string,body:unknown,token=false)=>fetch(url+api,{method:'POST',headers:{'Content-Type':'application/json','x-fixture-operator':'yes',...(token?{authorization:'Bearer gek_v1.test'}:{})},body:JSON.stringify(body)});
const draft=(name:string,type:EditorType='organization'):EditorSave=>({action:'save',operationId:randomUUID(),basics:{type,name,description:'Fixture',eventTime:''},personal:emptyEditorPersonal(type)});
const commit=(args:EditorAction)=>store.entityEditor().commit(args);
const undo=(changeId:string)=>commit({action:'undo',operationId:randomUUID(),changeId});
const read=(id:string)=>store.entityEditor().open({id});
try{
  assert.ok(!validEntityDate('2025-02-29')&&validEntityDate('2024-02-29')&&!validEntityDate('2026-06-31')&&validEntityDate('1982-12')&&validEntityDate('2026'));
  const entry=draft('Seabird Research');
  for(const name of ['commit','open','lookup'])assert.equal((await request(name,entry,true)).status,403);
  assert.equal((await request('commit',{...entry,reviewStatus:'verified'})).status,400);
  assert.equal((await request('commit',{...entry,photo:'data:image/png;base64,AA=='})).status,400);
  const company=await commit(entry);
  const item=company.records[0];
  assert.ok(item.owned);assert.equal(item.name,'Seabird Research');
  assert.deepEqual(await commit(entry),company,'same operation id after lost response');
  await assert.rejects(commit({...entry,personal:{...entry.personal,notes:'changed'}}),/changed/);
  assert.throws(()=>store.upsertWorldMemoryObject({id:item.id,kind:'entity',displayLabel:'Overwrite'}),/entity editor/);
  const http=await request('open',{id:item.id});
  assert.equal(http.status,200);assert.equal(http.headers.get('cache-control'),'no-store');
  assert.deepEqual(await http.json(),JSON.parse(JSON.stringify(read(item.id))));
  const duplicate=draft('Seabird Research');
  await assert.rejects(commit(duplicate),/possible match/);
  store.approveWorldMemoryEntityAlias(item.id,'Seabird Research Group');
  assert.equal(store.entityEditor().lookup({name:'Seabird Research Group'})[0].id,item.id);
  const other=await commit({...draft('Seabird Research Group'),separate:true,separateFrom:[editorRef(read(item.id))]});
  assert.notEqual(other.records[0].id,item.id,'explicit separate overrides even an approved alias');
  await undo(other.changeId);
  assert.throws(()=>read(other.records[0].id));
  {
    const {resolveGraphTransferRead}=await import('../src/platform/memory/server/graphTransferRead');
    const {graphHandoffRequestSchema,graphHandoffVerification}=await import('../src/shared/graphHandoff');
    const {resolveGraphHandoff}=await import('../src/platform/memory/server/graphHandoff');
    const a=draft('Manual operator anchor');
    a.personal.notes='NOT_INCLUDED';
    const left=(await commit(a)).records[0];
    const childEntry=await commit({...draft('Manual operator child'),link:{to:editorRef(left),kind:'child',from:'',until:''}});
    const right=childEntry.records[0];
    const lateral=await commit({operationId:randomUUID(),action:'link',subject:editorRef(left),
      to:editorRef(right),kind:'supports',from:'2021-03',until:'2199'});
    const edges=store.listWorldMemoryRelations({limit:100}).relations.filter(e=>
      [left.id,right.id].includes(e.sourceObjectId)&&[left.id,right.id].includes(e.targetObjectId));
    assert.equal(edges.length,2);
    const selection=graphHandoffRequestSchema.parse({version:2,purpose:'display',stage:'prepare',scope:'investigative',
      origin:'neural-map',destination:'report-studio',consumer:'report',
      records:[right,left].map(r=>({objectId:r.id,expectedRevision:r.revision})),
      relations:edges.map(e=>({relationId:e.id,expectedRevision:e.revision,sourceObjectId:e.sourceObjectId,
        targetObjectId:e.targetObjectId,status:e.status,direction:e.direction,relationType:e.relationType}))});
    const target={kind:'operator',consumer:'report'} as const;
    const initial=resolveGraphTransferRead(store,{selection,target});
    assert.ok(initial.ok);
    assert.equal(initial.packet,null);
    assert.equal(initial.selection.items.length,2);
    const period=initial.selection.relations.find(r=>r.relationType==='supports')!;
    assert.equal(period.validFrom,'2021-03-01');
    assert.equal(period.validFromPrecision,'month');
    assert.equal(period.validToPrecision,'year');
    const {graphValidity}=await import('../src/shared/graphValidity');
    assert.equal(graphValidity(period),'From 2021-03 · Before 2199');
    assert.ok(initial.selection.relations.every(r=>r.basis==='operator'));
    assert.doesNotMatch(JSON.stringify(initial),/NOT_INCLUDED|Fixture|protected_json|metadata|operationId/);
    const exact=graphHandoffVerification(initial.selection);
    const check=()=>resolveGraphTransferRead(store,{selection:exact,target});
    assert.ok(check().ok);
    assert.equal(resolveGraphHandoff(store,exact).ok,false);
    assert.equal(resolveGraphHandoff(store,selection).ok,false);
    assert.equal(resolveGraphTransferRead(store,{selection:exact,target:{kind:'export',format:'json'}}).ok,false);
    assert.equal(resolveGraphTransferRead(store,{selection:{...exact,consumer:'sheet'},target:{...target,consumer:'sheet'}}).ok,false);
    assert.equal(resolveGraphTransferRead(store,{selection:{...selection,scope:'factual-default'},target}).ok,false);
    const denied=await fetch(url.replace(/entity-editor\/$/,'graph-reference'),{method:'POST',
      headers:{'Content-Type':'application/json','x-fixture-operator':'yes'},
      body:JSON.stringify({action:'seal',confirm:true,binding:{kind:'report',documentId:'doc',elementId:'test'},selection:exact})});
    assert.ok([403,409,503].includes(denied.status));
    const db=(store as unknown as {db:import('better-sqlite3').Database}).db;
    const setAuthority=db.prepare("UPDATE intel_world_memory_entity_edits SET authority=? WHERE object_id=?");
    const current=db.prepare("SELECT authority FROM intel_world_memory_entity_edits WHERE object_id=?").get(left.id) as {authority:string};
    setAuthority.run('stale',left.id);
    assert.equal(resolveGraphTransferRead(store,{selection,target}).ok,false);
    setAuthority.run(current.authority,left.id);
    assert.ok(check().ok);
    const {EventEmitter}=await import('node:events');
    const {installGraphWriter}=await import('../src/platform/export/graph/nativeGraphWriter');
    const events=new EventEmitter();
    installGraphWriter(store,true,{postMessage:value=>{events.emit('reply',value);},on:(_,receive)=>{events.on('request',receive);}});
    const send=async(id:string,op:string,fields:Record<string,unknown>={})=>{
      const response=once(events,'reply',{signal:AbortSignal.timeout(15000)});
      events.emit('request',{data:{type:'graph-local-file',id,op,...fields}});
      const [message]=await response;
      assert.equal(message.id,id);
      return message;
    };
    const start=async()=>{
      const id=randomUUID(),reply=await send(id,'prepare',{body:JSON.stringify({selection,target})});
      assert.equal(reply.op,'ready');
      assert.equal(reply.preview.target.kind,'operator');
      assert.doesNotMatch(JSON.stringify(reply),/NOT_INCLUDED|Fixture|protected_json/);
      return {id,receipt:reply.preview.receipt};
    };
    const wrong=await start();
    assert.equal((await send(wrong.id,'accept',{receipt:randomUUID()})).result.state,'blocked');
    const active=await start();
    const session=await send(active.id,'accept',{receipt:active.receipt});
    assert.equal(session.op,'session');
    assert.deepEqual(session.verifier,exact);
    assert.doesNotMatch(JSON.stringify(session),/Manual operator|NOT_INCLUDED|Fixture/);
    const displayed=await send(active.id,'read');
    assert.equal(displayed.op,'view');
    assert.equal(displayed.graph.proofDigest,exact.proofDigest);
    const pending=await start();
    const removeReceipt=db.prepare("DELETE FROM intel_world_memory_editor_edge_inputs WHERE kind='operation' AND dependency=?");
    removeReceipt.run(lateral.changeId);
    // Losing ownership invalidates an in-flight prompt and an existing lease.
    assert.equal((await send(active.id,'read')).result.state,'blocked');
    assert.equal((await send(pending.id,'accept',{receipt:pending.receipt})).result.state,'blocked');
    assert.equal(resolveGraphTransferRead(store,{selection,target}).ok,false);
    await undo(lateral.changeId);
    assert.equal(check().ok,false);
    await undo(childEntry.changeId);await undo(a.operationId);
  }
  const parent=editorRef(read(item.id));
  const child=await commit({...draft('Coast Team'),link:{to:parent,kind:'child',from:'2024-06',until:''}});
  const c=child.records[0];
  {
    const {resolveGraphTransferRead}=await import('../src/platform/memory/server/graphTransferRead');
    const {graphHandoffRequestSchema}=await import('../src/shared/graphHandoff');
    const monthLink=store.listWorldMemoryRelations({objectIds:[c.id]}).relations.find(e=>
      e.sourceObjectId===c.id&&e.targetObjectId===parent.id&&e.hierarchy?.scheme==='operator_branch')!;
    const selection=graphHandoffRequestSchema.parse({version:2,purpose:'display',stage:'prepare',scope:'investigative',
      origin:'neural-map',destination:'neural-map',
      records:[parent.id,c.id].map(objectId=>({objectId,expectedRevision:read(objectId).revision})),
      relations:[{relationId:monthLink.id,sourceObjectId:c.id,targetObjectId:parent.id,direction:'directed',
        relationType:'part_of',status:monthLink.status,expectedRevision:monthLink.revision}]});
    const result=resolveGraphTransferRead(store,{selection,target:{kind:'export',format:'json'}});
    assert.ok(result.ok&&result.packet);
    assert.equal(result.packet.relations[0].validFromPrecision,'month','stated month is not the first calendar day');
  }
  const team=await commit({...draft('Reef Survey','event'),link:{to:editorRef(c),kind:'child',from:'',until:''}});
  const t=team.records[0];
  assert.equal(team.links,1);
  await assert.rejects(commit({action:'link',subject:parent,to:editorRef(t),kind:'child',from:'',until:'',operationId:randomUUID()}),/ancestor/);
  await assert.rejects(undo(child.changeId),/in use/);
  const link=await commit({action:'link',subject:parent,to:editorRef(t),kind:'supports',from:'',until:'',operationId:randomUUID()});
  const edge=store.listWorldMemoryRelations({limit:100}).relations.find(value=>value.relationKey.startsWith('operator-link:'))!;
  assert.ok(edge);
  const spoof={sourceObjectId:c.id,targetObjectId:t.id,relationType:'related_to' as const};
  assert.throws(()=>store.upsertWorldMemoryRelation({...spoof,id:edge.id,relationKey:'new-key'}),/Review this connection/);
  assert.throws(()=>store.upsertWorldMemoryRelation({...spoof,relationKey:edge.relationKey}),/Review this connection/);
  assert.throws(()=>store.linkWorldMemoryHierarchy({childId:c.id,parentId:parent.id,scheme:'operator_branch',basis:'operator',validFrom:'2024-06'}),/Review this connection/);
  // A reconstructed row can have the same ID and numeric revision.
  // Restore the synthetic tamper after checking that undo failed closed.
  const fixtureDb=(store as unknown as {db:import('better-sqlite3').Database}).db;
  const redirect=fixtureDb.prepare('UPDATE intel_world_memory_relations SET target_object_id=? WHERE id=?');
  redirect.run(c.id,edge.id);
  await assert.rejects(undo(link.changeId),/changed/);
  assert.equal(store.getWorldMemoryRelation(edge.id)?.targetObjectId,c.id);
  redirect.run(t.id,edge.id);
  await undo(link.changeId);
  assert.throws(()=>store.upsertWorldMemoryRelation({...spoof,relationKey:edge.relationKey}),/Review this connection/);
  const retryBranch={action:'link',subject:editorRef(t),to:parent,kind:'child',from:'',until:''} as const;
  const again=await commit({...retryBranch,operationId:randomUUID()});
  await undo(again.changeId);
  const newBranch=await commit({...retryBranch,operationId:randomUUID()});
  assert.notEqual(newBranch.changeId,again.changeId);
  await assert.rejects(undo(again.changeId));
  await undo(newBranch.changeId);
  const first=read(c.id);
  const {default:sharp}=await import('sharp');
  const picture=(await sharp({create:{width:24,height:24,channels:3,background:'#317adc'}}).png().toBuffer()).toString('base64');
  const edit:EditorSave={action:'save',operationId:randomUUID(),expected:editorRef(first),
    basics:{...first.basics!,name:'Coast Laboratory'},photo:'data:image/png;base64,'+picture,
    personal:{...first.personal,notes:'Private test detail',customType:'Field office',icon:'landmark',tone:'jade',
      attributes:[{kind:'number',name:'Sample size',unit:'ml',value:'0'},{kind:'boolean',name:'Archived',value:'false',unit:''}],evidence:[parent]}};
  const saved=await commit(edit);
  assert.equal(read(c.id).evidence[0]?.name,item.name);
  assert.deepEqual(read(c.id).personal,edit.personal);
  assert.ok(read(c.id).photo?.startsWith('data:image/webp;base64,'));
  assert.doesNotMatch(JSON.stringify(store.getWorldMemoryObject(c.id)),/Private test detail|Field office|data:image/);
  await assert.rejects(commit({...edit,operationId:randomUUID()}),/changed/);
  const imported:EditorAction={action:'import',operationId:randomUUID(),draft:{entities:[{id:'__proto__',type:'person',name:'Sofia Delgado',description:''},{id:'b',type:'organization',name:'Seabird Research',description:'No overwrites'}],connections:[{sourceId:'__proto__',targetId:'b',label:'Studies'}]},decisions:[]};
  await assert.rejects(commit(imported),/possible match/);
  assert.equal(store.entityEditor().lookup({name:'Sofia Delgado'}).length,0,'conflict rolls back prior draft records');
  await assert.rejects(commit({...imported,decisions:[{id:'b',separate:true}]}),/changed/);
  await assert.rejects(commit({...imported,decisions:[{id:'b',separate:true,separateFrom:[{...parent,stamp:'0'.repeat(64)}]}]}),/changed/);
  const importedOK=await commit({...imported,decisions:[{id:'b',reuse:parent}]});
  assert.equal(importedOK.links,1);assert.equal(importedOK.added,1);
  const affected=[...new Set(importedOK.records.map(ref=>ref.id))].sort();
  assert.deepEqual([...importedOK.affectedRecordIds!].sort(),affected,'both endpoints of import identify the scoped refresh');
  const undoneImport=await undo(importedOK.changeId);
  assert.deepEqual([...undoneImport.affectedRecordIds!].sort(),affected,'undo identifies deleted records and surviving endpoints');
  assert.equal(read(item.id).basics!.description,'Fixture');
  await assert.rejects(commit({...imported,draft:{...imported.draft,connections:[{targetId:'fake',sourceId:'b',label:'ghost'}]}}),/ambiguous/);
  const outsider=store.upsertWorldMemoryObject({displayLabel:'External Port',kind:'location',subtype:'place',description:'Original'});
  const original=read(outsider.id);
  assert.ok(!original.owned&&!original.basics);
  await assert.rejects(commit({...draft('Overwrite'),expected:editorRef(original)}),/Provider/);
  await commit({action:'save',operationId:randomUUID(),expected:editorRef(original),personal:{...original.personal,notes:'My annotation'}});
  assert.equal(store.getWorldMemoryObject(outsider.id)?.description,'Original');
  assert.equal(read(outsider.id).personal.notes,'My annotation');
  const publication=(id:string,allowedApplications:string[])=>{
    store.ingestWorldMemoryPacket({id,title:'Harbor notice '+id,sourceApp:'global-feed',sourceKind:'app_data',
      text:'Local fixture '+id,sensitivity:'internal',policy:{allowedApplications,retention:'indefinite'}});
    return store.upsertWorldMemoryObject({canonicalKey:'fixture:'+id,displayLabel:'Pier '+id,kind:'location',subtype:'place',
      sensitivity:'internal',description:'From the original source'},{sourceId:id});
  };
  const external=(key:string,retention:'indefinite'|'30_days'='indefinite')=>{
    const add=(id:string)=>store.ingestWorldMemoryPacket({id,title:id,sourceApp:'global-feed',sourceKind:'app_data',
      text:'Synthetic record '+id,sensitivity:'public',policy:{retention,allowedApplications:['neural-map'],
      modelProcessing:'allowed',exportPolicy:'allowed'}},{materializeCanonical:false}).source;
    const left=add(key+'-1'),right=add(key+'-2');
    const details={displayLabel:'Synthetic quay '+key,kind:'location' as const,subtype:'place',sensitivity:'public' as const};
    const record=store.upsertWorldMemoryObject({...details,canonicalKey:key},{sourceId:left.id});
    store.upsertWorldMemoryObject({...details,id:record.id},{sourceId:right.id});
    return {ref:editorRef(read(record.id)),left,right};
  };
  const {ref:quay,left:withdrawn}=external('foreign-quay');
  const linkRequest:EditorAction={action:'link',subject:parent,to:quay,kind:'supports',from:'',until:'',operationId:randomUUID()};
  const edition=await commit(linkRequest);
  const savedLink=store.listWorldMemoryRelations({objectIds:[quay.id],limit:10}).relations.find(r=>r.relationKey.startsWith('operator-link:'))!;
  assert.ok(savedLink);
  const branch=await commit({...linkRequest,kind:'parent',operationId:randomUUID()});
  const parents=()=>store.readWorldMemoryHierarchyLinks(quay.id,{direction:'parents',limit:20}).links;
  assert.ok(parents().some(link=>link.parentId===parent.id));
  store.deleteWorldMemorySource(withdrawn.id);
  assert.ok(store.getWorldMemoryObject(quay.id),'remaining source keeps the endpoint');
  assert.equal(store.getWorldMemoryRelation(savedLink.id),null,'withdrawing one grant retires its operator link');
  assert.ok(!parents().some(link=>link.parentId===parent.id),'hierarchy also retires');
  await assert.rejects(commit(linkRequest));
  await assert.rejects(undo(edition.changeId));
  await assert.rejects(undo(branch.changeId));
  const expiring=external('expiring-quay','30_days');
  await assert.rejects(commit({...linkRequest,to:expiring.ref,operationId:randomUUID()}),/Evidence/);
  const publicEntry=publication('observer-001',['neural-map']);
  const others=publication('observer-other',['files']);
  const redacted=await request('open',{id:others.id});
  assert.equal(redacted.status,403);
  assert.equal(store.entityEditor().lookup({name:'Pier observer-other'}).length,0);
  const observed=read(publicEntry.id);
  const refs=[editorRef(observed)];
  assert.deepEqual(await (await request('check',{refs,destination:'files'})).json(),{valid:[false]});
  assert.deepEqual(await (await request('check',{refs,destination:'neural-map'})).json(),{valid:[true]});
  const annotate:EditorSave={action:'save',operationId:randomUUID(),expected:refs[0],personal:{...observed.personal,notes:'Needs checking'}};
  const annotated=await commit(annotate);
  assert.equal(read(publicEntry.id).personal.notes,'Needs checking');
  assert.equal(store.getWorldMemoryObject(publicEntry.id)?.description,'From the original source');
  await undo(annotated.changeId);
  assert.equal(read(publicEntry.id).personal.notes,'');
  assert.notEqual(read(publicEntry.id).stamp,observed.stamp,'undo does not revive a prior unopened stamp');
  await assert.rejects(commit({...annotate,operationId:randomUUID()}),/changed/);
  const annotatedAgain=await commit({...annotate,operationId:randomUUID(),expected:editorRef(read(publicEntry.id))});
  assert.notEqual(annotatedAgain.records[0].stamp,annotated.records[0].stamp,'annotation 1 is not the next annotation 1');
  assert.deepEqual(await (await request('check',{refs:[editorRef(annotated.records[0])]})).json(),{valid:[false]});
  const witness=read(publicEntry.id);
  const withRef=await commit({...draft('Data collection'),personal:{...entry.personal,evidence:[editorRef(witness)]}});
  assert.equal(read(withRef.records[0].id).evidence.length,1);
  store.deleteWorldMemorySource('observer-001',{hard:true});
  const after=read(withRef.records[0].id);
  assert.ok(!after.evidence.length&&!after.personal.evidence.length&&after.blockedEvidence===1);
  assert.ok(!JSON.stringify(after).includes(witness.id));
  assert.deepEqual(await (await request('check',{refs:[editorRef(witness)]})).json(),{valid:[false]});
  await assert.rejects(undo(annotatedAgain.changeId));
  await assert.rejects(commit(annotate));
  store.close();store=new IntelRuntimeStore(file);
  assert.equal(read(c.id).name,'Coast Laboratory');
  assert.deepEqual(read(c.id).personal,edit.personal);
  assert.equal(read(c.id).changeId,saved.changeId);
  // A manual assertion is authorized by its own dependencies, never a
  // source attribution inherited from the endpoints.
  const {resolveGraphHandoff}=await import('../src/platform/memory/server/graphHandoff');
  const {graphHandoffVerification}=await import('../src/shared/graphHandoff');
  const branchEdge=store.listWorldMemoryRelations({objectIds:[t.id]}).relations.find(r=>r.hierarchy?.scheme==='operator_branch')!;
  const graph=resolveGraphHandoff(store,{version:2,purpose:'display',stage:'prepare',scope:'investigative',
    origin:'neural-map',destination:'neural-map',
    records:[t.id,c.id].map(objectId=>({objectId,expectedRevision:read(objectId).revision})),
    relations:[{relationId:branchEdge.id,sourceObjectId:t.id,targetObjectId:c.id,direction:'directed',
      relationType:'part_of',status:branchEdge.status,expectedRevision:branchEdge.revision}]});
  assert.ok(graph.ok);
  assert.equal(graph.value.relations[0].basis,'operator');
  assert.equal(graph.value.relations[0].scheme,'operator_branch');
  assert.deepEqual(graph.value.relations[0].sourceIds,[]);
  assert.doesNotMatch(JSON.stringify(graph),/Private test detail|Field office|image\/webp|protected_json/);
  const graphVerification=graphHandoffVerification(graph.value);
  assert.ok(resolveGraphHandoff(store,graphVerification).ok);
  const {createGraphTransferAuthority}=await import('../src/platform/memory/server/graphTransferAuthority');
  const owner=Symbol(),target={kind:'export',format:'graphml'},signal=new AbortController().signal;
  let count=0;
  const selection={...graphVerification,stage:'prepare',proofDigest:undefined};
  assert.ok(!resolveGraphHandoff(store,{...selection,origin:'world-map'}).ok,'cross-app operator assertions need approval');
  const transfers=createGraphTransferAuthority(store,{
    confirm:async shown=>shown.records.every(r=>r.operator)&&shown.relationships[0].basis==='operator',
    render:async packet=>{
      assert.equal(packet.relations[0].relationKey,branchEdge.relationKey);
      assert.equal(packet.relations[0].basis,'operator');
      assert.equal(packet.receipt.sensitivity,'internal');
      assert.deepEqual(packet.sources,[]);
      assert.doesNotMatch(JSON.stringify(packet),/Private test detail|Field office|image\/webp|protected_json/);
      return new Uint8Array([1]);
    },
    save:()=>{count++;return true;},display:()=>false,
  });
  const review=()=>transfers.prepare(owner,selection,target,signal);
  const accept=(receipt:string)=>transfers.deliver(owner,receipt,target,signal);
  assert.ok(await accept((await review()).receipt));
  const staleReview=await review();
  await undo(saved.changeId);
  await assert.rejects(accept(staleReview.receipt));
  assert.equal(count,1);
  assert.ok(!resolveGraphHandoff(store,graphVerification).ok,'a changed endpoint retires the old selection');
  assert.equal(read(c.id).name,'Coast Team');
  assert.equal(read(c.id).personal.notes,'');
  {
    // Undo creates a new edition. Reuse neither the old approval nor its Undo affordance.
    const {resolveGraphTransferRead}=await import('../src/platform/memory/server/graphTransferRead');
    const {graphHandoffRequestSchema}=await import('../src/shared/graphHandoff');
    const current=read(c.id);
    assert.equal(current.changeId,undefined);
    const fresh=graphHandoffRequestSchema.parse({version:2,purpose:'display',stage:'prepare',scope:'investigative',
      origin:'neural-map',destination:'neural-map',
      records:[{objectId:c.id,expectedRevision:current.revision}],relations:[]});
    const file={kind:'export',format:'json'} as const;
    const result=resolveGraphTransferRead(store,{selection:fresh,target:file});
    assert.ok(result.ok&&result.packet);
    assert.equal(result.packet.nodes[0].title,'Coast Team');
    assert.doesNotMatch(JSON.stringify(result.packet),/Private test detail|Field office|protected_json|image\/webp/);
    const oneTime=graphHandoffRequestSchema.parse({...fresh,destination:'intel-search',consumer:'intel-search'});
    const display={kind:'operator',consumer:'intel-search'} as const;
    assert.ok(resolveGraphTransferRead(store,{selection:oneTime,target:display}).ok);
    const database=(store as unknown as {db:import('better-sqlite3').Database}).db;
    const reset=database.prepare("SELECT operation FROM intel_world_memory_annotation_resets WHERE object_id=?")
      .get(c.id) as {operation:string};
    const update=database.prepare("UPDATE intel_world_memory_annotation_resets SET operation=? WHERE object_id=?");
    update.run(saved.changeId,c.id);
    try{
      assert.ok(!resolveGraphTransferRead(store,{selection:fresh,target:file}).ok);
      assert.ok(!resolveGraphTransferRead(store,{selection:oneTime,target:display}).ok);
    }finally{update.run(reset.operation,c.id);}
  }
  assert.equal(read(c.id).photo,undefined);
  await assert.rejects(undo(saved.changeId));
  console.log('Editor save, lookup, isolation, source preservation, links, evidence, rollback, restart and undo passed.');
}finally{
 server.closeAllConnections();
 await new Promise<void>(resolve=>server.close(()=>resolve()));
 store.close();await rm(root,{recursive:true,force:true});
}
