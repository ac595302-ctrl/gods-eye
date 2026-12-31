import {test,expect,type Page} from '@playwright/test';
import { expectNodeLimit, setNodeLimit } from './helpers/neuralMapBar';
// Load all / Select from Unified Memory under the empty map's Load button (owner, 26 Nov 2026).
// Production-build Neural Map fixture with synthetic routed pages; captures are browser-fixture captures.

// Set NM_LOAD_FIXTURE_PAGE=neural-app-styles.html to include the shipped global styles in production captures.
const fixturePage=`/tests/e2e/fixtures/${process.env.NM_LOAD_FIXTURE_PAGE||'neural-audit.html'}`;
type Fixture={total:number;gateAt?:number;requests:{cursor:string|null}[];release:()=>void};
async function routeMemory(page:Page,total:number,gateAt?:number,edgesOnlyFromScan=false):Promise<Fixture>{
 let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;});
 const fixture:Fixture={total,gateAt,requests:[],release};
 await page.route('**/api/**',async route=>{
  const request=route.request(),url=new URL(request.url());
  if(url.pathname==='/api/config/upload-limits')return route.fulfill({json:{jsonBodyLimitBytes:8*1024*1024,parseDocumentMaxBytes:4*1024*1024}});
  if(url.pathname==='/api/world-memory/revision')return route.fulfill({json:{graphRevision:1}});
  if(url.pathname==='/api/world-memory/graph-edges')return route.fulfill({json:{edges:[],graphRevision:1}});
  if(url.pathname==='/api/world-memory/objects'&&url.searchParams.get('includeTotal')==='1'&&url.searchParams.get('limit')==='1')
   return route.fulfill({json:{objects:[],relations:[],total,hasMore:total>0,graphRevision:1,policyProfile:'investigative',policyFingerprint:'fixture'}});
  if(url.pathname==='/api/world-memory/graph-v2'){
   const body=request.method()==='POST'?request.postDataJSON():null;
   const cursor:string|null=(body?.cursor??url.searchParams.get('cursor'))||null,limit=Math.min(1200,Number(body?.limit??url.searchParams.get('limit')??1200));
   const index=fixture.requests.push({cursor})-1;
   if(gateAt!==undefined&&index>=gateAt)await gate;
   const offset=cursor?Number(cursor.slice(1)):0,end=Math.min(total,offset+limit);
   const nodes=Array.from({length:end-offset},(_,i)=>{const n=offset+i;return {id:'r'+n,nodeKey:'object:r'+n,sourceId:'fixture-source-'+(n%40),label:`Synthetic record ${n}`,kind:n%5?'evidence':'entity',weight:.6,metadata:{canonicalObjectId:'r'+n,objectType:n%5?'document':'concept',recordType:n%5?'evidence':'entity',summary:'Synthetic load-all fixture record.'}};});
   const edges=nodes.slice(1).filter((_,i)=>i%3===0).map((node,i)=>({id:'e'+node.id,sourceNodeKey:nodes[i*3].nodeKey,targetNodeKey:node.nodeKey,relation:'mentions',weight:.8,metadata:{label:'mentions',status:'draft'}}));
   const more=end<total;
   return route.fulfill({json:{graph:{graphRevision:1,queryFingerprint:'fixture',policyFingerprint:'investigative',cursor:more?'p'+end:undefined,seedNodes:nodes,contextNodes:[],edges:edgesOnlyFromScan?[]:edges,
    counts:{totalMatchingSeeds:null,returnedSeeds:nodes.length,returnedContext:0,returnedNodes:nodes.length,returnedEdges:edgesOnlyFromScan?0:edges.length,remainingSeeds:null,hasMore:more,supportingSources:40,seedClassificationExact:true},
    diagnostics:{integrity:'healthy',returnedNodes:nodes.length,returnedEdges:edgesOnlyFromScan?0:edges.length},quality:{connectivity:'connected'}}}});
  }
  if(url.pathname.startsWith('/api/ai/'))return route.fulfill({status:503,json:{error:'Fixture provider unavailable'}});
  return route.fulfill({json:{settings:{},entries:[],entities:[],connections:[],sources:[],projects:[],artifacts:[],runs:[],objects:[],relations:[],total:0,hasMore:false}});
 });
 // Read the real camera through three.js's devtools hook: the last camera each renderer drew with.
 await page.addInitScript(()=>{
  const hook=new EventTarget();(window as any).__THREE_DEVTOOLS__=hook;
  hook.addEventListener('observe',event=>{const renderer=(event as CustomEvent).detail;if(!renderer?.isWebGLRenderer)return;const render=renderer.render.bind(renderer);
   renderer.render=(scene:unknown,camera:any)=>{
    if((window as any).__layoutProbe){
     const geometry=(scene as any).children.find((item:any)=>item.name==='neural-tokens'||item.isPoints)?.geometry;
     (window as any).__layoutProbe.drawn=geometry?.instanceCount??geometry?.attributes.position.count;
    }
    if((window as any).__readNeuralLine){
     const line=(scene as any).children.find((object:any)=>object.isLineSegments)?.geometry?.attributes?.position;
     if(line?.count===2)(window as any).__neuralOnlyEdge=Array.from(line.array);
    }
    (window as any).__neuralCamera=camera;(window as any).__neuralFrames=((window as any).__neuralFrames||0)+1;return render(scene,camera);};});
 });
 return fixture;
}
const pose=(page:Page)=>page.evaluate(()=>{const camera=(window as any).__neuralCamera;if(!camera)return null;camera.updateMatrixWorld();const m=camera.matrixWorld.elements;
 return {camera:camera.uuid,frames:(window as any).__neuralFrames,position:[camera.position.x,camera.position.y,camera.position.z].map(v=>Math.round(v*100)/100),direction:[-m[8],-m[9],-m[10]].map(v=>Math.round(v*1000)/1000)};});
async function settledPose(page:Page){
 const view=async()=>{const value=await pose(page);return value&&{camera:value.camera,frames:value.frames,key:JSON.stringify([value.position,value.direction])};};
 let previous=await view();
 for(let i=0;i<40;i++){await page.waitForTimeout(250);const next=await view();if(next&&previous&&next.key===previous.key&&next.camera===previous.camera){const [position,direction]=JSON.parse(next.key);return {camera:next.camera,frames:next.frames,position,direction};}previous=next;}
 throw new Error('camera did not settle');
}
const nodesStat=(page:Page)=>page.locator('.neural-header-stats').getByText('Nodes',{exact:true}).locator('..');

