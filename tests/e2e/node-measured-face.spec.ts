import {test,expect} from '@playwright/test';
import express from 'express';
import {once} from 'node:events';
import {existsSync} from 'node:fs';
import {registerNodeBuildRoute} from '../../src/features/neural-map/server/nodeBuildRoute';
import { openBuild } from './helpers/neuralMapBar';
import {buildRoot,routeBuilds} from './helpers/buildRoute';

// A face measured in a Build reference photo (MediaPipe Face Landmarker in a worker, on this computer) becomes a
// measured surface the model places and builds around. The photo is the operator's own and is never committed:
// set GE_FACE_PHOTO to a portrait to run this check. The "model" here is a deterministic stand-in that writes no parts:
// the whole bust (face measured; hair, ears, neck and chest estimated from the photo) comes from the app.
const photo=process.env.GE_FACE_PHOTO||'';
test.skip(!photo||!existsSync(photo),'Set GE_FACE_PHOTO to a portrait photo to run the measured-face check.');

type Brief={id:string;extent:number[];landmarks:Record<string,number[]>;tone?:string;assembly?:string;skinGroup?:string;photoPosition?:number[]};
/** What a well-behaved model writes under the measured-people contract for a portrait: one assembly per person and
 * nothing else, because the app has already built each person's bust (face measured; hair, ears, neck, chest estimated). */
function standInScene(briefs:Brief[]){
 return {version:1,title:'Measured portraits (stand-in model)',summary:'Measured busts placed as photographed.',space:'object',units:'mm',
  basis:{kind:'illustration',note:'Synthetic stand-in for the model: it writes no parts; the app adds the measured busts.'},groups:[{id:'none',label:'None'}],
  assemblies:briefs.map((brief,index)=>({id:brief.assembly||`person-${index+1}`,label:`Person ${index+1}`,at:brief.photoPosition||[index*520,0,0]})),parts:[],
  arrangements:[{id:'built',label:'Portraits',description:'As built.',axes:[{label:'Shape'}],layout:'as-built'}]};
}

test('a reference photo is measured on this computer and the measured face renders in the Build construct',async({page},info)=>{
 test.setTimeout(180000);await page.setViewportSize({width:1500,height:980});
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));page.on('console',message=>{if(message.type()==='error'&&/WebGL|Shader|face|measur/i.test(message.text()))errors.push(message.text());});
 let prompt:{measuredSurfaces?:Brief[]}|null=null,instructions='';
 const app=express();app.use(express.json({limit:'20mb'}));app.use((_req,res,next)=>{res.setHeader('Access-Control-Allow-Origin','*');res.setHeader('Access-Control-Allow-Headers','Content-Type,Accept');next();});
 registerNodeBuildRoute(app,{root:buildRoot(),guards:[],reserve:()=>true,release:()=>{},status:async()=>({id:'codex',installed:true,authenticated:true,models:[{id:'fixture-model',name:'Fixture model',efforts:['low']}]} as any),
  engine:()=>({id:'codex',run:async(input:{prompt:string;developerInstructions:string;onText?(text:string):void})=>{
   prompt=JSON.parse(input.prompt);instructions=input.developerInstructions;
   const briefs=prompt?.measuredSurfaces||[];const brief=briefs[0];if(!brief)return JSON.stringify({version:1,title:'No face',summary:'No measured face was offered.',space:'object',basis:{kind:'illustration',note:'None.'},groups:[{id:'g',label:'G'}],parts:[],arrangements:[{id:'a',label:'A',description:'None.',axes:[{label:'None'}],layout:'as-built'}]});
   const reply=JSON.stringify(standInScene(briefs));input.onText?.(reply);return reply;}} as any)} as any);
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');const port=(server.address() as any).port;
 try{
  await page.route('**/api/connectors/research/engines**',route=>route.fulfill({json:{scope:{},engines:[{id:'codex',name:'Codex',label:'Codex',installed:true,authenticated:true,health:'healthy',displayOnly:false,disabled:false,models:[{id:'fixture-model',name:'Fixture model',label:'Fixture model',efforts:['low'],defaultEffort:'low'}]}]}}));
  await routeBuilds(page,port);
  await page.goto('/dashboard/neural-map');const build=page.getByRole('region',{name:'Build',exact:true});await expect(build.getByLabel('What should the nodes build?')).toBeVisible({timeout:30000});await openBuild(page);
  await build.locator('input[type="file"][aria-label="Attach a file"]').setInputFiles(photo);
  await expect(build.getByText(/attached as a reference picture/)).toBeVisible();
  const field=build.getByLabel('What should the nodes build?');await field.fill('A portrait of the person in this photo');await field.press('Enter');
  await build.getByRole('button',{name:'Build scene'}).click();
  const engine=page.getByTestId('node-engine');await expect(engine.getByTestId('node-count')).toContainText('nodes',{timeout:120000});
  expect(prompt,'the build request reached the model stand-in').not.toBeNull();
  const brief=prompt!.measuredSurfaces?.[0];
  expect(brief,'a face was measured and offered to the model').toBeTruthy();
  expect(JSON.stringify(prompt)).not.toContain('"vertices"');expect(instructions).toContain('MEASURED PEOPLE');
  expect(Object.keys(brief!.landmarks)).toContain('nose tip');
  info.annotations.push({type:'measured face',description:JSON.stringify({extent:brief!.extent.map(Math.round),tone:brief!.tone,landmarks:Object.keys(brief!.landmarks).length})});
  await page.waitForTimeout(2500);
  await page.screenshot({path:info.outputPath('measured-face-front.png')});
  // Close-up and a turned view: the measured face must read as one surface with the head, from the side as well.
  const stage=page.locator('[data-neural-stage] canvas'),box=(await stage.boundingBox())!;
  await page.mouse.move(box.x+box.width/2,box.y+box.height*.42);for(let step=0;step<3;step++){await page.mouse.wheel(0,-240);await page.waitForTimeout(120);}
  await page.waitForTimeout(1200);await page.screenshot({path:info.outputPath('measured-face-close.png')});
  await page.mouse.down();await page.mouse.move(box.x+box.width/2+95,box.y+box.height*.42,{steps:12});await page.mouse.up();
  await page.waitForTimeout(1200);await page.screenshot({path:info.outputPath('measured-face-turned.png')});
  await build.getByRole('button',{name:'Save to Unified Memory',exact:true}).click();
  await expect(build.getByText('Saved to Unified Memory. Available in saved constructs.')).toBeVisible({timeout:20000});
  expect(errors).toEqual([]);
 }finally{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}
});
