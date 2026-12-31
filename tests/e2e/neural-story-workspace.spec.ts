import {test,expect} from '@playwright/test';
import { expectNodeLimit, loadMap, setNodeLimit } from './helpers/neuralMapBar';

test('real Neural workspace uses one Story browser, preserves context and retains drafts on provider failure',async({page},info)=>{
 let releaseProvider!:()=>void;const providerGate=new Promise<void>(resolve=>{releaseProvider=resolve;});
 await page.route('**/api/**',async route=>{
  const url=new URL(route.request().url());
  if(url.pathname==='/api/config/upload-limits')return route.fulfill({json:{jsonBodyLimitBytes:8*1024*1024,parseDocumentMaxBytes:4*1024*1024}});
  if(url.pathname==='/api/world-memory/status')return route.fulfill({json:{status:{objectCount:6,sourceCount:4,relationCount:6}}});
  if(url.pathname==='/api/world-memory/revision')return route.fulfill({json:{graphRevision:1}});
  if(url.pathname==='/api/world-memory/graph-edges')return route.fulfill({json:{edges:[],graphRevision:1}});
  if(url.pathname==='/api/world-memory/graph-v2'){
   const nodes=Array.from({length:6},(_,index)=>({id:'o'+index,nodeKey:'object:o'+index,sourceId:'fixture-source',label:index===0?'Infrared astronomy':`Recorded astronomy publication ${index}: Webb reveals infrared Carina nebula`,kind:index===0?'entity':'evidence',weight:.8,metadata:{canonicalObjectId:'o'+index,objectType:index===0?'concept':'document',recordType:index===0?'entity':'evidence',publisher:'Fixture Science',publishedAt:index?`2022-07-${11+index}T12:00:00Z`:undefined,summary:'Synthetic source-backed qualification record.'}}));
   const edges=nodes.slice(1).map((node,index)=>({id:'e'+index,sourceNodeKey:'object:o0',targetNodeKey:node.nodeKey,relation:'mentions',weight:.9,metadata:{label:'mentions',status:'draft',evidence:'Synthetic retained mention, not corroboration.'}}));
   return route.fulfill({json:{graph:{graphRevision:1,queryFingerprint:'fixture',policyFingerprint:'investigative',cursor:'fixture-page-cursor',seedNodes:nodes,contextNodes:[],edges,counts:{returnedSeeds:6,returnedContext:0,returnedNodes:6,returnedEdges:5,totalMatchingSeeds:2000000,hasMore:true,supportingSources:4,seedClassificationExact:true},diagnostics:{integrity:'healthy',returnedNodes:6,returnedEdges:5},quality:{connectivity:'connected'}}}});
  }
  // All provider calls fail locally; no native/model/private request can leave the fixture.
  if(url.pathname.startsWith('/api/ai/')){await providerGate;return route.fulfill({status:503,json:{error:'Fixture provider unavailable'}});}
  return route.fulfill({json:{settings:{},entries:[],entities:[],connections:[],sources:[],projects:[],artifacts:[],runs:[]}});
 });
 await page.setViewportSize({width:1500,height:1000});await page.goto('/tests/e2e/fixtures/neural-audit.html');
 await loadMap(page).click();
 await expect(page.locator('.neural-header-stats')).toContainText('Nodes6');
 const paging=page.getByRole('button',{name:'Load next',exact:true});await expect(paging).toBeVisible();
 expect(await paging.evaluate(node=>({inControls:Boolean(node.closest('.neural-stage-status')),rounded:parseFloat(getComputedStyle(node).borderRadius)>0,styled:getComputedStyle(node).backgroundColor!=='rgba(0, 0, 0, 0)'||getComputedStyle(node).backgroundImage!=='none'}))).toEqual({inControls:true,rounded:true,styled:true});
 await page.getByRole('button',{name:'Story',exact:true}).click();
 const chooser=page.getByRole('region',{name:'Choose a story'});await expect(chooser).toBeVisible();
 await page.keyboard.press('Escape');await expect(chooser).toHaveCount(0);
 await expect(page.getByRole('button',{name:'Story',exact:true})).toBeFocused();
 await page.getByRole('button',{name:'Story',exact:true}).click();
 await expect(chooser.locator('.neural-story-options>button').first()).toBeVisible();
 await chooser.locator('.neural-story-options>button').first().click();
 await expect(page.getByRole('complementary',{name:'Record details'})).toContainText('Recorded astronomy publication');
 await expect(page.getByRole('button',{name:'Story',exact:true})).toHaveAttribute('aria-expanded','false');
 await expect(chooser).toHaveCount(0);
 await expect(page.getByRole('button',{name:'Cluster Inspector',exact:true})).toHaveCount(0);
 await page.getByRole('button',{name:'Analysis',exact:true}).click();
 await expect(page.getByRole('complementary',{name:'Record details'})).toHaveCount(0);
 await page.getByRole('button',{name:'Analysis',exact:true}).click();
 await expect(page.getByRole('complementary',{name:'Record details'})).toContainText('Recorded astronomy publication');
 await page.screenshot({path:info.outputPath('neural-direct-story-actual-workspace-synthetic-records.png')});
 await expect(page.getByRole('button',{name:'Neural Map intelligence model settings'})).toHaveCount(0);
 await expect(page.locator('[data-neural-stage] .neural-stage-status')).toHaveCount(0);
 // Qualify the real graph header with both inspectors open, rather than a
 // simplified canvas fixture that lacks the live status receipt.
 await page.getByRole('button',{name:'Story',exact:true}).click();
 for(const width of [1500,1280,900,740]){
  await page.setViewportSize({width:1500,height:1000});
  await page.getByRole('region',{name:'Cluster publication timeline'}).getByRole('button',{name:/Recorded astronomy publication 1/}).click();
  await expect(page.getByRole('complementary',{name:'Record details'})).toBeVisible();
  await page.setViewportSize({width,height:1000});
  await expect.poll(()=>page.locator('.neural-map-header').evaluate(node=>{
   const controls=node.querySelector('.neural-bar')!.getBoundingClientRect(),header=node.getBoundingClientRect();
   const canvas=document.querySelector('[data-neural-stage]')!.getBoundingClientRect();
   return controls.left>=header.left&&controls.right<=header.right&&controls.bottom<=header.bottom&&header.bottom<=canvas.top;
  })).toBe(true);
  await expect.poll(()=>page.locator('[data-story-node]:visible').evaluateAll(nodes=>nodes.every(node=>{
   const r=node.getBoundingClientRect(),stage=node.closest('[data-neural-stage]')!.getBoundingClientRect();
   return r.left>=stage.left&&r.right<=stage.right&&r.top>=stage.top&&r.bottom<=stage.bottom;
  }))).toBe(true);
  await page.screenshot({path:info.outputPath(`neural-story-two-inspectors-${width}-synthetic.png`)});
 }
 await page.getByRole('button',{name:'Story',exact:true}).click();
 await page.setViewportSize({width:1500,height:1000});
 await page.getByRole('region',{name:'Cluster publication timeline'}).getByRole('button',{name:/Recorded astronomy publication 1/}).click();
 // Discard only the synthetic fixture's prior camera receipt so the next
 // assertion must observe the newly settled drag, not an earlier truthy pose.
 await page.evaluate(()=>{
  const key='neural-map-view-preferences-v1',views=JSON.parse(localStorage.getItem(key)||'[]');
  for(const view of views)if(view.selectedNodeId==='object:o1')delete view.camera;
  localStorage.setItem(key,JSON.stringify(views));
 });
 // Keep the selected source and focused story, then move the real camera.
 const canvas=page.locator('canvas');await expect(canvas).toBeVisible();
 const drag=await canvas.evaluate(element=>{const rect=element.getBoundingClientRect();for(const x of [.12,.25,.4,.6])for(const y of [.15,.3,.5]){const start={x:rect.x+rect.width*x,y:rect.y+rect.height*y},end={x:start.x+rect.width*.1,y:start.y+rect.height*.12};if(document.elementFromPoint(start.x,start.y)===element&&document.elementFromPoint(end.x,end.y)===element)return {start,end};}return null;});
 expect(drag,'camera drag must start on the canvas, not a Story caption').toBeTruthy();
 await page.mouse.move(drag!.start.x,drag!.start.y);
 await page.mouse.down();await page.mouse.move(drag!.end.x,drag!.end.y,{steps:8});await page.mouse.up();
 await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('neural-map-view-preferences-v1')||'[]').find((item:any)=>item.selectedNodeId==='object:o1')?.camera)).toBeTruthy();
 await setNodeLimit(page,'5000');
 // A busy/offline revision service cannot gate an already authorized graph.
 await expect.poll(()=>page.evaluate(()=>new Promise<number>((resolve,reject)=>{
  const open=indexedDB.open('gods-eye-neural-graph-cache');open.onerror=()=>reject(open.error);open.onsuccess=()=>{
   const db=open.result,tx=db.transaction('graphs','readonly'),read=tx.objectStore('graphs').getAll();
   read.onsuccess=()=>resolve(read.result.filter(item=>item.entry?.graph.nodes.length===6).length);read.onerror=()=>reject(read.error);tx.oncomplete=()=>db.close();
  };
 }))).toBeGreaterThan(0);
 await page.getByRole('button',{name:'Leave fixture Neural',exact:true}).click();
 // Retirement flushes the final pose, including any remaining drag damping.
 const beforeView=await page.evaluate(()=>JSON.parse(localStorage.getItem('neural-map-view-preferences-v1')||'[]').find((item:any)=>item.selectedNodeId==='object:o1'));

 let releaseRevision!:()=>void;const revisionGate=new Promise<void>(resolve=>{releaseRevision=resolve;});
 await page.route('**/api/world-memory/revision',async route=>{await revisionGate;await route.fulfill({status:503,json:{error:'Fixture offline'}});});
 await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
  (window as any).neuralAuditCache.clearSession();
  const open=indexedDB.open('gods-eye-neural-graph-cache');open.onerror=()=>reject(open.error);open.onsuccess=()=>{
   const db=open.result,tx=db.transaction('graphs','readwrite'),store=tx.objectStore('graphs'),read=store.getAll();
   read.onsuccess=()=>{for(const item of read.result)store.put({...item,savedAt:Date.now()-2*24*60*60*1000});};
   tx.oncomplete=()=>{db.close();resolve();};tx.onerror=()=>reject(tx.error);
  };
 }));
 await page.getByRole('button',{name:'Return to fixture Neural',exact:true}).click();
 await expect(page.locator('.neural-header-stats')).toContainText('Nodes');
 await expect(page.getByRole('button',{name:'Freshness unverified',exact:true})).toBeVisible();
 await expectNodeLimit(page,'5000');
 await expect(page.getByRole('complementary',{name:'Record details'})).toContainText('Recorded astronomy publication 1');
 await expect(page.getByRole('region',{name:'Focused cluster'})).toBeVisible();
 await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('neural-map-view-preferences-v1')||'[]').find((item:any)=>item.selectedNodeId==='object:o1')?.camera)).toBeTruthy();
 await expect.poll(()=>page.evaluate(()=>performance.getEntriesByName('memory:camera-restored').length)).toBeGreaterThan(0);
 // The restored/offline header can have a different height. Preserve logical
 // zoom/orientation relative to the current reading frame, not old pixels.
 await expect.poll(()=>page.evaluate(previous=>{
  const view=JSON.parse(localStorage.getItem('neural-map-view-preferences-v1')||'[]').find((item:any)=>item.selectedNodeId==='object:o1');
  const mark=(performance.getEntriesByName('memory:camera-restored').at(-1) as PerformanceMark)?.detail;
  return ['position','target'].every(part=>['x','y','z'].every(axis=>Math.abs(view.camera[part][axis]-mark?.[part]?.[axis])<.5&&Math.abs(view.camera[part][axis]/view.storyDistance-previous.camera[part][axis]/previous.storyDistance)<.002));
 },beforeView)).toBe(true);
 const afterView=await page.evaluate(()=>JSON.parse(localStorage.getItem('neural-map-view-preferences-v1')||'[]').find((item:any)=>item.selectedNodeId==='object:o1'));
 for(const part of ['position','target'])for(const axis of ['x','y','z'])expect(afterView.camera[part][axis]/afterView.storyDistance).toBeCloseTo(beforeView.camera[part][axis]/beforeView.storyDistance,2);
 await expect(page.locator('[data-story-node="object:o1"] img'), 'selected graph label does not duplicate the full inspector image').toHaveCount(0);
 await page.screenshot({path:info.outputPath('neural-restored-story-camera-source-inspector.png')});
 await page.getByRole('button',{name:'Close record details'}).click();
 releaseRevision();
 await page.reload();
 await expect(page.locator('.neural-header-stats')).toContainText('Nodes4');
 await expect(page.getByRole('region',{name:'Focused cluster'})).toBeVisible();
 await expect.poll(()=>page.evaluate(()=>performance.getEntriesByName('memory:camera-restored').length)).toBeGreaterThan(0);
 await page.getByRole('button',{name:'Map tools',exact:true}).click();await page.getByRole('menuitem',{name:/^Import map JSON/}).click();
 const text=page.getByPlaceholder('Paste text or JSON here...');await text.fill('Synthetic source text whose configured provider is unavailable.');
 await page.getByRole('button',{name:'Extract Data',exact:true}).click();
 await page.evaluate(()=>(window as any).neuralAuditDrafts.set([{id:'previous-draft',name:'Retained prior draft',type:'concept',description:'Synthetic previously staged item'}],[]));
 releaseProvider();
 await expect(page.getByText('External files and AI parsing now live in Analytics. Inputs and existing drafts are retained.')).toBeVisible();
 expect(await page.evaluate(()=>(window as any).neuralAuditDrafts.read().map((item:any)=>item.id))).toEqual(['previous-draft']);
 // Remove only the synthetic staged item after verifying retention, revealing the retained input.
 await page.evaluate(()=>(window as any).neuralAuditDrafts.set([],[]));
 await expect(text).toHaveValue('Synthetic source text whose configured provider is unavailable.');
 await page.goto('/tests/e2e/fixtures/neural-audit.html?maponly');
 await expect(page.locator('.neural-header-stats')).toContainText('Nodes4');await expect.poll(()=>page.evaluate(()=>performance.getEntriesByName('memory:first-rendered-frame').length),{timeout:20000}).toBeGreaterThan(0);
 await expect(page.getByRole('button',{name:'Map tools',exact:true})).toBeHidden();
 const fill=await page.locator('canvas').evaluate(node=>{const c=node.getBoundingClientRect(),shell=node.closest('.neural-map-shell')!.getBoundingClientRect(),body=node.closest('.neural-map-body')!.getBoundingClientRect(),viewport=node.closest('[data-neural-stage]')!.getBoundingClientRect();return{width:c.width/body.width,height:c.height/viewport.height,left:c.left-shell.left,right:shell.right-c.right};});
 expect(fill.width).toBeGreaterThan(.99);expect(fill.height).toBeGreaterThan(.99);expect(fill.left).toBeLessThanOrEqual(1);expect(fill.right).toBeLessThanOrEqual(1);
 await page.screenshot({path:info.outputPath('neural-map-only-full-modal-actual-synthetic.png')});

});


