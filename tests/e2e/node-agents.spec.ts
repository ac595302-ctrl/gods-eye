import {test,expect} from '@playwright/test';
import { openBuild } from './helpers/neuralMapBar';
// Multi-agent Build from the Build island, with a mocked model route (no paid run): the operator picks
// parallel builders, the spend confirmation states the exact number of runs, and the request carries it.
test('parallel builders are chosen up front and the run count is stated before any spend',async({page},info)=>{
 test.setTimeout(120000);await page.setViewportSize({width:1500,height:950});
 let body:any=null;
 const spec={version:1,title:'Desk lamp',summary:'Built by two builders.',space:'object',basis:{kind:'illustration',note:'Synthetic.'},groups:[{id:'metal',label:'Metal',material:'metal'}],
  parts:[{id:'base-main',label:'Base',group:'metal',shape:'cylinder',size:[10,2,10],at:[0,0,0],count:900,details:[]},{id:'head-main',label:'Shade',group:'metal',shape:'cone',size:[8,6,8],at:[0,20,0],count:600,details:[]}],
  points:[],links:[],arrangements:[{id:'built',label:'As built',description:'Built by 2 parallel builders: Base, Shade.',axes:[{label:'Shared frame'}],layout:'as-built'}]};
 await page.route('**/api/connectors/research/node-scene',route=>{body=route.request().postDataJSON();return route.fulfill({json:{spec,execution:{route:'codex:fixture',effort:'low',runs:3,createdAt:'2026-11-12T00:00:00Z'}}});});
 await page.route('**/api/connectors/research/engines**',route=>route.fulfill({json:{scope:{},engines:[{id:'codex',name:'Codex',label:'Codex',installed:true,authenticated:true,health:'healthy',displayOnly:false,disabled:false,models:[{id:'fixture-model',name:'Fixture model',label:'Fixture model',efforts:['low'],defaultEffort:'low'}]}]}}));
 await page.goto('/dashboard/neural-map');
 const build=page.getByRole('region',{name:'Build',exact:true}),engine=page.getByTestId('node-engine');
 const box=build.getByLabel('What should the nodes build?');await expect(box).toBeVisible({timeout:40000});await openBuild(page);
 const limit=build.getByLabel('Node limit');await expect(limit).toHaveAttribute('title',/10,000,000/);await expect(limit).toHaveValue('1,000,000');
 // The limit keeps its digit groups while it is edited, and the caret stays after the same digit: "1|00,000" + "2".
 await limit.fill('100000');await expect(limit).toHaveValue('100,000');
 await limit.evaluate((input:HTMLInputElement)=>input.setSelectionRange(1,1));await limit.pressSequentially('2');await expect(limit).toHaveValue('1,200,000');
 await expect.poll(()=>limit.evaluate((input:HTMLInputElement)=>input.selectionStart)).toBe(3);
 await limit.fill('10000000');await expect(limit).toHaveValue('10,000,000');
 const agents=build.getByLabel('Parallel builders');await expect(agents).toHaveValue('1');
 await agents.selectOption('2');
 await box.fill('a desk lamp');await box.press('Enter');
 const confirm=build.getByRole('group',{name:'Build with a model'});
 await expect(confirm).toContainText('runs 3 times: one plan, then 2 builders in parallel');
 await page.screenshot({path:info.outputPath('build-agents-confirm-synthetic.png')});
 expect(body,'nothing is sent before the operator confirms').toBeNull();
 await confirm.getByRole('button',{name:'Build scene'}).click();
 await expect(engine.getByTestId('node-count')).toContainText('1,500 nodes',{timeout:30000});
 expect(body.agents).toBe(2);expect(body.maxNodes).toBe(10000000);
 // With Unified Memory on, the build stays one run and says so.
 await build.getByRole('button',{name:'Clear'}).click().catch(()=>{});
 await build.getByLabel('Use Unified Memory').check();await box.fill('a desk lamp from my records');await box.press('Enter');
 await expect(confirm).toContainText('runs once');
});

test('one million procedural nodes reach the real renderer with a mocked model',async({page},info)=>{
 test.setTimeout(120000);await page.setViewportSize({width:1500,height:950});
 const spec={version:1,title:'Million-node boundary fixture',summary:'Synthetic separated boxes; no inference.',space:'object',basis:{kind:'illustration',note:'Synthetic capacity qualification.'},groups:[{id:'metal',label:'Metal',material:'metal',color:'#e8ba42'}],parts:Array.from({length:10},(_,i)=>({id:'p'+i,label:'Box '+i,group:'metal',shape:'box',size:[6,6,6],at:[i*10,0,0],count:100000,details:[]})),points:[],links:[],arrangements:[{id:'built',label:'As built',description:'Synthetic capacity boundary.',axes:[{label:'Fixture units'}],layout:'as-built'}]};
 await page.route('**/api/connectors/research/node-scene',route=>{expect(route.request().postDataJSON().maxNodes).toBe(1000000);return route.fulfill({json:{spec,execution:{route:'codex:fixture',effort:'low',runs:1,createdAt:'2026-11-13T00:00:00Z'}}});});
 await page.route('**/api/connectors/research/engines**',route=>route.fulfill({json:{scope:{},engines:[{id:'codex',name:'Codex',label:'Codex',installed:true,authenticated:true,health:'healthy',displayOnly:false,disabled:false,models:[{id:'fixture-model',name:'Fixture model',label:'Fixture model',efforts:['low'],defaultEffort:'low'}]}]}}));
 await page.goto('/dashboard/neural-map');const build=page.getByRole('region',{name:'Build',exact:true});
 const box=build.getByLabel('What should the nodes build?');await expect(box).toBeVisible({timeout:40000});await openBuild(page);await build.getByLabel('Node limit').fill('1000000');await box.fill('Synthetic million-node renderer qualification');await box.press('Enter');
 await build.getByRole('group',{name:'Build with a model'}).getByRole('button',{name:'Build scene'}).click();
 await expect(page.getByTestId('node-engine').getByTestId('node-count')).toContainText('1,000,000 nodes',{timeout:60000});
 await expect(page.getByRole('button',{name:'Fit map',exact:true})).toBeEnabled({timeout:60000});await page.getByRole('button',{name:'Fit map',exact:true}).click();
 const lit=async()=>{const shot=await page.screenshot({clip:{x:300,y:220,width:1100,height:310}});return page.evaluate(async bytes=>{const image=await createImageBitmap(new Blob([new Uint8Array(bytes)],{type:'image/png'}));const canvas=new OffscreenCanvas(image.width,image.height);const context=canvas.getContext('2d')!;context.drawImage(image,0,0);const data=context.getImageData(0,0,image.width,image.height).data;let count=0;for(let i=0;i<data.length;i+=4)if(data[i]>150&&data[i+1]>110&&data[i+2]<120)count++;return count;},[...shot]);};
 await expect.poll(lit,{timeout:60000,message:'Million-node geometry must actually be visible, not only counted'}).toBeGreaterThan(3000);
 await page.screenshot({path:info.outputPath('synthetic-million-node-build.png')});
});
