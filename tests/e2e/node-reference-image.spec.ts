import {test,expect} from '@playwright/test';
import express from 'express';
import {once} from 'node:events';
import {registerNodeBuildRoute} from '../../src/features/neural-map/server/nodeBuildRoute';
import { openBuild } from './helpers/neuralMapBar';
import {buildRoot,routeBuilds} from './helpers/buildRoute';

// A picture dropped or pasted on the Build composer becomes a reference image for the model, with no
// native file panel (which can stall on macOS 26) and without being read as text.
const spec={version:1,title:'Reference fixture',summary:'x',space:'object',basis:{kind:'illustration',note:'Synthetic fixture.'},groups:[{id:'g',label:'G'}],
 parts:[{id:'p',label:'Part',group:'g',shape:'box',size:[1,1,1],at:[0,0,0],count:200,details:[]}],points:[],links:[],arrangements:[{id:'a',label:'A',description:'x',axes:[{label:'m'}],layout:'as-built'}]};
test('a dropped or pasted picture reaches the Build model as a reference image',async({page})=>{
 test.setTimeout(120000);await page.setViewportSize({width:1500,height:980});
 const runs:any[]=[];const app=express();app.use(express.json({limit:'12mb'}));app.use((_r,res,next)=>{res.setHeader('Access-Control-Allow-Origin','*');res.setHeader('Access-Control-Allow-Headers','Content-Type,Accept');next();});
 registerNodeBuildRoute(app,{root:buildRoot(),guards:[],reserve:()=>true,release:()=>{},status:async()=>({id:'codex',installed:true,authenticated:true,models:[{id:'fixture-model',name:'Fixture',efforts:['low']}]} as any),
  engine:()=>({id:'codex',run:async(input:any)=>{runs.push({attachments:(input.attachments||[]).map((a:any)=>({name:a.name,mime:a.mime,size:a.size}))});const t=JSON.stringify(spec);input.onText(t);return t;}}) as any});
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');const port=(server.address() as any).port;
 try{
  await page.route('**/api/connectors/research/engines**',r=>r.fulfill({json:{scope:{},engines:[{id:'codex',name:'Codex',label:'Codex',installed:true,authenticated:true,health:'healthy',displayOnly:false,disabled:false,models:[{id:'fixture-model',name:'Fixture',label:'Fixture',efforts:['low'],defaultEffort:'low'}]}]}}));
  await routeBuilds(page,port);
  await page.goto('/');await page.getByRole('button',{name:'INITIATE'}).click();await page.keyboard.press('Enter');await page.getByText('Neural Map',{exact:true}).first().click();
  const build=page.getByRole('region',{name:'Build',exact:true}),prompt=build.getByLabel('What should the nodes build?');await expect(prompt).toBeVisible({timeout:40000});await openBuild(page);
  // Drop a real PNG made in the page.
  await prompt.evaluate(async element=>{const canvas=document.createElement('canvas');canvas.width=640;canvas.height=480;const c=canvas.getContext('2d')!;c.fillStyle='#2a8';c.fillRect(0,0,640,480);c.fillStyle='#fff';c.fillRect(200,120,240,240);
   const blob:Blob=await new Promise(r=>canvas.toBlob(b=>r(b!),'image/png'));const data=new DataTransfer();data.items.add(new File([blob],'hand.png',{type:'image/png'}));
   element.dispatchEvent(new DragEvent('drop',{dataTransfer:data,bubbles:true,cancelable:true}));});
  await expect(build.getByRole('button',{name:'Remove the reference picture'})).toBeVisible();
  await prompt.fill('Build what the picture shows');await prompt.press('Enter');await build.getByRole('button',{name:'Build scene'}).click();
  await expect.poll(()=>runs.length).toBe(1);
  expect(runs[0].attachments).toHaveLength(1);expect(runs[0].attachments[0].mime).toBe('image/jpeg');expect(runs[0].attachments[0].name).toContain('hand.png');
  expect(runs[0].attachments[0].size).toBeGreaterThan(1000);
 }finally{server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));}
});