test('a searched Story survives Map Only without transient unfiltered communities clearing it',async({page},info)=>{
 await page.route('**/api/**',async route=>{
  const url=new URL(route.request().url());
  if(url.pathname==='/api/config/upload-limits')return route.fulfill({json:{jsonBodyLimitBytes:8388608,parseDocumentMaxBytes:4194304}});
  if(url.pathname==='/api/world-memory/revision')return route.fulfill({json:{graphRevision:1}});
  if(url.pathname==='/api/world-memory/graph-v2'){
   const nodes=Array.from({length:12},(_,i)=>({id:'s'+i,nodeKey:'object:s'+i,sourceId:'synthetic',label:i===0?'Shared topic':i<6?'Astronomy publication '+i+': Webb reveals infrared Carina nebula':'Unrelated financial report '+i,kind:i===0?'entity':'evidence',weight:.8,metadata:{canonicalObjectId:'s'+i,objectType:i===0?'concept':'document',recordType:i===0?'entity':'evidence',publishedAt:i?'2026-07-12T12:00:00Z':undefined}}));
   const edges=nodes.slice(1).map((n,i)=>({id:'link'+i,sourceNodeKey:nodes[0].nodeKey,targetNodeKey:n.nodeKey,relation:'mentions',weight:.9,metadata:{label:'mentions',status:'draft'}}));
   return route.fulfill({json:{graph:{graphRevision:1,queryFingerprint:'synthetic',policyFingerprint:'investigative',seedNodes:nodes,contextNodes:[],edges,counts:{returnedSeeds:12,returnedContext:0,returnedNodes:12,returnedEdges:11,totalMatchingSeeds:12,hasMore:false},diagnostics:{integrity:'healthy'},quality:{connectivity:'connected'}}}});
  }
  return route.fulfill({json:{settings:{},entries:[],entities:[],connections:[],sources:[],projects:[],artifacts:[],runs:[]}});
 });
 await page.setViewportSize({width:1500,height:1000});await page.goto('/tests/e2e/fixtures/neural-audit.html');
 await page.getByRole('combobox',{name:'Search Neural Map entities, relationships, and evidence'}).fill('Astronomy');
 await loadMap(page).click();
 await expect(page.locator('.neural-header-stats')).toContainText('Nodes6');
 await page.getByRole('button',{name:'Story',exact:true}).click();
 await page.getByRole('region',{name:'Choose a story'}).locator('.neural-story-options>button').first().click();
 await expect(page.getByRole('region',{name:'Focused cluster'})).toContainText('Coverage isolated');
 const storyText=await page.getByRole('region',{name:'Focused cluster'}).textContent();
 await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('neural-map-view-preferences-v1')||'[]')[0]?.focusedClusterId)).toBeTruthy();
 await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('neural-map-view-preferences-v1')||'[]')[0]?.storyDistance)).toBeGreaterThan(0);
 const focusedCount=await page.locator('[data-story-node]').count();
 const before=await page.evaluate(()=>JSON.parse(localStorage.getItem('neural-map-view-preferences-v1')||'[]')[0]);
 await page.goto('/tests/e2e/fixtures/neural-audit.html?maponly');
 await expect(page.getByRole('region',{name:'Focused cluster'})).toHaveText(storyText!);
 await expect(page.getByRole('complementary',{name:'Record details'})).toContainText('Astronomy publication');
 await expect(page.locator('.neural-header-stats')).toContainText('Nodes');
 expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('neural-map-view-preferences-v1')||'[]')[0]?.focusedClusterId)).toBe(before.focusedClusterId);
 const viewport=page.locator('[data-neural-stage]'),timeline=page.getByRole('region',{name:'Cluster publication timeline'});
 await expect.poll(async()=>{const v=(await viewport.boundingBox())!,t=(await timeline.boundingBox())!;return v.y+v.height<=t.y+1;}).toBe(true);
 for(const size of [{width:1920,height:1200},{width:1100,height:800}]){
  await page.setViewportSize(size);
  await expect.poll(()=>page.locator('[data-story-node]').evaluateAll((nodes,count)=>{
   const stage=document.querySelector('[data-neural-stage]')!.getBoundingClientRect();
   const reader=document.querySelector('.neural-node-details')!.getBoundingClientRect();
   return nodes.length===count&&nodes.every(node=>{
    const b=node.getBoundingClientRect();
    return b.width>0 && b.height>0 && getComputedStyle(node).visibility!=='hidden' &&
      b.left>=stage.left && b.right<=Math.min(stage.right,reader.left) && b.top>=stage.top && b.bottom<=stage.bottom;
   });
  },focusedCount)).toBe(true);
 }
 await page.screenshot({path:info.outputPath('searched-story-restored-map-only-synthetic.png')});
});

