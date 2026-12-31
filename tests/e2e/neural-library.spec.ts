import {test,expect} from '@playwright/test';
import {mapPicker} from './mapPicker';
import { expectView, toggleView } from './helpers/neuralMapBar';
test('Library picker maps the existing record ID without copying app caches',async({page})=>{
 const reads:any[]=[],writes:string[]=[],details:string[]=[];
 const object={id:'retained-library-article',kind:'evidence',subtype:'article',displayLabel:'Retained pier report: council confirms the eastern ferry terminal will reopen after the final safety inspection',description:'Synthetic source-backed publication.',updatedAt:'2026-10-23T12:00:00Z',aliases:[],identifiers:{},metadata:{canonicalRevisionId:'r1'},epistemicClass:'raw_observation',reviewStatus:'unreviewed',sensitivity:'public'};
 await page.route('**/api/**',async route=>{
  const url=new URL(route.request().url()),p=url.pathname;
  if(route.request().method()==='POST')writes.push(p);
  if(p==='/api/world-memory/library/reconcile')return route.fulfill({json:{objects:[],hasMore:false}});
  if(p==='/api/world-memory/objects')return route.fulfill({json:{objects:[object],hasMore:false,graphRevision:9}});
  if(p.endsWith('/dossier'))return route.fulfill({status:404,json:{error:'Not modelled by this fixture.'}});
  if(p.endsWith('/follow'))return route.fulfill({json:{following:false}});
  if(p.includes('/world-memory/records/')){details.push(p);if(p!=='/api/world-memory/records/'+object.id)return route.fulfill({status:404,json:{error:'Canonical record not found or unavailable.'}});return route.fulfill({json:{object,sources:[],chunks:[],relations:[],neighbours:[],sourceHasMore:false,chunkHasMore:false,relationHasMore:false,selectedSource:null,analysis:null}});}
  if(p==='/api/world-memory/graph-v2'){
   await new Promise(resolve=>setTimeout(resolve,250)); // Let the empty renderer record its default pose before data arrives.
   const input=route.request().method()==='POST'?route.request().postDataJSON():Object.fromEntries(url.searchParams);reads.push(input);
   const nodes=[{id:object.id,label:object.displayLabel,kind:'evidence',weight:1,sourceId:'retained-source',metadata:{canonicalObjectId:object.id,objectType:'document'}}];
   return route.fulfill({json:{graph:{graphRevision:9,seedNodes:nodes,contextNodes:[],edges:[],counts:{returnedSeeds:1,returnedContext:0,returnedNodes:1,returnedEdges:0,totalMatchingSeeds:1,hasMore:false,supportingSources:1,seedClassificationExact:true},diagnostics:{integrity:'sparse'},quality:{connectivity:'sparse'}}}});
  }
  if(p==='/api/world-memory/revision')return route.fulfill({json:{graphRevision:9}});
  if(p==='/api/world-memory/status')return route.fulfill({json:{status:{objectCount:1,sourceCount:1,relationCount:0}}});
  if(p==='/api/world-memory/graph-edges')return route.fulfill({json:{edges:[],graphRevision:9}});
  return route.fulfill({json:{engines:[],conversations:[],projects:[],entries:[],enabled:false,settings:{},scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}}}});
 });
 await page.setViewportSize({width:1350,height:950});await page.goto('/tests/e2e/fixtures/neural-audit.html');
 await page.getByRole('button',{name:'Browse library',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'Choose from your library'});await expect(dialog.getByRole('heading',{name:object.displayLabel,exact:true})).toBeVisible();
 await expect.poll(()=>details).toContain('/api/world-memory/records/'+object.id);
 await dialog.getByRole('button',{name:'Open this map',exact:true}).click();
 await expect(dialog).toHaveCount(0);await expect.poll(()=>reads.length).toBe(1);
 const ids=typeof reads[0].objectIds==='string'?reads[0].objectIds.split(','):reads[0].objectIds;expect(ids).toEqual([object.id]);expect(reads[0].query).toBeUndefined();
 const state=await page.evaluate(()=>JSON.parse(localStorage.getItem('neural-map-workspaces-v1')!));expect(state.workspaces.find((row:any)=>row.id===state.activeId).rootObjectIds).toEqual([object.id]);
 await expect.poll(()=>page.evaluate(()=>{
  const state=JSON.parse(localStorage.getItem('neural-map-workspaces-v1')!),pose=JSON.parse(localStorage.getItem('neural-map-view-preferences-v1')||'[]').find((row:any)=>row.workspaceId===state.activeId)?.camera;
  return pose?Math.hypot(pose.position.x-pose.target.x,pose.position.y-pose.target.y,pose.position.z-pose.target.z):Infinity;
 }),{timeout:15000}).toBeLessThan(300);
 // The new map says where it went and offers the way back. Typed text that was never applied does not stay on the map left
 // behind, and opening the same record again returns to its map instead of adding a copy.
 const workspaces=mapPicker(page),opened=page.getByRole('status').filter({hasText:'Opened in a new map.'});
 await expect(opened).toBeVisible();
 await opened.getByRole('button',{name:'Back to Primary Map'}).click();
 await workspaces.named('Primary Map');await expect(opened).toHaveCount(0);
 await page.getByTestId('neural-map-search-input').fill('pier');
 await page.getByRole('button',{name:'Browse library',exact:true}).click();
 await expect(dialog.getByRole('heading',{name:object.displayLabel,exact:true})).toBeVisible();
 await dialog.getByRole('button',{name:'Open this map',exact:true}).click();
 const reused=page.getByRole('status').filter({hasText:'Back on the map already open for these records.'});await expect(reused).toBeVisible();
 expect((await page.evaluate(()=>JSON.parse(localStorage.getItem('neural-map-workspaces-v1')!))).workspaces).toHaveLength(2);
 expect(reads.length,'returning to the open map reuses its loaded page').toBe(1);
 await reused.getByRole('button',{name:'Back to Primary Map'}).click();
 await expect(page.getByTestId('neural-map-search-input')).toHaveValue('');
 await workspaces.choose(await page.evaluate(()=>JSON.parse(localStorage.getItem('neural-map-workspaces-v1')!).workspaces[1].id));await expect(page.getByRole('status').filter({hasText:/new map|already open/})).toHaveCount(0);
 // Labels start on (owner, 11 Dec 2026: every node has its name).
 await expectView(page,'Labels',true);
 const label=page.getByRole('button',{name:'Inspect '+object.displayLabel,exact:true});await expect(label).toBeVisible();
 await expect(label.locator('strong')).toHaveText(object.displayLabel);
 expect(await label.locator('strong').evaluate(element=>({wrap:getComputedStyle(element).whiteSpace,height:element.getBoundingClientRect().height}))).toMatchObject({wrap:'normal'});
 expect(await label.locator('strong').evaluate(element=>element.getBoundingClientRect().height)).toBeGreaterThan(28);
 await label.click();
 const inspector=page.getByRole('complementary',{name:'Record details'});
 await inspector.getByText('Complete Unified Memory record',{exact:true}).click();
 await expect(inspector.locator('.canonical-record-description')).toHaveText(object.description);
 expect(details.at(-1),'map display IDs must never be sent to the canonical record endpoint').toBe('/api/world-memory/records/'+object.id);
 await inspector.getByRole('button',{name:'Close record details'}).click();
 await toggleView(page,'Labels');
 await expect(page.getByRole('button',{name:'Inspect '+object.displayLabel,exact:true})).toHaveCount(0);
 // A floating map uses a narrow container on a wide desktop: media queries
 // alone must not allow the workspace buttons to overlap the search field.
 await page.setViewportSize({width:1700,height:1000});
 for(const width of [1200,900]){
  await page.locator('.neural-map-shell').evaluate((element,width)=>{element.style.width=width+'px';element.style.maxWidth='100%';},width);
  await expect.poll(()=>page.locator('.neural-bar').evaluate(element=>{
   const picker=element.querySelector('.neural-workspace-control')!.getBoundingClientRect(),search=element.children[1].getBoundingClientRect();
   const separate=picker.bottom<=search.top||search.bottom<=picker.top||picker.right<=search.left||search.right<=picker.left;
   return separate&&[...element.querySelectorAll('.neural-workspace-control select,.neural-workspace-control>button')].every(child=>{const r=child.getBoundingClientRect();return r.left>=picker.left&&r.right<=picker.right+1;});
  })).toBe(true);
 }
 expect(writes.filter(p=>/ingest|promotion|canonical\/admit/.test(p))).toEqual([]);
});

