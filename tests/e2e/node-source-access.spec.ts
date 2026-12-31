import {test,expect} from '@playwright/test';
import express from 'express';
import {once} from 'node:events';
import {registerNodeBuildRoute} from '../../src/features/neural-map/server/nodeBuildRoute';
import {registerUnifiedMemorySearchRoute} from '../../src/platform/memory/server/search/unifiedMemorySearch';
import { loadMap } from './helpers/neuralMapBar';
import {buildRoot,routeBuilds} from './helpers/buildRoute';

test('a mixed-access map offers an explicit eligible subset without sending private text or canvas pixels',async({page},info)=>{
 test.setTimeout(120000);let calls=0;const requests:any[]=[];
 const pub={id:'public-record',kind:'evidence',displayLabel:'Public harbor report',description:'Public repairs approved.'},priv={id:'private-record',kind:'evidence',displayLabel:'LOCAL-ONLY SOURCE TITLE',description:'LOCAL-ONLY BODY'};
 const app=express();app.use(express.json({limit:'12mb'}));app.use((_req,res,next)=>{res.setHeader('Access-Control-Allow-Origin','*');res.setHeader('Access-Control-Allow-Headers','Content-Type,Accept');next();});
 registerUnifiedMemorySearchRoute(app,(_q,_s,next)=>next(),{resolveRedirects:ids=>new Map(ids.map(id=>[id,id])),catalog:async(input:any)=>({objects:[pub].filter(p=>!input.objectIds||input.objectIds.includes(p.id)),relations:[],graphRevision:1,hasMore:false} as any)});
 registerNodeBuildRoute(app,{root:buildRoot(),guards:[],reserve:()=>true,release:()=>{},status:async()=>({id:'codex',installed:true,authenticated:true,models:[{id:'fixture',efforts:['low']}]} as any),engine:()=>({id:'codex',run:async(input:any)=>{calls++;expect(input.prompt).not.toContain('LOCAL-ONLY');expect(input.prompt).not.toContain('private-record');expect(input.attachments||[],'no mixed-map render may reach the model').toHaveLength(0);const previous=JSON.parse(input.prompt).previousScene;return JSON.stringify({...previous,summary:'Synthetic arrangement of eligible evidence.'});}} as any)});
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');const port=(server.address() as any).port;
 try{
  await page.setViewportSize({width:1550,height:1000});
  await page.route('**/api/connectors/research/engines**',r=>r.fulfill({json:{scope:{},engines:[{id:'codex',name:'Codex',label:'Codex',installed:true,authenticated:true,health:'healthy',displayOnly:false,disabled:false,models:[{id:'fixture',name:'Fixture',label:'Fixture',efforts:['low'],defaultEffort:'low'}]}]}}));
  await page.route('**/api/world-memory/graph-v2**',r=>r.fulfill({json:{graph:{graphRevision:1,queryFingerprint:'source-access',policyFingerprint:'investigative',seedNodes:[pub,priv].map(row=>({id:row.id,nodeKey:'object:'+row.id,sourceId:'source-'+row.id,kind:row.kind,label:row.displayLabel,weight:.5,metadata:{canonicalObjectId:row.id,objectType:'article'}})),contextNodes:[],edges:[],counts:{returnedSeeds:2,returnedContext:0,returnedNodes:2,returnedEdges:0,totalMatchingSeeds:2,hasMore:false,supportingSources:2,seedClassificationExact:true}},diagnostics:{integrity:'sparse'},quality:{connectivity:'sparse'}}}));
  await routeBuilds(page,port,request=>requests.push(request.postDataJSON()));
  await page.goto('/dashboard/neural-map');await loadMap(page).click();
  const build=page.getByRole('region',{name:'Build',exact:true});await expect(page.getByTestId('node-count')).toHaveText('2 nodes',{timeout:30000});
  await build.getByLabel('What should the nodes build?').fill('Order the loaded reports by location relevance');await build.getByLabel('What should the nodes build?').press('Enter');await build.getByRole('button',{name:'Build scene',exact:true}).click();
  const recovery=build.getByRole('group',{name:'Model source access'});await expect(recovery).toContainText('1 of 2 records',{timeout:30000});expect(calls).toBe(0);
  await recovery.getByText('Review unavailable records',{exact:true}).click();await expect(recovery.getByRole('button',{name:'LOCAL-ONLY SOURCE TITLE'})).toBeVisible();await page.screenshot({path:info.outputPath('model-source-access-synthetic.png')});
  await recovery.getByRole('button',{name:'Use 1 eligible records only'}).click();await expect(build.getByRole('group',{name:'Build with a model'})).toContainText('1 of 2 records selected');expect(calls).toBe(0);
  await build.getByRole('button',{name:'Build scene',exact:true}).click();await expect(build.getByText(/1 excluded records stayed on the map/)).toBeVisible({timeout:30000});expect(calls).toBe(1);expect(requests).toHaveLength(2);expect(requests[1].previousScene.points).toHaveLength(1);expect(requests[1].images).toBeUndefined();
  // The private record remains in the loaded map, not deleted or silently exported.
  await expect(page.getByRole('button',{name:'Save to Unified Memory',exact:true})).toBeEnabled();
 }finally{await new Promise<void>(resolve=>server.close(()=>resolve()));}
});