const discoveryGraph=(query='')=>{
 const topic=query.startsWith('topic:')||query.startsWith('text:');const nodes=Array.from({length:topic?3:250},(_,i)=>({id:'discover-'+i,nodeKey:'object:discover-'+i,sourceId:'synthetic-discovery',label:i===0?'AI':i===1?'New neural network research':i===2?'AI-powered forecast model':'Retained record '+i,kind:i===0?'entity':'evidence',weight:.8,metadata:{canonicalObjectId:'discover-'+i,objectType:i===0?'concept':'document',recordType:i===0?'entity':'evidence',summary:'Synthetic retained qualification record.'}}));
 return {graph:{graphRevision:7,queryFingerprint:query||'all',policyFingerprint:'investigative',seedNodes:nodes,contextNodes:[],edges:nodes.slice(1).map((n,i)=>({id:'discover-edge-'+i,sourceNodeKey:nodes[0].nodeKey,targetNodeKey:n.nodeKey,relation:'tagged_with',weight:.7,metadata:{status:'draft'}})),cursor:topic?undefined:'fixture-next',counts:{returnedSeeds:nodes.length,returnedContext:0,returnedNodes:nodes.length,returnedEdges:nodes.length-1,totalMatchingSeeds:topic?3:null,hasMore:!topic},diagnostics:{integrity:'healthy'},quality:{connectivity:'connected'}}};
};
test('retained discovery exposes hierarchy filters and arbitrary source text without rebuilding on every keystroke',async({page},info)=>{
 const graphQueries:string[]=[];let modelCalls=0;
 await page.route('**/api/**',async route=>{const url=new URL(route.request().url());if(url.pathname.includes('/feed/run'))modelCalls++;
  if(url.pathname==='/api/world-memory/discovery'){
   const query=route.request().postDataJSON().query;
   return route.fulfill({json:{topics:query.toLowerCase()==='tech'?[{label:'Technology',slug:'technology',query:'topic:Technology',related:['AI','Cybersecurity','Consumer Technology']}]:[],records:query.toLowerCase()==='machine learning'?[{id:'outside-loaded-cap',label:'Machine learning improves weather forecasts',kind:'evidence',description:'Outside the loaded map.',basis:'name or alias'}]:[],hasMore:false,graphRevision:7}});
  }
  if(url.pathname==='/api/world-memory/graph-v2'){graphQueries.push(url.searchParams.get('query')||'');return route.fulfill({json:discoveryGraph(graphQueries.at(-1))});}
  if(url.pathname==='/api/world-memory/revision')return route.fulfill({json:{graphRevision:7}});
  if(url.pathname==='/api/world-memory/graph-edges')return route.fulfill({json:{edges:[],graphRevision:7}});
  return route.fulfill({json:{settings:{},entries:[],entities:[],connections:[],sources:[],projects:[],artifacts:[],runs:[]}});
 });
 await page.setViewportSize({width:1500,height:1000});await page.goto('/tests/e2e/fixtures/neural-audit.html');
 const search=page.getByRole('combobox',{name:'Search Neural Map entities, relationships, and evidence'});
 await setNodeLimit(page,'250');
 await loadMap(page).click();await expect(page.locator('.neural-header-stats')).toContainText('Nodes250');
 await expect(page.getByText('Limit reached',{exact:true})).toBeVisible();
 const status=await page.locator('.neural-graph-status').boundingBox(),header=await page.locator('.neural-map-header').boundingBox();expect(status!.x).toBeGreaterThanOrEqual(header!.x);expect(status!.x+status!.width).toBeLessThanOrEqual(header!.x+header!.width+1);
 await search.fill('Tech');const list=page.getByRole('listbox',{name:'Topics and retained records'});await expect(list.getByRole('option').filter({hasText:'Technology'})).toContainText('includes AI, Cybersecurity, Consumer Technology');expect(graphQueries).toEqual(['']);
 await page.screenshot({path:info.outputPath('neural-topic-discovery-synthetic.png')});
 await list.getByRole('option').filter({hasText:'Technology'}).click();await expect(search).toHaveValue('Technology');await expect(page.locator('.neural-search-mode')).toHaveText('Topic');await expect(page.locator('.neural-header-stats')).toContainText('Nodes3');expect(graphQueries.at(-1)).toBe('topic:Technology');
 // Framing follows the real layout settlement, not merely the API response.
 await expect(page.locator('.neural-header-stats')).toContainText(/ready/i,{timeout:20000});
 await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('neural-map-view-preferences-v1')||'[]')[0]?.camera?.position.z)).toBeLessThan(400);
 await page.screenshot({path:info.outputPath('neural-topic-filtered-map-synthetic.png')});
 await search.fill('Machine learning');await expect(list).toContainText('Machine learning improves weather forecasts');await expect(list).toContainText('Matched title');await expect(list).not.toContainText('Article / record');await list.getByRole('option').filter({hasText:'Show all matches for “Machine learning”'}).click();await expect(page.locator('.neural-search-mode')).toHaveText('Text');expect(graphQueries.at(-1)).toBe('text:Machine learning');
 // Enter during input debounce must use the current input, never the prior query.
 await search.fill('Fresh phrase');await search.press('Enter');await expect(page.locator('.neural-search-mode')).toHaveText('Text');await expect(search).toHaveValue('Fresh phrase');await expect.poll(()=>graphQueries.at(-1)).toBe('text:Fresh phrase');
 // A wide browser can contain a narrow routed workspace beside its sidebar.
 // Keep media queries wide: only the actual workspace width may drive reflow.
 await page.locator('.neural-map-shell').evaluate(el=>{el.style.width='820px';});
 await expect.poll(()=>page.locator('.neural-map-header').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
 const host=await page.locator('.neural-map-header').boundingBox(),lastAction=await page.getByRole('button',{name:'Map tools',exact:true}).boundingBox();expect(lastAction!.x+lastAction!.width).toBeLessThanOrEqual(host!.x+host!.width+1);
 await page.locator('.neural-map-shell').evaluate(el=>{el.style.width='';});
 await page.setViewportSize({width:820,height:900});const overflow=await page.locator('.neural-map-header').evaluate(el=>el.scrollWidth-el.clientWidth);expect(overflow).toBeLessThanOrEqual(1);await page.screenshot({path:info.outputPath('neural-search-header-narrow-synthetic.png')});expect(modelCalls).toBe(0);
 await page.getByRole('button',{name:'Clear Neural Map search',exact:true}).click();await expect(search).toHaveValue('');await expect(page.locator('.neural-search-mode')).toHaveCount(0);await expect.poll(()=>graphQueries.at(-1)).toBe('');
});