// 23 Nov 2026 owner: "I can't read that timeline" and "there's no way to select all or select stories". SYNTHETIC records.
test('Library picker selects several records and opens them together on one map; the timeline reads vertically',async({page})=>{
 const reads:any[]=[];
 const make=(n:number,day:string,publisher:string)=>({id:'picker-article-'+n,kind:'evidence',subtype:'news_article',displayLabel:['Nvidia chief outlines new data-centre chips at developer conference','Chip export rules tighten for advanced accelerators','Analysts weigh supply limits on next-generation processors'][n],description:'Synthetic source-backed publication.',updatedAt:day,createdAt:day,aliases:[],identifiers:{},metadata:{publisher,publishedAt:day},epistemicClass:'raw_observation',reviewStatus:'unreviewed',sensitivity:'public'});
 const objects=[make(0,'2026-11-21T15:20:00Z','Example Wire'),make(1,'2026-11-21T09:05:00Z','Sample Daily'),make(2,'2026-11-19T18:40:00Z','Example Wire')];
 await page.route('**/api/**',async route=>{
  const url=new URL(route.request().url()),p=url.pathname;
  if(p==='/api/world-memory/library/reconcile')return route.fulfill({json:{objects:[],hasMore:false}});
  if(p==='/api/world-memory/objects')return route.fulfill({json:{objects,hasMore:false,graphRevision:9}});
  if(p==='/api/world-memory/timeline-dates')return route.fulfill({json:{dates:objects.map(o=>({id:o.id,publishedAt:o.metadata.publishedAt}))}});
  if(p.includes('/world-memory/records/'))return route.fulfill({json:{object:objects[0],sources:[],chunks:[],relations:[],neighbours:[],sourceHasMore:false,chunkHasMore:false,relationHasMore:false,selectedSource:null,analysis:null}});
  if(p==='/api/world-memory/graph-v2'){
   const input=route.request().method()==='POST'?route.request().postDataJSON():Object.fromEntries(url.searchParams);reads.push(input);
   const nodes=objects.map(o=>({id:o.id,label:o.displayLabel,kind:'evidence',weight:1,sourceId:'retained-source',metadata:{canonicalObjectId:o.id,objectType:'document'}}));
   return route.fulfill({json:{graph:{graphRevision:9,seedNodes:nodes,contextNodes:[],edges:[],counts:{returnedSeeds:3,returnedContext:0,returnedNodes:3,returnedEdges:0,totalMatchingSeeds:3,hasMore:false,supportingSources:1,seedClassificationExact:true},diagnostics:{integrity:'sparse'},quality:{connectivity:'sparse'}}}});
  }
  if(p==='/api/world-memory/revision')return route.fulfill({json:{graphRevision:9}});
  if(p==='/api/world-memory/status')return route.fulfill({json:{status:{objectCount:3,sourceCount:3,relationCount:0}}});
  if(p==='/api/world-memory/graph-edges')return route.fulfill({json:{edges:[],graphRevision:9}});
  return route.fulfill({json:{engines:[],conversations:[],projects:[],entries:[],enabled:false,settings:{},scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}},origins:[]}});
 });
 await page.setViewportSize({width:1350,height:950});await page.goto('/tests/e2e/fixtures/neural-audit.html');
 await page.getByRole('button',{name:'Browse library',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'Choose from your library'});
 await dialog.getByRole('button',{name:'Timeline',exact:true}).click();
 const timeline=dialog.getByRole('region',{name:'Records over time'});
 const days=timeline.locator('.memory-timeline-day');await expect(days).toHaveCount(2);
 await expect(days.first().locator('h3')).toContainText('November 21');
 // Newest first, one row per record, stacked vertically and readable.
 const rows=timeline.locator('.memory-timeline-item');await expect(rows).toHaveCount(3);
 await expect(rows.first()).toContainText(objects[0].displayLabel);
 const boxes=await rows.evaluateAll(items=>items.map(item=>item.getBoundingClientRect()));
 expect(boxes[1].top).toBeGreaterThan(boxes[0].bottom-1);expect(boxes[0].width).toBeGreaterThan(400);
 await page.screenshot({path:'/private/tmp/ge-library-timeline-browser.png'});
 await dialog.getByRole('button',{name:'Select',exact:true}).click();
 await dialog.getByRole('button',{name:'Select all shown',exact:true}).click();
 await expect(dialog.getByRole('region',{name:'Selected library records'})).toContainText('3 selected');
 await timeline.getByRole('checkbox',{name:'Select '+objects[1].displayLabel}).uncheck();
 await expect(dialog.getByRole('region',{name:'Selected library records'})).toContainText('2 selected');
 await dialog.getByRole('button',{name:'List',exact:true}).click();
 await dialog.getByRole('checkbox',{name:'Select '+objects[1].displayLabel}).check();
 await page.screenshot({path:'/private/tmp/ge-library-select-browser.png'});
 await dialog.getByRole('button',{name:'Open 3 on one map',exact:true}).click();
 await expect(dialog).toHaveCount(0);await expect.poll(()=>reads.length).toBeGreaterThan(0);
 const ids=typeof reads[0].objectIds==='string'?reads[0].objectIds.split(','):reads[0].objectIds;
 expect([...ids].sort()).toEqual(objects.map(o=>o.id).sort());
});
