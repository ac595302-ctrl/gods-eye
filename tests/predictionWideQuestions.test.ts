import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {PredictionModel} from '../src/features/predictions/contracts/prediction';

// Predictions, 9 November (second batch): combined forecasts (several samples averaged), questions about
// several subjects, numeric and date ranges as declared outcomes, base rates as labelled
// context, and the zero-model attention check (due, new evidence, possible tripwires).
const root=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-wide-questions-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const engine=await import('../src/features/predictions/server/predictionEngine');
const reads=await import('../src/features/predictions/server/predictionReads');
const forms=await import('../src/features/predictions/ui/questionForms');
const {PredictionSettingsStore}=await import('../src/features/predictions/server/predictionSettings');
const predictionReport=await import('../src/features/predictions/ui/predictionReport');
const reportContext=await import('../src/features/report-studio/runtime/reportContext');
const store=new IntelRuntimeStore(path.join(root,'workspace.sqlite'));
let counter=0;
const publish=(title:string)=>{
 const observed=store.ingestCanonicalNewsObservation({provider:'rss',producerId:'synthetic-wide',url:`https://example.com/wide/${++counter}`,title,summary:title,content:title,publisher:'Synthetic Wire',topic:'WORLD'});
 store.reviewCanonicalNewsProjection(observed.projection.id,{decision:'approve',reason:'Synthetic.'});
 const promoted=store.promoteCanonicalNewsProjection(observed.projection.id,{reason:'Synthetic.'});
 const actor=store.projectCanonicalNewsActors(observed.projection.id);
 return {sourceId:promoted.item.projection.worldMemorySourceId as string,people:(actor.links||[]).map((link:any)=>link.objectId as string)};
};
const tick=(ms=15)=>new Promise(resolve=>setTimeout(resolve,ms));
const ids=(prompt:string)=>[...new Set([...prompt.matchAll(/^\[(P\d+)\]/gm)].map(match=>match[1]))];
/** A scripted model: each Predict call takes the next answer; Critic objects once; Revise and Recommend are fixed. */
function scripted(predicts:Array<string|{outcome:string;probabilities:Record<string,number>}>,revise?:{outcome:string;probabilities?:Record<string,number>},tripwires:string[]=[]){
 const prompts:string[]=[];let index=0;
 const model:PredictionModel={id:'mock',locality:'local',call:async(step,prompt)=>{
  prompts.push(`${step}\n${prompt}`);
  const evidence=ids(prompt),subject=prompt.match(/^Subject ID: (\S+)/m)?.[1];
  const argument=`It is scheduled [${evidence[0]}].`;
  if(step==='predict'){const next=predicts[index++];return typeof next==='string'?next:JSON.stringify({...next,argument,citations:[evidence[0]]});}
  if(step==='control')return JSON.stringify({probabilities:{yes:0.3,no:0.7}});
  if(step==='critic')return JSON.stringify({objections:revise?[{kind:'other',text:'Say the date can move.'}]:[]});
  if(step==='revise')return JSON.stringify({outcome:revise!.outcome,argument,citations:[evidence[0]],...(revise!.probabilities?{probabilities:revise!.probabilities}:{}),response:'Noted.'});
  return JSON.stringify({recommendations:[{action:'watch_subject',targetId:subject,rationale:'Watch for the decision.',citations:[evidence[0]],expectedEffect:'Early notice.',risk:'None.',reversibility:'reversible',tripwires}]});
 }};
 return {model,prompts};
}
try{
 // Records are offered by their names: a word of a name starts with the typed words; a description is not a name.
 const listed=[['Вести FM','Russian Federation'],['Federal Reserve',''],['CBN Rio de Janeiro',''],['Банк России',''],['البنك المركزي القاهرة',''],['日本銀行','']]
  .map(([displayLabel,description])=>({id:displayLabel,displayLabel,description,aliases:[],identifiers:{},kind:'entity',quarantineStatus:'clear'}));
 const offered=async(query:string)=>(await reads.searchSubjects({predictionAudienceAllows:()=>true,listWorldMemoryObjects:()=>({objects:listed})} as any,query)).map(item=>item.label);
 assert.deepEqual(await offered('Fed'),['Federal Reserve']);assert.deepEqual(await offered('росс'),['Банк России']);assert.deepEqual(await offered('оссии'),[]);
 assert.deepEqual(await offered('قاهرة'),['البنك المركزي القاهرة']);assert.deepEqual(await offered('銀行'),['日本銀行']);
 // A company's legal form and its punctuation do not matter, and its own record comes first.
 const companies=['Netflix Animation','NETFLIX INC'].map((displayLabel,index)=>({id:`c${index}`,displayLabel,kind:'entity',subtype:'organization',quarantineStatus:'clear'})),asked:string[]=[];
 const found=(await reads.searchSubjects({predictionAudienceAllows:()=>true,listWorldMemoryObjects:(input:any)=>{asked.push(input.query);return {objects:companies};}} as any,'Netflix, Inc.')).map(item=>item.label);
 assert.deepEqual(asked,['Netflix']);assert.deepEqual(found,['NETFLIX INC','Netflix Animation']);
 // A range of dates that never comes reads as a sentence, with the person's own words or without them.
 assert.equal(forms.dateRangeOutcomes([],'2027-03-31','','x').outcomes.at(-1)!.criterion,'It has not happened by the end of Mar 31, 2027 (UTC).');
 assert.equal(forms.dateRangeOutcomes([],'2027-03-31','The vote takes place','x').outcomes.at(-1)!.criterion,'“The vote takes place” has not happened by the end of Mar 31, 2027 (UTC).');

 // 1. Range questions become declared, gap-free outcomes (pure builders).
 const numeric=forms.numericRangeOutcomes([200,100,300],'USD','The closing price','exchange close');
 assert.deepEqual(numeric.outcomes.map(item=>item.label),['Below 100 USD','100 to under 200 USD','200 to under 300 USD','300 USD or more']);
 assert.equal(numeric.outcomes[1].criterion,'The closing price is at least 100 USD and below 200 USD.');
 assert.match(forms.numericRangeOutcomes([1,2,3,4,5,6,7,8],'','','x').problem!,/At most 7/);
 assert.match(forms.numericRangeOutcomes([],'','','x').problem!,/at least one/);
 const dated=forms.dateRangeOutcomes(['2027-02-01','2027-01-01'],'2027-03-01','The vote takes place','official record');
 assert.deepEqual(dated.outcomes.map(item=>item.id),['period_1','period_2','period_3','not_by_settle_date']);
 assert.deepEqual(dated.outcomes.map(item=>item.label),['Before Jan 1, 2027','Jan 1, 2027 to before Feb 1, 2027','Feb 1, 2027 to Mar 1, 2027','Not by Mar 1, 2027']);
 assert.deepEqual(forms.dateRangeOutcomes([],'2027-03-01','It','x').outcomes.map(item=>item.label),['By Mar 1, 2027','Not by Mar 1, 2027'],'with no divider the first range includes the settle date');
 assert.match(forms.dateRangeOutcomes(['2027-04-01'],'2027-03-01','It','x').problem!,/before the settle date/);
 assert.deepEqual(engine.meanProbabilities([{yes:0.6,no:0.4},{yes:0.8,no:0.2}],['yes','no']),{yes:0.7,no:0.3});

 const a=publish('President Donald J. Trump announces a port policy review');
 const person=a.people[0];assert.ok(person);
 const question={subjectId:person,text:'Will the port policy decision be announced by the horizon?',horizon:new Date(Date.now()+30*86400000).toISOString(),
  outcomes:[{id:'yes',label:'Announced',criterion:'An official statement announces the decision before the horizon.',resolvingSourceKind:'official statement'},
   {id:'no',label:'Not announced',criterion:'No official announcement is made before the horizon.',resolvingSourceKind:'later report'}]};
 await tick();

 // 2. Combined forecast: three samples, an invalid one left out and counted, probabilities averaged.
 const ensemble=scripted([{outcome:'yes',probabilities:{yes:0.6,no:0.4}},{outcome:'yes',probabilities:{yes:0.8,no:0.2}},'not json'],{outcome:'yes',probabilities:{yes:0.9,no:0.1}});
 const plan=await engine.runPrediction(store,ensemble.model,question,{dryRun:true,samples:3});
 assert.ok(plan.plan!.some(line=>/3 separate forecasts with different briefs \(outside view, evidence view, red team; 3 Predict calls\) and one control/.test(line)),'the plan states the extra calls');
 const combined=await engine.runPrediction(store,ensemble.model,question,{samples:3});
 assert.equal(combined.status,'committed',combined.reason);assert.equal(combined.modelCalls,7,'3 Predict, a control, Critic, Revise, Recommend');
 assert.equal(ensemble.prompts.filter(item=>item.startsWith('predict')).length,3);
 assert.match(ensemble.prompts[0],/forecaster 1 of 3[\s\S]*Outside view/);
 assert.match(ensemble.prompts[1],/forecaster 2 of 3[\s\S]*Evidence view/);
 assert.match(ensemble.prompts[2],/forecaster 3 of 3[\s\S]*Red team/);
 // Each brief keeps the same evidence and rules: the shared context is identical across the three calls.
 const shared=(prompt:string)=>prompt.slice(0,prompt.indexOf('You are forecaster'));
 assert.equal(shared(ensemble.prompts[0]),shared(ensemble.prompts[2]));
 const combinedData=(engine.readPrediction(store,combined.predictionId!) as any).prediction;
 assert.equal(combinedData.ensemble.method,'mean-of-framed-samples-v2');assert.deepEqual(combinedData.ensemble.samples.map((item:any)=>item.frame),['outside_view','inside_view']);assert.equal(combinedData.ensemble.used,2);assert.equal(combinedData.ensemble.excluded,1);assert.deepEqual(combinedData.ensemble.aggregate,{yes:0.7,no:0.3});
 assert.deepEqual(combinedData.probabilities,{yes:0.85,no:0.15},'the revised lead (0.9) averaged with the other valid sample (0.8)');
 // The control sees the question and no evidence, is kept beside the forecast and never changes it; every second forecast reads the outcomes the other way round.
 assert.deepEqual(combinedData.control.probabilities,{yes:0.3,no:0.7});
 const control=ensemble.prompts.find(item=>item.startsWith('control'))!;
 assert.ok(!/^\[P\d+\]/m.test(control)&&/No evidence is given/.test(control));
 const order=(prompt:string)=>[...prompt.matchAll(/^- (yes|no): /gm)].map(match=>match[1]).join();
 assert.deepEqual(ensemble.prompts.slice(0,3).map(order),['yes,no','no,yes','yes,no']);
 // Disagreement: the samples favour No, the revision says Yes; nothing contradictory is committed.
 const split=scripted([{outcome:'no',probabilities:{yes:0.1,no:0.9}},{outcome:'no',probabilities:{yes:0.2,no:0.8}},{outcome:'yes',probabilities:{yes:0.6,no:0.4}}],{outcome:'yes',probabilities:{yes:0.6,no:0.4}});
 const rejected=await engine.runPrediction(store,split.model,question,{samples:3});
 assert.equal(rejected.status,'rejected');assert.match(rejected.reason!,/disagree too much/);
 await assert.rejects(engine.runPrediction(store,scripted(['x','y','z']).model,question,{samples:3}),/None of the 3 forecasts was valid/);
 // One sample is still the default and unchanged.
 const single=scripted([{outcome:'yes',probabilities:{yes:0.7,no:0.3}}]);
 const one=await engine.runPrediction(store,single.model,question);
 assert.equal(one.modelCalls,3);assert.equal((engine.readPrediction(store,one.predictionId!) as any).prediction.ensemble,undefined);

 // 3. Several subjects: each binds exactly; the pack covers both; a shared source is one item.
 const b=publish('California Governor Gavin Newsom and President Donald J. Trump discuss port tariffs');
 const other=b.people.find(id=>id!==person);assert.ok(other,`a second person is linked: ${JSON.stringify(b.people)}`);
 const c=publish('California Governor Gavin Newsom opens a port terminal in San Francisco');
 await tick();
 const both={...question,relatedSubjectIds:[other!],text:'Will both leaders announce a port agreement by the horizon?'};
 assert.throws(()=>engine.bindPrediction(store,{...question,relatedSubjectIds:[person]}),/only once/);
 assert.throws(()=>engine.bindPrediction(store,{...question,relatedSubjectIds:['wm_obj_missing']}),/live canonical record/);
 const pair=scripted([{outcome:'yes',probabilities:{yes:0.55,no:0.45}}]);
 const joint=await engine.runPrediction(store,pair.model,both);
 assert.equal(joint.status,'committed',joint.reason);
 const jointDetail=reads.predictionDetail(store,joint.predictionId!) as any;
 assert.deepEqual(jointDetail.prediction.relatedSubjectIds,[other]);
 assert.match(jointDetail.prediction.subjectLabel,/ · /);
 const memberIds=jointDetail.pack.members.map((item:any)=>item.sourceId);
 assert.equal(new Set(memberIds).size,memberIds.length,'a source bound to both subjects is listed once');
 for(const id of [a.sourceId,b.sourceId,c.sourceId])assert.ok(memberIds.includes(id),`pack includes ${id}`);
 assert.match(pair.prompts[0],/^Also about: .+ \(ID /m);
 await assert.rejects(engine.runPrediction(store,pair.model,question,{previousPredictionId:joint.predictionId}),/same subjects/,'an update keeps the same subjects');

 // 4. Base rate: shown only from 5 resolved questions with the same outcomes, once per question.
 const resolvedIds:string[]=[];
 for(let index=0;index<5;index++){
  const run=await engine.runPrediction(store,scripted([{outcome:'yes',probabilities:{yes:0.7,no:0.3}}]).model,{...question,text:`Will port decision number ${index+1} be announced by the horizon?`});
  resolvedIds.push(run.predictionId!);
  engine.resolvePrediction(store,run.predictionId!,{outcome:index<4?'yes':'no',resolvingSourceId:a.sourceId,resolver:'operator'});
 }
 const rate=engine.baseRate(store,['no','yes']);
 assert.equal(rate.n,5);assert.deepEqual(rate.counts,{no:1,yes:4});
 // Model locality applies to previously resolved questions too. A grant for today's
 // pack cannot give an unrelated local-only outcome to a cloud model.
 const cloud=scripted([{outcome:'yes',probabilities:{yes:0.7,no:0.3}}]);
 const remote={...cloud.model,locality:'cloud' as const};
 const remotePlan=await engine.runPrediction(store,remote,question,{dryRun:true});
 assert.equal(remotePlan.comparables.length,0,'local-only questions must stay out of the cloud context');
 assert.equal(remotePlan.baseRate?.n,0,'local-only outcomes must stay out of the cloud reference class');
 const remoteRun=await engine.runPrediction(store,remote,question,{cloudGrant:{allowed:true,basis:'Fixture permission',grantedAt:new Date().toISOString()}});
 assert.equal(remoteRun.status,'committed');
 assert.ok(cloud.prompts.length);
 assert.doesNotMatch(cloud.prompts.join('\n'),/Will port decision number|of 5 earlier questions/);
 const getSource=store.getWorldMemorySourceById.bind(store);
 try{
  for(const floor of [{modelProcessing:'prohibited'},{allowedApplications:[]},{expiresAt:'2000-01-01T00:00:00Z'}]){
   store.getWorldMemorySourceById=(id:string)=>{
    const current=getSource(id);
    return id===a.sourceId&&current?{...current,metadata:{...current.metadata,policyEnvelope:{...(current.metadata.policyEnvelope as object),...floor}}}:current;
   };
   assert.equal(engine.baseRate(store,['yes','no']).n,0,'a blocked resolver must not contribute to a rate');
   assert.equal(engine.resolvedComparables(store,question.subjectId).length,0);
  }
 }finally{store.getWorldMemorySourceById=getSource;}
 const withRate=scripted([{outcome:'yes',probabilities:{yes:0.7,no:0.3}}]);
 const ratePlan=await engine.runPrediction(store,withRate.model,question,{dryRun:true});
 assert.ok(ratePlan.plan!.some(line=>/how 5 earlier questions/.test(line)));
 await engine.runPrediction(store,withRate.model,question);
 assert.match(withRate.prompts[0],/Base rate \(context only, never evidence; do not cite\): of 5 earlier questions in this app with these same outcomes, yes 4, no 1\./);
 assert.equal(engine.baseRate(store,['a','b','c']).n,0,'other outcome sets are a different reference class');

 // 5. Attention, with no model call: settle date passed, new evidence, a possible tripwire.
 assert.equal(reads.tripwireMatch('The port decision is delayed','Port decision delayed until spring'),true);
 assert.equal(reads.tripwireMatch('The port decision is delayed','Weather report for the coast'),false);
 assert.equal(reads.tripwireMatch('Delay','Delay announced'),false,'one meaningful word is too weak to match');
 const watched=scripted([{outcome:'yes',probabilities:{yes:0.7,no:0.3}}],undefined,['The port decision is delayed']);
 const watchedRun=await engine.runPrediction(store,watched.model,{...question,text:'Will the port decision be announced before the delay?'});
 await tick();
 publish('President Donald J. Trump: port decision delayed until spring');
 await tick();
 const calls=watched.prompts.length;
 const now=reads.predictionAttention(store);
 const item=now.items.find(entry=>entry.predictionId===watchedRun.predictionId)!;
 assert.ok(item,'the watched forecast needs attention');
 assert.deepEqual(item.reasons.map(reason=>reason.kind).sort(),['new_evidence','tripwire']);
 assert.equal(watched.prompts.length,calls,'checking attention makes no model call');
 const later=reads.predictionAttention(store,new Date(Date.now()+31*86400000));
 assert.ok(later.items.find(entry=>entry.predictionId===watchedRun.predictionId)!.reasons.some(reason=>reason.kind==='due'),'a passed settle date is due');
 assert.ok(!later.items.some(entry=>resolvedIds.includes(entry.predictionId)),'resolved forecasts are not watched');
 assert.ok(reads.listPredictions(store).find(entry=>entry.predictionId===watchedRun.predictionId)!.attention!.includes('new_evidence'));

 // 6. Settings: a file written before this change still parses; the sample count is saved.
 const file=path.join(root,'settings-old.json');
 fs.writeFileSync(file,JSON.stringify({schema:'gods-eye.prediction-settings.v1',cloud:{allowed:false,basis:'Operator.',changedAt:'2026-11-09T00:00:00.000Z'},limits:{runsPerDay:7,minimumRemainingPercent:20},usage:{day:'2026-11-09',runs:0}}));
 const settings=new PredictionSettingsStore(file);
 assert.equal(settings.read().limits.runsPerDay,7,'existing settings are kept');assert.equal(settings.read().forecast?.samples??1,1);
 assert.equal(settings.update({samples:3}).forecast!.samples,3);assert.equal(settings.read().cloud.allowed,false);
 assert.throws(()=>settings.update({samples:2}));
 // 7. To report: the prediction reaches Report Studio as a labelled model claim with its evidence list.
 const report=predictionReport.predictionReportContext(reads.predictionDetail(store,joint.predictionId!) as any);
 assert.match(report.context,/^Prediction \(model claim, not reviewed\):/);
 assert.match(report.context,/Stated probabilities: Announced 55%, Not announced 45%/);
 assert.ok(report.context.includes(`[${a.sourceId}]`),'every evidence source is listed with its ID');
 assert.ok(report.context.includes(`predictions record ${joint.predictionId}`));
 assert.equal(report.source,'Predictions');assert.ok(report.citations.length>=1);
 const prepared=reportContext.prepareReportContext(report)!;
 assert.ok(prepared.chunks.join('').includes('Prediction (model claim, not reviewed)'),'Report Studio accepts it as complete context');
 console.log('Wide questions: combined forecasts, several subjects, ranges, base rates, zero-model attention, settings upgrade');
}finally{store.close();fs.rmSync(root,{recursive:true,force:true});}
