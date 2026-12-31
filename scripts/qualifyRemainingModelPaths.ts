import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';
import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
const args=process.argv.slice(2);
const option=(name:string)=>{const at=args.indexOf(name);return at<0?undefined:args[at+1];};
if(args.includes('--help')){
 console.log('Usage: node --import tsx scripts/qualifyRemainingModelPaths.ts --native --public-db /absolute/workspace.sqlite --output /absolute/new-receipt.json [--forecast-only [--forecast-samples 1|3]] [--article-id ID --article-id ID]');
 console.log('Signed-in Luna/low, public canonical references only, isolated writes, a 15% allowance floor. Forecast-only runs one or three samples, limited to four or six calls. The full suite uses three forecast samples and at most eight calls.');
 process.exit(0);
}
if(!args.includes('--native'))throw Error('Pass --native explicitly to authorize the bounded signed-in model qualification.');
const publicDb=option('--public-db'),output=option('--output');
if(!publicDb||!path.isAbsolute(publicDb))throw Error('Pass --public-db with an explicit absolute canonical workspace DB path. It is opened read-only.');
if(!output||!path.isAbsolute(output)||!output.endsWith('.json'))throw Error('Pass --output with a new absolute JSON receipt path.');
if(await fs.stat(output).then(()=>true,error=>{if(error.code==='ENOENT')return false;throw error;}))throw Error('The qualification receipt already exists. Choose a new path.');
const forecastOnly=args.includes('--forecast-only');
const requestedSamples=option('--forecast-samples');
if(args.includes('--forecast-samples')&&(!forecastOnly||!['1','3'].includes(requestedSamples||'')))throw Error('Choose --forecast-samples 1 or 3 with --forecast-only.');
const samples=forecastOnly&&requestedSamples!=='3'?1:3;
const callLimit=forecastOnly?samples+3:8;
const articleIds=args.flatMap((value,index)=>value==='--article-id'?[args[index+1]]:[]);
if(articleIds.length>2||articleIds.some(id=>!id||!/^news_article_[a-f0-9]{24}$/.test(id))||new Set(articleIds).size!==articleIds.length)
 throw Error('Pass up to two distinct canonical public article IDs.');
