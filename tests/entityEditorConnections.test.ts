import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { editorConnectionLimit, editorRef, emptyEditorPersonal, type EditorSave } from '../src/shared/entityEditing';
import { linkBasis } from '../src/shared/linkBasis';

const root=await mkdtemp(path.join(os.tmpdir(),'godseye-entity-connections-'));
const file=path.join(root,'workspace.sqlite');
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world'),GODS_EYE_WORLD_MEMORY_KEY:'disposable-connections-fixture'});
const { IntelRuntimeStore }=await import('../src/platform/memory/server/intelRuntimeStore');
let store=new IntelRuntimeStore(file);
const draft=(name:string):EditorSave=>({action:'save',operationId:randomUUID(),basics:{name,type:'organization',description:'Fixture',eventTime:''},personal:emptyEditorPersonal('organization')});
const save=(request:EditorSave)=>store.entityEditor().commit(request);
const create=async(name:string)=>(await save(draft(name))).records[0];
const lookup=(name:string)=>store.entityEditor().lookup({name,search:true});
const read=(id:string)=>store.entityEditor().open({id});
const undo=(changeId:string)=>store.entityEditor().commit({action:'undo',operationId:randomUUID(),changeId});
const incident=(id:string)=>store.listWorldMemoryRelations({objectIds:[id],limit:50,includeTotal:false,policyProfile:'investigative'}).relations;