test('empty map offers Load all and Select; Select opens the header Library catalog',async({page},info)=>{
 const fixture=await routeMemory(page,6000);
 await page.setViewportSize({width:1500,height:1000});await page.goto(fixturePage);
 const load=page.getByRole('button',{name:/Load up to [0-9,]+ nodes/}),all=page.getByRole('button',{name:'Load all of Unified Memory'}),select=page.getByRole('button',{name:'Select from Unified Memory'});
 for(const button of [load,all,select])await expect(button).toBeVisible();
 const [primary,first,second,island]=await Promise.all([load.boundingBox(),all.boundingBox(),select.boundingBox(),page.getByRole('region',{name:'Build'}).boundingBox()]);
 expect(first!.y,'directly under the Load button').toBeGreaterThan(primary!.y+primary!.height-1);
 expect(Math.abs(first!.y-second!.y),'one row').toBeLessThan(2);
 if(island)expect(Math.max(first!.y+first!.height,second!.y+second!.height),'above the Build island').toBeLessThanOrEqual(island.y);
 const style=await all.evaluate(node=>{const s=getComputedStyle(node);return {shadow:s.boxShadow,outline:s.outlineStyle};});
 expect(style.shadow==='none'||!/rgba?\((?:34|56|103), ?(?:211|189|232)/.test(style.shadow),'no cyan glow').toBe(true);
 await page.screenshot({path:info.outputPath('browser-fixture-empty-map-load-actions-1500.png')});
 await select.click();
 const dialog=page.getByRole('dialog',{name:'Choose from your library'});await expect(dialog).toBeVisible();
 await page.keyboard.press('Escape');await expect(dialog).toHaveCount(0);
 await page.getByRole('button',{name:'Browse library'}).click();await expect(dialog).toBeVisible();await expect(page.getByRole('dialog')).toHaveCount(1);
 await page.keyboard.press('Escape');await expect(dialog).toHaveCount(0);
 expect(fixture.requests.length,'opening the catalog loads no graph').toBe(0);
 for(const width of [900,740]){await page.setViewportSize({width,height:800});await expect(all).toBeVisible();await expect(select).toBeVisible();
  const [a,b]=await Promise.all([all.boundingBox(),select.boundingBox()]);expect(a!.x+a!.width).toBeLessThanOrEqual(width);expect(b!.x+b!.width).toBeLessThanOrEqual(width);
  await page.screenshot({path:info.outputPath(`browser-fixture-empty-map-load-actions-${width}.png`)});}
});

test('Load all pages through with the server count, raises the cap and keeps the camera',async({page},info)=>{
 const fixture=await routeMemory(page,6000,1);
 await page.setViewportSize({width:1500,height:1000});await page.goto(fixturePage);
 await page.getByRole('button',{name:'Load all of Unified Memory'}).click();
 await expectNodeLimit(page,'10000');
 await expect(nodesStat(page)).toHaveText(/^Nodes1,?200$/);
 const status=page.locator('.neural-load-all-status');
 await expect(status).toContainText(/Loading all: 1,200 of 6,000 records/i);
 await expect(page.getByRole('button',{name:'Stop loading'})).toBeVisible();
 await expect(status.getByRole('button')).toHaveCount(0);
 await page.screenshot({path:info.outputPath('browser-fixture-load-all-in-progress.png')});
 // Move the camera by real input on the first page, then let the remaining pages arrive.
 const canvas=page.locator('canvas');await expect(canvas).toBeVisible();const firstPage=await settledPose(page);
 const box=(await canvas.boundingBox())!;
 // The drag starts on the name of a record: names lie over the map, and the map must move there too (23 Dec 2026).
 const name=page.locator('.neural-focus-labels button').filter({hasText:'Synthetic record'}).first();await expect(name).toBeVisible();const at=(await name.boundingBox())!,from={x:at.x+at.width/2,y:at.y+at.height/2};
 await page.mouse.move(from.x,from.y);await page.mouse.down();await page.mouse.move(from.x+box.width*.12,from.y+box.height*.1,{steps:8});await page.mouse.up();
 const moved=await settledPose(page);
 expect(moved.position,'a drag from a name moves the camera').not.toEqual(firstPage.position);
 const over=(await name.boundingBox())!;await page.mouse.move(over.x+over.width/2,over.y+over.height/2);await page.mouse.wheel(0,240);
 const before=await settledPose(page);expect(before.position,'the wheel over a name zooms the map').not.toEqual(moved.position);
 fixture.release();
 await expect(status).toContainText(/All 6,000 records loaded/i,{timeout:30_000});
 await expect(nodesStat(page)).toHaveText(/^Nodes6,?000$/);
 expect(fixture.requests.map(item=>item.cursor)).toEqual([null,'p1200','p2400','p3600','p4800']);
 const after=await settledPose(page);
 // 6,000 records draw in the batched overview (over 2,000): a new renderer and camera that must start at the old pose.
 expect(after.camera,'the overview renderer drew the final frames').not.toBe(before.camera);
 expect(after.frames).toBeGreaterThan(before.frames);
 expect(after.position,'camera position unchanged across pages and the renderer switch').toEqual(before.position);
 expect(after.direction,'camera direction unchanged').toEqual(before.direction);
 await expect(page.getByRole('button',{name:'Load next',exact:true})).toHaveCount(0);
 await page.screenshot({path:info.outputPath('browser-fixture-load-all-done-6000.png')});
});

test('Stop keeps the loaded records and sends no further pages',async({page})=>{
 const fixture=await routeMemory(page,6000,2);
 await page.setViewportSize({width:1500,height:1000});await page.goto(fixturePage);
 await page.getByRole('button',{name:'Load all of Unified Memory'}).click();
 const status=page.locator('.neural-load-all-status');
 await expect(status).toContainText(/2,400 of 6,000/);
 await expect.poll(()=>fixture.requests.length).toBe(3);
 await page.getByRole('button',{name:'Stop loading'}).click();
 await expect(status).toContainText(/Stopped: 2,400 of 6,000 records kept/i);
 fixture.release();await page.waitForTimeout(1500);
 expect(fixture.requests.length).toBe(3);
 await expect(nodesStat(page)).toHaveText(/^Nodes2,?400$/);
 await expect(page.getByRole('button',{name:'Reload map'})).toBeEnabled();
 const retry=page.getByRole('button',{name:'Retry connections'});
 await expect(retry).toBeEnabled();
 await retry.click();
 await expect(retry).toHaveCount(0);
 expect(fixture.requests.length).toBe(3);
});

test('raising the limit continues a full page and retains every loaded record after the last cursor',async({page})=>{
 const fixture=await routeMemory(page,2400);
 await page.setViewportSize({width:1500,height:1000});await page.goto(fixturePage);
 await setNodeLimit(page,'1200');
 await page.getByRole('button',{name:'Load map',exact:true}).click();
 await expect(nodesStat(page)).toHaveText(/^Nodes1,?200$/);
 await setNodeLimit(page,'5000');
 await expect(nodesStat(page)).toHaveText(/^Nodes2,?400$/);
 await expect(page.getByRole('button',{name:'Reload map',exact:true})).toBeEnabled();
 await setNodeLimit(page,'10000');
 await expectNodeLimit(page,'10000');
 await expect(nodesStat(page)).toHaveText(/^Nodes2,?400$/);
 expect(fixture.requests.map(item=>item.cursor)).toEqual([null,'p1200']);
});

test('a partially consumed last page is resumable when the map limit grows',async({page})=>{
 test.setTimeout(60000);
 const fixture=await routeMemory(page,5021);
 await page.setViewportSize({width:1500,height:1000});await page.goto(fixturePage);
 await setNodeLimit(page,'5000');
 await page.getByRole('button',{name:'Load map',exact:true}).click();
 for(const count of [1200,2400,3600,4800]){
  await expect(nodesStat(page)).toHaveText(new RegExp('^Nodes'+count.toLocaleString('en-US').replace(',',',?')+'$'));
  await page.getByRole('button',{name:'Load next',exact:true}).click();
 }
 await expect(nodesStat(page)).toHaveText(/^Nodes5,?000$/);
 await expect(page.getByText('Limit reached',{exact:true})).toBeVisible();
 await setNodeLimit(page,'10000');
 await expect(nodesStat(page)).toHaveText(/^Nodes5,?021$/);
 expect(fixture.requests.map(item=>item.cursor)).toEqual([null,'p1200','p2400','p3600','p4800','p4800']);
 await expect(page.getByText('Limit reached',{exact:true})).toHaveCount(0);
});

test('more records than the map holds: says so before loading, and Cancel loads nothing',async({page},info)=>{
 const fixture=await routeMemory(page,125000);
 await page.setViewportSize({width:1500,height:1000});await page.goto(fixturePage);
 await page.getByRole('button',{name:'Load all of Unified Memory'}).click();
 const confirm=page.getByRole('group',{name:'Load all of Unified Memory'});
 await expect(confirm).toContainText('Unified Memory holds 125,000 records. The map shows up to 100,000 at once.');
 await expect(confirm.getByRole('button',{name:'Load 100,000 records'})).toBeVisible();
 await page.screenshot({path:info.outputPath('browser-fixture-load-all-over-capacity.png')});
 expect(fixture.requests.length).toBe(0);
 await confirm.getByRole('button',{name:'Cancel'}).click();
 await expect(page.getByRole('button',{name:'Load all of Unified Memory'})).toBeVisible();
 expect(fixture.requests.length).toBe(0);
});

test('Load all scans the final endpoints once and groups links returned only by connection pages', async ({page})=>{
 test.setTimeout(60000);
 const fixture=await routeMemory(page,6000,1,true);
 const batches:string[][]=[];
 await page.route('**/api/world-memory/graph-edges**',async route=>{
  const ids=route.request().postDataJSON().objectIds as string[];
  batches.push(ids);
  if(batches.length===2)await new Promise(resolve=>setTimeout(resolve,175));
  const edges=[0,200,5800].filter(i=>ids.includes('r'+i)).map(i=>({
   id:'scan-'+i,sourceNodeKey:'object:r'+i,targetNodeKey:'object:r'+(i+1),relation:'mentions',weight:.8,metadata:{label:'mentions',status:'draft'},
  }));
  await route.fulfill({json:{edges,graphRevision:1}});
 });
 await page.setViewportSize({width:1500,height:1000});
 await page.goto(fixturePage);
 await page.getByRole('button',{name:'Load all of Unified Memory'}).click();
 await expect.poll(()=>fixture.requests.length).toBe(2);
 await expect(nodesStat(page)).toHaveText(/^Nodes1,?200$/);
 await expect(page.getByRole('button',{name:'Retry connections'})).toHaveCount(0);
 expect(batches).toHaveLength(0);
 fixture.release();
 await expect(page.locator('[data-structure="1"] .neural-area-count')).toHaveAttribute('data-members','6',{timeout:30000});
 await expect(page.locator('[data-structure="0"] .neural-area-count')).toHaveAttribute('data-members','5994');
 expect(batches).toHaveLength(30);
 expect(new Set(batches.flat()).size).toBe(6000);
});

test('a dense record and its link share one inspector and keep keyboard Back to areas',async({page})=>{
 test.setTimeout(60_000);
 await routeMemory(page,6000,undefined,true);
 await page.route('**/api/world-memory/graph-edges**',async route=>{
  const present=route.request().postDataJSON().objectIds.includes('r0');
  await route.fulfill({json:{graphRevision:1,edges:present?[{
   id:'only-pair',sourceNodeKey:'object:r0',targetNodeKey:'object:r1',relation:'mentions',
   weight:.8,metadata:{label:'mentions',status:'draft'},
  }]:[]}});
 });
 await page.setViewportSize({width:1500,height:1000});
 await page.goto(fixturePage);
 await page.evaluate(()=>{(window as any).__readNeuralLine=true;});
 await page.getByRole('button',{name:'Load all of Unified Memory'}).click();
 const area=page.locator('[data-structure="1"] .neural-area-count');
 await expect(area).toHaveAttribute('data-members','2',{timeout:30_000});
 const initial=await settledPose(page);
 const list=page.getByRole('region',{name:'Records in map area'});
 const node=page.getByTestId('neural-map-selected-node-panel');
 const link=page.getByRole('complementary',{name:'Connection details'});
 const back=page.getByRole('button',{name:'Back to areas'});
 const saved=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('neural-map-view-preferences-v1')||'[]').at(-1)?.selectedNodeId);
 await area.press('Enter');
 await list.getByRole('button',{name:'Zoom to Synthetic record 0',exact:true}).press('Enter');
 await expect(node).toContainText('Synthetic record 0');
 await expect(back).toBeVisible();
 await expect.poll(saved).toBe('object:r0');
 await settledPose(page);
 // Click the actual WebGL edge away from its endpoint, label and reader.
 // The only line is long and may cross the near plane, so project in 3D.
 const target=await page.evaluate(()=>{
  const camera=(window as any).__neuralCamera;
  const edge=(window as any).__neuralOnlyEdge;
  const canvas=document.querySelector('[data-renderer="batched-overview"] canvas')!;
  const rect=canvas.getBoundingClientRect();
  const a=camera.position.clone().fromArray(edge,0),b=camera.position.clone().fromArray(edge,3);
  for(let i=1;i<=200;i++){
   const p=a.clone().lerp(b,i/1000).project(camera);
   const x=rect.left+(1+p.x)*rect.width/2,y=rect.top+(1-p.y)*rect.height/2;
   const radius=Math.hypot(p.x*rect.width/2,p.y*rect.height/2);
   if(Math.abs(p.z)<1 && radius>36 && radius<160 && document.elementFromPoint(x,y)===canvas)return {x,y};
  }
  throw Error('Expected a visible segment of the selected pair.');
 });
 await page.mouse.click(target.x,target.y);
 await expect(node).toHaveCount(0);
 await expect(link).toContainText('Synthetic record 1');
 if(process.env.NEURAL_FIXTURE_RESULTS_DIR)await page.screenshot({path:process.env.NEURAL_FIXTURE_RESULTS_DIR+'/dense-link-inspect.png'});
 await expect(back).toBeVisible();
 await expect.poll(saved).toBeNull();
 await link.getByRole('button',{name:'Fit both'}).press('Enter');
 const bothVisible=()=>page.evaluate(()=>{
   const camera=(window as any).__neuralCamera, edge=(window as any).__neuralOnlyEdge;
   const rect=document.querySelector('[data-renderer="batched-overview"] canvas')!.getBoundingClientRect();
   const right=document.querySelector('.neural-connection-details')?.getBoundingClientRect().left??rect.right;
   return [0,3].every(offset=>{
    const p=camera.position.clone().fromArray(edge,offset).project(camera);
    const x=rect.left+(1+p.x)*rect.width/2,y=rect.top+(1-p.y)*rect.height/2;
    return Math.abs(p.z)<1 && x>rect.left+30 && x<right-30 && y>rect.top+78 && y<rect.bottom-51;
   });
 });
 await settledPose(page);
 await expect.poll(bothVisible).toBe(true);
 if(process.env.NEURAL_FIXTURE_RESULTS_DIR)await page.screenshot({path:process.env.NEURAL_FIXTURE_RESULTS_DIR+'/dense-pair.png'});
 await page.setViewportSize({width:940,height:730});
 await settledPose(page);
 await expect.poll(bothVisible).toBe(true);
 await page.setViewportSize({width:635,height:740});
 const restore=page.getByRole('button',{name:'Show connection',exact:true});
 await expect(restore).toBeFocused();
 await settledPose(page);
 await expect(back).toBeVisible();
 await expect.poll(bothVisible).toBe(true);
 if(process.env.NEURAL_FIXTURE_RESULTS_DIR)await page.screenshot({path:process.env.NEURAL_FIXTURE_RESULTS_DIR+'/dense-pair-small.png'});
 await restore.press('Enter');
 await expect(link.getByRole('button',{name:'Close connection details'})).toBeFocused();
 await page.setViewportSize({width:1500,height:1000});
 await settledPose(page);
 await expect.poll(bothVisible).toBe(true);
 await link.getByRole('button',{name:'Fit both'}).press('Enter');
 await page.keyboard.press('Escape');
 await expect(link).toHaveCount(0);
 await expect(back).toBeFocused();
 await page.keyboard.press('Enter');
 await expect(area).toBeVisible();
 expect((await settledPose(page)).position).toEqual(initial.position);
 // The inspector's explicit relation action and endpoint buttons must
 // perform the same selection swap and never reveal the previous link on close.
 await area.press('Enter');
 await list.getByRole('button',{name:'Zoom to Synthetic record 0',exact:true}).press('Enter');
 await expect(back).toBeVisible();
 await node.locator('.neural-detail-relation').press('Enter');
 await expect(link).toBeVisible();
 await expect(back).toBeVisible();
 await link.getByRole('button',{name:/Synthetic record 1/}).press('Enter');
 await expect(node).toContainText('Synthetic record 1');
 await expect.poll(saved).toBe('object:r1');
 await node.getByRole('button',{name:'Close record details'}).press('Enter');
 await expect(link).toHaveCount(0);
 await expect.poll(saved).toBeNull();
 await back.press('Enter');
 await expect(area).toBeVisible();
});

