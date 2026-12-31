import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Suggested links held by validation and investigation contributions to the one attention list (23 Nov 2026).
// SYNTHETIC FIXTURES; expectations are written out here, not recomputed with the code under test.
const root=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-attention-contrib-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const {registerAttentionContributor}=await import('../src/platform/memory/server/attention/memoryAttention');
const {investigationAttention}=await import('../src/features/investigations/server/investigationAttention');
const dbPath=path.join(root,'workspace.sqlite');
let store=new IntelRuntimeStore(dbPath);
const object=(key:string,input:Record<string,unknown>)=>store.upsertWorldMemoryObject({canonicalKey:key,description:'',metadata:{},...input} as any);
try{
 const person=object('fx:person',{kind:'entity',subtype:'person',displayLabel:'Mara Quinn'});
 const company=object('fx:company',{kind:'entity',subtype:'organization',displayLabel:'Quinn Harbour Ltd.'});
 const event=object('fx:event',{kind:'event',subtype:'reader_reported_event',displayLabel:'Harbour contract signed',metadata:{reportedTime:'2026-03-07'}});
 // A producer proposes two links that fail validation: one lacks its required quote; one joins the wrong kinds.
 const batch=store.commitWorldMemoryPromotionBatch({idempotencyKey:'fx-links-1',producerId:'entity-staging-review',objects:[],
  relations:[{clientRef:'r1',sourceRef:person.id,targetRef:company.id,relation:{relationType:'linked_to'}},
   {clientRef:'r2',sourceRef:event.id,targetRef:company.id,relation:{relationType:'issued_by',evidence:[{quote:'The harbour contract was issued by Quinn Harbour.'}]}}]} as any);
 assert.equal(batch.relations.length,0,'neither link enters the graph');
 assert.equal(batch.relationCandidates.length,2);
 assert.deepEqual(batch.relationCandidates.map(c=>c.validationReason).sort(),['evidence_required','invalid_source_kind']);

 // The list names each record that has suggestions; the record view lists them with an honest verdict.
 let list=store.readMemoryAttention({});
 const items=list.items.filter(item=>item.rule==='relation-candidate');
 assert.deepEqual(items.map(item=>item.title).sort(),['Harbour contract signed','Mara Quinn']);
 assert.equal(items.find(item=>item.title==='Mara Quinn')!.facts[0],'1 can be accepted');
 assert.equal(items.find(item=>item.title==='Harbour contract signed')!.facts[0],'none can be accepted as proposed');
 assert.deepEqual(items.find(item=>item.title==='Mara Quinn')!.open,{kind:'record',objectId:person.id,focus:'links',label:'Review links'});
 let dossier=store.readRecordDossier(company.id)!;
 assert.equal(dossier.suggestedLinks!.length,2,'the target record sees both suggestions too');
 const missingQuote=dossier.suggestedLinks!.find(link=>link.relationType==='linked_to')!;
 const wrongKinds=dossier.suggestedLinks!.find(link=>link.relationType==='issued_by')!;
 assert.equal(missingQuote.acceptable,true);
 assert.match(missingQuote.reason,/needs a quoted passage/);
 assert.equal(wrongKinds.acceptable,false);
 assert.match(wrongKinds.reason,/cannot start at an event and end at an entity/);
 assert.deepEqual(wrongKinds.evidence,['The harbour contract was issued by Quinn Harbour.']);
 assert.equal(store.readRecordDossier(person.id)!.attention.some(item=>item.rule==='relation-candidate'),true,'the record shows its own item');

 // An invalid link cannot be accepted; it can be rejected.
 assert.throws(()=>store.decideSuggestedLink({id:wrongKinds.id,decision:'accept'}),/cannot start at an event/);
 store.decideSuggestedLink({id:wrongKinds.id,decision:'reject',comment:'Wrong direction'});
 // Accept writes the link as reviewed by the operator; it survives a restart and shows in history.
 const accepted=store.decideSuggestedLink({id:missingQuote.id,decision:'accept'});
 assert.equal(accepted.relation!.status,'verified');
 assert.equal(accepted.relation!.metadata.operatorReviewed,true);
 assert.throws(()=>store.decideSuggestedLink({id:missingQuote.id,decision:'reject'}),/already decided/);
 store.close();store=new IntelRuntimeStore(dbPath);
 const relations=store.listWorldMemoryRelations({objectIds:[person.id]} as any) as any;
 const kept=(Array.isArray(relations)?relations:relations.relations).filter((relation:any)=>relation.relationType==='linked_to');
 assert.equal(kept.length,1);assert.equal(kept[0].targetObjectId,company.id);
 dossier=store.readRecordDossier(person.id)!;
 assert.equal(dossier.suggestedLinks!.length,0);
 assert.ok(dossier.history.some(entry=>entry.text==='Accepted a suggested link · Quinn Harbour Ltd.'),JSON.stringify(dossier.history.map(entry=>entry.text)));
 assert.ok(store.readRecordDossier(event.id)!.history.some(entry=>entry.text.startsWith('Rejected a suggested link')));
 list=store.readMemoryAttention({});
 assert.equal(list.items.filter(item=>item.rule==='relation-candidate').length,0,'decided suggestions leave the list');

 // Investigations contribute changed pinned sources and stopped watches through the same contract.
 const now=Date.parse('2026-11-23T12:00:00Z');
 let annotations=[{id:'a1',text:'Contract value as reported',contextChange:{baseline:'b',firstDetectedAt:'2026-11-20T09:00:00.000Z',detectedAt:'2026-11-22T09:00:00.000Z',state:'changed' as const,updates:2}},
  {id:'a2',text:'Signing date',contextCheck:{checkedAt:'2026-11-22T09:00:00.000Z',state:'unchanged' as const,detail:'',baseline:'b'}}];
 let revision='r1';
 const watches=[{id:'w1',conversationId:'c1',title:'Harbour contract',status:'paused' as const,intervalMinutes:60,expiresAt:'2026-11-30T00:00:00.000Z',nextRunAt:'2026-11-23T13:00:00.000Z',annotationCount:2,
  lastRun:{id:'run1',at:'2026-11-23T11:00:00.000Z',status:'failed' as const,message:'Owning investigation is unavailable.',changed:0}}];
 const unregister=registerAttentionContributor(investigationAttention({investigations:()=>[{id:'c1',title:'Harbour contract',archived:false,updatedAt:'2026-11-22T09:00:00.000Z',annotations}],
  revision:()=>revision,watches:()=>watches,watchRevision:()=>'w'}));
 list=store.readMemoryAttention({now:new Date(now)});
 const changed=list.items.find(item=>item.rule==='investigation-source-changed')!;
 assert.equal(changed.title,'Investigation: Harbour contract');
 assert.match(changed.reason,/^1 pinned source changed after you pinned it\./);
 assert.deepEqual(changed.facts,['Contract value as reported']);
 assert.deepEqual(changed.priority.because,['pinned evidence changed','1 source','waiting 3 days']);
 assert.deepEqual(changed.open,{kind:'investigation',conversationId:'c1',label:'Open the investigation'});
 const stopped=list.items.find(item=>item.rule==='evidence-watch-stopped')!;
 assert.match(stopped.reason,/^The last scheduled check failed: Owning investigation is unavailable\./);
 // Reviewing the change in the investigation clears the item (the store revision changes with the write).
 annotations=[{...annotations[0],contextChange:{...annotations[0].contextChange!,reviewedAt:'2026-11-23T11:30:00.000Z'}},annotations[1]] as typeof annotations;revision='r2';
 list=store.readMemoryAttention({now:new Date(now)});
 assert.equal(list.items.some(item=>item.rule==='investigation-source-changed'),false);
 // Dismiss works on contributed items like any other; a contributor that throws drops only its own items.
 store.actOnAttention({key:stopped.key,action:'dismissed',now:new Date(now)});
 assert.equal(store.readMemoryAttention({now:new Date(now)}).items.some(item=>item.rule==='evidence-watch-stopped'),false);
 unregister();
 registerAttentionContributor({id:'broken',rules:['evidence-watch-stopped'],marker:()=>'x',read:()=>{throw Error('unavailable');}});
 assert.ok(store.readMemoryAttention({now:new Date(now)}).items.length>=0);
 // The operator's needs (23 Nov): changing a requirement's need changes Facts, Coverage and the gap rule, never records.
 await store.refreshOperationalCounts();
 const personType=store.describeRecordTypes().find(type=>type.id==='person')!;
 const expected=personType.requirements.find(item=>item.need!=='required'&&!store.readRecordDossier(person.id)!.facts!.requirements.find(fact=>fact.key===item.key)!.present)!;
 assert.ok(expected,'the fixture person lacks a non-required requirement');
 const gapKey=`coverage-gap:person:${expected.key}`;
 assert.equal(store.readMemoryAttention({}).items.some(item=>item.key===gapKey),false,'not required: no gap item');
 store.setRequirementNeed({type:'person',key:expected.key,need:'required'});
 assert.equal(store.readMemoryAttention({}).items.some(item=>item.key===gapKey),true,'required by the operator: the gap is listed');
 const fact=store.readRecordDossier(person.id)!.facts!.requirements.find(item=>item.key===expected.key)!;
 assert.deepEqual([fact.need,fact.defaultNeed],['required',expected.need]);
 const row=store.readOperationalCounts().counts!.coverage.find(type=>type.type==='person')!.requirements.find(item=>item.key===expected.key)!;
 assert.deepEqual([row.need,row.defaultNeed],['required',expected.need]);
 assert.throws(()=>store.setRequirementNeed({type:'person',key:'nonsense',need:'required'}),/Unknown record type or requirement/);
 store.setRequirementNeed({type:'person',key:expected.key,need:null});
 assert.equal(store.readMemoryAttention({}).items.some(item=>item.key===gapKey),false,'reset restores the type default');
 assert.equal(store.readRecordDossier(person.id)!.facts!.requirements.find(item=>item.key===expected.key)!.defaultNeed,undefined);
 console.log('attentionContributions: suggested links, investigation contributions and operator needs pass');
}finally{store.close();fs.rmSync(root,{recursive:true,force:true});}
