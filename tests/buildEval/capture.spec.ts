/** Drives one fixed case through the real Build UI of a running production server, so the request is exactly what the
 * app sends. Saves the request, the whole reply and screenshots; judging is done by check.ts.
 *
 * A guard inside the page allows ONE real model request per case, only with the configured model and effort.
 * GE_EVAL_STANDIN=1 answers every request in the page (no model call): it tests this harness, not the prompt. */
import {test,expect,type Page} from '@playwright/test';
import {createHash} from 'node:crypto';
import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import path from 'node:path';
import {researchSelectionKey} from '../../src/features/ask-ai/runtime/researchSelection';

const here=path.join(process.cwd(),'tests/buildEval');
const config=JSON.parse(readFileSync(path.join(here,'cases.json'),'utf8')) as {model:string;effort:string;cases:Array<Record<string,any>>};
const caseId=process.env.GE_EVAL_CASE||'',outRoot=process.env.GE_EVAL_OUT||'',standin=process.env.GE_EVAL_STANDIN==='1';
const item=config.cases.find(entry=>entry.id===caseId);
const model=process.env.GE_EVAL_MODEL||config.model,effort=process.env.GE_EVAL_EFFORT||config.effort;
const MODEL_WAIT=28*60_000;

const arrangements=[{id:'built',label:'As built',description:'As built.',axes:[{label:'Shape'}],layout:'as-built'}];
const standinScene={spec:{version:1,title:'Harness stand-in',summary:'A stand-in scene; no model was called.',space:'object',basis:{kind:'illustration',note:'A stand-in used to test the harness. Not a model reply.'},
 groups:[{id:'g',label:'Stand-in',color:'#8fa9c4'}],parts:[{id:'body',label:'Body',group:'g',shape:'box',size:[6,6,6],at:[0,0,0],count:30000,details:[]},{id:'top',label:'Top',group:'g',shape:'sphere',size:[4,4,4],at:[0,4.5,0],count:10000,details:[]}],points:[],links:[],arrangements},
 execution:{route:'standin',effort:'none',runs:0,createdAt:'2026-11-26T00:00:00Z'}};

/** Runs in the page before the app: records every Build request and reply, answers stubbed ones, guards real ones. */
function installGuard(args:{model:string;effort:string;stubs:unknown[];selectionKey:string}){
 localStorage.setItem(args.selectionKey,JSON.stringify({version:1,engine:'codex',model:args.model,effort:args.effort}));
 const state={stubs:[...args.stubs] as any[],real:0,records:[] as any[]};(window as any).__eval=state;
 const original=window.fetch.bind(window);
 window.fetch=async(input:RequestInfo|URL,init?:RequestInit)=>{
  const url=typeof input==='string'?input:input instanceof URL?input.href:input.url;
  if(!url.includes('/api/connectors/research/node-scene'))return original(input,init);
  const body=JSON.parse(String(init?.body));
  const record={body,source:'real',startedAt:Date.now(),finishedAt:null as number|null,status:null as number|null,text:null as string|null,error:null as string|null};
  state.records.push(record);
  if(state.stubs.length){
   const stub=state.stubs.shift();record.source='stub';
   // A photo stand-in places the measured busts the way the server would.
   if(stub.portrait){const measured=body.measurements||[];stub.spec={...stub.spec,parts:measured.length?measured.map((m:any,i:number)=>({id:`measured-head-${i+1}`,label:`Measured bust, person ${i+1}`,group:'g',shape:'mesh',measured:m.id,mesh:m.surface,size:m.surface.extent,at:m.photoPosition||[i*300,0,0],count:40000,details:[]})):stub.spec.parts};delete stub.portrait;}
   record.text=JSON.stringify(stub);record.status=200;record.finishedAt=Date.now();
   return new Response(record.text,{status:200,headers:{'Content-Type':'application/json'}});
  }
  if(state.real>=1||body.model!==args.model||body.effort!==args.effort){record.error=`Blocked by the eval guard (real requests used: ${state.real}, model ${body.model}, effort ${body.effort}).`;record.finishedAt=Date.now();throw new Error(record.error);}
  state.real++;
  const response=await original(input,init);record.status=response.status;
  if(!response.body){record.text=await response.clone().text();record.finishedAt=Date.now();return response;}
  const [forApp,forEval]=response.body.tee();
  void new Response(forEval).text().then(text=>{record.text=text;},error=>{record.error=String(error);}).finally(()=>{record.finishedAt=Date.now();});
  return new Response(forApp,{status:response.status,statusText:response.statusText,headers:response.headers});
 };
}