if(forecastOnly&&!articleIds.length)throw Error('Forecast-only requires at least one explicit canonical article ID for the qualification incident.');
const repo=process.cwd(),req=createRequire(path.join(repo,'package.json')),Database=req('better-sqlite3');
const commit=execFileSync('git',['rev-parse','HEAD'],{cwd:repo,encoding:'utf8'}).trim();
const {searchCanonicalFeedReferences,resolveCanonicalFeedReferences}=await import(path.join(repo,'src/platform/memory/server/canonicalFeedReferences.ts'));
const db=new Database(publicDb,{readonly:true,fileMustExist:true});
let sources:any[];
try{
 const found=articleIds.length?resolveCanonicalFeedReferences(db,articleIds.map(id=>({id,url:''}))):searchCanonicalFeedReferences(db,{query:'blood banks',limit:2});
 sources=found.filter((row:any)=>row.status==='available'&&row.objectId);
 if(articleIds.length&&sources.length!==articleIds.length)throw Error('A selected public reference is no longer available or has no canonical object. No model call.');
}finally{db.close();}
if(!sources.length)throw Error('No retained public canonical article was available. No model call.');
const root=await fs.mkdtemp(path.join(os.tmpdir(),'ge-public-model-'));await fs.mkdir(path.join(root,'work'));
process.env.GODS_EYE_DATA_DIR=root;process.env.GODS_EYE_WORLD_MEMORY_DIR=path.join(root,'world');process.env.GODS_EYE_WORKSPACE_DB=path.join(root,'memory.sqlite');
const [{IntelRuntimeStore},{createCodexResearchEngine},{createAskAiPredictionModel},{runLightOutlook},{runPrediction},{predictionDetail},{INTEL_EXPECTATION_CONTRACT,checkIntelExpectations}]=await Promise.all([
 import(path.join(repo,'src/platform/memory/server/intelRuntimeStore.ts')),import(path.join(repo,'src/features/ask-ai/server/research/codexEngine.ts')),import(path.join(repo,'src/features/predictions/server/askAiPredictionModel.ts')),import(path.join(repo,'src/features/predictions/server/lightOutlook.ts')),import(path.join(repo,'src/features/predictions/server/predictionEngine.ts')),import(path.join(repo,'src/features/predictions/server/predictionReads.ts')),import(path.join(repo,'src/shared/intelExpectations.ts'))
]);
const memory=new IntelRuntimeStore(path.join(root,'memory.sqlite')),engine=createCodexResearchEngine({tempRoot:path.join(root,'work'),sessionRoot:path.join(root,'sessions')});
const controller=new AbortController(),timer=setTimeout(()=>controller.abort(Error('Qualification deadline')),360000);
const usage:any[]=[],steps:any[]=[],receipt:any={label:'Actual signed-in native inference. Public canonical news copied read-only into an isolated qualification profile. No private source or operator write.',sourceCommit:commit,forecastOnly,forecastSamples:samples,callLimit,startedAt:new Date().toISOString(),sources:sources.map((s:any)=>({title:s.title,url:s.url,date:s.date,canonicalArticleId:s.articleId,canonicalRevisionId:s.revisionId})),results:{}};
try{
 const status=await engine.status(controller.signal);const model=status.models.find((m:any)=>m.id==='gpt-6-luna'&&m.efforts.includes('low'));
 if(!status.authenticated||status.disabled||status.health!=='healthy'||!model)throw Error('Current Luna/low catalog/sign-in unavailable. No fallback.');
 const selection={model:model.id,effort:'low'},provider=createAskAiPredictionModel({engine,selection,minimumRemainingPercent:15,stepTimeoutMs:90000,onUsage:(u:any)=>usage.push(u)});
 let modelCalls=0;
 const countCall=()=>{if(modelCalls>=callLimit)throw Error('Qualification model-call limit reached.');receipt.modelCalls=++modelCalls;};
 const native={id:provider.id,call:(...params:Parameters<typeof provider.call>)=>{countCall();return provider.call(...params);}};
 receipt.model=native.id;receipt.qualificationScope='Native protocol and canonical retention qualification on blood-bank cyberattack reporting; no claim of independent source coverage or forecasting accuracy.';console.log('Qualified catalog: '+native.id);
 const published=sources.map((s:any)=>{const item=memory.ingestCanonicalNewsObservation({provider:'public-qualification',producerId:'nov9-real-run',url:s.url,title:s.title,summary:s.summary,publisher:s.publisher,publishedAt:s.date,topic:'WORLD'});memory.reviewCanonicalNewsProjection(item.projection.id,{decision:'approve',reason:'Public source qualification copy'});memory.promoteCanonicalNewsProjection(item.projection.id);return item;});
 let started=Date.now();
 if(!forecastOnly){
 const story={storyTitle:sources[0].title,articles:sources.map((s:any)=>({link:s.url,title:s.title,publisher:s.publisher,publishedAt:s.date,snippet:s.summary}))};
 const outlook=await runLightOutlook(memory,native,story,{signal:controller.signal});
 const again=await runLightOutlook(memory,native,story,{signal:controller.signal});if(!again.cached)throw Error('Outlook reuse did not hit Memory.');
 receipt.results.lightOutlook={status:'passed',elapsedMs:Date.now()-started,cachedRead:true,value:outlook.outlook};console.log('Actual Light Outlook: retained and reused ('+(Date.now()-started)+' ms)');
 const citations=sources.map((s:any,i:number)=>({id:'C'+(i+1),url:s.url,title:s.title}));
 started=Date.now();countCall();const answer=await engine.run({capabilityProfile:'source-structuring',model:selection.model,effort:selection.effort,minimumRemainingPercent:15,runTimeoutMs:90000,allowNativeExperts:false,allowNativeImageGeneration:false,tools:[],callTool:async()=>{throw Error('No tools in this bounded contract qualification');},onText:()=>{},signal:controller.signal,developerInstructions:INTEL_EXPECTATION_CONTRACT+'\nUse only the supplied public article excerpts. This is a frozen-evidence qualification: mark any expectation that requires more collection untested. Do not pretend to have searched. Keep prose under 180 words. Include the fenced godseye-expectations block.',prompt:'What does this reporting establish about the cyberattacks, and what would we need to check before attributing responsibility?\n'+sources.map((s:any,i:number)=>'[C'+(i+1)+'] '+s.title+'\n'+s.url+'\n'+s.summary).join('\n\n'),onTokenUsage:(u:any)=>usage.push({step:'intel-expectations',...u})});
 const block=answer.match(/~~~godseye-expectations\s*([\s\S]*?)~~~/)?.[1]||answer.match(/```godseye-expectations\s*([\s\S]*?)```/)?.[1];
 if(!block)throw Error('Actual Intel response omitted its expectations block.');const checked=checkIntelExpectations(block,citations);
 if('error'in checked||checked.value.expectations.some((row:any)=>row.unsupported))throw Error('Actual Intel expectations failed receipt checks.');
 receipt.results.intelExpectations={status:'contract-passed',elapsedMs:Date.now()-started,answer,checked,scope:'Actual model + prompt contract + host receipt checks; full interactive Intel collection/retention requires separate native acceptance.'};console.log('Actual Intel expectations: schema/citation receipts checked');
 }
 const subject={id:'wmobj_nov9_qualification_incident',kind:'event' as const,subtype:'cyber_incident',displayLabel:'French blood-bank refrigeration cyberattack reporting',description:'Public reporting used only for an isolated protocol qualification; not an adjudicated event.',epistemicClass:'application_snapshot' as const};
 for(const item of published)memory.upsertWorldMemoryObject(subject,{sourceId:memory.getCanonicalNewsProjectionDetail(item.projection.id)!.item.projection.worldMemorySourceId!});
 const question={subjectId:subject.id,text:'Will the French cyber agency publish a technical attribution report about the reported blood-bank refrigeration attacks by the horizon?',horizon:new Date(Date.now()+30*86400000).toISOString(),outcomes:[{id:'yes',label:'Report published',criterion:'A dated technical attribution report about these attacks is published by the French national cyber agency before the horizon.',resolvingSourceKind:'official agency report'},{id:'no',label:'No report published',criterion:'No such agency report is available in its public publications archive when the horizon passes.',resolvingSourceKind:'official publications archive'}]};
 // runPrediction's cutoff is one millisecond before now. Finish binding both sources
 // before choosing that cutoff, and refuse inference if any selected source is missing.
 await delay(5);
 const now=new Date();
 const dry=await runPrediction(memory,native,question,{now,dryRun:true,samples});
 const packed=memory.readEvidencePack(dry.packId!);
 receipt.forecastPack=packed?.status==='available'?{members:packed.pack.members.map(member=>member.sourceId),exclusions:packed.pack.exclusions}:null;
 if(packed?.status!=='available'||packed.pack.members.length!==sources.length||packed.pack.exclusions.length)throw Error('The dry forecast pack did not contain every selected reference. No forecast inference.');
 started=Date.now();const result=await runPrediction(memory,native,question,{now,signal:controller.signal,samples,onStep:(step:any)=>{steps.push({step,at:new Date().toISOString()});console.log('Forecast step: '+step);}});
 receipt.results.combinedForecast={status:result.status,elapsedMs:Date.now()-started,result,detail:result.predictionId?predictionDetail(memory,result.predictionId):null};
 if(result.status!=='committed')throw Error('Actual combined forecast did not commit: '+JSON.stringify(result).slice(0,1000));
 console.log('Actual forecast: committed and retained ('+(Date.now()-started)+' ms)');
}catch(error){receipt.failure=error instanceof Error?error.message:String(error);console.error(receipt.failure);process.exitCode=1;}
finally{clearTimeout(timer);controller.abort();receipt.finishedAt=new Date().toISOString();receipt.usage=usage;receipt.steps=steps;await engine.dispose();memory.close();await fs.rm(root,{recursive:true,force:true});
 await fs.mkdir(path.dirname(output),{recursive:true});await fs.writeFile(output,JSON.stringify(receipt,null,2)+'\n',{flag:'wx',mode:0o600});console.log('Public qualification receipt: '+output);}