test('refreshing a changed edition re-reads every loaded page within the same cap',async({page})=>{
 const fixture=await routeMemory(page,2400);
 await page.route('**/api/world-memory/graph-edges**',route=>route.fulfill({json:{edges:[],graphRevision:2}}));
 await page.setViewportSize({width:1500,height:1000});
 await page.goto(fixturePage);
 await page.getByRole('button',{name:'Load all of Unified Memory'}).click();
 await expect(page.locator('.neural-load-all-status')).toContainText('All 2,400 records loaded');
 const refresh=page.locator('.neural-graph-status').getByRole('button',{name:'Refresh map',exact:true});
 await expect(refresh).toBeVisible();
 await refresh.click();
 await expect.poll(()=>fixture.requests.length).toBe(4);
 await expect(nodesStat(page)).toHaveText(/^Nodes2,?400$/);
 await expect(page.locator('.neural-load-all-status')).toContainText('All 2,400 records loaded');
 await page.getByRole('button',{name:'Reload map',exact:true}).click();
 await expect.poll(()=>fixture.requests.length).toBe(6);
 await expect(nodesStat(page)).toHaveText(/^Nodes2,?400$/);
 expect(fixture.requests.map(row=>row.cursor)).toEqual([null,'p1200',null,'p1200',null,'p1200']);
});

