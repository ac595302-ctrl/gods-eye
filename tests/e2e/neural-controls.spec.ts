import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import { clearMap, expectView, inView, loadMap, mapTool, setNodeLimit } from './helpers/neuralMapBar';
test('an explicit record refusal removes its map inspector and incident link, a failed read keeps both',async({page})=>{
 const names=['Harbour inspection','Pier maintenance'];
 const nodes=names.map((label,i)=>({id:'port'+i,nodeKey:'object:port'+i,sourceId:'maritime',kind:'evidence',label,weight:1,
  metadata:{canonicalObjectId:'port'+i,objectType:'document',graphRevision:2}}));
 const edges=[{id:'link',sourceId:'maritime',sourceNodeKey:nodes[0].nodeKey,targetNodeKey:nodes[1].nodeKey,relation:'mentions',weight:1,metadata:{canonicalRelationId:'link'}}];
 const object={id:nodes[0].id,displayLabel:names[0],revision:2,kind:'evidence',subtype:'document',description:'Retained inspection text.',metadata:{},aliases:[],identifiers:{},sensitivity:'public',reviewStatus:'unreviewed'};
 let status=200,reads=0;
 await page.route('**/api/**',async route=>{
  const p=new URL(route.request().url()).pathname;
  if(p==='/api/world-memory/records/port0')return route.fulfill({status,json:status===200?
   {object,sources:[],chunks:[],relations:[],neighbours:[],sourceHasMore:false,selectedSource:null,analysis:null}:
   {error:status===503?'Service temporarily unavailable.':'Record withdrawn.'}});
  if(p.endsWith('/dossier'))return route.fulfill({status:404,json:{error:'No dossier.'}});
  if(p.endsWith('/follow'))return route.fulfill({json:{following:false}});
  if(p==='/api/world-memory/revision')return route.fulfill({json:{graphRevision:9}});
  if(p==='/api/world-memory/status')return route.fulfill({json:{status:{graphRevision:9,objectCount:2,relationCount:1,sourceCount:1}}});
  if(p==='/api/world-memory/graph-edges')return route.fulfill({json:{graphRevision:9,edges}});
  if(p==='/api/world-memory/graph-v2'){
   reads++;
   return route.fulfill({json:{graph:{graphRevision:9,seedNodes:nodes,contextNodes:[],edges,queryFingerprint:'ports',policyFingerprint:'investigative',
    counts:{returnedSeeds:2,returnedContext:0,returnedNodes:2,returnedEdges:1,totalMatchingSeeds:2,hasMore:false,supportingSources:1,seedClassificationExact:true},
    diagnostics:{integrity:'sparse'},quality:{connectivity:'connected'}}}});
  }
  return route.fulfill({json:{records:[],settings:{},entries:[],entities:[],connections:[],sources:[],projects:[],artifacts:[],runs:[]}});
 });
 await page.setViewportSize({width:1500,height:1000});
 await page.goto('/tests/e2e/fixtures/neural-audit.html');
 const counts=page.locator('.neural-header-stats'),inspector=page.getByRole('complementary',{name:'Record details'});
 const label=page.getByRole('button',{name:'Inspect '+names[0],exact:true});
 await loadMap(page).click();
 await expect(counts).toContainText('Nodes2Link1');
 await page.getByRole('button',{name:'Fit map',exact:true}).click();
 await label.click();
 await inspector.getByText('Complete Unified Memory record',{exact:true}).click();
 const text=inspector.locator('.canonical-record-description');
 await expect(text).toHaveText(object.description);
 const recheck=()=>page.evaluate(()=>{window.dispatchEvent(new Event('world-memory:invalidated'));});
 status=503;await recheck();
 await expect(inspector.getByText('Service temporarily unavailable.',{exact:true})).toBeVisible();
 await expect(text).toHaveText(object.description);
 await expect(counts).toContainText('Nodes2Link1');
 status=404;await recheck();
 await expect(page.locator('.neural-header-error')).toContainText('This record is no longer available');
 await expect(inspector).toHaveCount(0);
 await expect(label).toHaveCount(0);
 await expect(counts).toContainText('Node1Links0');
 await page.getByRole('button',{name:'Leave fixture Neural'}).click();
 await page.getByRole('button',{name:'Return to fixture Neural'}).click();
 await expect(counts).toContainText('Node1Links0');
 expect(reads).toBe(1);
 // A fresh authorized load can restore it. Refusal did not create a permanent Hide preference.
 status=200;await loadMap(page).click();
 await expect(counts).toContainText('Nodes2Link1');
});

