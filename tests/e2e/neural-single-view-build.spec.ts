import {test,expect} from '@playwright/test';
import { loadMap } from './helpers/neuralMapBar';
test('Build arranges and adds nodes in the original map canvas with existing links and automatic record context',async({page})=>{
 test.setTimeout(90000);let requests=0;
 // Every canvas that was ever put on the map's stage, also one that left again at once.
 await page.addInitScript(()=>{const seen=new Set<Node>();(window as any).__stageCanvases=()=>seen.size;new MutationObserver(records=>{for(const record of records)for(const node of record.addedNodes)if(node instanceof Element&&(record.target as Element).closest?.('[data-neural-stage]'))for(const canvas of [node,...node.querySelectorAll('canvas')])if(canvas instanceof HTMLCanvasElement)seen.add(canvas);}).observe(document,{childList:true,subtree:true});});
 await page.addInitScript(()=>{(window as any).__sharedMapDraws=0;for(const prototype of [WebGLRenderingContext.prototype,WebGL2RenderingContext.prototype])for(const name of ['drawArrays','drawElements']){const original=(prototype as any)[name];(prototype as any)[name]=function(...args:any[]){(window as any).__sharedMapDraws++;return original.apply(this,args);};}});
 const seedNodes=['a','b','c'].map((id,index)=>({id,nodeKey:'object:'+id,sourceId:'synthetic',kind:'entity',label:id,weight:.5,x:index*150,y:index%2*80,z:0,metadata:{canonicalObjectId:'canonical-'+id,objectType:'person'}}));
 const edges=[{id:'ab',sourceNodeKey:'object:a',targetNodeKey:'object:b',relation:'reported_link',weight:.5},{id:'bc',sourceNodeKey:'object:b',targetNodeKey:'object:c',relation:'reported_link',weight:.5}];
 await page.route('**/api/world-memory/graph-v2**',route=>route.fulfill({json:{graph:{graphRevision:1,queryFingerprint:'single-view',policyFingerprint:'investigative',seedNodes,contextNodes:[],edges,counts:{returnedSeeds:3,returnedContext:0,returnedNodes:3,returnedEdges:2,totalMatchingSeeds:3,hasMore:false,supportingSources:1,seedClassificationExact:true}},diagnostics:{integrity:'sparse'},quality:{connectivity:'connected'}}}));
 await page.route('**/api/connectors/research/node-scene',async route=>{requests++;const body=route.request().postDataJSON();expect(body.useMemory).toBe(true);expect(body.previousMemoryIds.sort()).toEqual(['canonical-a','canonical-b','canonical-c']);expect(body.previousScene.points).toHaveLength(3);expect(body.previousScene.links).toHaveLength(2);const spec=body.previousScene;
  await route.fulfill({json:{spec:{...spec,title:'Record flow with an annotation',points:[...spec.points,{id:'annotation',label:'Synthetic annotation',group:spec.groups[0].id,at:[80,120,40],details:[['Basis','Illustrative annotation']]}]},memoryRecordIds:body.previousMemoryIds,evidence:body.previousMemoryIds.map((id:string)=>({id,title:id}))}});
 });
 await page.goto('/dashboard/neural-map');await loadMap(page).click();
 const canvas=page.locator('[data-neural-stage] canvas');await expect(canvas).toHaveCount(1);await expect(canvas).toBeVisible();const original=await canvas.elementHandle();
 const controls=page.getByRole('group',{name:'Arrange nodes'});await expect(controls).toBeVisible({timeout:30000});await expect(page.getByRole('button',{name:'Return to records',exact:true})).toHaveCount(0);
 await controls.getByRole('button',{name:'By type',exact:true}).click();expect(await canvas.evaluate((node,prior)=>node===prior,original)).toBe(true);await expect(page.locator('[data-neural-stage] canvas')).toHaveCount(1);
 expect(await page.evaluate(()=>(window as any).__stageCanvases()),'one load makes one canvas').toBe(1);
 await controls.getByRole('button',{name:'As connected',exact:true}).click();
 const build=page.getByRole('region',{name:'Build',exact:true});await build.getByLabel('What should the nodes build?').fill('Arrange the loaded records into a flow and add a clearly illustrative annotation');await build.getByRole('button',{name:'Build',exact:true}).click();await build.getByRole('button',{name:'Build scene',exact:true}).click();
 await expect(page.getByTestId('node-count')).toContainText('4 nodes',{timeout:30000});await expect(canvas).toHaveCount(1);expect(await canvas.evaluate((node,prior)=>node===prior,original)).toBe(true);expect(requests).toBe(1);await expect(build.getByRole('alert')).toHaveCount(0);
 await page.getByRole('button',{name:'Fit map',exact:true}).click();await build.getByRole('button',{name:'Collapse Build'}).click();await page.waitForTimeout(800);await page.screenshot({path:'/private/tmp/ge-single-map-build-browser.png'});
 await page.mouse.move(4,4);await page.waitForTimeout(3500);const idle=await page.evaluate(()=>(window as any).__sharedMapDraws);await page.waitForTimeout(700);expect(await page.evaluate(()=>(window as any).__sharedMapDraws),'A completed shared Build settles back to idle').toBe(idle);
 await page.getByRole('button',{name:'Collapse Sidebar',exact:true}).click();expect(await canvas.evaluate((node,prior)=>node===prior,original)).toBe(true);await expect(canvas).toHaveCount(1);
});