test('a slow final edge page participates in the initial grouping before the scan settles',async({page})=>{
 test.setTimeout(60000);
 await routeMemory(page,6000,undefined,true);
 await page.route('**/api/world-memory/graph-edges**',async route=>{
  const last=route.request().postDataJSON().objectIds.includes('r5800');
  // Cross the 1.5 s progress interval so the final batch is posted as a transition.
  if(last)await new Promise(resolve=>setTimeout(resolve,1700));
  await route.fulfill({json:{graphRevision:1,edges:last?[{
   id:'last-pair',sourceNodeKey:'object:r5800',targetNodeKey:'object:r5801',
   relation:'mentions',weight:.8,metadata:{label:'mentions',status:'draft'},
  }]:[]}});
 });
 await page.setViewportSize({width:1500,height:1000});
 await page.goto(fixturePage);
 await page.getByRole('button',{name:'Load all of Unified Memory'}).click();
 await expect(page.locator('[data-structure="1"] .neural-area-count')).toHaveAttribute('data-members','2',{timeout:30000});
 await expect(page.locator('[data-structure="0"] .neural-area-count')).toHaveAttribute('data-members','5998');
});

async function observeIndexWork(page: Page) {
  await page.addInitScript(() => {
    const stats = { uploads: [] as number[], active: 0 };
    Object.assign(window, { __searchIndexStats: stats });
    const Native = window.Worker;
    window.Worker = class extends Native {
      private indexing = false;
      override postMessage(data: any, transfer?: any) {
        if (Array.isArray(data?.records) && typeof data.generation === 'number') {
          stats.uploads.push(data.records.length);
          if (!this.indexing) { this.indexing = true; stats.active++; }
        }
        super.postMessage(data, transfer);
      }
      override terminate() {
        if (this.indexing) { stats.active--; this.indexing = false; }
        super.terminate();
      }
    };
  });
  return () => page.evaluate(() => (window as any).__searchIndexStats as {uploads: number[]; active: number});
}