const digest=(text:string)=>createHash('sha256').update(text).digest('hex').slice(0,12);
/** The sent body without bulky pictures and measured surfaces (their size and hash are kept). */
function summarise(body:Record<string,any>){
 return {...body,
  ...(body.images?{images:body.images.map((image:any)=>({label:image.label,mime:image.mime,base64Characters:image.data.length,sha256:digest(image.data)}))}:{}),
  ...(body.measurements?{measurements:body.measurements.map((m:any)=>({id:m.id,kind:m.surface.kind,extent:m.surface.extent,landmarks:Object.keys(m.landmarks||{}).length,photoPosition:m.photoPosition,pose:m.pose}))}:{}),
  ...(body.previousScene?{previousScene:{...body.previousScene,parts:body.previousScene.parts.map((part:any)=>part.mesh?{...part,mesh:'[measured surface]'}:part)}}:{})};
}
function readReply(text:string|null){
 if(!text)return {result:null,error:'The reply was empty.',diagnostic:null,progress:[] as string[]};
 const progress:string[]=[];let result:any=null,error:string|null=null,diagnostic:any=null;
 if(text.trimStart().startsWith('{"spec"'))return {result:JSON.parse(text),error,diagnostic,progress};
 for(const line of text.split('\n')){
  if(!line.trim())continue;let event:any;try{event=JSON.parse(line);}catch{error='The reply stream held an unreadable line.';continue;}
  if(event.type==='complete')result=event.result;else if(event.type==='error'){error=event.message;diagnostic=event.diagnostic||null;}else if(event.type==='progress'&&event.stage!=='model'&&progress.at(-1)!==event.message)progress.push(event.message);else if(event.error)error=event.error.message||event.error;
 }
 if(!result&&!error)error='The reply ended without a complete scene.';
 return {result,error,diagnostic,progress};
}

const settle=(page:Page,ms:number)=>page.waitForTimeout(ms);

