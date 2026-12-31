import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import type {PredictionModel} from '../src/features/predictions/contracts/prediction';

// What a prediction reads, and several of them side by side (owner, 23 Dec 2026: "allow more than 7 reports", "read all of
// unified memory about Tesla", "I can make another prediction"). SYNTHETIC records on the real store; a mocked model.
const root=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-prediction-reading-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const {runPrediction,FULL_TEXT_MEMBERS,BRIEF_TEXT_CHARS}=await import('../src/features/predictions/server/predictionEngine');
const {memoryAbout,predictionDetail,reportRecords,searchEvidence}=await import('../src/features/predictions/server/predictionReads');
const {registerPredictionRoutes}=await import('../src/features/predictions/server/predictionRoutes');
const store=new IntelRuntimeStore(path.join(root,'workspace.sqlite'));
let counter=0;
const publish=(title:string,summary=title)=>{const url=`https://example.com/reading/${++counter}`;
 const observed=store.ingestCanonicalNewsObservation({provider:'rss',producerId:'synthetic-reading',url,title,summary,content:summary,publisher:'Synthetic Wire',topic:'WORLD'});
 store.reviewCanonicalNewsProjection(observed.projection.id,{decision:'approve',reason:'Synthetic.'});
 const promoted=store.promoteCanonicalNewsProjection(observed.projection.id,{reason:'Synthetic.'}),actor=store.projectCanonicalNewsActors(observed.projection.id);
 return {url,sourceId:promoted.item.projection.worldMemorySourceId as string,personId:actor.links?.[0]?.objectId as string};};