test('discovery discards a delayed old query and failure retains loaded-map fallback',async({page})=>{
 let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;});let started=false;
 await page.route('**/api/**',async route=>{const url=new URL(route.request().url());
  if(url.pathname==='/api/world-memory/discovery'){const query=route.request().postDataJSON().query;if(query==='old query'){started=true;await gate;return route.fulfill({json:{topics:[],records:[{id:'old',label:'STALE query',kind:'entity',basis:'name or alias'}]}}).catch(()=>{});}if(query==='network')return route.fulfill({json:{topics:[],records:[{id:'new',label:'Current network result',kind:'entity',basis:'name or alias'}],hasMore:false}});return route.fulfill({status:503,json:{error:'Fixture offline'}});}
  if(url.pathname==='/api/world-memory/graph-v2')return route.fulfill({json:discoveryGraph('topic:AI')});
  if(url.pathname==='/api/world-memory/revision')return route.fulfill({json:{graphRevision:7}});
  if(url.pathname==='/api/world-memory/graph-edges')return route.fulfill({json:{edges:[],graphRevision:7}});
  return route.fulfill({json:{settings:{},entries:[],entities:[],connections:[],sources:[],projects:[],artifacts:[],runs:[]}});
 });
 await page.goto('/tests/e2e/fixtures/neural-audit.html');await loadMap(page).click();const search=page.getByRole('combobox',{name:'Search Neural Map entities, relationships, and evidence'});await search.fill('old query');await expect.poll(()=>started).toBe(true);await search.fill('network');await expect(page.getByRole('listbox')).toContainText('Current network result');release();await expect(page.getByRole('listbox')).not.toContainText('STALE query');
 await search.fill('AI');await expect(page.getByRole('listbox')).toContainText('Full Memory search is unavailable. Showing loaded-map matches.');await expect(page.getByRole('option').filter({hasText:'AI-powered forecast model'})).toBeVisible();
 await search.press('Escape');await expect(page.getByRole('listbox')).toBeHidden();
});