test('the camera that frames By type is not the one the map opens with',async({page})=>{
 test.setTimeout(90000);
 const types=['person','organization','event','place','topic'];
 const seedNodes=Array.from({length:40},(_,index)=>({id:'r'+index,nodeKey:'object:r'+index,sourceId:'synthetic',kind:'entity',label:'Synthetic record '+index,weight:.5,metadata:{canonicalObjectId:'canonical-r'+index,objectType:types[index%types.length]}}));
 const edges=Array.from({length:39},(_,index)=>({id:'e'+index,sourceNodeKey:'object:r'+Math.floor(index/3),targetNodeKey:'object:r'+(index+1),relation:'reported_link',weight:.5}));
 await page.route('**/api/world-memory/graph-v2**',route=>route.fulfill({json:{graph:{graphRevision:1,queryFingerprint:'arrangement-camera',policyFingerprint:'investigative',seedNodes,contextNodes:[],edges,counts:{returnedSeeds:40,returnedContext:0,returnedNodes:40,returnedEdges:39,totalMatchingSeeds:40,hasMore:false,supportingSources:1,seedClassificationExact:true}},diagnostics:{integrity:'sparse'},quality:{connectivity:'connected'}}}));
 await page.goto('/dashboard/neural-map');await loadMap(page).click();
 const pose=()=>page.evaluate(()=>JSON.stringify(JSON.parse(localStorage.getItem('neural-map-view-preferences-v1')||'[]').find((item:any)=>item.camera)?.camera||null));
 const restored=()=>page.evaluate(()=>JSON.stringify((performance.getEntriesByName('memory:camera-restored').at(-1) as any)?.detail?.position||null));
 const controls=page.getByRole('group',{name:'Arrange nodes'});await expect(controls).toBeVisible({timeout:30000});
 await expect.poll(pose).not.toBe('null');await page.waitForTimeout(2500);
 const opening=await pose();await page.getByRole('button',{name:'Zoom In',exact:true}).click();await expect.poll(pose).not.toBe(opening);await page.waitForTimeout(1000);
 const own=await pose();
 // By type frames its own rows, and the operator moves the camera there: neither replaces the map's own view.
 await controls.getByRole('button',{name:'By type',exact:true}).click();await page.waitForTimeout(2800);
 await page.getByRole('button',{name:'Zoom Out',exact:true}).click();await page.waitForTimeout(2500);expect(await pose()).toBe(own);
 // Leaving the map puts the records back first; the camera of By type is not saved on the way out. The map rests, unseen,
 // for some minutes and then ends.
 await page.getByRole('link',{name:'Notepad',exact:true}).or(page.getByRole('button',{name:'Notepad',exact:true})).first().click();await expect(page.locator('[data-neural-stage]')).toBeHidden();expect(await pose()).toBe(own);
 await page.goto('/dashboard/neural-map');await expect(controls).toBeVisible({timeout:30000});await page.waitForTimeout(2500);expect(await pose()).toBe(own);
 await expect.poll(restored).toBe(JSON.stringify(JSON.parse(own).position));
 // Back in "As connected", a move is kept again.
 await page.getByRole('button',{name:'Zoom Out',exact:true}).click();await expect.poll(pose).not.toBe(own);
});