const server=express().use(express.json());
let listening:import('node:http').Server|undefined;
try{
 const long='A sentence about the harbour that is repeated to make the report long. '.repeat(40);
 const reports=Array.from({length:90},(_,index)=>publish(index<4?`President Donald J. Trump sets the port policy decision, note ${index}`:`President Donald J. Trump visits town number ${index}`,long));
 const person=reports[0].personId;assert.ok(person&&reports.every(item=>item.personId===person),'one person');
 await new Promise(resolve=>setTimeout(resolve,20));
 const horizon=new Date(Date.now()+30*86400000).toISOString();
 const question={subjectId:person,text:'Will the port policy decision be announced by the horizon?',horizon,outcomes:[{id:'yes',label:'Announced',criterion:'An official statement announces the decision before the horizon.',resolvingSourceKind:'official statement'},{id:'no',label:'Not announced',criterion:'No official announcement is made before the horizon.',resolvingSourceKind:'later report'}]};

 // What fits: the four that speak of it and enough others. Everything: all ninety, and the plan says how they are read.
 const none:PredictionModel={id:'none',locality:'local',call:async()=>{throw Error('a dry run calls no model');}};
 const fits=(await runPrediction(store,none,question,{dryRun:true})).plan!.join('\n'),all=(await runPrediction(store,none,{...question,memoryReach:'all'},{dryRun:true})).plan!.join('\n');
 assert.match(fits,/12 members known now, chosen by the question from 90/);
 assert.match(all,/90 members known now/);assert.doesNotMatch(all,/chosen by the question/);
 assert.match(all,new RegExp(`the ${FULL_TEXT_MEMBERS} that fit the question best up to \\d+ characters each, the others up to ${BRIEF_TEXT_CHARS}`));

 // The ones that fit the question are read in full; the others briefly, and each says that it is an excerpt.
 let prompt='';const reads:PredictionModel={id:'mock',locality:'local',call:async(step,text)=>{if(step==='predict')prompt=text;const cite=/\[(P\d+)\]/.exec(prompt)![1];
  return JSON.stringify(step==='critic'?{objections:[]}:step==='recommend'?{recommendations:[]}:{outcome:'no',argument:`Nothing has been announced so far [${cite}].`,citations:[cite],probabilities:{yes:.2,no:.8},
   startingRate:{probability:.9,why:'A decision like this one is seldom announced within a month.'},wouldChange:'A date for the announcement in an official statement.',
   points:[{toward:'no',text:`The report repeats itself about the harbour and gives no date [${cite}].`},{toward:'yes',text:`The office named 34 ports for the decision [${cite}].`},{toward:'yes',text:'A point without a source is not a reason.'},{toward:'maybe',text:`It speaks for an answer that does not exist [${cite}].`}]});}};
 const made=await runPrediction(store,reads,{...question,memoryReach:'all'},{});assert.equal(made.status,'committed',made.reason);
 const parts=prompt.split(/\n\n(?=\[P\d+\])/),port=parts.filter(part=>/port policy decision, note/.test(part)),brief=parts.filter(part=>new RegExp(`excerpt: first ${BRIEF_TEXT_CHARS} of`).test(part));
 assert.equal(port.length,4);assert.ok(port.every(part=>/excerpt: first 2000 of/.test(part)),'a report that fits the question is read in full');
 assert.equal(brief.length,90-FULL_TEXT_MEMBERS);

 // The reasons in parts: the starting chance is the model's own, a point without a source is left out, and a figure that the
 // named source does not hold is named.
 const kept=predictionDetail(store,made.predictionId!) as any,{reasons}=kept.prediction;
 assert.deepEqual(reasons.startingRate,{probability:.9,why:'A decision like this one is seldom announced within a month.'});
 assert.deepEqual(reasons.points.map((point:any)=>point.toward),['no','yes']);assert.equal(reasons.leftOut,2);
 assert.ok(reasons.points.every((point:any)=>!/\[P\d+\]/.test(point.text)&&/\[[^\]]+\]/.test(point.text)),'citations name the source, not its place in the prompt');
 assert.equal(reasons.figures.checked,1);assert.deepEqual(reasons.figures.missing.map((item:any)=>item.figure),['34']);

 // How much Memory holds about it, and what can be added by hand: reports and notes, never what a model wrote.
 assert.deepEqual(memoryAbout(store,[person]),[{id:person,count:90,more:false}]);
 store.upsertWorldMemoryObject({canonicalKey:'fx:analysis',kind:'evidence',subtype:'research_analysis',displayLabel:'Port policy decision, an analysis by a model'} as any);
 const found=await searchEvidence(store,'port policy decision');
 assert.equal(found.length,4);assert.ok(found.every(item=>item.type==='Report'&&/^synthetic.wire$/i.test(String(item.publisher))&&/^https:\/\/example\.com/.test(String(item.link))),JSON.stringify(found[0]));
 const saved=reportRecords(store,[reports[5].url,'https://example.com/not-saved',reports[6].url]);
 assert.deepEqual(saved.map(item=>item.link),[reports[5].url,reports[6].url]);assert.ok(saved.every(item=>item.objectId&&item.articleId&&item.revisionId));
 // Thirty reports chosen by hand are all read, whatever the question's words say.
 const chosen=reportRecords(store,reports.slice(40,70).map(item=>item.url)).map(item=>item.objectId);
 const byHand=store.readEvidencePack(String((await runPrediction(store,none,{...question,evidenceRecordIds:chosen},{dryRun:true})).packId))!,read=new Set(byHand.members.map(member=>member.sourceId));
 assert.equal(chosen.length,30);assert.ok(reports.slice(40,70).every(item=>read.has(item.sourceId)),`${read.size} members`);assert.ok(read.size<=80);

 // Three runs side by side; the fourth waits; every run of the visit is listed with what it asks.
 const waiting:Array<()=>void>=[];
 const held:PredictionModel={id:'held',locality:'local',call:async(_step,_text,signal)=>new Promise((_resolve,reject)=>{waiting.push(()=>reject(Error('stopped')));signal.addEventListener('abort',()=>reject(Error('stopped')),{once:true});})};
 const pass:express.RequestHandler=(_req,_res,next)=>next();
 registerPredictionRoutes(server,{store,read:pass,mutate:pass,model:held});
 listening=await new Promise(resolve=>{const at=server.listen(0,'127.0.0.1',()=>resolve(at));});
 const base=`http://127.0.0.1:${(listening!.address() as {port:number}).port}/api/predictions`,ask=(text:string)=>fetch(`${base}/run`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({question:{...question,text},dryRun:false,model:'held'})});
 const started=await Promise.all(['first','second','third'].map(async word=>{const response=await ask(`Will the ${word} port policy decision be announced in time?`);assert.equal(response.status,200,await response.clone().text());return response.json();}));
 assert.ok(started.every(job=>job.status==='running'&&job.question.outcomes.length===2));
 const fourth=await ask('Will the fourth port policy decision be announced in time?');assert.equal(fourth.status,409);assert.match((await fourth.json()).error,/3 predictions already run/);
 const active=await (await fetch(`${base}/runs/active`)).json();assert.equal(active.jobs.length,3);assert.match(active.jobs[0].question.text,/third/);
 for(const job of started)await fetch(`${base}/runs/${job.jobId}/cancel`,{method:'POST',headers:{'content-type':'application/json'},body:'{}'});
 waiting.forEach(stop=>stop());await new Promise(resolve=>setTimeout(resolve,60));
 assert.deepEqual((await (await fetch(`${base}/runs/active`)).json()).jobs.map((job:any)=>job.status),['cancelled','cancelled','cancelled']);
 console.log('prediction reading: ok');
}finally{listening?.close();store.close();fs.rmSync(root,{recursive:true,force:true});}