for (const {gesture,isolated} of [{gesture:'keyboard',isolated:false},{gesture:'clear button',isolated:false},{gesture:'clear button',isolated:true}]) test(`clearing a loaded literal query with ${gesture} returns to ${isolated?'the saved scope':'all Memory'} and persists it`, async ({page},info)=>{
 const graphQueries:string[]=[],graphScopes:string[]=[];
 if(isolated)await page.addInitScript(()=>{
  const make=(id:string,isIsolated:boolean)=>({id,name:id,scope:'entity',tabs:{entity:'graph',logistics:'flows',causality:'drivers',appdata:'browse'},graphSource:'world-memory',searchQuery:'',isIsolated,sourceIds:isIsolated?['synthetic-discovery']:[],createdAt:1,updatedAt:1});
  if(!localStorage.getItem('neural-map-workspaces-v1'))localStorage.setItem('neural-map-workspaces-v1',JSON.stringify({workspaces:[make('Primary Map',false),make('Scoped fixture',true)],activeId:'Scoped fixture'}));
 });
 await page.route('**/api/**',async route=>{
  const url=new URL(route.request().url());
  if(url.pathname==='/api/world-memory/graph-v2'){
   const query=url.searchParams.get('query')||'';graphQueries.push(query);graphScopes.push(url.searchParams.get('sourceIds')||'');
   return route.fulfill({json:discoveryGraph(query?'text:'+query:'')});
  }
  if(url.pathname==='/api/world-memory/discovery')return route.fulfill({json:{topics:[],records:[],hasMore:false}});
  if(url.pathname==='/api/world-memory/revision')return route.fulfill({json:{graphRevision:7}});
  if(url.pathname==='/api/world-memory/graph-edges')return route.fulfill({json:{edges:[],graphRevision:7}});
  return route.fulfill({json:{settings:{},entries:[],entities:[],connections:[],sources:[],projects:[],artifacts:[],runs:[]}});
 });
 await page.setViewportSize({width:1500,height:1000});await page.goto('/tests/e2e/fixtures/neural-audit.html');
 const search=page.getByRole('combobox',{name:'Search Neural Map entities, relationships, and evidence'}),stats=page.locator('.neural-header-stats');
 await setNodeLimit(page,'250');
 await search.fill('AI');await loadMap(page).click();
 await expect(stats).toContainText('Nodes3');expect(graphQueries).toEqual(['AI']);
 if(gesture==='keyboard') {await search.press('ControlOrMeta+A');await search.press('Backspace');}
 else await page.getByRole('button',{name:'Clear Neural Map search',exact:true}).click();
 await expect(search).toHaveValue('');await expect(stats).toContainText('Nodes250');expect(graphQueries).toEqual(['AI','']);
 await expectNodeLimit(page,'250');
 await expect.poll(()=>page.evaluate(()=>{const saved=JSON.parse(localStorage.getItem('neural-map-workspaces-v1')||'{}');return saved.workspaces?.find((workspace:any)=>workspace.id===saved.activeId)?.loadedGraphQuery;})).toBe('');
 expect(graphScopes).toEqual(isolated?['synthetic-discovery','synthetic-discovery']:['','']);
 await expect(page.getByRole('button',{name:'Clear Neural Map search',exact:true})).toHaveCount(0);
 if(gesture==='keyboard')await page.screenshot({path:info.outputPath('neural-cleared-query-all-memory-synthetic.png')});
 await page.reload();await expect(search).toHaveValue('');await expect(stats).toContainText('Nodes250');
});