try{
  const parent=await create('Polar Research Institute');
  const child=await create('Ice Sampling Team');
  const lender=await create('Ocean Equipment Foundation');
  assert.equal(lookup('Equipm')[0]?.id,lender.id,'a partial word within an existing name is selectable');
  const toParent=editorRef(parent),toChild=editorRef(child),toLender=editorRef(lender);
  const request:EditorSave={...draft('Arctic Survey Group'),links:[
    {to:toParent,kind:'child',from:'2025',until:''},
    {to:toChild,kind:'parent',from:'2025-03',until:''},
    {to:toLender,kind:'supports',direction:'incoming',from:'2025-02',until:'2026'},
    {to:toLender,kind:'owns',direction:'outgoing',from:'',until:''},
    {to:toLender,kind:'related_to',from:'',until:''},
  ]};
  const receipt=await save(request),subject=receipt.records[0];
  assert.equal(receipt.links,5);
  assert.equal(receipt.added,1);
  assert.deepEqual(new Set(receipt.affectedRecordIds),new Set([subject.id,parent.id,child.id,lender.id]));
  assert.deepEqual(await save(request),receipt,'retry returns the same operation and does not duplicate links');
  const edges=incident(subject.id);
  assert.equal(edges.length,5);
  assert.ok(edges.some(edge=>edge.hierarchy?.scheme==='operator_branch'&&edge.sourceObjectId===subject.id&&edge.targetObjectId===parent.id));
  assert.ok(edges.some(edge=>edge.hierarchy?.scheme==='operator_branch'&&edge.sourceObjectId===child.id&&edge.targetObjectId===subject.id));
  const support=edges.find(edge=>edge.relationType==='supports')!;
  assert.deepEqual([support.sourceObjectId,support.targetObjectId,support.direction,support.status],[lender.id,subject.id,'directed','draft']);
  assert.equal(support.metadata.validFrom,'2025-02');
  assert.equal(support.metadata.validTo,'2026');
  assert.equal(linkBasis(support).text,'Recorded by the operator · unreviewed');
  assert.ok(edges.some(edge=>edge.relationType==='owns'&&edge.sourceObjectId===subject.id&&edge.targetObjectId===lender.id));
  assert.ok(edges.some(edge=>edge.relationType==='related_to'&&edge.direction==='symmetric'));

  // Persistence and editor-open use the same canonical IDs after a store restart.
  store.close();store=new IntelRuntimeStore(file);
  assert.equal(read(subject.id).name,'Arctic Survey Group');
  assert.equal(incident(subject.id).length,5);
  const current=read(subject.id);
  const edit:EditorSave={...draft('Arctic Survey Group'),expected:editorRef(current),basics:current.basics!,personal:current.personal,
    links:[{to:toParent,kind:'supports',direction:'outgoing',from:'',until:''},
      {to:toChild,kind:'contradicts',direction:'incoming',from:'',until:''}]};
  const edited=await save(edit);
  assert.equal(edited.added,0);assert.equal(edited.links,2);
  assert.equal(incident(subject.id).length,7);
  await undo(edited.changeId);
  assert.equal(incident(subject.id).length,5,'undo retires all newly added links together');

  const active=read(subject.id);
  const baseEdit:EditorSave={...draft(active.name),expected:editorRef(active),basics:active.basics!,personal:active.personal};
  await assert.rejects(save({...baseEdit,links:[
    {to:toChild,kind:'supports',from:'',until:''},
    {to:toChild,kind:'child',from:'',until:''},
  ]}),/ancestor/);
  assert.equal(incident(subject.id).length,5,'a later cyclic branch rolls back an earlier valid lateral assertion');
  assert.equal(read(subject.id).stamp,active.stamp,'the subject edition also rolls back');
  await assert.rejects(save({...baseEdit,links:[{to:toLender,kind:'owns',from:'',until:''}]}),/already recorded/);
  const reverse=read(lender.id);
  await assert.rejects(save({...draft(reverse.name),expected:editorRef(reverse),basics:reverse.basics!,personal:reverse.personal,
    links:[{to:editorRef(active),kind:'related_to',from:'',until:''}]}),/already recorded/);
  const duplicated={to:toLender,kind:'supports' as const,from:'2030',until:''};
  await assert.rejects(save({...draft('Duplicate proposal'),links:[duplicated,{...duplicated,from:'2030-01'}]}),/duplicate connections/);
  const tooMany=Array.from({length:editorConnectionLimit+1},(_,i)=>({...duplicated,from:String(2030+i)}));
  await assert.rejects(save({...draft('Oversized proposal'),links:tooMany}));
  await assert.rejects(save({...draft('Invalid branch direction'),links:[{to:toLender,kind:'child',direction:'incoming',from:'',until:''}]}),/Child of or Parent of/);
  await assert.rejects(save({...draft('Stale proposal'),links:[
    {to:toLender,kind:'supports',from:'',until:''},
    {to:{...toParent,stamp:'0'.repeat(64)},kind:'child',from:'',until:''},
  ]}),/changed/);
  const source=store.ingestWorldMemoryPacket({id:'editor-expiring',title:'Temporary fixture',sourceApp:'global-feed',sourceKind:'app_data',
    text:'Synthetic record',sensitivity:'public',policy:{retention:'30_days',allowedApplications:['neural-map'],modelProcessing:'allowed',exportPolicy:'allowed'}},{materializeCanonical:false}).source;
  const temporary=store.upsertWorldMemoryObject({canonicalKey:'editor-expiring:place',displayLabel:'Temporary Observation',kind:'location',subtype:'place',sensitivity:'public'},{sourceId:source.id});
  const temporaryRef=editorRef(read(temporary.id));
  await assert.rejects(save({...draft('Restricted batch'),links:[
    {to:toLender,kind:'supports',from:'',until:''},
    {to:temporaryRef,kind:'child',from:'',until:''},
  ]}),/Evidence/);
  assert.equal(lookup('Restricted batch').length,0,'a source that requires private evidence rolls back the whole creation');
  assert.equal(incident(lender.id).length,3);
  assert.equal(lookup('Stale proposal').length,0);
  assert.equal(lookup('Duplicate proposal').length,0);
  assert.equal(lookup('Oversized proposal').length,0);
  console.log('Multi-connection create, edit, dates, direction, hierarchy, exact-id retry, rollback, undo and restart passed.');
}finally{
  store.close();await rm(root,{recursive:true,force:true});
}