test('cap reload, errors, record exclusion, clear during a read and return remain coherent',async({page})=>{
 const calls:any[]=[],errors:string[]=[];let revision=1,fail=false,hold=false,delayCap=false,release=()=>{},releaseCap=()=>{};
 page.on('pageerror',e=>errors.push(e.stack || e.message));
 await page.route('**/api/**',async route=>{
  const url=new URL(route.request().url()),p=url.pathname;
  if(p==='/api/world-memory/revision')return route.fulfill({json:{graphRevision:revision}});
  if(p==='/api/world-memory/status')return route.fulfill({json:{status:{graphRevision:revision,objectCount:2000,sourceCount:100,relationCount:2000}}});
  if(p==='/api/world-memory/graph-edges')return route.fulfill({json:{edges:[],graphRevision:revision}});
  if(p==='/api/world-memory/graph-v2'){
   const body=route.request().method()==='POST'?route.request().postDataJSON():Object.fromEntries(url.searchParams);calls.push(body);
   if(delayCap&&Number(body.limit)===500)await new Promise<void>(resolve=>releaseCap=resolve);
   if(hold)await new Promise<void>(resolve=>release=resolve);
   if(fail)return route.fulfill({status:503,json:{error:'Synthetic read unavailable'}});
   const start=Number(body.cursor||0),length=Math.min(Number(body.limit||100),2000-start),nodes=Array.from({length},(_,i)=>({id:'r'+(start+i),nodeKey:'object:r'+(start+i),sourceId:'s'+(i%100),kind:'entity',label:'Synthetic record '+(start+i),weight:.5,metadata:{canonicalObjectId:'r'+(start+i),objectType:'person'}}));
   return route.fulfill({json:{graph:{graphRevision:revision,queryFingerprint:'scope',policyFingerprint:'investigative',cursor:start+length<2000?String(start+length):undefined,seedNodes:nodes,contextNodes:[],edges:[],counts:{returnedSeeds:length,returnedContext:0,returnedNodes:length,returnedEdges:0,totalMatchingSeeds:2000,hasMore:start+length<2000,supportingSources:100,seedClassificationExact:true},diagnostics:{integrity:'sparse'},quality:{connectivity:'disconnected'}}}});
  }
  return route.fulfill({json:{records:[],settings:{},entries:[],entities:[],connections:[],sources:[],projects:[],artifacts:[],runs:[]}});
 });
 await page.setViewportSize({width:1500,height:1000});await page.goto('/tests/e2e/fixtures/neural-audit.html');
 const load=loadMap(page),cap={selectOption:(value:string)=>setNodeLimit(page,value)},nodes=page.locator('.neural-header-stats').getByText('Nodes',{exact:true}).locator('..');
 await load.click();await expect(nodes).toHaveText('Nodes100');expect(calls).toHaveLength(1);
 await cap.selectOption('500');await expect(nodes).toHaveText('Nodes500');expect(Number(calls.at(-1).limit)).toBe(500);
 await cap.selectOption('50');await expect(nodes).toHaveText('Nodes50');const retainedCalls=calls.length;
 await cap.selectOption('250');await expect(nodes).toHaveText('Nodes250');expect(calls).toHaveLength(retainedCalls);
 await cap.selectOption('1200');await expect(nodes).toHaveText('Nodes1200');expect(Number(calls.at(-1).limit)).toBe(1200);await page.getByRole('button',{name:'Fit map',exact:true}).click();
 revision++;await load.click();await expect.poll(()=>calls.length).toBe(4);await expect(page.getByText(/^Updated /)).toBeVisible();await expect(nodes).toHaveText('Nodes1200');
 await page.getByRole('button',{name:'Filter records',exact:true}).click();const dialog=page.getByRole('dialog',{name:'Filter Neural Map'});
 await dialog.getByRole('button',{name:'Loaded records',exact:true}).click();await dialog.getByLabel('Find a loaded record').fill('Synthetic record 0');await dialog.getByLabel('Show Synthetic record 0',{exact:true}).uncheck();await dialog.getByRole('button',{name:'Apply filters'}).click();await expect(nodes).toHaveText('Nodes1199');
 await load.click();await expect.poll(()=>calls.length).toBe(5);await expect(nodes).toHaveText('Nodes1199');
 const [download]=await Promise.all([page.waitForEvent('download'),mapTool(page,/^Export this map/)]);const exported=JSON.parse(await readFile((await download.path())!,'utf8'));expect(exported.graph.nodes).toHaveLength(1199);expect(exported.graph.nodes.some((node:any)=>node.id==='r0')).toBe(false);
 await page.getByRole('button',{name:'Leave fixture Neural'}).click();await page.getByRole('button',{name:'Return to fixture Neural'}).click();await expect(nodes).toHaveText('Nodes1199');
 await page.getByRole('button',{name:'Show all hidden records'}).click();await expect(nodes).toHaveText('Nodes1200');
 fail=true;await load.click();await expect(page.getByRole('alert')).toContainText('Synthetic read unavailable');await expect(nodes).toHaveText('Nodes1200');fail=false;
 hold=true;await load.click();await expect(page.getByRole('button',{name:'Stop loading'})).toBeVisible();await clearMap(page);await expect(nodes).toHaveText('Nodes0');release();hold=false;await expect(page.getByText('Graph cleared',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Leave fixture Neural'}).click();await page.getByRole('button',{name:'Return to fixture Neural'}).click();await expect(nodes).toHaveText('Nodes0');
 await load.click();await expect(nodes).toHaveText('Nodes1200');
 await page.getByTitle('Create a separate analytical map').click();await page.getByLabel('Neural Map workspace name').press('Escape');await load.click();await expect(nodes).toHaveText('Nodes100');expect(calls.at(-1).sourceIds).toBeUndefined();
 delayCap=true;await cap.selectOption('500');await expect(page.getByRole('button',{name:'Stop loading'})).toBeVisible();await cap.selectOption('1200');await expect(nodes).toHaveText('Nodes1200');releaseCap();delayCap=false;await expect(nodes).toHaveText('Nodes1200');
 const ws=await page.evaluate(()=>JSON.parse(localStorage.getItem('neural-map-workspaces-v1')!).workspaces.at(-1));expect(ws.sourceIds).toEqual([]);
 await page.setViewportSize({width:740,height:950});await inView(page,panel=>expect(panel.getByRole('button',{name:'Clear graph',exact:true})).toBeVisible());await expect(page.getByRole('button',{name:'Filter records',exact:true})).toBeVisible();await expect.poll(()=>page.locator('.neural-bar-actions').evaluate(node=>{const bar=node.getBoundingClientRect(),header=node.closest('.neural-map-header')!.getBoundingClientRect();return bar.left>=header.left&&bar.right<=header.right&&bar.bottom<=header.bottom;})).toBe(true);expect(errors).toEqual([]);
});

test('clearing an entity-centred map stays empty on reopen until explicit Load',async({page})=>{
 let reads=0;
 await page.route('**/api/**',route=>{
  const p=new URL(route.request().url()).pathname;
  if(p==='/api/world-memory/revision')return route.fulfill({json:{graphRevision:1}});
  if(p==='/api/world-memory/graph-edges')return route.fulfill({json:{edges:[],graphRevision:1}});
  if(p==='/api/world-memory/graph-v2'){
   reads++;return route.fulfill({json:{graph:{graphRevision:1,queryFingerprint:'entity-root',policyFingerprint:'investigative',seedNodes:[{id:'root',nodeKey:'object:root',sourceId:'source',kind:'entity',label:'Synthetic root',weight:.5,metadata:{canonicalObjectId:'root',objectType:'person'}}],contextNodes:[],edges:[],counts:{returnedSeeds:1,returnedContext:0,returnedNodes:1,returnedEdges:0,totalMatchingSeeds:1,hasMore:false,supportingSources:1,seedClassificationExact:true},diagnostics:{integrity:'sparse'},quality:{connectivity:'disconnected'}}}});
  }
  return route.fulfill({json:{settings:{},status:{graphRevision:1},entries:[],entities:[],connections:[],sources:[],projects:[],artifacts:[],runs:[]}});
 });
 await page.goto('/tests/e2e/fixtures/neural-audit.html?initial=root');
 const nodes=page.locator('.neural-header-stats').getByText(/^Nodes?$/).locator('..');await expect(nodes).toHaveText('Node1');expect(reads).toBe(1);
 await clearMap(page);await expect(nodes).toHaveText('Nodes0');
 await page.getByRole('button',{name:'Leave fixture Neural'}).click();await page.getByRole('button',{name:'Return to fixture Neural'}).click();await expect(nodes).toHaveText('Nodes0');expect(reads).toBe(1);
 await loadMap(page).click();await expect(nodes).toHaveText('Node1');expect(reads).toBe(2);
});


for (const paged of [false,true]) test('unchanged reload retains reconciled links and cached return; new epochs and policies replace them'+(paged?' (empty last page)':''),async({page},info)=>{
 let revision=1,policy='policy-one',reads=0,edgeReads=0;
 await page.route('**/api/**',route=>{
  const path=new URL(route.request().url()).pathname;
  if(path==='/api/world-memory/revision')return route.fulfill({json:{graphRevision:revision}});
  if(path==='/api/world-memory/graph-edges'){
   edgeReads++;
   const {after}=route.request().postDataJSON();
   if(after)expect(after.id).toBe('ab');
   const edges=revision===1&&!after?[{id:'ab',sourceNodeKey:'object:a',targetNodeKey:'object:b',relation:'linked_to',weight:.5}]:[];
   const next=paged&&edges.length?{updatedAt:'2026-11-26T00:00:00.000Z',id:'ab'}:undefined;
   return route.fulfill({json:{graphRevision:revision,edges,next}});
  }
  if(path==='/api/world-memory/graph-v2'){
   reads++;const seedNodes=['a','b'].map(id=>({id,nodeKey:'object:'+id,sourceId:'source',kind:'entity',label:'Synthetic '+id,weight:.5,metadata:{canonicalObjectId:id,objectType:'person'}}));
   return route.fulfill({json:{graph:{graphRevision:revision,queryFingerprint:'same-query',policyFingerprint:policy,seedNodes,contextNodes:[],edges:[],counts:{returnedSeeds:2,returnedContext:0,returnedNodes:2,returnedEdges:0,totalMatchingSeeds:2,hasMore:false,supportingSources:1,seedClassificationExact:true},diagnostics:{integrity:'sparse'},quality:{connectivity:'connected'}}}});
  }
  return route.fulfill({json:{settings:{},status:{graphRevision:revision},entries:[],entities:[],connections:[],sources:[],projects:[],artifacts:[],runs:[]}});
 });
 await page.goto('/tests/e2e/fixtures/neural-audit.html');
 const reload=loadMap(page),links=page.locator('.neural-header-stats').getByText(/^Links?$/).locator('..');
 const initialReads=paged?2:1;
 await reload.click();await expect(links).toHaveText('Link1');
 await expect(page.getByText('Loading connections…')).toHaveCount(0);expect(edgeReads).toBe(initialReads);
 await reload.click();await expect.poll(()=>reads).toBe(2);await expect(page.getByRole('button',{name:'Stop loading'})).toHaveCount(0);await expect(links).toHaveText('Link1');expect(edgeReads).toBe(initialReads);
 await page.getByRole('button',{name:'Leave fixture Neural'}).click();await page.getByRole('button',{name:'Return to fixture Neural'}).click();await expect(links).toHaveText('Link1');expect(edgeReads).toBe(initialReads);
 await page.screenshot({path:info.outputPath('unchanged-reload.png')});
 revision=2;await reload.click();await expect.poll(()=>edgeReads).toBe(initialReads+1);await expect(links).toHaveText('Links0');
 policy='policy-two';await reload.click();await expect.poll(()=>edgeReads).toBe(initialReads+2);await expect(links).toHaveText('Links0');
});


test('ordinary load, reload and cap expansion preserve the chosen camera through layout settling',async({page})=>{
 await page.route('**/api/**',route=>{
  const url=new URL(route.request().url());
  if(url.pathname==='/api/world-memory/revision')return route.fulfill({json:{graphRevision:1}});
  if(url.pathname==='/api/world-memory/graph-edges')return route.fulfill({json:{edges:[],graphRevision:1}});
  if(url.pathname==='/api/world-memory/graph-v2'){
   const body=route.request().method()==='POST'?route.request().postDataJSON():Object.fromEntries(url.searchParams),length=Math.min(Number(body.limit),1200);
   const seedNodes=Array.from({length},(_,i)=>({id:'camera-'+i,nodeKey:'object:camera-'+i,kind:'entity',sourceId:'camera-source',label:'Synthetic camera record '+i,weight:.5,metadata:{canonicalObjectId:'camera-'+i,objectType:'person'}}));
   return route.fulfill({json:{graph:{graphRevision:1,queryFingerprint:'camera-query',policyFingerprint:'investigative',seedNodes,contextNodes:[],edges:[],counts:{returnedSeeds:length,returnedContext:0,returnedNodes:length,returnedEdges:0,totalMatchingSeeds:1200,hasMore:length<1200,supportingSources:1,seedClassificationExact:true},diagnostics:{integrity:'sparse'},quality:{connectivity:'disconnected'}}}});
  }
  return route.fulfill({json:{settings:{},status:{graphRevision:1},entries:[],entities:[],connections:[],sources:[],projects:[],artifacts:[],runs:[]}});
 });
 await page.goto('/tests/e2e/fixtures/neural-audit.html');
 const load=loadMap(page);
 const pose=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('neural-map-view-preferences-v1')||'[]').find((item:any)=>item.camera)?.camera);
 await load.click();await expect.poll(()=>pose()).toBeTruthy();
 const beforeZoom=await pose();await page.getByRole('button',{name:'Zoom In',exact:true}).click();await expect.poll(async()=>JSON.stringify(await pose())).not.toBe(JSON.stringify(beforeZoom));const selected=await pose();
 await setNodeLimit(page,'500');
 await expect.poll(()=>page.evaluate(()=>performance.getEntriesByName('memory:engine-stop').some((e:any)=>e.detail?.nodeCount===500)),{timeout:15000}).toBe(true);
 await page.waitForTimeout(600);expect(await pose()).toEqual(selected);
 await load.click();await page.waitForTimeout(600);expect(await pose()).toEqual(selected);
 await clearMap(page);await load.click();await expect.poll(()=>page.locator('.neural-header-stats').getByText('Nodes',{exact:true}).locator('..').textContent()).toBe('Nodes500');await page.waitForTimeout(2200);expect(await pose()).toEqual(selected);
 await expect(page.getByText('Lite',{exact:true})).toHaveCount(0);
});

