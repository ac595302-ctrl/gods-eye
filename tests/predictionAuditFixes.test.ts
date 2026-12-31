import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {PredictionModel} from '../src/features/predictions/contracts/prediction';

// Fixes for Grok Bot's read-only audit of 7041f7d7 (Drive: 2026-11-07_2347_from-GrokBot_predictions-go-no-go.md):
// frozen text with no silent member cut, sentence citations, Recommend failure after commit,
// band rule = code, subject-first comparables, current expiry/model policy on pack reads,
// strict decisions, and instrument Bind through Stock Desk listing review.
const root=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-prediction-audit-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const {AlcoMarketStore}=await import('../src/features/stock-desk/server/market/store');
const engine=await import('../src/features/predictions/server/predictionEngine');
const store=new IntelRuntimeStore(path.join(root,'workspace.sqlite'));
const market=new AlcoMarketStore(path.join(root,'market.sqlite'));
let counter=0;
const publish=(title:string,summary=title,publisher='Synthetic Wire')=>{
 const observed=store.ingestCanonicalNewsObservation({provider:'rss',producerId:'synthetic-prediction-audit',url:`https://example${counter%4}.com/audit/${++counter}`,title,summary,content:summary,publisher,topic:'WORLD'});
 store.reviewCanonicalNewsProjection(observed.projection.id,{decision:'approve',reason:'Synthetic.'});
 const promoted=store.promoteCanonicalNewsProjection(observed.projection.id,{reason:'Synthetic.'});
 const actor=store.projectCanonicalNewsActors(observed.projection.id);
 return {sourceId:promoted.item.projection.worldMemorySourceId as string,personId:actor.links?.[0]?.objectId as string};
};
const tick=()=>new Promise(resolve=>setTimeout(resolve,15));
const ids=(prompt:string)=>[...new Set([...prompt.matchAll(/^\[(P\d+)\]/gm)].map(match=>match[1]))];
type Script={predict?:(prompt:string)=>unknown;critic?:unknown;revise?:(prompt:string)=>unknown;recommend?:(prompt:string,signal:AbortSignal)=>unknown};
const mock=(script:Script)=>{const calls:Array<{step:string;prompt:string}>=[];const model:PredictionModel={id:'mock',locality:'local',call:async(step,prompt,signal)=>{calls.push({step,prompt});
 const answer=step==='predict'?script.predict?.(prompt):step==='critic'?script.critic:step==='revise'?script.revise?.(prompt):script.recommend?.(prompt,signal);return JSON.stringify(answer);}};return {model,calls};};