test('clearing an unfinished topic query supersedes it and keeps a failed reset recoverable',async({page})=>{
 let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;});let topicStarted=false,failReset=true;
 const graphQueries:string[]=[];
 await page.route('**/api/**',async route=>{
  const url=new URL(route.request().url());
  if(url.pathname==='/api/world-memory/discovery')return route.fulfill({json:{topics:[{label:'Technology',slug:'technology',query:'topic:Technology',related:[]}],records:[],hasMore:false}});
  if(url.pathname==='/api/world-memory/graph-v2'){
   const query=url.searchParams.get('query')||'';graphQueries.push(query);
   if(query==='topic:Technology'){topicStarted=true;await gate;return route.fulfill({json:discoveryGraph(query)}).catch(()=>{});}
   if(!query&&failReset)return route.fulfill({status:503,json:{error:'Synthetic reset temporarily unavailable'}});
   return route.fulfill({json:discoveryGraph(query?'text:'+query:'')});
  }
  if(url.pathname==='/api/world-memory/revision')return route.fulfill({json:{graphRevision:7}});
  if(url.pathname==='/api/world-memory/graph-edges')return route.fulfill({json:{edges:[],graphRevision:7}});
  return route.fulfill({json:{settings:{},entries:[],entities:[],connections:[],sources:[],projects:[],artifacts:[],runs:[]}});
 });
 await page.goto('/tests/e2e/fixtures/neural-audit.html');
 const search=page.getByRole('combobox',{name:'Search Neural Map entities, relationships, and evidence'}),stats=page.locator('.neural-header-stats');
 await setNodeLimit(page,'250');
 await search.fill('AI');await loadMap(page).click();await expect(stats).toContainText('Nodes3');
 await search.fill('Tech');await page.getByRole('option').filter({hasText:'Technology'}).click();await expect.poll(()=>topicStarted).toBe(true);
 await search.fill('');await expect(page.getByText(/Synthetic reset temporarily unavailable/)).toBeVisible();
 const clear=page.getByRole('button',{name:'Clear Neural Map search',exact:true});await expect(clear).toBeVisible();
 failReset=false;await clear.click();await expect(stats).toContainText('Nodes250');release();
 await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('neural-map-workspaces-v1')||'{}').workspaces?.[0]?.loadedGraphQuery)).toBe('');
 await expect(stats).toContainText('Nodes250');await expect(search).toHaveValue('');await expect(clear).toHaveCount(0);
 // The client retries a 503 three times before showing its existing error UI.
 expect(graphQueries).toEqual(['AI','topic:Technology','','','','']);
});