test('a retired 6,000-node layout cannot repaint the 5,000-node view',async({page},info)=>{
  await routeMemory(page,6000);
  await page.addInitScript(()=>{
    const probe={held:false,retired:0,drawn:0,release:()=>{}};
    Object.assign(window,{__layoutProbe:probe});
    const Native=window.Worker;
    window.Worker=class extends Native {
      private held=false;
      override postMessage(data:any,transfer?:any){
        if(data?.structure===true&&data.seed?.length===18_000&&!probe.held){
          // Hold an actual worker response, including a copy of the old
          // listener to simulate a callback already queued at cancellation.
          const receive=this.onmessage;
          this.onmessage=event=>{
            this.held=true;
            probe.held=true;
            probe.release=()=>receive?.call(this,event);
          };
        }
        super.postMessage(data,transfer);
      }
      override terminate(){
        if(this.held)probe.retired++;
        super.terminate();
      }
    };
  });
  await page.setViewportSize({width:1500,height:1000});
  await page.goto(fixturePage);
  await page.getByRole('button',{name:'Load all of Unified Memory'}).click();
  await expect.poll(()=>page.evaluate(()=>(window as any).__layoutProbe.held),{timeout:18000}).toBe(true);
  await setNodeLimit(page,'5000');
  await expect(nodesStat(page)).toHaveText(/^Nodes5,?000$/);
  const read=()=>page.evaluate(()=>{
    const {retired,drawn}=(window as any).__layoutProbe;
    return {retired,drawn};
  });
  await expect.poll(read,{timeout:20000}).toEqual({retired:1,drawn:5000});
  await page.evaluate(()=>(window as any).__layoutProbe.release());
  await settledPose(page);
  expect(await read()).toEqual({retired:1,drawn:5000});
  await expect(page.locator('.neural-area-count')).toHaveCount(0);
  await page.screenshot({path:info.outputPath('after-retired-worker.png')});
});

test('blank graph loads skip the local index, focused search builds one and blur retires it', async ({ page }) => {
  const statistics = await observeIndexWork(page);
  await routeMemory(page, 2400);
  await page.setViewportSize({ width: 1500, height: 1000 });
  await page.goto(fixturePage);
  await page.getByRole('button', {name: 'Load all of Unified Memory'}).click();
  await expect(page.locator('.neural-load-all-status')).toContainText('All 2,400 records loaded');
  await expect(page.locator('canvas')).toBeVisible();
  expect(await statistics()).toEqual({uploads: [], active: 0});
  const input = page.getByRole('combobox', { name: 'Search Neural Map' });
  await input.fill('Synthetic record 2300');
  await expect(page.getByRole('option').filter({hasText:'Synthetic record 2300'}).first()).toBeVisible();
  await expect.poll(statistics).toEqual({uploads: [2400], active: 1});
  await input.clear();
  await input.blur();
  await expect.poll(statistics).toEqual({uploads: [2400], active: 0});
});

