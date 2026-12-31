import {appDataSourceId} from '../src/platform/memory/adapter/appDataAdapter';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {PredictionModel} from '../src/features/predictions/contracts/prediction';

// Forecasting refinements (9 November): stated probabilities validated and recorded before
// resolution; Brier scoring against a uniform baseline; updates as linked versions that
// expire the earlier version's open suggestions; resolution scores every version; new
// evidence since a prediction; track record with an insufficient-sample rule; source search.
const root=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-forecasting-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const engine=await import('../src/features/predictions/server/predictionEngine');
// A first page with no successor is insufficient evidence that the forecast is still open.
const paged={
 listWorldMemoryObjects:({offset}:{offset:number})=>({hasMore:offset===0,objects:offset===500?[{metadata:{originSourceId:'next'}}]:[]}),
 getWorldMemorySourceById:(id:string)=>({id,contentHash:'fixture'}),
 readStructuredMemoryPayload:()=>({content:{data:{kind:'prediction',status:'committed',previousPredictionId:'initial',runId:'successor'}}}),
};
assert.equal(engine.laterVersionOf(paged as any,'initial'),'successor');
assert.throws(()=>engine.laterVersionOf({...paged,listWorldMemoryObjects:()=>({objects:[],hasMore:true})} as any,'initial'),/too large/);
const reads=await import('../src/features/predictions/server/predictionReads');
const store=new IntelRuntimeStore(path.join(root,'workspace.sqlite'));
let counter=0;
const publish=(title:string)=>{
 const observed=store.ingestCanonicalNewsObservation({provider:'rss',producerId:'synthetic-forecasting',url:`https://example.com/forecast/${++counter}`,title,summary:title,content:title,publisher:'Synthetic Wire',topic:'WORLD'});
 store.reviewCanonicalNewsProjection(observed.projection.id,{decision:'approve',reason:'Synthetic.'});
 const promoted=store.promoteCanonicalNewsProjection(observed.projection.id,{reason:'Synthetic.'});
 const actor=store.projectCanonicalNewsActors(observed.projection.id);
 return {sourceId:promoted.item.projection.worldMemorySourceId as string,personId:actor.links?.[0]?.objectId as string};
};
const tick=(ms=15)=>new Promise(resolve=>setTimeout(resolve,ms));
const ids=(prompt:string)=>[...new Set([...prompt.matchAll(/^\[(P\d+)\]/gm)].map(match=>match[1]))];
const model=(probabilities:Record<string,number>|undefined,outcome='yes'):PredictionModel=>({id:'mock',locality:'local',call:async(step,prompt)=>{
 const evidence=ids(prompt),subject=prompt.match(/^Subject ID: (\S+)/m)?.[1];
 if(step==='predict')return JSON.stringify({outcome,argument:`It is scheduled [${evidence[0]}].`,citations:[evidence[0]],...(probabilities?{probabilities}:{})});
 if(step==='critic')return JSON.stringify({objections:[]});
 return JSON.stringify({recommendations:[{action:'watch_subject',targetId:subject,rationale:'Watch for the announcement.',citations:[evidence[0]],expectedEffect:'Early notice.',risk:'None.',reversibility:'reversible',tripwires:[]}]});
}});
try{
 const a=publish('President Donald J. Trump announces a port policy review');
 const person=a.personId;assert.ok(person);
 const question={subjectId:person,text:'Will the port policy decision be announced by the horizon?',horizon:new Date(Date.now()+30*86400000).toISOString(),
  outcomes:[{id:'yes',label:'Announced',criterion:'An official statement announces the decision before the horizon.',resolvingSourceKind:'official statement'},
   {id:'no',label:'Not announced',criterion:'No official announcement is made before the horizon.',resolvingSourceKind:'later report'}]};
 await tick();

 // 1. Probabilities: validated, normalised and recorded with the protocol; inconsistent ones reject the run.
 assert.deepEqual(engine.probabilityProblems({yes:0.4,no:0.6},['yes','no'],'yes').problems,['The chosen outcome must be the most probable one.']);
 assert.match(engine.probabilityProblems({yes:0.9},['yes','no'],'yes').problems.join(' '),/one value for each declared outcome/);
 assert.match(engine.probabilityProblems({yes:0.9,no:0.3},['yes','no'],'yes').problems.join(' '),/add up to 1/);
 assert.equal(engine.brierScore({yes:0.7,no:0.3},'yes'),0.18);assert.equal(engine.brierScore({yes:0.7,no:0.3},'no'),0.98);
 const bad=await engine.runPrediction(store,model({yes:0.3,no:0.7}),question);
 assert.equal(bad.status,'rejected');assert.match(bad.reason!,/most probable/);
 const first=await engine.runPrediction(store,model({yes:0.7,no:0.3}),question);
 assert.equal(first.status,'committed',first.reason);
 const firstData=(engine.readPrediction(store,first.predictionId!) as any).prediction;
 assert.deepEqual(firstData.probabilities,{yes:0.7,no:0.3});assert.equal(firstData.forecastProtocol,'shadow-probability-v1');
 const recommendationOfFirst=first.recommendationIds![0];
 assert.equal(engine.readRecommendation(store,recommendationOfFirst)!.status,'open');

 // 2. New evidence since the prediction is counted; nothing is frozen to count it.
 await tick();
 const packsBefore=(store as any).db.prepare("SELECT count(*) n FROM intel_world_memory_sources WHERE id LIKE 'wm_app_data_evidence-packs_%'").get().n;
 const b=publish('President Trump schedules the port policy decision for December');assert.equal(b.personId,person);
 await tick();
 const since=store.evidenceLearnedSince(person,firstData.cutoff,5);
 assert.equal(since.count,1);assert.equal(since.items[0].sourceId,b.sourceId);
 assert.equal((store as any).db.prepare("SELECT count(*) n FROM intel_world_memory_sources WHERE id LIKE 'wm_app_data_evidence-packs_%'").get().n,packsBefore,'counting new evidence writes no pack');
 assert.equal(reads.listPredictions(store).find(item=>item.predictionId===first.predictionId)!.newEvidence,1);

 // 3. An update is a new, linked version; the earlier version's open suggestion expires.
 await assert.rejects(engine.runPrediction(store,model({yes:0.8,no:0.2}),question,{previousPredictionId:'not-a-prediction'}),/same subject/);
 for(const changed of [
  {...question,text:'Will a different event happen before the deadline?'},
  {...question,horizon:new Date(Date.parse(question.horizon)+86400000).toISOString()},
  {...question,outcomes:question.outcomes.map((item,index)=>index?item:{...item,criterion:'A different criterion for the same outcome.'})}
 ])await assert.rejects(engine.runPrediction(store,model({yes:0.8,no:0.2}),changed,{previousPredictionId:first.predictionId}),/same question/);
 const second=await engine.runPrediction(store,model({yes:0.85,no:0.15}),question,{previousPredictionId:first.predictionId});
 assert.equal(second.status,'committed');
 assert.equal(engine.laterVersionOf(store,first.predictionId!),second.predictionId);
 await assert.rejects(engine.runPrediction(store,model({yes:0.8,no:0.2}),question,{previousPredictionId:first.predictionId}),/latest open/);
 assert.throws(()=>engine.resolvePrediction(store,first.predictionId!,{outcome:'yes',resolvingSourceId:b.sourceId,resolver:'operator'}),/latest version/);
 assert.equal(engine.readRecommendation(store,recommendationOfFirst)!.status,'expired','a superseded version\'s open suggestion expires');
 const secondDetail=reads.predictionDetail(store,second.predictionId!) as any;
 assert.deepEqual(secondDetail.history.map((item:any)=>item.predictionId),[second.predictionId,first.predictionId]);
 assert.equal(store.getWorldMemoryObject(secondDetail.recordId)?.metadata?.originSourceId,appDataSourceId('predictions',second.predictionId!),'the detail names the prediction\'s own record');
 assert.equal((reads.predictionDetail(store,first.predictionId!) as any).supersededBy,second.predictionId);
 assert.equal(reads.listPredictions(store).find(item=>item.predictionId===first.predictionId)!.supersededBy,second.predictionId);
 // Deleting the latest version takes the earlier ones along: they are one prediction on the page.
 assert.equal(secondDetail.recordIds.length,2);assert.equal(secondDetail.recordIds[0],secondDetail.recordId);
 assert.deepEqual(reads.listPredictions(store).find(item=>item.predictionId===second.predictionId)!.recordIds,secondDetail.recordIds);
 assert.deepEqual((reads.predictionDetail(store,first.predictionId!) as any).recordIds,[secondDetail.recordIds[1]]);

 // 4. Resolving the latest version scores every version of the forecast.
 engine.resolvePrediction(store,second.predictionId!,{outcome:'yes',resolvingSourceId:b.sourceId,resolver:'operator'});
 assert.equal((engine.readPrediction(store,second.predictionId!) as any).resolved.brier,0.045);
 assert.equal((engine.readPrediction(store,first.predictionId!) as any).resolved.brier,0.18,'the earlier version is scored too');

 // 5. Track record: counts, Brier against the uniform baseline, and the insufficient-sample label.
 const record=reads.trackRecord(store);
 assert.equal(record.resolved,2);assert.equal(record.correct,2);assert.equal(record.brier.n,2);
 assert.equal(record.brier.mean,0.112);assert.equal(record.brier.baseline,0.5);
 assert.equal(record.sufficient,false);assert.equal(record.minimumSample,30);
 assert.equal(record.calibration.find(bin=>bin.range==='80–90%')!.n,1);
 assert.equal(record.calibration.find(bin=>bin.range==='80–90%')!.stated,0.85,'a band says the probability its forecasts stated');
 assert.equal(record.calibration.find(bin=>bin.range==='70–80%')!.stated,0.7);assert.equal(record.calibration.find(bin=>bin.range==='50–60%')!.stated,null);

 // 6. Any live Memory source can settle a question; sources are found by title.
 const found=reads.searchSources(store,'schedules the port policy');
 assert.ok(found.some(item=>item.sourceId===b.sourceId),JSON.stringify(found));
 console.log('Forecasting: stated probabilities, Brier scoring, linked updates with expiry, version scoring, new evidence since, track record, source search');
}finally{store.close();fs.rmSync(root,{recursive:true,force:true});}
