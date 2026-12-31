import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {linkBasis} from '../src/shared/linkBasis';

// Record types, coverage, journeys, link reasons and the attention list over one canonical store. SYNTHETIC FIXTURES.
// Independent expectations: counts and orders are written out here, not recomputed with the code under test.
const root=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-record-dossier-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORKSPACE_DB:path.join(root,'workspace.sqlite'),GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const dbPath=path.join(root,'workspace.sqlite');
let store=new IntelRuntimeStore(dbPath);
const object=(key:string,input:Record<string,unknown>)=>store.upsertWorldMemoryObject({canonicalKey:key,description:'',metadata:{},...input} as any);
const link=(from:string,to:string,type:string,metadata:Record<string,unknown>={})=>store.upsertWorldMemoryRelation({sourceObjectId:from,targetObjectId:to,relationType:type,label:type.replace(/_/g,' '),metadata} as any);
try{
 // Ten events, three of them without a written date ("Monday" is reported time, not a date).
 const company=object('fx:northgate',{kind:'entity',subtype:'organization',displayLabel:'Northgate Harbour Co.'});
 const dates=['2026-03-07','2026-01','2025','2026-02-14','March 9, 2026','2026-04-01','2026-05-20'];
 const events=dates.map((date,index)=>object('fx:event-'+index,{kind:'event',subtype:'reader_reported_event',displayLabel:'Dated event '+(index+1),metadata:{reportedTime:date}}));
 const undated=['Monday','At the end of the trip','unknown'].map((time,index)=>object('fx:undated-'+index,{kind:'event',subtype:'reader_reported_event',displayLabel:'Undated event '+(index+1),metadata:{reportedTime:time}}));
 const coverage=()=>store.readTypeCoverage().find(type=>type.type==='event')!;
 assert.equal(coverage().records,10);
 assert.deepEqual(coverage().requirements.find(item=>item.key==='date'),{key:'date',label:'Date',need:'required',kind:'fact',met:7,missing:3,phrase:'date'});
 const gap=store.readCoverageGap('event','date')!;
 assert.deepEqual(gap.records.map(row=>row.id).sort(),undated.map(row=>row.id).sort(),'the gap opens exactly the three undated events');
 assert.equal(store.readCoverageGap('event','nonsense'),null);

 // A company's journey: five dated events in order, one undated, written precision kept.
 for(const event of [events[0],events[1],events[2],events[3],events[4],undated[0]])link(event.id,company.id,'participates_in');
 let dossier=store.readRecordDossier(company.id)!;
 assert.deepEqual(dossier.journey!.dated.map(entry=>entry.label),['Dated event 3','Dated event 2','Dated event 4','Dated event 1','Dated event 5']);
 assert.deepEqual(dossier.journey!.dated.map(entry=>entry.time!.precision),['year','month','day','day','day']);
 assert.deepEqual(dossier.journey!.undated.map(entry=>[entry.label,entry.reportedAs]),[['Undated event 1','Monday']]);
 assert.equal(dossier.facts!.type.id,'organization');
 assert.match(dossier.facts!.type.separate||'',/instruments are separate/);
 // Milestones the operator marks are kept on the record, across a restart.
 store.actOnRecord({id:company.id,action:'milestone',relatedId:events[0].id});
 store.close();store=new IntelRuntimeStore(dbPath);
 dossier=store.readRecordDossier(company.id)!;
 assert.deepEqual(dossier.journey!.dated.filter(entry=>entry.milestone).map(entry=>entry.id),[events[0].id]);
 assert.ok(dossier.history.some(entry=>entry.kind==='action'&&entry.text==='Marked a milestone · Dated event 1'));

 // Facts against the instrument type: the symbol is present, the listing is unresolved, the issuer is a separate link.
 const instrument=object('fx:ngh',{kind:'entity',subtype:'market_instrument',displayLabel:'NGH',identifiers:{namespace:'stock-desk',symbol:'NGH'},metadata:{listing:'unresolved'}});
 const facts=store.readRecordDossier(instrument.id)!.facts!;
 const state=(key:string)=>facts.requirements.find(item=>item.key===key)!;
 assert.deepEqual([state('symbol').present,state('symbol').value],[true,'NGH']);
 assert.equal(state('listing').present,false,'an unresolved listing is missing, not a value');
 assert.deepEqual([state('issuer').kind,state('issuer').present,state('issuer').need],['link',false,'expected']);
 link(instrument.id,company.id,'issued_by',{basis:'provider_profile_assertion'});
 assert.equal(store.readRecordDossier(instrument.id)!.facts!.requirements.find(item=>item.key==='issuer')!.count,1);
 assert.match(store.describeRecordTypes().find(type=>type.id==='instrument')!.separate||'',/issuer is a separate linked organisation/);

 // Publisher records have their own contract: a domain, and the articles that credit them.
 const publisher=object('fx:publisher',{kind:'source',subtype:'',displayLabel:'Harbour Gazette',metadata:{publisherDomain:'harbourgazette.example'}});
 const publisherFacts=store.readRecordDossier(publisher.id)!.facts!;
 assert.equal(publisherFacts.type.id,'publisher');
 assert.deepEqual(publisherFacts.requirements.find(item=>item.key==='domain'),{key:'domain',label:'Web domain',need:'expected',unit:undefined,note:undefined,kind:'fact',present:true,value:'harbourgazette.example'});

 // Why links exist: an identifier join and a model extraction are told apart.
 assert.deepEqual([linkBasis({relationType:'issued_by',metadata:{basis:'provider_profile_assertion'}}).kind,linkBasis({relationType:'issued_by',metadata:{basis:'provider_profile_assertion'}}).deterministic],['identifier',true]);
 const extracted=linkBasis({relationType:'participates_in',metadata:{basis:'source_supported_model_event',modelRoute:'codex'}});
 assert.deepEqual([extracted.kind,extracted.deterministic,extracted.review],['model',false,'unreviewed']);
 assert.equal(linkBasis({relationType:'tagged_with',evidence:[{field:'rss-category',text:'Government'}],metadata:{}}).label,'The publisher’s own category “Government”');
 assert.equal(linkBasis({relationType:'mentions',status:'verified',metadata:{automaticPolicyId:'x'}}).review,'confirmed');
 // Registry hierarchy links and dataset figures say why they exist (27 Nov 2026).
 assert.deepEqual([linkBasis({relationType:'part_of',metadata:{hierarchy:{basis:'registry',registryRecord:{namespace:'geonames'}}}}).text,linkBasis({relationType:'member_of',metadata:{hierarchy:{basis:'registry',registryRecord:{namespace:'worldbank'}}}}).label],
  ['From the GeoNames registry’s own codes','From the World Bank country list’s own codes']);
 assert.deepEqual([linkBasis({relationType:'describes',metadata:{basis:'calculation'}}).label,linkBasis({relationType:'describes',metadata:{basis:'publisher_value'}}).deterministic],['Counted from the publisher’s rows',true]);
 assert.equal(linkBasis({relationType:'part_of',metadata:{hierarchy:{basis:'cited'}}}).kind,'recorded','only a registry basis is read as one');

 // Model output waiting for review is listed; confirming it writes the review status and the history, and clears it.
 const claim=object('fx:claim',{kind:'claim',subtype:'reader_relation_claim',displayLabel:'Northgate owns the terminal',metadata:{reviewRequired:true}});
 let list=store.readMemoryAttention();
 const reviewItem=list.items.find(item=>item.key==='review-required:'+claim.id)!;
 assert.ok(reviewItem.confirm);
 assert.ok(reviewItem.priority.because.includes('AI result waiting for review'));
 assert.equal(store.readRecordDossier(claim.id)!.attention[0].key,reviewItem.key);
 store.actOnRecord({id:claim.id,action:'confirmed',comment:'Matches the filing.'});
 assert.equal(store.getWorldMemoryObject(claim.id)!.reviewStatus,'verified');
 assert.ok(!store.readMemoryAttention().items.some(item=>item.key===reviewItem.key));
 assert.ok(store.readRecordDossier(claim.id)!.history.some(entry=>entry.kind==='review'&&entry.text==='Confirmed'&&entry.detail==='Matches the filing.'));
 assert.throws(()=>store.actOnRecord({id:claim.id,action:'rejected'}),/already reviewed/);

 // The event date gap: dismissing hides it until the gap doubles; deferring hides it until the date.
 const gapKey='coverage-gap:event:date';
 // Coverage is counted in the background a slice of rows at a time; before the first count the list says so.
 const before=store.readMemoryAttention();
 assert.ok(before.counting&&!before.items.some(item=>item.rule==='coverage-gap'),'no gap items before the first count');
 await store.refreshOperationalCounts();
 const {scanOperationalCounts}=await import('../src/platform/memory/server/attention/operationalScan');
 const sliced=await scanOperationalCounts((store as any).db,{slice:100});
 assert.deepEqual(sliced.coverage.find(type=>type.type==='event')!.requirements.find(item=>item.key==='date'),{key:'date',label:'Date',need:'required',kind:'fact',phrase:'date',met:7,missing:3},'the sliced count equals the whole-table count');
 list=store.readMemoryAttention();
 assert.match(list.limits.join(' '),/counted \d+ min ago/);
 assert.equal(list.items.find(item=>item.key===gapKey)!.title,'3 of 10 events have no date');
 store.actOnAttention({key:gapKey,action:'dismissed',comment:'Reader reports weekdays only.'});
 assert.ok(!store.readMemoryAttention().items.some(item=>item.key===gapKey));
 object('fx:undated-3',{kind:'event',subtype:'reader_reported_event',displayLabel:'Undated event 4',metadata:{reportedTime:'later'}});
 await store.refreshOperationalCounts();
 assert.ok(!store.readMemoryAttention().items.some(item=>item.key===gapKey),'one more undated event does not reopen it');
 for(const n of [4,5])object('fx:undated-'+n,{kind:'event',subtype:'reader_reported_event',displayLabel:'Undated event '+(n+1),metadata:{reportedTime:'soon'}});
 await store.refreshOperationalCounts();
 assert.equal(store.readMemoryAttention().items.find(item=>item.key===gapKey)?.title,'6 of 13 events have no date','a doubled gap returns');
 store.actOnAttention({key:gapKey,action:'deferred',until:new Date(Date.now()+86_400_000).toISOString()});
 assert.ok(!store.readMemoryAttention().items.some(item=>item.key===gapKey));
 assert.ok(store.readMemoryAttention({now:new Date(Date.now()+2*86_400_000)}).items.some(item=>item.key===gapKey),'a deferred item returns after its date');
 assert.throws(()=>store.actOnAttention({key:gapKey,action:'deferred'}),/date to defer/);
 assert.throws(()=>store.actOnAttention({key:'coverage-gap:event:nope',action:'dismissed'}),/no longer needs attention/);

 // An overdue task is listed by how late it is; done completes the task through its own owner.
 const db=(store as any).db;
 db.exec("CREATE TABLE IF NOT EXISTS workspace_tasks(id TEXT PRIMARY KEY,owner_id TEXT NOT NULL DEFAULT 'local',title TEXT NOT NULL,notes TEXT,status TEXT NOT NULL DEFAULT 'open',priority TEXT NOT NULL DEFAULT 'normal',due_at TEXT,recurrence_json TEXT,source_artifact_id TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL)");
 const {workspaceStore}=await import('../src/platform/workspace/server/workspaceStore');
 const task=workspaceStore.upsertTask({title:'Chase the harbour filing',dueAt:new Date(Date.now()-3*86_400_000-3_600_000).toISOString(),priority:'high'});
 const taskItem=store.readMemoryAttention().items.find(item=>item.key==='task-due:'+task!.id)!;
 assert.equal(taskItem.reason,'Overdue by 3 days.');
 assert.deepEqual(taskItem.priority.because,['overdue','3 days late','high priority']);
 store.actOnAttention({key:taskItem.key,action:'done'});
 assert.equal(workspaceStore.getTask(task!.id)!.status,'done');
 assert.ok(!store.readMemoryAttention().items.some(item=>item.key===taskItem.key));

 // Gap titles read as sentences at every count.
 const {gapTitle}=await import('../src/platform/memory/server/attention/memoryAttention');
 assert.equal(gapTitle(1,1,'analysis','analyses','source it was drawn from'),'The only analysis has no source it was drawn from');
 assert.equal(gapTitle(8,8,'event','events','source receipt'),'All 8 events have no source receipt');
 assert.equal(gapTitle(1,12,'event','events','date'),'1 of 12 events has no date');
 // Priority order is the explained score, highest first.
 const scores=store.readMemoryAttention().items.map(item=>item.priority.score);
 assert.deepEqual(scores,[...scores].sort((a,b)=>b-a));
 console.log('Record dossier and attention: types, coverage, journey, link reasons and write-back pass');
}finally{store.close();fs.rmSync(root,{recursive:true,force:true});}