for(const gesture of ['keyboard','clear button'])test(`an immediate reopen at the cleared-query save never revives old text (${gesture})`,async({page})=>{
 await page.addInitScript(()=>{
  const original=Storage.prototype.setItem;
  Storage.prototype.setItem=function(key,value){
   original.call(this,key,value);
   if(this!==localStorage||key!=='neural-map-workspaces-v1'||sessionStorage.getItem('clear-reopen-armed')!=='1')return;
   const saved=JSON.parse(value),workspace=saved.workspaces.find((row:any)=>row.id===saved.activeId);
   if(workspace.loadedGraphQuery!=='')return;
   original.call(sessionStorage,'clear-reopen-armed','done');
   original.call(sessionStorage,'clear-reopen-record',JSON.stringify(workspace));
   location.reload();
  };
 });
 const queries:string[]=[];
 await page.route('**/api/**',route=>{
  const url=new URL(route.request().url());
  if(url.pathname==='/api/world-memory/graph-v2'){const query=url.searchParams.get('query')||'';queries.push(query);return route.fulfill({json:discoveryGraph(query?'text:'+query:'')});}
  if(url.pathname==='/api/world-memory/discovery')return route.fulfill({json:{topics:[],records:[],hasMore:false}});
  if(url.pathname==='/api/world-memory/revision')return route.fulfill({json:{graphRevision:7}});
  if(url.pathname==='/api/world-memory/graph-edges')return route.fulfill({json:{edges:[],graphRevision:7}});
  return route.fulfill({json:{settings:{},entries:[],entities:[],connections:[],sources:[],projects:[],artifacts:[],runs:[]}});
 });
 await page.goto('/tests/e2e/fixtures/neural-audit.html');const search=page.getByRole('combobox',{name:'Search Neural Map entities, relationships, and evidence'});
 await setNodeLimit(page,'250');await search.fill('AI');await loadMap(page).click();await expect(page.locator('.neural-header-stats')).toContainText('Nodes3');
 await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('neural-map-workspaces-v1')||'{}').workspaces?.[0]?.searchQuery)).toBe('AI');
 if(gesture==='keyboard'){await search.focus();await search.press('ControlOrMeta+A');}
 await page.evaluate(()=>sessionStorage.setItem('clear-reopen-armed','1'));
 await Promise.all([page.waitForEvent('load'),gesture==='keyboard'?search.press('Backspace'):page.getByRole('button',{name:'Clear Neural Map search',exact:true}).click()]);
 const saved=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('clear-reopen-record')||'{}'));
 expect(saved.searchQuery).toBe('');expect(saved.loadedGraphQuery).toBe('');await expect(search).toHaveValue('');await expect(page.locator('.neural-header-stats')).toContainText('Nodes250');expect(queries.slice(1).every(query=>query==='')).toBe(true);
});

test('reopening before connection reconciliation recovers the committed bounded map',async({page})=>{
 let release!:()=>void;const pending=new Promise<void>(resolve=>{release=resolve;});const queries:string[]=[];
 await page.route('**/api/**',async route=>{
  const url=new URL(route.request().url());
  if(url.pathname==='/api/world-memory/graph-v2'){queries.push(url.searchParams.get('query')||'');return route.fulfill({json:discoveryGraph()});}
  if(url.pathname==='/api/world-memory/graph-edges'){await pending;return route.fulfill({json:{edges:[],graphRevision:7}}).catch(()=>{});}
  if(url.pathname==='/api/world-memory/revision')return route.fulfill({json:{graphRevision:7}});
  return route.fulfill({json:{settings:{},entries:[],entities:[],connections:[],sources:[],projects:[],artifacts:[],runs:[]}});
 });
 try{
  await page.goto('/tests/e2e/fixtures/neural-audit.html');await setNodeLimit(page,'250');await loadMap(page).click();await expect(page.locator('.neural-header-stats')).toContainText('Nodes250');
  await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('neural-map-workspaces-v1')||'{}').workspaces?.[0]?.loadedGraphQuery)).toBe('');
  await page.reload();await expect(page.locator('.neural-header-stats')).toContainText('Nodes250');await expect(page.getByText('Loading connections…',{exact:true})).toBeVisible();await expect(page.getByRole('button',{name:'Retry connections',exact:true})).toHaveCount(0);expect(queries).toEqual(['','']);
 }finally{release();}
});