test('Filter keeps the loaded map and its renderer status while open, and closing it does not reload (F-016)',async({page},info)=>{
 const calls:any[]=[];
 await page.route('**/api/**',async route=>{
  const url=new URL(route.request().url()),p=url.pathname;
  if(p==='/api/world-memory/revision')return route.fulfill({json:{graphRevision:1}});
  if(p==='/api/world-memory/status')return route.fulfill({json:{status:{graphRevision:1,objectCount:95,sourceCount:20,relationCount:131}}});
  if(p==='/api/world-memory/graph-edges')return route.fulfill({json:{edges:[],graphRevision:1}});
  if(p==='/api/world-memory/graph-v2'){calls.push(p);
   const nodes=Array.from({length:95},(_,i)=>({id:'r'+i,nodeKey:'object:r'+i,sourceId:'s'+(i%20),kind:'entity',label:'Retained record '+i,weight:.5,metadata:{canonicalObjectId:'r'+i,objectType:i%3?'organization':'person'}}));
   const edges=Array.from({length:131},(_,i)=>({id:'e'+i,sourceId:'s'+(i%20),sourceNodeKey:'object:r'+(i%95),targetNodeKey:'object:r'+((i*7+3)%95),relation:'mentions',weight:.5}));
   return route.fulfill({json:{graph:{graphRevision:1,queryFingerprint:'scope',policyFingerprint:'investigative',seedNodes:nodes,contextNodes:[],edges,counts:{returnedSeeds:95,returnedContext:0,returnedNodes:95,returnedEdges:131,totalMatchingSeeds:95,hasMore:false,supportingSources:20,seedClassificationExact:true},diagnostics:{integrity:'sparse'},quality:{connectivity:'connected'}}}});
  }
  return route.fulfill({json:{records:[],settings:{},entries:[],entities:[],connections:[],sources:[],projects:[],artifacts:[],runs:[]}});
 });
 await page.setViewportSize({width:1500,height:1000});await page.goto('/tests/e2e/fixtures/neural-audit.html');
 const nodes=page.locator('.neural-header-stats').getByText('Nodes',{exact:true}).locator('..'),status=page.getByTestId('neural-renderer-status');
 await loadMap(page).click();await expect(nodes).toHaveText('Nodes95');const links=page.locator('.neural-header-stats').getByText('Links',{exact:true}).locator('..');await expect(links).not.toHaveText('Links0');const linkCount=await links.textContent();
 await expect(status).toContainText('ready',{timeout:20000});const reads=calls.length;
 await page.getByRole('button',{name:'Filter records',exact:true}).click();const dialog=page.getByRole('dialog',{name:'Filter Neural Map'});await expect(dialog).toBeVisible();
 const header=await page.locator('.neural-map-header').boundingBox(),filter=await dialog.boundingBox();expect(filter!.y,'Filter stays below the toolbar and live status').toBeGreaterThanOrEqual(header!.y+header!.height);
 await page.waitForTimeout(1500);await page.screenshot({path:info.outputPath('filter-open.png')});
 const open=await status.textContent();console.log('F016 status with Filter open:',open,'| nodes:',await nodes.textContent());
 await expect(nodes).toHaveText('Nodes95');await expect(links,'the map keeps its links (not isolated)').toHaveText(linkCount!);expect(open).not.toMatch(/paused|idle|empty|isolated|waiting/i);
 await dialog.press('Escape');await expect(dialog).toHaveCount(0);await expect(status).toContainText('ready');
 expect(calls.length,'closing Filter does not reload the graph').toBe(reads);
 await expectView(page,'Labels',true);await page.getByRole('button',{name:'Fit map',exact:true}).click();
 await expect(page.locator('.neural-focus-labels button')).toHaveCount(95);
 await page.waitForTimeout(700);
 for(const width of [1500,850]){
  await page.setViewportSize({width,height:1000});await page.getByRole('button',{name:'Fit map',exact:true}).click();await page.waitForTimeout(700);
  // Owner, 12 Dec 2026 (a reference picture): a name sits beside its own node (or under or above it when there is no
  // room beside), never in a corner and never on another name. A named thing with no picture may carry its name inside
  // its node instead (side 8, a disc centred on it). The fitted view names the records that have room; one
  // zoom step is the reading view, where most records are named.
  const labelCheck=()=>page.locator('.neural-focus-labels').evaluate(root=>{
   const area=root.getBoundingClientRect(),shown=[...root.querySelectorAll('button')].filter(e=>getComputedStyle(e).visibility==='visible') as HTMLElement[],boxes=shown.map(e=>e.getBoundingClientRect());
   return {visible:boxes.length,own:shown.every(e=>e.classList.contains('is-selected')||['0','1','2','3','8'].includes(e.dataset.labelSide||'')),inside:boxes.every(a=>a.left>=area.left+7&&a.right<=area.right-7&&a.top>=area.top+7&&a.bottom<=area.bottom-7),clear:boxes.every((a,i)=>boxes.slice(i+1).every(b=>a.right<=b.left||b.right<=a.left||a.bottom<=b.top||b.bottom<=a.top))};
  });
  const fitted=await labelCheck();expect(fitted.inside).toBe(true);expect(fitted.clear).toBe(true);expect(fitted.own).toBe(true);
  await page.getByRole('button',{name:'Zoom In',exact:true}).click();await page.waitForTimeout(900);
  const check=await labelCheck();console.log('names beside nodes, fitted and one step in',width,fitted.visible,check.visible);
  // A narrow window has room for fewer names at the same zoom (measured 11 Dec 2026 with names under nodes: 19 at 1500 px, 8 at 850 px).
  expect(check.visible).toBeGreaterThan(width>1000?10:5);expect(check.inside).toBe(true);expect(check.clear).toBe(true);expect(check.own).toBe(true);
  await page.screenshot({path:info.outputPath('canonical-labels-'+width+'-synthetic.png')});
 }
 const frames=await page.evaluate(()=>new Promise<number[]>(resolve=>{const times:number[]=[];let previous=performance.now();function tick(now:number){times.push(now-previous);previous=now;if(times.length<60)requestAnimationFrame(tick);else resolve(times);}requestAnimationFrame(tick);}));
 console.log('F006 95 labels painted-frame intervals ms',JSON.stringify({median:[...frames].sort((a,b)=>a-b)[30],p90:[...frames].sort((a,b)=>a-b)[54],over50:frames.filter(n=>n>50).length}));

});