test('large graph snapshots upgrade, restore exactly and discard interrupted chunks atomically', async ({ page }) => {
  await page.goto('/tests/e2e/fixtures/neural-renderer.html?nodes=16');
  const result = await page.evaluate(async () => {
    const cache = (window as any).neuralFixtureCache;
    const name = 'gods-eye-neural-graph-cache';
    const pause = () => new Promise(resolve => setTimeout(resolve, 50));
    const open = (version?: number) => new Promise<IDBDatabase>((resolve, reject) => {
      const request = version === undefined ? indexedDB.open(name) : indexedDB.open(name, version);
      request.onerror = () => reject(request.error);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('graphs', {keyPath: 'workspaceId'});
        request.result.createObjectStore('metadata', {keyPath: 'workspaceId'});
      };
      request.onsuccess = () => resolve(request.result);
    });
    const makeEntry = (count: number, graphRevision: number) => ({
      graph: {
        nodes: Array.from({length: count}, (_, i) => ({
          id: 'r' + i, nodeKey: 'object:r' + i, label: `Record ${graphRevision}/${i}`,
          kind: 'entity', sourceId: 'source-' + i % 3, weight: .5,
          metadata: {canonicalObjectId: 'r' + i, aliases: ['Saved alias', String(i)], summary: 'Complete evidence projection.'}
        })),
        edges: Array.from({length: Math.floor(count / 3)}, (_, i) => ({
          id: 'e' + i, sourceNodeKey: 'object:r' + i * 3, targetNodeKey: 'object:r' + (i * 3 + 1),
          relation: 'mentions', weight: .8, metadata: {evidence: ['Received evidence'], status: 'draft'}
        })),
      },
      meta: {hasMore: false, totalEligible: count, graphRevision, requestKey: 'scope', queryFingerprint: 'query', policyFingerprint: 'policy'},
      hasLoaded: true,
    });
    const legacy = makeEntry(3, 1);
    const v1 = await open(1);
    await new Promise<void>((resolve, reject) => {
      const tx = v1.transaction(['graphs','metadata'], 'readwrite');
      tx.objectStore('graphs').put({workspaceId: 'legacy', savedAt: 1, entry: legacy});
      tx.objectStore('metadata').put({workspaceId: 'legacy', savedAt: 1, bytes: 1000});
      tx.oncomplete = () => { v1.close(); resolve(); };
      tx.onerror = () => reject(tx.error);
    });
    const identity = {requestKey: 'scope', queryFingerprint: 'query', policyFingerprint: 'policy'};
    const read = (id: string, revision: number) => cache.restoreNeuralGraphSnapshot(id, {...identity, graphRevision: revision});
    const exact = (actual: any, expected: any) => JSON.stringify(actual?.graph) === JSON.stringify(expected.graph)
      && JSON.stringify(actual?.meta) === JSON.stringify(expected.meta);
    const legacyRestored = exact(await read('legacy', 1), legacy);
    const latest = makeEntry(13_000, 2);
    cache.rememberNeuralGraphWorkspace('large', latest);
    const untilRevision = async (id: string, revision: number) => {
      for (let i = 0; i < 100; i++) {
        const restored = await read(id, revision);
        if (restored?.freshness === 'fresh') return restored;
        await pause();
      }
      throw Error('Snapshot did not commit');
    };
    const restored = await untilRevision('large', 2);
    const stored = async (id: string) => {
      const db = await open();
      return new Promise<{version: number; chunks: number; saved: boolean; stored: boolean}>((resolve, reject) => {
        const tx = db.transaction(['graphs','graphChunks','metadata']);
        const graph = tx.objectStore('graphs').get(id);
        const metadata = tx.objectStore('metadata').get(id);
        const chunks = tx.objectStore('graphChunks').getAllKeys(IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER]));
        tx.oncomplete = () => { resolve({version: db.version, chunks: chunks.result.length, saved: Boolean(graph.result), stored: Boolean(metadata.result)}); db.close(); };
        tx.onerror = () => { reject(tx.error); db.close(); };
      });
    };
    const complete = await stored('large');
    const wrongScope = await cache.restoreNeuralGraphSnapshot('large', {...identity, policyFingerprint: 'wrong'});
    const stale = await read('large', 3);
    // The old complete generation must stay readable if a chunk cannot be
    // cloned or stored. Retrying the same replacement must remain possible.
    const replacement = makeEntry(13_000, 3);
    const nativePut = IDBObjectStore.prototype.put;
    let failed = false;
    IDBObjectStore.prototype.put = function(value, key?) {
      if (this.name === 'graphChunks' && value.workspaceId === 'large' && value.index === 1) {
        failed = true;
        throw new DOMException('Synthetic disk capacity failure', 'QuotaExceededError');
      }
      return key === undefined ? nativePut.call(this, value) : nativePut.call(this, value, key);
    };
    try {
      cache.rememberNeuralGraphWorkspace('large', replacement);
      for (let i = 0; i < 100 && !failed; i++) await pause();
    } finally { IDBObjectStore.prototype.put = nativePut; }
    const priorAfterFailure = exact(await read('large', 2), latest);
    const other = makeEntry(5, 4);
    cache.rememberNeuralGraphWorkspace('large', replacement);
    cache.rememberNeuralGraphWorkspace('other', other);
    const retryExact = exact(await untilRevision('large', 3), replacement);
    for (let i = 0; i < 100 && !(await stored('other')).saved; i++) await pause();
    cache.clearNeuralGraphWorkspaceCache();
    const otherExact = exact(await read('other', 4), other);
    // Interrupt a real chunk write before it publishes its metadata, then
    // verify neither the old nor partial new generation can survive Forget.
    let interrupted = false;
    IDBObjectStore.prototype.put = function(value, key?) {
      const request = key === undefined ? nativePut.call(this, value) : nativePut.call(this, value, key);
      if (this.name === 'graphChunks' && value.workspaceId === 'large' && value.index === 1) {
        interrupted = true;
        queueMicrotask(() => cache.forgetNeuralGraphWorkspace('large'));
      }
      return request;
    };
    try {
      cache.rememberNeuralGraphWorkspace('large', makeEntry(13_000, 4));
      for (let i = 0; i < 100 && !interrupted; i++) await pause();
    } finally { IDBObjectStore.prototype.put = nativePut; }
    const forgotten = await stored('large');
    const absent = await read('large', 4);
    const otherStillPresent = exact(await read('other', 4), other);
    cache.rememberNeuralGraphWorkspace('eviction-target', replacement);
    await untilRevision('eviction-target', 3);
    for (let i = 0; i < 8; i++) cache.rememberNeuralGraphWorkspace('new-' + i, makeEntry(2, i));
    for (let i = 0; i < 100 && (await stored('eviction-target')).saved; i++) await pause();
    const evicted = await stored('eviction-target');
    cache.clearNeuralGraphWorkspaceCache();
    return {legacyRestored, exact: exact(restored, latest), complete, wrongScope: wrongScope === null, stale: stale?.freshness,
      failed, priorAfterFailure, retryExact, otherExact, otherStillPresent, evicted,
      interrupted, forgotten, absent: absent === null, cachedItems: cache.neuralGraphCacheUsage().items};
  });
  expect(result.legacyRestored).toBe(true);
  expect(result.exact).toBe(true);
  expect(result.complete).toMatchObject({version: 2, saved: true, stored: true});
  expect(result.complete.chunks).toBeGreaterThan(1);
  expect(result.wrongScope).toBe(true);
  expect(result.stale).toBe('stale-revision');
  expect(result.failed).toBe(true);
  expect(result.priorAfterFailure).toBe(true);
  expect(result.retryExact).toBe(true);
  expect(result.otherExact).toBe(true);
  expect(result.otherStillPresent).toBe(true);
  expect(result.interrupted).toBe(true);
  expect(result.forgotten).toEqual({version: 2, chunks: 0, saved: false, stored: false});
  expect(result.evicted).toEqual({version: 2, chunks: 0, saved: false, stored: false});
  expect(result.absent).toBe(true);
  expect(result.cachedItems).toBe(0);
});

test('a second window holding the v1 graph cache does not disable snapshots after upgrade resumes', async ({page}) => {
  const oldPage = await page.context().newPage();
  await oldPage.goto('/tests/e2e/fixtures/neural-renderer.html?nodes=16');
  await oldPage.evaluate(() => new Promise<void>((resolve, reject) => {
    const request = indexedDB.open('gods-eye-neural-graph-cache', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('graphs', {keyPath:'workspaceId'});
      request.result.createObjectStore('metadata', {keyPath:'workspaceId'});
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      (window as any).__oldGraphDb = request.result;
      const tx = request.result.transaction(['graphs', 'metadata'], 'readwrite');
      for (const workspaceId of ['blocked-v1', 'forgotten-v1']) {
        tx.objectStore('graphs').put({workspaceId, savedAt:1,
          entry:{graph:{nodes:[{id:'retained-v1'}],edges:[]},meta:{requestKey:'scope',graphRevision:5,hasMore:false,totalEligible:1},hasLoaded:true}});
        tx.objectStore('metadata').put({workspaceId, savedAt:1, bytes:1000});
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    };
  }));
  await page.goto('/tests/e2e/fixtures/neural-renderer.html?nodes=16');
  const read = () => page.evaluate(() => (window as any).neuralFixtureCache.restoreNeuralGraphSnapshot('blocked-v1', {requestKey:'scope',graphRevision:5}));
  expect(await read()).toBeNull();
  await page.evaluate(() => (window as any).neuralFixtureCache.forgetNeuralGraphWorkspace('forgotten-v1'));
  await oldPage.evaluate(() => (window as any).__oldGraphDb.close());
  await expect.poll(read).toMatchObject({freshness:'fresh',graph:{nodes:[{id:'retained-v1'}],edges:[]}});
  const forgotten = await page.evaluate(async () => {
    const cache = (window as any).neuralFixtureCache;
    const restored = await cache.restoreNeuralGraphSnapshot('forgotten-v1', {requestKey:'scope'});
    const disk = await new Promise<boolean>((resolve,reject) => {
      const request = indexedDB.open('gods-eye-neural-graph-cache', 2);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result, tx = db.transaction(['graphs','metadata']);
        const graph = tx.objectStore('graphs').get('forgotten-v1');
        const meta = tx.objectStore('metadata').get('forgotten-v1');
        tx.oncomplete = () => { resolve(Boolean(graph.result || meta.result)); db.close(); };
        tx.onerror = () => { reject(tx.error); db.close(); };
      };
    });
    return {restored, disk};
  });
  expect(forgotten).toEqual({restored:null,disk:false});
  await oldPage.close();
});

