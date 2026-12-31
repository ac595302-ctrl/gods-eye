import {test,expect} from '@playwright/test';
import express from 'express';
import {once} from 'node:events';
import {registerNodeBuildRoute} from '../../src/features/neural-map/server/nodeBuildRoute';
import { openBuild } from './helpers/neuralMapBar';
import {buildRoot,routeBuilds} from './helpers/buildRoute';

// Leaving Neural Map with an unsaved refinement of a saved construct must not discard it: coming back
// restores this session's draft (not the older saved copy), still unsaved, and Save updates that construct.
const bridge=(title:string,towerCount:number)=>({version:1,title,summary:'A synthetic bridge for draft qualification.',space:'object',basis:{kind:'illustration',note:'Synthetic fixture, not an observed structure.'},groups:[{id:'g',label:'Bridge',color:'#7baec8'}],
 parts:[{id:'deck',label:'Bridge deck',group:'g',shape:'box',size:[4,.2,1],at:[0,0,0],count:200,details:[]},{id:'tower',label:'Bridge tower',group:'g',shape:'box',size:[.3,2,.3],at:[1,1.2,0],count:towerCount,details:[]}],
 points:[],links:[],arrangements:[{id:'a',label:'As built',description:'x',axes:[{label:'m'}],layout:'as-built'}]});
test('an unsaved refinement survives leaving and returning to Neural Map',async({page})=>{
 test.setTimeout(150000);await page.setViewportSize({width:1500,height:980});
 const app=express();app.use(express.json({limit:'12mb'}));app.use((_req,res,next)=>{res.setHeader('Access-Control-Allow-Origin','*');res.setHeader('Access-Control-Allow-Headers','Content-Type,Accept');next();});
 let busy=false;
 registerNodeBuildRoute(app,{root:buildRoot(),guards:[],reserve:()=>{if(busy)return false;busy=true;return true;},release:()=>{busy=false;},status:async()=>({id:'codex',installed:true,authenticated:true,models:[{id:'fixture-model',name:'Fixture model',efforts:['low']}]} as any),
  engine:()=>({id:'codex',run:async(input:any)=>{const refine=JSON.parse(input.prompt).operation==='refine';const text=JSON.stringify(refine?bridge('Refined bridge',600):bridge('Draft bridge',400));input.onText(text);return text;}}) as any});
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');const port=(server.address() as any).port;
 try{
  await page.route('**/api/connectors/research/engines**',route=>route.fulfill({json:{scope:{},engines:[{id:'codex',name:'Codex',label:'Codex',installed:true,authenticated:true,health:'healthy',displayOnly:false,disabled:false,models:[{id:'fixture-model',name:'Fixture model',label:'Fixture model',efforts:['low'],defaultEffort:'low'}]}]}}));
  await routeBuilds(page,port);
  await page.goto('/');await page.getByRole('button',{name:'INITIATE'}).click();await page.keyboard.press('Enter');await page.getByText('Neural Map',{exact:true}).first().click();
  const build=page.getByRole('region',{name:'Build',exact:true}),prompt=build.getByLabel('What should the nodes build?'),engine=page.getByTestId('node-engine');
  await expect(prompt).toBeVisible({timeout:40000});await openBuild(page);
  await prompt.fill('Build the draft bridge');await prompt.press('Enter');await build.getByRole('button',{name:'Build scene'}).click();
  await expect(engine.getByTestId('node-count')).toContainText('600 nodes',{timeout:30000});
  const save=build.getByRole('button',{name:'Save to Unified Memory',exact:true});await save.click();await expect(build.getByText('Saved to Unified Memory. Available in saved constructs.')).toBeVisible({timeout:30000});
  await build.getByRole('button',{name:'Refine',exact:true}).click();await prompt.fill('Make the tower taller');await prompt.press('Enter');
  const write=build.getByRole('button',{name:'Build scene'});if(await write.isVisible().catch(()=>false))await write.click();
  await expect(engine.getByTestId('node-count')).toContainText('800 nodes',{timeout:30000});await expect(save).toBeEnabled();
  // Leave Neural Map for another feature and come back.
  await page.getByRole('link',{name:'World Map',exact:true}).click();await expect(page).toHaveURL(/world-map/,{timeout:20000});
  await page.getByRole('link',{name:'Neural Map',exact:true}).click();
  await expect(engine.getByTestId('node-count')).toContainText('800 nodes',{timeout:40000});
  await expect(build).toContainText('Refined bridge');await expect(save).toBeEnabled();
  await save.click();await expect(build.getByText('Saved to Unified Memory. Available in saved constructs.')).toBeVisible({timeout:30000});
 }finally{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}
});