for(const isolated of [false,true])test(`multiple records and topics share one bounded map ${isolated?'inside the saved scope':'across Memory'}`,async({page},info)=>{
 if(isolated)await page.addInitScript(()=>{const row=(id:string,isIsolated:boolean)=>({id,name:id,scope:'entity',tabs:{entity:'graph',logistics:'flows',causality:'drivers',appdata:'browse'},graphSource:'world-memory',searchQuery:'',isIsolated,sourceIds:isIsolated?['synthetic-discovery']:[],createdAt:1,updatedAt:1});if(!localStorage.getItem('neural-map-workspaces-v1'))localStorage.setItem('neural-map-workspaces-v1',JSON.stringify({workspaces:[row('Primary Map',false),row('Scoped fixture',true)],activeId:'Scoped fixture'}));});
 const reads:any[]=[];
 await page.route('**/api/**',route=>{
  const url=new URL(route.request().url());
  if(url.pathname==='/api/world-memory/discovery'){const query=route.request().postDataJSON().query;return route.fulfill({json:{topics:/tech/i.test(query)?[{label:'Technology',slug:'technology',query:'topic:Technology',related:[]}]:[],records:/harbor/i.test(query)?[{id:'harbor-north',label:'Harbor North',kind:'entity',description:'Retained fixture',basis:'name or alias'}]:[],hasMore:false}});}
  if(url.pathname==='/api/world-memory/graph-v2'){const input=route.request().method()==='POST'?route.request().postDataJSON():Object.fromEntries(url.searchParams);reads.push(input);const result=discoveryGraph(input.selections?.length?'text:selection':input.query?'text:'+input.query:'');if(input.selections?.length){const names=['Harbor North','Technology','Retained technology source'],ids=['harbor-north','technology','technology-source'];result.graph.seedNodes.forEach((node,i)=>{node.id=ids[i];node.nodeKey='object:'+ids[i];node.label=names[i];node.kind=i<2?'entity':'evidence';node.metadata.canonicalObjectId=ids[i];node.metadata.objectType=i===0?'organization':i===1?'concept':'document';});result.graph.edges.forEach((edge,i)=>{edge.sourceNodeKey=result.graph.seedNodes[0].nodeKey;edge.targetNodeKey=result.graph.seedNodes[i+1].nodeKey;});}return route.fulfill({json:result});}
  if(url.pathname==='/api/world-memory/revision')return route.fulfill({json:{graphRevision:7}});
  if(url.pathname==='/api/world-memory/graph-edges')return route.fulfill({json:{edges:[],graphRevision:7}});
  return route.fulfill({json:{settings:{},entries:[],entities:[],connections:[],sources:[],projects:[],artifacts:[],runs:[]}});
 });
 await page.setViewportSize({width:1500,height:1000});await page.goto('/tests/e2e/fixtures/neural-audit.html');const search=page.getByRole('combobox',{name:'Search Neural Map entities, relationships, and evidence'});
 await setNodeLimit(page,'250');await page.getByRole('button',{name:'Select multiple records and topics'}).click();
 const compare=page.getByRole('dialog',{name:'Compare map scopes'}),chooser=compare.getByRole('textbox',{name:'Find comparison scope'});
 await chooser.fill('Harbor');await compare.getByRole('button').filter({hasText:'Harbor North'}).click();await compare.getByRole('tab',{name:'Topics',exact:true}).click();await chooser.fill('Tech');await compare.getByRole('button').filter({hasText:'Technology'}).click();
 const draft=compare.getByLabel('Comparison draft',{exact:true});await expect(draft).toContainText('Harbor North');await expect(draft).toContainText('Technology');await expect(draft).toContainText('2/8 selected');
 await compare.getByRole('button',{name:'Show connections',exact:true}).click();await expect(compare).toHaveCount(0);
 const selection=page.getByLabel('Map comparison selection');await expect(page.locator('.neural-header-stats')).toContainText('Nodes3');expect(reads.at(-1).selections).toEqual([{objectId:'harbor-north'},{query:'topic:Technology'}]);expect(reads.at(-1).limit).toBe(250);expect(reads.at(-1).sourceIds).toEqual(isolated?['synthetic-discovery']:undefined);
 await expect.poll(()=>page.evaluate(()=>{const saved=JSON.parse(localStorage.getItem('neural-map-workspaces-v1')||'{}');return saved.workspaces.find((row:any)=>row.id===saved.activeId).selections?.length;})).toBe(2);
 await expect(page.locator('.neural-header-stats')).toContainText(/ready/i,{timeout:15000});await expect(page.locator('canvas')).toBeVisible();await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('neural-map-view-preferences-v1')||'[]')[0]?.camera?.position.z),{timeout:15000}).toBeLessThan(500);await expect(page.getByRole('button',{name:'Inspect Harbor North',exact:true})).toBeVisible();await expect(page.getByRole('button',{name:'Inspect Technology',exact:true})).toBeVisible();await page.screenshot({path:info.outputPath('actual-multiple-neural-scopes.png')});await page.reload();await expect(selection).toContainText('Harbor North');await expect(selection).toContainText('Technology');await expect(page.locator('.neural-header-stats')).toContainText('Nodes3');
 await selection.getByRole('button',{name:'Remove Topic · Technology from comparison'}).click();await expect(selection).not.toContainText('Technology');expect(reads.at(-1).selections).toEqual([{objectId:'harbor-north'}]);
 await page.getByRole('button',{name:'Clear Neural Map search',exact:true}).click();await expect(selection).toHaveCount(0);await expect(page.locator('.neural-search-entry').locator('..')).toHaveText(/^Compare$/);await expect(page.locator('.neural-header-stats')).toContainText('Nodes250');expect(reads.at(-1).selections).toBeUndefined();expect(reads.at(-1).query).toBeUndefined();
});
