import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Memory Review: single records become decisions; each answer changes Memory and Undo takes it back. SYNTHETIC FIXTURES.
// Independent expectations: groups and counts are written out here, not recomputed with the code under test.
const root=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-review-decisions-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORKSPACE_DB:path.join(root,'workspace.sqlite'),GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const {WorldMemoryReadService}=await import('../src/platform/memory/server/worldMemoryReadService');
const {requireReviewAnswers,REVIEW_STEP}=await import('../src/shared/reviewDecisions');
const store=new IntelRuntimeStore(path.join(root,'workspace.sqlite'));
const reads=new WorldMemoryReadService(store);
const db=(store as any).db as import('better-sqlite3').Database;
const pause=()=>new Promise(resolve=>setTimeout(resolve,3));
const object=(key:string,input:Record<string,unknown>)=>store.upsertWorldMemoryObject({canonicalKey:key,description:'',metadata:{},...input} as any);
const news=(suffix:string,publisher:string)=>store.ingestCanonicalNewsObservation({provider:'rss',producerId:'unified-news:review-'+suffix,externalId:'external-'+suffix,url:`https://example.com/review/${suffix}`,
 title:`Harbour report ${suffix}`,summary:`The harbour changed in part ${suffix}.`,content:`The harbour changed in part ${suffix}. Work goes on.`,publisher,publishedAt:'2026-12-20T08:00:00.000Z',topic:'world',storyKey:'review-'+suffix,imageUrl:`https://example.com/photo-${suffix}.jpg`,metadata:{publisherDisplayName:publisher}} as any);
