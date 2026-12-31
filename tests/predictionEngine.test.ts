import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {PredictionModel} from '../src/features/predictions/contracts/prediction';

// The eleven MVP acceptance tests of docs/PREDICTIONS_SPEC_2026-11-05.md §9, on the
// real store, real News admission and actor review, and a mocked model transport.
const root=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-predictions-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const engine=await import('../src/features/predictions/server/predictionEngine');
const dbPath=path.join(root,'workspace.sqlite');
let store=new IntelRuntimeStore(dbPath);
let counter=0;
const publish=(title:string,summary=title)=>{
 const observed=store.ingestCanonicalNewsObservation({provider:'rss',producerId:'synthetic-predictions',url:`https://example.com/predictions/${++counter}`,title,summary,content:summary,publisher:'Synthetic Wire',topic:'WORLD'});
 store.reviewCanonicalNewsProjection(observed.projection.id,{decision:'approve',reason:'Synthetic.'});
 const promoted=store.promoteCanonicalNewsProjection(observed.projection.id,{reason:'Synthetic.'});
 const actor=store.projectCanonicalNewsActors(observed.projection.id);
 return {sourceId:promoted.item.projection.worldMemorySourceId as string,personId:actor.links?.[0]?.objectId as string};
};
const tick=()=>new Promise(resolve=>setTimeout(resolve,15));
type Script={predict?:(prompt:string)=>unknown;critic?:unknown;revise?:(prompt:string)=>unknown;recommend?:(prompt:string)=>unknown};
const mock=(script:Script)=>{const calls:Array<{step:string;prompt:string}>=[];const model:PredictionModel={id:'mock',locality:'local',call:async(step,prompt)=>{calls.push({step,prompt});
 const answer=step==='predict'?script.predict?.(prompt):step==='critic'?script.critic:step==='revise'?script.revise?.(prompt):script.recommend?.(prompt);return JSON.stringify(answer);}};return {model,calls};};