// Opt-in measurement (NM_LOAD_MEASURE=1): client-side cost of Load all over routed synthetic pages in the production
// build. Server read time is not included (pages are answered by the route at once).
for(const total of [10_000,50_000])test(`measure Load all at ${total} synthetic records`,async({page},info)=>{
 test.skip(process.env.NM_LOAD_MEASURE!=='1','measurement only');
 test.setTimeout(600_000);
 const indexWork=await observeIndexWork(page);
 await routeMemory(page,total);
 await page.setViewportSize({width:1500,height:1000});await page.goto(fixturePage);
 await page.evaluate(()=>{(window as any).__longTasks=[];new PerformanceObserver(list=>{for(const entry of list.getEntries())(window as any).__longTasks.push(entry.duration);}).observe({type:'longtask',buffered:false});});
 const cdp=await page.context().newCDPSession(page);await cdp.send('Performance.enable');
 const heap=async()=>{await cdp.send('HeapProfiler.collectGarbage');const metrics=(await cdp.send('Performance.getMetrics')).metrics;return Math.round((metrics.find(m=>m.name==='JSHeapUsedSize')!.value)/1048576);};
 const heapBefore=await heap();
 if(process.env.NM_DEV_PROFILE==='1') {
  await cdp.send('Profiler.enable'); await cdp.send('Profiler.start');
 }
 const started=Date.now();
 await page.getByRole('button',{name:'Load all of Unified Memory'}).click();
 await expect(page.locator('.neural-load-all-status')).toContainText(`All ${total.toLocaleString('en-US')} records loaded`,{timeout:540_000});
 const pagesMs=Date.now()-started;
 await expect(page.locator('canvas')).toBeVisible();await page.waitForTimeout(3000);

 if(process.env.NM_DEV_PROFILE==='1') {
  const {profile}=await cdp.send('Profiler.stop');
  (await import('node:fs')).writeFileSync(info.outputPath('load-all.cpuprofile'), JSON.stringify(profile));
 }
 await expect(page.locator('.node-build-count')).toContainText(total.toLocaleString('en-US') + ' nodes');
 const heapAfter=await heap();
 const tasks:number[]=await page.evaluate(()=>(window as any).__longTasks);
 const result={total,indexWork:await indexWork(),pages:Math.ceil(total/1200),pagesMs,heapBeforeMiB:heapBefore,heapAfterMiB:heapAfter,longTasks:tasks.length,longTasksOver200:tasks.filter(t=>t>200).length,longestTaskMs:Math.round(Math.max(0,...tasks)),longTaskTotalMs:Math.round(tasks.reduce((a,b)=>a+b,0))};
 console.log('NM_LOAD_MEASURE '+JSON.stringify(result));
 await info.attach('measure',{body:JSON.stringify(result),contentType:'application/json'});
 await page.screenshot({path:info.outputPath(`browser-fixture-load-all-${total}.png`)});
});

test('A native resize preserves a locked, zoomed or manually turned dense camera',async({page})=>{
 await routeMemory(page,6000);
 const wide={width:1500,height:1000},small={width:1010,height:705};
 await page.setViewportSize(wide);
 await page.goto(fixturePage);
 const button=(name:string)=>page.getByRole('button',{name,exact:true});
 await button('Load all of Unified Memory').click();
 await expect(page.locator('[data-structure="1"] .neural-area-count')).toBeVisible({timeout:15_000});
 const snapshot=async()=>{
   const {position,direction,camera}=await settledPose(page);
   return {position,direction,camera};
 };
 const resize=async(size:typeof small)=>{
   await page.setViewportSize(size);
   // Allow the ResizeObserver and the settled size correction to run first.
   await page.waitForTimeout(550);
   return snapshot();
 };
 const initial=await snapshot();
 await button('Lock Neural Map navigation').click();
 await expect(button('Unlock Neural Map navigation')).toBeVisible();
 expect(await resize(small)).toEqual(initial);
 await button('Unlock Neural Map navigation').click();
 await button('Fit map').click();
 const fit=await snapshot();
 await button('Zoom In').click();
 const zoomed=await snapshot();
 expect(zoomed.position).not.toEqual(fit.position);
 expect(await resize(wide)).toEqual(zoomed);
 await button('Fit map').click();
 const refit=await snapshot();
 const b=(await page.locator('[data-renderer="batched-overview"] canvas').first().boundingBox())!;
 await page.mouse.move(b.x+b.width*.47,b.y+b.height*.29);
 await page.mouse.down();
 await page.mouse.move(b.x+b.width*.63,b.y+b.height*.41,{steps:12});
 await page.mouse.up();
 const dragged=await snapshot();
 expect(dragged.direction).not.toEqual(refit.direction);
 expect(await resize(small)).toEqual(dragged);
});