// F-251: when a map already owns a saved construct and leaving Neural Map also writes a session draft
// (or an unrelated unsaved draft exists when opening a saved construct from Unified Files), draftWins is
// false. The draft gate must release to 'allowed' so openKept renders the construct instead of leaving
// Build stuck on 'Checking source access…' with a blank canvas.
test('a map’s saved construct reopens after leaving and returning with a session draft (F-251)',async({page})=>{
 test.setTimeout(150000);await page.setViewportSize({width:1500,height:980});
 const app=express();app.use(express.json({limit:'12mb'}));app.use((_req,res,next)=>{res.setHeader('Access-Control-Allow-Origin','*');res.setHeader('Access-Control-Allow-Headers','Content-Type,Accept');next();});
 let busy=false;
 registerNodeBuildRoute(app,{root:buildRoot(),guards:[],reserve:()=>{if(busy)return false;busy=true;return true;},release:()=>{busy=false;},status:async()=>({id:'codex',installed:true,authenticated:true,models:[{id:'fixture-model',name:'Fixture model',efforts:['low']}]} as any),
  engine:()=>({id:'codex',run:async(input:any)=>{const text=JSON.stringify(bridge('Saved ring bridge',600));input.onText(text);return text;}}) as any});
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');const port=(server.address() as any).port;
 try{
  await page.route('**/api/connectors/research/engines**',route=>route.fulfill({json:{scope:{},engines:[{id:'codex',name:'Codex',label:'Codex',installed:true,authenticated:true,health:'healthy',displayOnly:false,disabled:false,models:[{id:'fixture-model',name:'Fixture model',label:'Fixture model',efforts:['low'],defaultEffort:'low'}]}]}}));
  await routeBuilds(page,port);
  await page.goto('/');await page.getByRole('button',{name:'INITIATE'}).click();await page.keyboard.press('Enter');await page.getByText('Neural Map',{exact:true}).first().click();
  const build=page.getByRole('region',{name:'Build',exact:true}),prompt=build.getByLabel('What should the nodes build?'),engine=page.getByTestId('node-engine');
  await expect(prompt).toBeVisible({timeout:40000});await openBuild(page);
  await prompt.fill('Build the saved ring bridge');await prompt.press('Enter');await build.getByRole('button',{name:'Build scene'}).click();
  await expect(engine.getByTestId('node-count')).toContainText('800 nodes',{timeout:30000});
  const save=build.getByRole('button',{name:'Save to Unified Memory',exact:true});await save.click();
  await expect(build.getByText('Saved to Unified Memory. Available in saved constructs.')).toBeVisible({timeout:30000});
  await expect(save).toBeDisabled();

  // Round trip 1 (World Map -> Neural Map): leaving unmounts NodeStudio and stores a clean session draft
  // alongside the workspace's saved nodeConstruct pointer (nodeConstruct && !draftWins).
  await page.getByRole('link',{name:'World Map',exact:true}).click();await expect(page).toHaveURL(/world-map/,{timeout:20000});
  await page.getByRole('link',{name:'Neural Map',exact:true}).click();
  await expect(engine.getByTestId('node-count')).toContainText('800 nodes',{timeout:40000});
  await expect(build).toContainText('Saved ring bridge');
  await expect(build.getByText('Checking source access…')).toHaveCount(0);
  await expect(save).toBeDisabled();

  // Round trip 2 (unsaved unrelated example draft + Unified Files -> Open construct):
  // load an unsaved Rubber duck so sessionBuildDrafts holds an unsaved construct with no matching saved sourceId,
  // then launch the saved construct from Unified Files (nodeConstruct && !draftWins).
  await build.getByRole('button',{name:/Examples & saved constructs/}).click();
  await build.getByRole('button',{name:/^Rubber duck/}).click();
  await expect(engine.getByTestId('node-count')).toContainText('1,018 nodes',{timeout:30000});
  await page.getByRole('link',{name:'Unified Files',exact:true}).click();await expect(page).toHaveURL(/\/dashboard\/files/,{timeout:20000});
  const library=page.getByTestId('canonical-library');
  await page.getByLabel('Search your library').fill('Saved ring bridge');
  await library.getByRole('button',{name:/Node construct.*Saved ring bridge/}).click({timeout:25000});
  await library.getByRole('region',{name:'Saved construct'}).getByRole('button',{name:'Open construct',exact:true}).click();
  const openedDialog=page.locator('[role="dialog"]').filter({has:page.getByRole('region',{name:'Build',exact:true})});
  const targetBuild=await openedDialog.count()?openedDialog.getByRole('region',{name:'Build',exact:true}):build;
  const targetEngine=await openedDialog.count()?openedDialog.getByTestId('node-engine'):engine;
  await expect(targetEngine.getByTestId('node-count')).toContainText('800 nodes',{timeout:40000});
  await expect(targetBuild).toContainText('Saved ring bridge');
  await expect(targetBuild.getByText('Checking source access…')).toHaveCount(0);
  await expect(targetBuild.getByRole('button',{name:'Save to Unified Memory',exact:true})).toBeDisabled();
 }finally{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}
});