const cited=(prompt:string)=>({outcome:'yes',argument:`The decision is scheduled [${ids(prompt)[0]}]. A review was announced first [${ids(prompt)[1]}].`,citations:ids(prompt).slice(0,2)});
try{
 const a=publish('President Donald J. Trump announces a port policy review','President Donald J. Trump announces a port policy review of all coastal terminals.');
 const b=publish('President Trump schedules the port policy decision for December','President Trump schedules the port policy decision for December, officials said.');
 const person=a.personId;assert.ok(person&&b.personId===person);
 const horizon=new Date(Date.now()+30*86400000).toISOString();
 const question={subjectId:person,text:'Will the port policy decision be announced by the horizon?',horizon,
  outcomes:[{id:'yes',label:'Announced',criterion:'An official statement announces the decision before the horizon.',resolvingSourceKind:'official statement or news report'},
   {id:'no',label:'Not announced',criterion:'No official announcement is made before the horizon.',resolvingSourceKind:'absence confirmed by a later report'}]};
 await tick();

 // 1. The model sees every member, with the text held at the cutoff, and the coverage is recorded.
 const seen=mock({predict:cited,critic:{objections:[]},recommend:()=>({recommendations:[],explanation:'No action.'})});
 const run=await engine.runPrediction(store,seen.model,question);
 assert.equal(run.status,'committed',run.reason);
 const prompt=seen.calls[0].prompt;
 assert.match(prompt,/Evidence: all 2 pack members, as held at the cutoff/);
 assert.match(prompt,/all coastal terminals/);assert.match(prompt,/officials said/);
 assert.deepEqual(run.promptCoverage,{members:2,excerpted:0,memberTextChars:engine.MEMBER_TEXT_CHARS});
 assert.match(prompt,/Every sentence of an argument must cite/);
 assert.match(prompt,/^\[P1\]/m);
 assert.doesNotMatch(prompt,new RegExp(a.sourceId),'the model receives short pack labels');
 const retained=(engine.readPrediction(store,run.predictionId!) as any).prediction;
 assert.deepEqual(new Set(retained.citations),new Set([a.sourceId,b.sourceId]));
 assert.match(retained.argument,new RegExp('\\['+a.sourceId+'\\]'),'the operator sees canonical source IDs');
 const unknown=await engine.runPrediction(store,mock({predict:()=>({outcome:'yes',argument:'A decision was scheduled [P9].',citations:['P9']}),critic:{objections:[]}}).model,question);
 assert.equal(unknown.status,'rejected');
 assert.match(unknown.reason!,/P9/,'an unknown short label is never substituted');

 // 2. A sentence without a pack citation rejects the run, and the rejection is recorded.
 const uncited=await engine.runPrediction(store,mock({predict:prompt=>({outcome:'yes',argument:`The decision is scheduled [${ids(prompt)[0]}]. It will surely happen because the president always delivers.`,citations:[ids(prompt)[0]]}),critic:{objections:[{kind:'uncited_claim',text:'The second sentence has no source.'}]},revise:prompt=>({outcome:'yes',argument:`The decision is scheduled [${ids(prompt)[0]}]. It will surely happen because the president always delivers.`,citations:[ids(prompt)[0]],response:'Kept it.'})}).model,question);
 assert.equal(uncited.status,'rejected');assert.match(uncited.reason!,/Sentence 2 has no pack citation/);
 assert.equal((engine.readPrediction(store,uncited.predictionId!) as any).prediction.status,'rejected');
 assert.deepEqual(engine.citationProblems('Scheduled [wm_x]. Confirmed again [wm_y].',new Set(['wm_x','wm_y'])),[]);
 // Sentences split whatever case follows, but not after abbreviations, acronyms, initials or decimals.
 assert.match(engine.citationProblems('Scheduled [wm_x]. it will happen anyway.',new Set(['wm_x'])).join(' '),/Sentence 2 has no pack citation/,'a lowercase uncited sentence is caught');
 assert.deepEqual(engine.citationProblems('Dr. Smith of the U.S. Treasury said J. Doe agreed on a 2.5 percent rise [wm_x]. Officials confirmed it [wm_y].',new Set(['wm_x','wm_y'])),[],'abbreviations do not split a cited sentence');
 assert.deepEqual(engine.argumentSentences('Gen. Lee met Mr. Ito at 3.5 p.m. on Jan. 4 [wm_x]. then it ended [wm_y].').length,2);

 // 3. Recommend failing or cancelled after commit records a zero-recommendation result.
 const failed=await engine.runPrediction(store,mock({predict:cited,critic:{objections:[]},recommend:()=>{throw Error('provider timeout');}}).model,question);
 assert.equal(failed.status,'committed');assert.deepEqual(failed.recommendationIds,[]);assert.match(failed.reason!,/Recommend failed: provider timeout/);
 const noneFailed=store.listWorldMemoryObjects({provenance:{apps:['predictions']},limit:200,includeTotal:false,policyProfile:'operator-catalog'} as any).objects.filter((object:any)=>object.subtype==='recommendation');
 assert.ok(noneFailed.length>=2,'a zero-recommendation record exists for each committed run');
 const controller=new AbortController();
 const cancelled=await engine.runPrediction(store,mock({predict:cited,critic:{objections:[]},recommend:()=>{controller.abort();throw new DOMException('aborted','AbortError');}}).model,question,{signal:controller.signal});
 assert.equal(cancelled.status,'committed');assert.match(cancelled.reason!,/Recommend cancelled/);
 assert.equal((engine.readPrediction(store,cancelled.predictionId!) as any).prediction.status,'committed','the prediction stays committed');

 // 4. The band counts origins exactly as BAND_RULE says.
 assert.match(engine.BAND_RULE,/band-v2/);
 assert.equal(engine.memberOrigin({metadata:{normalizedUrl:'https://www.reuters.com/x'}},'news'),'domain:reuters.com','the address comes from metadata, as news sources store it');
 assert.equal(engine.memberOrigin({metadata:{publisher:'Reuters',normalizedUrl:'https://a.com/x'}},'news'),'publisher:reuters');
 assert.equal(engine.memberOrigin(store.getWorldMemorySourceById(a.sourceId) as any,'news'),'publisher:synthetic-wire','a real news source counts by its publisher');
 assert.equal(engine.memberOrigin(null,'files'),'app:files');
 const eight={members:Array.from({length:8},(_,index)=>({sourceId:'s'+index,sourceApp:'news'}))} as any;
 assert.equal(engine.confidenceBand(eight,0,()=>'publisher:one'),'medium','eight items from one publisher are not high');
 assert.equal(engine.confidenceBand(eight,0,member=>'publisher:'+(Number(member.sourceId.slice(1))%3)),'high');

 // 5. Comparables: this subject's resolved predictions first, with a labelled count in the prompt.
 engine.resolvePrediction(store,run.predictionId!,{outcome:'yes',resolvingSourceId:b.sourceId,resolver:'operator'});
 await tick();
 const withComparables=mock({predict:cited,critic:{objections:[]},recommend:()=>({recommendations:[]})});
 const comparableRun=await engine.runPrediction(store,withComparables.model,question);
 assert.equal(comparableRun.comparables[0].subjectId,person);
 assert.match(withComparables.calls[0].prompt,/Resolved comparables \(context only, never evidence; do not cite\): \d+ resolved, \d+ for this subject/);

 // 6. Decisions accept only "accept" or "reject".
 const proposal=await engine.runPrediction(store,mock({predict:cited,critic:{objections:[]},recommend:prompt=>({recommendations:[{action:'watch_subject',targetId:person,rationale:'Watch for the announcement.',citations:[ids(prompt)[0]],expectedEffect:'Early notice.',risk:'None.',reversibility:'reversible',tripwires:[]}]})}).model,question);
 assert.throws(()=>engine.decideRecommendation(store,proposal.recommendationIds![0],{decision:'maybe' as any}),/must be "accept" or "reject"/);
 assert.equal(engine.readRecommendation(store,proposal.recommendationIds![0])!.status,'open','an invalid decision records nothing');

 const db=(store as any).db;
 // A destination cannot treat an authority obtained for a Desk as its own.
 const {predictionDetail,searchSubjects}=await import('../src/features/predictions/server/predictionReads');
 const metadataOf=(id:string)=>db.prepare('SELECT metadata_json FROM intel_world_memory_sources WHERE id=?').get(id).metadata_json;
 const install=db.prepare('UPDATE intel_world_memory_sources SET metadata_json=? WHERE id=?');
 const initialA=metadataOf(a.sourceId), initialB=metadataOf(b.sourceId);
 const desk=()=>install.run(JSON.stringify({...JSON.parse(initialA),worldMemoryDelivery:{producerId:'stock-workspace-intake'}}),a.sourceId);
 const predictionCount=()=>db.prepare("SELECT COUNT(*) AS n FROM intel_world_memory_sources WHERE source_app='predictions'").get().n;
 const packs=()=>db.prepare("SELECT COUNT(*) AS n FROM intel_world_memory_sources WHERE source_app='evidence-packs'").get().n;
 const beforePacks=packs();
 try{
  desk();
  const blocked=mock({predict:cited});
  await assert.rejects(engine.runPrediction(store,blocked.model,question,{dryRun:true}),/cannot be verified for Predictions/);
  await assert.rejects(engine.runPrediction(store,blocked.model,question,{cloudGrant:{allowed:true,basis:'fixture',grantedAt:new Date().toISOString()}}),/cannot be verified for Predictions/);
  assert.equal(blocked.calls.length,0);
  assert.equal(packs(),beforePacks);
  assert.ok(!(await searchSubjects(store,'Trump')).some(item=>item.id===person));
  assert.ok(!engine.resolvedComparables(store,person).some(item=>item.predictionId===run.predictionId));
  const denied=predictionDetail(store,run.predictionId!);
  assert.equal(denied?.status,'unavailable');
  assert.equal(denied?.pack,null);
  assert.equal(denied?.prediction,null);
  install.run(JSON.stringify({...JSON.parse(initialB),parentRecords:[{sources:[{sourceId:a.sourceId,version:store.getWorldMemorySourceById(a.sourceId)!.contentHash}]}]}),b.sourceId);
  assert.equal(store.predictionAudienceAllows([b.sourceId]),false,'an indirect Desk edition is not an independent grant');
  assert.equal(store.predictionAudienceAllows(Array.from({length:2001},()=>b.sourceId)),false,'reject an oversized request');
 }finally{install.run(initialA,a.sourceId);install.run(initialB,b.sourceId);}
 assert.ok(store.predictionAudienceAllows([a.sourceId,b.sourceId],[person]));
 assert.ok(engine.resolvedComparables(store,person).some(item=>item.predictionId===run.predictionId));
 const beforeChanged=predictionCount();
 try{
  const changed=mock({predict:prompt=>{desk();return cited(prompt);}});
  await assert.rejects(engine.runPrediction(store,changed.model,question),/cannot be verified for Predictions/);
  assert.deepEqual(changed.calls.map(item=>item.step),['predict']);
  assert.equal(predictionCount(),beforeChanged,'do not retain a rejected answer under withdrawn rights');
 }finally{install.run(initialA,a.sourceId);}

 // 7. Pack reads apply current expiry and model-processing policy.
 const setPolicy=(sourceId:string,policy:Record<string,unknown>|null)=>db.prepare("UPDATE intel_world_memory_sources SET metadata_json=json_set(COALESCE(metadata_json,'{}'),'$.policyEnvelope',json(?)) WHERE id=?").run(JSON.stringify({...JSON.parse(initialA).policyEnvelope,...policy}),sourceId);
 setPolicy(a.sourceId,{expiresAt:new Date(Date.now()-1000).toISOString()});
 const expired=engine.readPrediction(store,run.predictionId!)!;
 assert.equal(expired.status,'unavailable');assert.match((expired as any).reason,/expired/);
 const stopped=await engine.runPrediction(store,mock({}).model,question);
 assert.equal(stopped.status,'stopped');assert.equal(stopped.modelCalls,0);
 setPolicy(a.sourceId,{modelProcessing:'prohibited'});
 assert.equal(engine.readPrediction(store,run.predictionId!)!.status,'available','a model prohibition does not hide the record');
 const prohibited=await engine.runPrediction(store,mock({}).model,question);
 assert.equal(prohibited.status,'stopped');assert.match(prohibited.reason!,/prohibits model processing/);assert.equal(prohibited.modelCalls,0);
 // Local-only evidence never reaches a model that is not local.
 setPolicy(a.sourceId,{modelProcessing:'local_only'});
 const cloud=mock({predict:cited,critic:{objections:[]},recommend:()=>({recommendations:[]})});
 const cloudRun=await engine.runPrediction(store,{...cloud.model,locality:'cloud'},question);
 assert.equal(cloudRun.status,'stopped');assert.equal((await engine.runPrediction(store,{id:'undeclared',call:cloud.model.call},question)).status,'stopped','an undeclared model counts as cloud');assert.match(cloudRun.reason!,/only local model processing/);assert.equal(cloud.calls.length,0,'nothing was sent');
 const local=mock({predict:cited,critic:{objections:[]},recommend:()=>({recommendations:[]})});
 const localRun=await engine.runPrediction(store,{...local.model,locality:'local'},question);
 assert.equal(localRun.status,'committed',localRun.reason);assert.ok(local.calls.length>0);
 install.run(initialA,a.sourceId);

 // 7b. A saved-file member is shown from its frozen payload revision (not from chunks).
 const {planAppMemoryWrite}=await import('../src/platform/memory/adapter/appDataAdapter');
 const {createWorldMemoryIngressEnvelope}=await import('../src/features/unified-memory/runtime/worldMemoryIngressIdentity');
 const memo=planAppMemoryWrite('files',{id:'port-memo',type:'file',timestamp:Date.now(),content:{title:'Port memo',data:{text:'Terminal four closes for repairs in March, per the harbour office.'}}});
 if(memo.mode!=='retained')throw Error('memo not retained');
 store.retainLibraryCapture(createWorldMemoryIngressEnvelope(memo.packet));
 const boundAt=new Date(Date.now()-5).toISOString();
 db.prepare("INSERT INTO intel_world_memory_object_sources(object_id,source_id,role,confidence,extraction_method,provenance_json,created_at,updated_at) VALUES(?,?,'mentioned_in',0.5,'fixture','{}',?,?)").run(person,memo.packet.id,boundAt,boundAt);
 await tick();
 const withMemo=mock({predict:cited,critic:{objections:[]},recommend:()=>({recommendations:[]})});
 const memoRun=await engine.runPrediction(store,withMemo.model,question);
 const memoPack=store.readEvidencePack(memoRun.packId)!;
 assert.ok(memoPack.status==='available'&&memoPack.pack.members.some(member=>member.sourceId===memo.packet.id&&member.revision.payloadNamespace),'the memo is a payload-revision member');
 assert.match(withMemo.calls[0].prompt,/Terminal four closes for repairs in March/);

 // 8. A well-covered subject: the question chooses what is read, and the pack says how many were considered and how many stayed.
 for(let index=0;index<engine.PROMPT_MEMBER_LIMIT;index++)publish(`President Trump comments on the garden, item ${index}`);
 await tick();
 const many=mock({});
 const bigPlan=await engine.runPrediction(store,many.model,question,{dryRun:true});
 assert.equal(bigPlan.status,'dry_run');assert.equal(many.calls.length,0);
 assert.match(bigPlan.plan!.join(' '),/Evidence pack: \d+ members known now, chosen by the question from \d+/);assert.doesNotMatch(bigPlan.plan!.join(' '),/Stop:/);
 const bigPack=store.readEvidencePack(bigPlan.packId)!;
 assert.ok(bigPack.status==='available'&&bigPack.pack.selection!.considered>engine.PROMPT_MEMBER_LIMIT&&bigPack.pack.selection!.kept<=engine.PROMPT_MEMBER_LIMIT);
 assert.match(bigPack.status==='available'?bigPack.pack.limits.join(' '):'',/Chosen by the question: \d+ of \d+ sources/);
 const titles=bigPack.status==='available'?bigPack.pack.members.map(member=>store.getWorldMemorySourceById(member.sourceId)!.title):[];
 assert.ok(titles.filter(title=>!/garden/.test(title)).length>titles.filter(title=>/garden/.test(title)).length||titles.length===12,'what the question is about comes first');

 // 9. Instruments bind only through Stock Desk's listing-review decision.
 const symbol=store.upsertWorldMemoryObject({canonicalKey:'market-symbol:stock-desk:QRS',kind:'entity',subtype:'market_instrument',displayLabel:'QRS',metadata:{symbol:'QRS',listing:'unresolved'}} as any);
 const listings=(value:string)=>market.listingDecisionForSymbol(value);
 const instrumentQuestion={...question,subjectId:symbol.id};
 assert.throws(()=>engine.bindPrediction(store,instrumentQuestion,new Date(),listings),/not reviewed to a listing/);
 const provider=market.upsertInstrument({symbol:'QRS',mic:'XXXX',assetClass:'equity',currency:'USD'});
 const review=market.reviewInstrumentListing({instrumentId:provider.id,mic:'XNAS',reason:'Provider documents QRS as the Nasdaq listing.'});
 const bound=engine.bindPrediction(store,instrumentQuestion,new Date(),listings);
 assert.equal(bound.subject.listing?.mic,'XNAS');assert.equal(bound.subject.listing?.reviewId,review.reviewId);
 assert.throws(()=>engine.bindPrediction(store,instrumentQuestion),/not reviewed to a listing/,'without the review store, nothing binds');
 market.reverseInstrumentListingReview(review.reviewId,'Wrong listing.');
 assert.throws(()=>engine.bindPrediction(store,instrumentQuestion,new Date(),listings),/not reviewed to a listing/,'a reversed review unbinds');
 market.reviewInstrumentListing({instrumentId:provider.id,mic:'XNAS',decision:'reject',reason:'Not this listing.'});
 assert.throws(()=>engine.bindPrediction(store,instrumentQuestion,new Date(),listings),/rejected in listing review/);
 console.log('Prediction audit fixes: frozen text for every member, no silent cut, sentence citations, recorded Recommend failure and cancellation, band = rule, subject-first comparables, strict decisions, current expiry/model policy, instrument Bind through listing review');
}finally{store.close();market.close?.();fs.rmSync(root,{recursive:true,force:true});}