const ids=(prompt:string)=>[...prompt.matchAll(/\[(P\d+)\]/g)].map(match=>match[1]);
try{
 const a=publish('President Donald J. Trump announces a port policy review');
 const b=publish('President Trump schedules the port policy decision for December');
 const person=a.personId;assert.ok(person&&b.personId===person,'one confirmed person');
 const horizon=new Date(Date.now()+30*86400000).toISOString();
 const question={subjectId:person,text:'Will the port policy decision be announced by the horizon?',horizon,
  outcomes:[{id:'yes',label:'Announced',criterion:'An official statement announces the decision before the horizon.',resolvingSourceKind:'official statement or news report'},
   {id:'no',label:'Not announced',criterion:'No official announcement is made before the horizon.',resolvingSourceKind:'absence confirmed by a later report'}]};
 await tick();

 // 1. Bind refuses an ambiguous or wrong subject and an unresolvable question.
 assert.throws(()=>engine.bindPrediction(store,{...question,subjectId:'Donald Trump'}),/exact ID/,'a name is not a subject');
 assert.throws(()=>engine.bindPrediction(store,{...question,outcomes:[{...question.outcomes[0],criterion:''},question.outcomes[1]]}),/resolution criterion/);
 assert.throws(()=>engine.bindPrediction(store,{...question,horizon:new Date(Date.now()-1000).toISOString()}),/future/);
 assert.throws(()=>engine.bindPrediction(store,{...question,outcomes:[question.outcomes[0]]}),/two to eight outcomes/);
 const article=store.listWorldMemoryObjects({provenance:{sourceId:a.sourceId},limit:10,includeTotal:false,policyProfile:'operator-catalog'} as any).objects.find((object:any)=>object.subtype==='news_article')!;
 assert.ok(article,'the article record');
 assert.equal(engine.bindPrediction(store,{...question,subjectId:article.id}).subject.subtype,'news_article','a saved report stands for its story');
 const analysis=store.upsertWorldMemoryObject({canonicalKey:'fx:analysis',kind:'evidence',subtype:'research_analysis',displayLabel:'An analysis'} as any);
 assert.throws(()=>engine.bindPrediction(store,{...question,subjectId:analysis.id}),/not an analysis or a note/);
 const symbol=store.upsertWorldMemoryObject({canonicalKey:'fx:qqq',kind:'entity',subtype:'market_instrument',displayLabel:'QQQ',metadata:{listing:'unresolved'}} as any);
 assert.throws(()=>engine.bindPrediction(store,{...question,subjectId:symbol.id}),/listing is reviewed/);

 // 10. A dry run binds and packs and makes zero model calls. (2. The pack holds what was known.)
 const dry=mock({});
 const plan=await engine.runPrediction(store,dry.model,question,{dryRun:true});
 assert.equal(plan.status,'dry_run');assert.equal(plan.modelCalls,0);assert.equal(dry.calls.length,0);
 assert.match(plan.plan!.join(' '),/2 members/);

 // 3. Validation rejects an outcome outside the set, a citation outside the pack and an uncited claim; each is recorded.
 const bad=mock({predict:()=>({outcome:'maybe',argument:'It will probably happen because of [some blog] and momentum.',citations:['wm_not_in_pack']}),critic:{objections:[]}});
 const rejected=await engine.runPrediction(store,bad.model,question);
 assert.equal(rejected.status,'rejected');
 assert.match(rejected.reason!,/not one of the declared outcomes/);assert.match(rejected.reason!,/not a pack member/);assert.match(rejected.reason!,/cites "some blog", which is not a pack member/);
 const rejectedRecord=engine.readPrediction(store,rejected.predictionId!)!;
 assert.equal(rejectedRecord.status,'available');if(rejectedRecord.status==='available')assert.equal(rejectedRecord.prediction.status,'rejected','the rejection is recorded, not dropped');

 // 4. Recommend sees only the committed prediction and the same pack; a source added meanwhile is not visible.
 let late='';
 const good=mock({
  predict:prompt=>({outcome:'yes',argument:`The decision is already scheduled for December [${ids(prompt)[1]}], after a review was announced [${ids(prompt)[0]}].`,citations:ids(prompt)}),
  critic:{objections:[{kind:'other',text:'State that the date may move.'}]},
  revise:prompt=>({outcome:'yes',argument:`The decision is scheduled for December [${ids(prompt)[1]}]; the date may still move.`,citations:ids(prompt),response:'Added the caveat.'}),
  recommend:prompt=>{late=publish('President Trump says the port decision may slip').sourceId;assert.ok(!prompt.includes(late));
   return {recommendations:[{action:'verify_claim',targetId:person,rationale:'Confirm the December date from an official schedule.',citations:[ids(prompt)[1]],expectedEffect:'A confirmed date.',risk:'Low.',reversibility:'reversible',tripwires:['Date changes']},
    {action:'review_source',targetId:person,rationale:'Read the late report.',citations:[late],expectedEffect:'A second view.',risk:'Low.',reversibility:'reversible',tripwires:[]}]};},
 });
 const committed=await engine.runPrediction(store,good.model,question);
 assert.equal(committed.status,'committed');assert.equal(committed.modelCalls,4);
 assert.deepEqual(good.calls.map(call=>call.step),['predict','critic','revise','recommend'],'one revision, no loop');
 assert.equal(committed.recommendationIds!.length,1,'the proposal citing a source outside the pack is refused');
 assert.match(committed.reason!,/outside the prediction and pack/);
 const prediction=engine.readPrediction(store,committed.predictionId!)!;
 assert.equal(prediction.status,'available');
 if(prediction.status==='available'){assert.equal(prediction.prediction.outcome,'yes');assert.ok(['low','medium','high'].includes(prediction.prediction.band));assert.match(prediction.prediction.bandRule,/not a probability/);assert.equal(prediction.prediction.assertionStatus,'unreviewed_model_claim');}

 // 5. The zero-recommendation path commits an explanation and no proposals.
 const zero=mock({predict:prompt=>({outcome:'no',argument:`Nothing confirms an announcement yet [${ids(prompt)[0]}].`,citations:[ids(prompt)[0]]}),critic:{objections:[]},recommend:()=>({recommendations:[],explanation:'Evidence is thin; no action applies.'})});
 const none=await engine.runPrediction(store,zero.model,question);
 assert.equal(none.status,'committed');assert.deepEqual(none.recommendationIds,[]);
 const explanation=store.listWorldMemoryObjects({provenance:{apps:['predictions']},query:'No recommendation',limit:10,includeTotal:false,policyProfile:'operator-catalog'} as any).objects;
 assert.ok(explanation.length>=1,'the explanation is a record');

 // 6. Accept writes a decision that survives restart and causes no side effect.
 const recommendationId=committed.recommendationIds![0];
 const before=(store as any).db.prepare('SELECT count(*) n FROM intel_world_memory_objects').get().n;
 const accepted=engine.decideRecommendation(store,recommendationId,{decision:'accept',reason:'Worth checking.'});
 assert.equal(accepted!.status,'accepted');
 assert.equal((store as any).db.prepare('SELECT count(*) n FROM intel_world_memory_objects').get().n,before+1,'only the decision record is created');
 store.close();store=new IntelRuntimeStore(dbPath);
 assert.equal(engine.readRecommendation(store,recommendationId)!.status,'accepted','the decision survives restart');
 assert.throws(()=>engine.decideRecommendation(store,recommendationId,{decision:'reject'}),/already accepted/);

 // 7. Resolution expires open recommendations; the outcome links its resolving source.
 const second=await engine.runPrediction(store,mock({...good,recommend:prompt=>({recommendations:[{action:'watch_subject',targetId:person,rationale:'Watch for the announcement.',citations:[ids(prompt)[0]],expectedEffect:'Early notice.',risk:'None.',reversibility:'reversible',tripwires:[]}]}),predict:good.model ? (prompt:string)=>({outcome:'yes',argument:`The announcement is scheduled [${ids(prompt)[0]}].`,citations:[ids(prompt)[0]]}) : undefined,critic:{objections:[]}}).model,question);
 const open=second.recommendationIds![0];assert.equal(engine.readRecommendation(store,open)!.status,'open');
 const resolved=engine.resolvePrediction(store,second.predictionId!,{outcome:'yes',resolvingSourceId:b.sourceId,resolver:'operator'})!;
 assert.equal(resolved.status,'available');if(resolved.status==='available')assert.equal(resolved.resolved!.sourceId,b.sourceId);
 assert.equal(engine.readRecommendation(store,open)!.status,'expired');
 assert.throws(()=>engine.resolvePrediction(store,second.predictionId!,{outcome:'no',resolvingSourceId:b.sourceId,resolver:'operator'}),/already resolved/);

 // 9. A prior prediction is never a pack member; a resolved one appears only as a labelled comparable.
 await tick();
 const later=await engine.runPrediction(store,mock({}).model,question,{dryRun:true});
 const laterPack=store.readEvidencePack(later.packId)!;
 assert.equal(laterPack.status,'available');
 if(laterPack.status==='available')assert.ok(laterPack.pack.members.every(member=>member.sourceApp!=='predictions'),'no prediction record is evidence');
 assert.ok(later.comparables.some(item=>item.predictionId===second.predictionId&&item.resolvedOutcome==='yes'),'resolved comparable is listed separately');

 // 8. Withdrawing a pack member makes the prediction unavailable; restoring brings it back.
 store.deleteWorldMemorySource(a.sourceId,{reason:'client_source_removed'});
 assert.equal(engine.readPrediction(store,committed.predictionId!)!.status,'unavailable');
 store.restoreWorldMemorySource(a.sourceId);
 assert.equal(engine.readPrediction(store,committed.predictionId!)!.status,'available');

 // 11. All four record types are canonical records, found in the catalog by exact source ID.
 for(const [id,subtype] of [[committed.predictionId!,'prediction'],[recommendationId,'recommendation'],[`decision-${recommendationId}`,'decision'],[`outcome-${second.predictionId}`,'outcome']] as const){
  const found=store.listWorldMemoryObjects({provenance:{sourceId:engine.predictionRecordId(id)},limit:1,includeTotal:false,policyProfile:'operator-catalog'} as any).objects[0];
  assert.equal(found?.subtype,subtype,`${subtype} is a canonical ${subtype} record`);
 }
 // The default transport refuses: no model call is authorised.
 const {UNAUTHORISED_PREDICTION_MODEL}=await import('../src/features/predictions/contracts/prediction');
 await assert.rejects(engine.runPrediction(store,UNAUTHORISED_PREDICTION_MODEL,question),/not authorised/);
 // A malformed Recommend answer after commit is recorded as no recommendation, with its reason.
 const malformed=await engine.runPrediction(store,mock({predict:prompt=>({outcome:'yes',argument:`The announcement is scheduled [${ids(prompt)[0]}].`,citations:[ids(prompt)[0]]}),critic:{objections:[]},recommend:()=>({recommendations:[{action:'launch_rocket'}]})}).model,question);
 assert.equal(malformed.status,'committed');assert.deepEqual(malformed.recommendationIds,[]);assert.match(malformed.reason!,/did not match its contract/);
 console.log('Predictions: bind, pack, validate, one revision, recommend on the same pack, zero-recommendation, decisions, resolution, withdrawal, comparables, dry run and canonical records pass');
}finally{store.close();fs.rmSync(root,{recursive:true,force:true});}