const board=(input={})=>store.readReviewBoard(input),of=(kind:string,input={})=>board(input).decisions.filter(item=>item.kind===kind);
const attention=()=>store.readMemoryAttention({limit:200}).items.filter(item=>item.group==='review');
const status=(id:string)=>store.getWorldMemoryObject(id)!.reviewStatus;
try{
 // The board is read on the background reader's own connection, which may not write: a new Memory must be ready for it.
 store.prepareReview();
 assert.deepEqual((await reads.reviewBoard()).decisions,[],'an empty Memory has nothing to decide');
 assert.deepEqual(board().decisions,[]);

 // Two articles are in Memory; a model read three statements in the first and one in the second.
 const [first,second]=['one','two'].map(suffix=>news(suffix,'Harbour Gazette'));
 const articles=[first,second].map(entry=>{store.reviewCanonicalNewsProjection(entry.projection.id,{decision:'approve',reason:'Fixture'});return store.promoteCanonicalNewsProjection(entry.projection.id,{reason:'Fixture'});});
 const articleObject=(index:number)=>(db.prepare("SELECT id FROM intel_world_memory_objects WHERE canonical_key LIKE '%'||? AND kind='evidence' AND deleted_at IS NULL").get([first,second][index].article.id) as {id:string}).id;
 assert.equal(articles.length,2);
 const quote=(text:string)=>[{text,field:'body',start:0,end:text.length}];
 const event=(index:number,article:number,label:string)=>{const row=object('fx:event-'+index,{kind:'event',subtype:'reader_reported_event',displayLabel:label,metadata:{reviewRequired:true,canonicalRevisionId:[first,second][article].revision.id,reportedTime:'2026-12-19'}});
  store.upsertWorldMemoryRelation({sourceObjectId:articleObject(article),targetObjectId:row.id,relationType:'reports_on',evidence:quote('The harbour closed on Saturday.')} as any);return row;};
 const claim=(index:number,article:number,label:string,metadata={})=>{const row=object('fx:claim-'+index,{kind:'claim',subtype:'reader_relation_claim',displayLabel:label,metadata:{reviewRequired:true,canonicalRevisionId:[first,second][article].revision.id,...metadata}});
  store.upsertWorldMemoryRelation({sourceObjectId:row.id,targetObjectId:articleObject(article),relationType:'derived_from',evidence:quote('Northgate owns the terminal.')} as any);return row;};
 const closed=event(1,0,'The harbour closed'),owns=claim(1,0,'Northgate owned_by Harbour Trust'),denies=claim(2,0,'Northgate sells the terminal',{polarity:'negative'}),other=event(2,1,'The bridge opened');
 let groups=of('statements');
 assert.deepEqual(groups.map(group=>group.items.length),[3,1],'one decision per article, the larger one first');
 assert.deepEqual([groups[0].source!.title,groups[0].source!.publisher,groups[0].source!.url,groups[0].source!.imageUrl],['Harbour report one','Harbour Gazette','https://example.com/review/one','https://example.com/photo-one.jpg']);
 const item=(id:string)=>groups[0].items.find(entry=>entry.objectId===id)!;
 assert.deepEqual([item(closed.id).quotes,item(closed.id).note],[['The harbour closed on Saturday.'],'December 19, 2026']);
 assert.equal(item(owns.id).text,'Northgate owned by Harbour Trust','an internal link name reads as words');
 assert.equal(item(denies.id).note,'The article says this is not so.');
 assert.equal(attention().filter(entry=>entry.rule==='review-required').length,4,'the attention list has the same four records');

 // Keep two, leave one out: the records say so, both lists drop them, and the history names the answer.
 const answers=[store.decideReview({ref:'record:'+closed.id,answer:'yes'}),store.decideReview({ref:'record:'+owns.id,answer:'yes'}),store.decideReview({ref:'record:'+denies.id,answer:'no',note:'It was denied.'})];
 assert.ok(answers.every(answer=>answer.ok&&answer.receipt));
 assert.deepEqual([status(closed.id),status(owns.id),status(denies.id)],['verified','verified','rejected']);
 assert.deepEqual(of('statements').map(group=>group.items.length),[1]);
 assert.equal(attention().filter(entry=>entry.rule==='review-required').length,1);
 assert.ok(store.readRecordDossier(denies.id)!.history.some(entry=>entry.kind==='review'&&entry.detail==='It was denied.'));
 assert.equal(store.decideReview({ref:'record:'+closed.id,answer:'no'}).already,true,'a second answer changes nothing');
 assert.equal(status(closed.id),'verified');
 // Undo: they wait again with the confidence they had, and a confirmation leaves no weight behind.
 await pause();
 const weight=(id:string)=>(db.prepare("SELECT count(*) n FROM intel_world_memory_confidence_contributions WHERE target_id=? AND is_active=1 AND contribution_type='operator_review'").get(id) as {n:number}).n;
 assert.equal(weight(closed.id),1);
 for(const answer of answers)assert.deepEqual(store.undoReview(answer.receipt!).ok,true);
 assert.deepEqual([status(closed.id),status(owns.id),status(denies.id)],['unreviewed','unreviewed','unreviewed']);
 assert.equal(weight(closed.id),0);
 assert.deepEqual(of('statements').map(group=>group.items.length),[3,1]);
 assert.equal(attention().filter(entry=>entry.rule==='review-required').length,4);
 // Undo refuses when the record was changed since.
 const again=store.decideReview({ref:'record:'+other.id,answer:'yes'});
 assert.equal(store.undoReview({...again.receipt!,answer:'no'}).ok,false);
 assert.equal(status(other.id),'verified');
 // Later: gone from both lists until tomorrow, counted, and back with Undo.
 const later=store.decideReview({ref:'record:'+closed.id,answer:'later'});
 assert.deepEqual([of('statements')[0].items.length,board().later,status(closed.id)],[2,1,'unreviewed']);
 assert.ok(!attention().some(entry=>entry.objectId===closed.id));
 assert.equal(of('statements',{later:true})[0].items.length,3,'what was put off is shown when asked for');
 assert.equal(of('statements',{now:Date.now()+2*86_400_000})[0].items.length,3,'and comes back by itself');
 await pause();store.undoReview(later.receipt!);
 assert.equal(of('statements')[0].items.length,3);

 // Company names from a market profile: one decision for all of them. An answer stays after the next profile read.
 const companies=[['NGH','Northgate Harbour Co.'],['AAX','Alpha Axle Inc.']].map(([symbol,label])=>object('market-issuer:stock-desk:'+symbol,{kind:'entity',subtype:'organization',displayLabel:label,metadata:{identityReviewRequired:true,symbol,profileWebsite:'https://example.com'}}));
 assert.deepEqual(of('companies').map(group=>group.items.map(entry=>[entry.note,entry.text])),[[['AAX','Alpha Axle Inc.'],['NGH','Northgate Harbour Co.']]]);
 const company=store.decideReview({ref:'record:'+companies[0].id,answer:'yes'});
 object('market-issuer:stock-desk:NGH',{kind:'entity',subtype:'organization',displayLabel:'Northgate Harbour Co.',metadata:{identityReviewRequired:true,symbol:'NGH'}});
 assert.equal(of('companies')[0].items.length,1,'the next profile read does not ask again');
 assert.equal(attention().filter(entry=>entry.rule==='identity-review').length,1);
 await pause();store.undoReview(company.receipt!);
 assert.equal(of('companies')[0].items.length,2);

 // Two entries that may be one organisation.
 const packet=(id:string)=>({id,title:'Transit report',sourceApp:'pair-test',sourceKind:'feed_item' as const,text:JSON.stringify({schemaVersion:'reader-knowledge/v1',source:{id:id+'-source',kind:'article',title:'Transit report',publisher:'pair-test'},
  entities:[{id:id+'-local',identityScope:'source',name:'Example Transit Authority',type:'organization',aliases:[],identifiers:{},classifiers:[],confidence:0.72,evidenceIds:[]}],events:[],connections:[],causalLinks:[],evidence:[]}),
  metadata:{knowledgeExtractionVersion:'reader-knowledge/v1',objects:[{id:id+'-local',identityScope:'source',type:'organization',label:'Example Transit Authority',aliases:[]}]}});
 store.ingestWorldMemoryPacket(packet('pair-a'));store.ingestWorldMemoryPacket(packet('pair-b'));
 const [pair]=of('pair');
 assert.equal(of('pair').length,1);
 assert.deepEqual(pair.sides!.map(side=>side.label),['Example Transit Authority','Example Transit Authority']);
 assert.equal(attention().find(entry=>entry.key==='identity-review:candidates')!.title,'1 possible duplicate of people or organisations');
 const joined=store.decideReview({ref:pair.items[0].ref,answer:'yes'});
 assert.ok(joined.receipt!.mergeId);
 assert.equal(store.getWorldMemoryObject(pair.sides![1].objectId)!.id,store.getWorldMemoryObject(pair.sides![0].objectId)!.id);
 assert.equal(of('pair').length,0);
 await pause();assert.deepEqual(store.undoReview(joined.receipt!),{ref:pair.items[0].ref,ok:true});
 assert.notEqual(store.getWorldMemoryObject(pair.sides![1].objectId)!.id,store.getWorldMemoryObject(pair.sides![0].objectId)!.id);
 assert.equal(of('pair').length,1,'the pair waits again');
 const apart=store.decideReview({ref:pair.items[0].ref,answer:'no'});
 assert.deepEqual([apart.ok,of('pair').length,attention().some(entry=>entry.key==='identity-review:candidates')],[true,0,false]);
 await pause();store.undoReview(apart.receipt!);
 assert.equal(of('pair').length,1);

 // Articles that wait: one decision per publisher; one may be left out, one put off.
 const waiting=[news('three','Harbour Gazette'),news('four','Harbour Gazette'),news('five','City Paper')];
 assert.deepEqual(of('articles').map(group=>[group.about,group.items.length]),[['Harbour Gazette',2],['City Paper',1]]);
 assert.equal(attention().find(entry=>entry.key==='news-review:pending')!.title,'3 articles waiting for Memory review');
 const ref=(index:number)=>'article:'+waiting[index].projection.id,projection=(index:number)=>store.getCanonicalNewsProjectionDetail(waiting[index].projection.id)!.item.projection;
 const added=store.decideReview({ref:ref(0),answer:'yes'}),left=store.decideReview({ref:ref(1),answer:'no'}),put=store.decideReview({ref:ref(2),answer:'later'});
 assert.deepEqual([projection(0).status,Boolean(projection(0).promotionBatchId),projection(1).status,projection(2).status],['projected',true,'skipped','pending']);
 assert.equal(of('articles').length,0);
 assert.ok(!attention().some(entry=>entry.key==='news-review:pending'),'an article that was put off is not counted as waiting');
 assert.equal(of('articles',{focus:ref(2)}).length,1,'a card that asks for it still gets it');
 await pause();
 assert.match(store.undoReview(added.receipt!).note!,/Left out/);
 assert.equal(projection(0).status,'skipped');
 store.undoReview(left.receipt!);store.undoReview(put.receipt!);
 assert.deepEqual([projection(1).status,projection(1).reviewStatus],['pending','pending']);
 assert.equal(store.decideReview({ref:ref(1),answer:'yes'}).ok,true,'an article that was put back can be added');
 assert.throws(()=>store.reopenCanonicalNewsProjection(waiting[0].projection.id),/taken out of Memory/);
 const plain=store.decideReview({ref:ref(2),answer:'yes',sourceOnly:true});
 assert.deepEqual([plain.ok,projection(2).status,projection(2).promotionBatchId||null],[true,'projected',null],'the text alone, without its people and places');

 // Links that failed a check: one that may be added is decided for its record; one that can never be added is cleared.
 const person=object('fx:person',{kind:'entity',subtype:'person',displayLabel:'Mara Quinn'}),firm=object('fx:firm',{kind:'entity',subtype:'organization',displayLabel:'Quinn Harbour Ltd.'});
 store.commitWorldMemoryPromotionBatch({idempotencyKey:'fx-links',producerId:'entity-staging-review',objects:[],relations:[{clientRef:'r1',sourceRef:person.id,targetRef:firm.id,relation:{relationType:'linked_to'}},
  {clientRef:'r2',sourceRef:other.id,targetRef:firm.id,relation:{relationType:'issued_by',evidence:[{quote:'Issued by Quinn Harbour.'}]}}]} as any);
 assert.deepEqual([of('links').map(group=>[group.about,group.items[0].text]),of('impossible-links').map(group=>group.items.length)],[[['Mara Quinn','Mara Quinn linked to Quinn Harbour Ltd.']],[1]]);
 const linked=store.decideReview({ref:of('links')[0].items[0].ref,answer:'yes'}),live=()=>(db.prepare("SELECT count(*) n FROM intel_world_memory_relations WHERE source_object_id=? AND relation_type='linked_to' AND deleted_at IS NULL").get(person.id) as {n:number}).n;
 assert.deepEqual([linked.ok,live(),of('links').length],[true,1,0]);
 assert.equal(store.decideReview({ref:of('impossible-links')[0].items[0].ref,answer:'yes'}).ok,false,'a link that cannot be added is refused');
 await pause();store.undoReview(linked.receipt!);
 assert.deepEqual([live(),of('links').length],[0,1]);
 const delayed=store.decideReview({ref:of('links')[0].items[0].ref,answer:'later'});
 assert.ok(delayed.ok&&!attention().some(entry=>entry.objectId===person.id));

 // The background reader gives the board the page shows: the same decisions, in the same order.
 const {checkedAt:_read,...away}=await reads.reviewBoard({later:true}),{checkedAt:_here,...here}=board({later:true});
 assert.deepEqual(away,JSON.parse(JSON.stringify(here)));assert.ok(here.decisions.length>=3);

 // Requests are checked before anything is written.
 assert.throws(()=>requireReviewAnswers([{ref:'nonsense',answer:'yes'}]),/Unknown item/);
 assert.throws(()=>requireReviewAnswers([{ref:'record:x',answer:'maybe'}]),/Unknown answer/);
 assert.throws(()=>requireReviewAnswers(Array.from({length:REVIEW_STEP+1},()=>({ref:'record:x',answer:'yes'}))),/at most/);
 console.log('Memory Review: grouping, answers, later and undo write to Memory and agree with the attention list');
}finally{reads.close();store.close();fs.rmSync(root,{recursive:true,force:true});}