for(const total of [50_000,100_000])test('An untouched dense workspace fits all loaded records and keeps Build controls out of the reading path at '+total,async({page},info)=>{
 test.setTimeout(90_000);
 if(total===100_000)await page.addInitScript(()=>localStorage.setItem('ge-app-look','dark'));
 const data=await routeMemory(page,total);
 await page.setViewportSize({width:1500,height:1000});
 await page.goto(fixturePage);
 await page.getByRole('button',{name:'Load all of Unified Memory'}).click();
 await expect(page.locator('.neural-load-all-status')).toContainText('All '+total.toLocaleString('en-US')+' records loaded',{timeout:45_000});
 await expect(nodesStat(page)).toHaveText('Nodes'+total.toLocaleString('en-US'));
 const groups=page.locator('.neural-area-count');
 const sum=()=>groups.evaluateAll(buttons=>buttons.reduce((sum,item)=>sum+Number(item.getAttribute('data-members')),0));
 const shot=async(name:string)=>{
   await page.evaluate(()=>document.fonts.ready);
   await page.screenshot({path:info.outputPath('workspace-'+name+'.png'),animations:'disabled'});
 };
 await expect(page.getByRole('button',{name:'Open Build',exact:true})).toBeVisible();
 await expect(groups.first()).toBeVisible({timeout:15_000});
 await expect.poll(sum,{timeout:6000}).toBe(total);
 await settledPose(page);
 const linked = Math.floor((total + 1) / 3) * 2;
 await expect(page.locator('[data-structure="1"] .neural-area-count')).toHaveAttribute('data-members', String(linked));
 await expect(page.locator('[data-structure="0"] .neural-area-count')).toHaveAttribute('data-members', String(total-linked));
 await shot('dense');
 const sizes=await groups.evaluateAll(nodes=>nodes.map(n=>Number(n.getAttribute('data-members'))));
 const main=groups.nth(sizes.indexOf(Math.max(...sizes)));
 await main.press('Enter');
 const list=page.getByRole('region',{name:'Records in map area'});
 await expect(list).toBeVisible();
 await shot('area');
 const zoom=list.getByRole('button',{name:/^Zoom to Synthetic record/}).first();
 const title=(await zoom.getAttribute('aria-label'))!.slice(8);
 const search=list.getByLabel('Search names in this area');
 await search.fill(title);
 await page.setViewportSize({width:1040,height:730});
 await page.waitForTimeout(630);
 await expect(search).toHaveValue(title);
 await expect(search).toBeFocused();
 await page.setViewportSize({width:1500,height:1000});
 await page.waitForTimeout(630);
 await expect(search).toHaveValue(title);
 await expect(zoom).toHaveAttribute('aria-label','Zoom to '+title);
 await page.locator('[data-renderer="batched-overview"] canvas').first().dispatchEvent('wheel',{deltaY:0});
 await zoom.press('Enter');
 const details=page.getByTestId('neural-map-selected-node-panel');
 await expect(details).toContainText(title);
 const back=page.getByRole('button',{name:'Back to areas'});
 await expect(back).toBeVisible();
 await page.waitForTimeout(650);
 await shot('record');
 await details.locator('.neural-detail-relation').first().press('Enter');
 const relation=page.getByRole('complementary',{name:'Connection details'});
 await expect(relation).toContainText(title);
 await relation.getByRole('button',{name:'Fit both'}).click();
 await settledPose(page);
 await expect(details).toHaveCount(0);
 await expect(relation.locator('.neural-connection-path button')).toHaveCount(2);
 await shot('pair');
 await page.setViewportSize({width:635,height:730});
 await settledPose(page);
 const showLink=page.getByRole('button',{name:'Show connection',exact:true});
 await expect(showLink).toBeInViewport({ratio:1});
 await expect(back).toBeInViewport({ratio:1});
 await expect.poll(()=>page.evaluate(()=>{
   const legend=document.querySelector('.neural-type-legend')?.getBoundingClientRect();
   const show=document.querySelector('.neural-connection-restore')?.getBoundingClientRect();
   return !!legend && !!show && legend.bottom<=show.top;
 })).toBe(true);
 await shot('pair-small');
 await back.click();
 await expect(showLink).toHaveCount(0);
 await expect(details).toHaveCount(0);
 await page.setViewportSize({width:1500,height:1000});
 await expect.poll(sum).toBe(total);
 await page.getByRole('button',{name:'Open Build',exact:true}).click();
 await expect(page.getByText(/To save a layout, use Filter/)).toBeVisible();
 await page.getByRole('button',{name:'Collapse Build'}).click();
 for (const [name, width, height] of [['narrow',760,590],['short',600,450]] as const){
   await page.setViewportSize({width,height});
   // Back to areas retains the fitted overview through native resizes.
   await expect.poll(()=>page.locator('[data-renderer="batched-overview"]').evaluate(el=>el.clientWidth)).toBeLessThanOrEqual(width);
   await page.waitForTimeout(250);
   await settledPose(page);
   await expect.poll(sum,{timeout:5000}).toBe(total);
   await expect(page.locator('[data-structure="1"] .neural-area-count')).toHaveAttribute('data-members', String(linked));
   await shot(name);
   const targets=await groups.evaluateAll(buttons=>buttons.map(node=>{
     const {left,right,top,bottom,height}=node.getBoundingClientRect();
     return {left,right,top,bottom,height,clipped:node.scrollWidth>node.clientWidth+1};
   }));
   for(const box of targets){
     expect(box.clipped).toBe(false);
     expect(box.left).toBeGreaterThanOrEqual(0);
     expect(box.right).toBeLessThanOrEqual(width);
     if(name==='short')expect(box.height).toBeLessThan(39);
   }
   expect(targets[0].right).toBeLessThan(targets[1].left);
   const order=await groups.evaluateAll(nodes=>nodes.map(n=>Number(n.getAttribute('data-members'))));
   const largest=groups.nth(order.indexOf(Math.max(...order)));
   await largest.click();
   await expect(list).toBeVisible();
   await shot(name+'-area');
   if(name==='short'){
     await expect(list.locator('header').getByText(/Includes draft links/)).toBeVisible();
     await list.getByLabel('Record type in this area').press('Tab');
     const search=list.getByLabel('Search names in this area');
     await expect(search).toBeFocused();
     // The global composer rule keeps focused text fields quiet.
     await expect(search).toHaveCSS('outline-style','none');
     await search.press('Tab');
     const firstResult=list.locator('.neural-area-record button').first();
     await expect(firstResult).toBeFocused();
     await expect(firstResult).toHaveCSS('outline-style','solid');
   }
   const next=list.getByRole('button',{name:'Next records'});
   await expect(next).toBeInViewport({ratio:1});
   await expect(list.getByRole('button',{name:'Back to map areas'})).toBeInViewport({ratio:1});
   await expect(zoom).toBeInViewport({ratio:1});
   await next.click();
   await expect(list.locator('footer')).toContainText('13–24');
   await list.getByRole('button',{name:'Previous records'}).press('Enter');
   await expect(list.locator('.neural-area-record button').first()).toBeFocused();
   await page.keyboard.press('Escape');
   await expect(list).toHaveCount(0);
   await expect(largest).toBeFocused();
 }
 expect(data.requests).toHaveLength(Math.ceil(total/1200));
});