test(`build eval: ${caseId||'(set GE_EVAL_CASE)'}`,async({page})=>{
 test.skip(!item||!outRoot,'Run through tests/buildEval/run.mjs, which sets GE_EVAL_CASE and GE_EVAL_OUT.');
 const spec=item!;test.setTimeout(MODEL_WAIT+4*60_000);
 const out=path.join(outRoot,spec.id);mkdirSync(out,{recursive:true});
 await page.setViewportSize({width:1600,height:950});
 const consoleErrors:string[]=[];page.on('pageerror',error=>consoleErrors.push(error.message));page.on('console',message=>{if(message.type()==='error')consoleErrors.push(message.text().slice(0,300));});
 const base=spec.kind==='refine'?JSON.parse(readFileSync(path.join(here,spec.base),'utf8')):null;
 const stubs:unknown[]=[];
 if(base)stubs.push({spec:base,execution:{route:'fixture',effort:'none',runs:0,createdAt:'2026-11-26T00:00:00Z'}});
 if(standin){
  if(spec.kind==='photo')stubs.push({...standinScene,portrait:true});
  else if(base)stubs.push({spec:{...base,parts:base.parts.map((part:any)=>part.id==='shade'?{...part,outline:part.outline.map(([r,y]:number[])=>[r*2,y])}:part)},execution:standinScene.execution});
  else stubs.push(standinScene);
 }
 await page.addInitScript(installGuard,{model,effort,stubs,selectionKey:researchSelectionKey('Neural Map')});
 if(spec.kind==='record-shape'){
  const count=spec.records as number;
  // Older records without a Memory id: the app can't send them to a model, so it arranges them on a shape. (Records
  // with made-up Memory ids are refused: the app re-checks every id against the store.)
  const seedNodes=Array.from({length:count},(_,index)=>({id:'n'+index,nodeKey:'object:n'+index,sourceId:'synthetic-news-'+index,kind:'entity',label:'Synthetic article '+index,weight:.5,x:(index%16)*14,y:Math.floor(index/16)*14,z:0,
   metadata:{objectType:index%5?'article':'person'}}));
  const edges=Array.from({length:40},(_,index)=>({id:'e'+index,sourceNodeKey:'object:n'+index*3,targetNodeKey:'object:n'+(index*3+1),relation:'reported_link',weight:.5}));
  await page.route('**/api/world-memory/handoff',route=>route.fulfill({json:{items:route.request().postDataJSON().records,policyFloor:{sensitivity:'internal',exportPolicy:'allowed'}}}));
  await page.route('**/api/world-memory/graph-v2**',route=>route.fulfill({json:{graph:{graphRevision:1,queryFingerprint:'build-eval-records',policyFingerprint:'investigative',seedNodes,contextNodes:[],edges,counts:{returnedSeeds:count,returnedContext:0,returnedNodes:count,returnedEdges:edges.length,totalMatchingSeeds:count,hasMore:false,supportingSources:1,seedClassificationExact:true}},diagnostics:{integrity:'sparse'},quality:{connectivity:'sparse'}}}));
 }
 await page.goto('/dashboard/neural-map');
 const build=page.getByRole('region',{name:'Build',exact:true}),field=build.getByLabel('What should the nodes build?'),engine=page.getByTestId('node-engine');
 await expect(field).toBeVisible({timeout:60_000});
 const picker=build.getByRole('button',{name:'Model and reasoning picker'});
 await expect(picker).toContainText(new RegExp(model.replace(/^gpt-/,'').split('-')[0].replace('.','\\.')),{timeout:60_000});
 const pickerText=(await picker.innerText()).replace(/\s+/g,' ').trim();
 if(spec.kind==='record-shape'){
  await page.getByRole('combobox',{name:'Neural Map node load limit'}).selectOption('1000');
  await page.getByTitle('Manually load the canonical Unified Memory graph using the current node limit').click();
  await expect(engine.getByTestId('node-count')).toContainText(`${spec.records} nodes`,{timeout:60_000});
  await settle(page,1500);await page.screenshot({path:path.join(out,'before-map.png')});
 }
 if(spec.kind==='photo'){
  const photo=(process.env.GE_EVAL_PHOTO||spec.photo as string).replace(/^~(?=\/)/,homedir());
  expect(existsSync(photo),`photo ${photo} exists`).toBe(true);
  await build.locator('input[type="file"][aria-label="Attach a file"]').setInputFiles(photo);
  await expect(build.getByText(/attached as a reference picture/)).toBeVisible({timeout:30_000});
 }
 const requests=()=>page.evaluate(()=>(window as any).__eval.records.length as number);
 const send=async(text:string)=>{
  const before=await requests();
  await field.fill(text);await field.press('Enter');
  await build.getByRole('button',{name:'Build scene'}).click({timeout:30_000});
  await expect.poll(requests,{timeout:5*60_000,message:'the Build request was sent'}).toBe(before+1);
 };
 const finished=async()=>{
  await page.waitForFunction(()=>(window as any).__eval.records.at(-1)?.finishedAt,null,{timeout:MODEL_WAIT,polling:1000});
  await expect(build.getByRole('button',{name:'Stop',exact:true})).toHaveCount(0,{timeout:3*60_000});
 };
 if(base){
  await send('Build a desk lamp.');await finished();
  await expect(engine.getByTestId('node-count')).toContainText('nodes',{timeout:120_000});
  await settle(page,3000);await page.screenshot({path:path.join(out,'before-refine.png')});
  await build.getByRole('button',{name:'Refine',exact:true}).click();
 }
 await send(spec.request);
 let waitError='';
 try{await finished();}catch(error){waitError=error instanceof Error?error.message.slice(0,400):String(error);}
 const record=await page.evaluate(()=>(window as any).__eval.records.at(-1));
 const reply=readReply(record.text);
 writeFileSync(path.join(out,'request.json'),JSON.stringify(summarise(record.body),null,1));
 writeFileSync(path.join(out,'response.ndjson'),record.text||'');
 const run={caseId:spec.id,source:record.source,pickerText,request:summarise(record.body),result:reply.result,error:record.error||reply.error||waitError||null,diagnostic:reply.diagnostic,progress:reply.progress,status:record.status,
  seconds:record.finishedAt?Math.round((record.finishedAt-record.startedAt)/100)/10:null,uiNodeText:null as string|null,uiProblem:null as string|null,screenshots:[] as string[],consoleErrors,finishedAt:new Date().toISOString()};
 const save=()=>writeFileSync(path.join(out,'run.json'),JSON.stringify(run,null,1));save();
 const shot=async(name:string)=>{await page.screenshot({path:path.join(out,name+'.png')});run.screenshots.push(name+'.png');save();};
 if(reply.result){
  try{await expect(engine.getByTestId('node-count')).toContainText('node',{timeout:3*60_000});}catch{/* recorded below */}
  await settle(page,7000);
  run.uiNodeText=await engine.getByTestId('node-count').innerText({timeout:5000}).then(text=>text.replace(/\s+/g,' ').trim()).catch(()=>null);
 }else await settle(page,1000);
 run.uiProblem=await build.locator('.node-studio-problem').innerText({timeout:2000}).catch(()=>null);
 await shot('ui');
 if(!reply.result)return;
 const collapse=build.getByRole('button',{name:'Collapse Build'});
 if(await collapse.isVisible().catch(()=>false)){await collapse.click();await settle(page,2500);}
 await shot('front');
 const canvas=page.locator('[data-neural-stage] canvas').first(),box=(await canvas.boundingBox())!;
 const orbit=async(dx:number,dy=0)=>{const x=box.x+box.width*.5,y=box.y+box.height*.5;await page.mouse.move(x-dx/2,y-dy/2);await page.mouse.down();await page.mouse.move(x+dx/2,y+dy/2,{steps:24});await page.mouse.up();await settle(page,2500);};
 await orbit(240,50);await shot('turned');
 await orbit(420);await shot('turned-further');
 await orbit(-660,-50);
 await page.mouse.move(box.x+box.width*.5,box.y+box.height*.4);for(let step=0;step<3;step++){await page.mouse.wheel(0,-240);await settle(page,150);}
 await settle(page,3000);await shot('close');
});
