import {test,expect,type Page} from '@playwright/test';
import { expectView, loadMap, setNodeLimit, toggleView } from './helpers/neuralMapBar';
// Owner, 26 Nov 2026, from the installed build: a repeated "Checking source access", connection reads failing while
// Memory changes, the record inspector pushing Build and the camera controls, a clipped "Up to" number, and header
// buttons nobody could name. Browser fixture with the app's global styles; SYNTHETIC records; every /api/ route mocked.
const HUBS=['Port authority','Harbour pilots','Coastal shipping','Grain exports','Storm season','Customs reform','Rail freight','Fuel prices'];
function graph(count:number){
 const nodes:any[]=[],edges:any[]=[];
 HUBS.forEach((name,index)=>nodes.push({id:'hub'+index,nodeKey:'object:hub'+index,sourceId:'s',label:'Synthetic '+name,kind:'entity',weight:.9,metadata:{canonicalObjectId:'hub'+index,objectType:'organization',recordType:'entity'}}));
 for(let i=0;nodes.length<count;i++){const hub=i%HUBS.length,id='a'+i;
  nodes.push({id,nodeKey:'object:'+id,sourceId:'s',label:`Synthetic report ${i}: ${HUBS[hub]} update`,kind:'evidence',weight:.6,metadata:{canonicalObjectId:id,objectType:'document',recordType:'evidence',publisher:'Fixture Wire',publishedAt:new Date(Date.UTC(2026,9,1+(i%40),12)).toISOString()}});
  edges.push({id:'e'+i,sourceId:'s',sourceNodeKey:'object:hub'+hub,targetNodeKey:'object:'+id,relation:'mentions',weight:.9,metadata:{label:'mentions',status:'draft'}});
  // Some reports also mention the next subject, so the map forms readable stories.
  if(i%7===0)edges.push({id:'x'+i,sourceId:'s',sourceNodeKey:'object:hub'+((hub+1)%HUBS.length),targetNodeKey:'object:'+id,relation:'mentions',weight:.5,metadata:{label:'mentions',status:'draft'}});
 }
 return {nodes,edges};
}
async function mock(page:Page){
 const {nodes,edges}=graph(300);const state={revision:1,accessReads:0};
 await page.route('**/api/**',async route=>{
  const url=new URL(route.request().url()),p=url.pathname;
  if(p==='/api/world-memory/revision')return route.fulfill({json:{graphRevision:state.revision}});
  if(p==='/api/world-memory/status')return route.fulfill({json:{status:{graphRevision:state.revision,objectCount:nodes.length,sourceCount:1,relationCount:edges.length}}});
  if(p==='/api/world-memory/graph-v2')return route.fulfill({json:{graph:{graphRevision:state.revision,queryFingerprint:'owner',policyFingerprint:'investigative',seedNodes:nodes,contextNodes:[],edges:[],counts:{returnedSeeds:nodes.length,returnedContext:0,returnedNodes:nodes.length,returnedEdges:0,totalMatchingSeeds:nodes.length,hasMore:false,supportingSources:1,seedClassificationExact:true},diagnostics:{integrity:'sparse'}}}});
  if(p==='/api/world-memory/graph-edges'){
   // Background intake writes before every first page; the server reads that page at the current revision.
   const body=route.request().postDataJSON();state.revision++;
   if((body.offset||0)>0&&body.graphRevision!==state.revision)return route.fulfill({status:409,json:{error:'Unified Memory changed while loading connections.',detail:{graphRevision:state.revision}}});
   const ids=new Set((body.objectIds||[]).map((id:string)=>'object:'+id));
   return route.fulfill({json:{graphRevision:state.revision,edges:edges.filter(e=>ids.has(e.sourceNodeKey)||ids.has(e.targetNodeKey))}});
  }
  if(p==='/api/world-memory/objects/by-ids'){state.accessReads++;const ids=(url.searchParams.get('ids')||'').split(',').filter(Boolean);return route.fulfill({json:{objects:ids.map(id=>({id,sourceCount:1,reviewStatus:'unreviewed',quarantineStatus:'clear'}))}});}
  if(p.startsWith('/api/ai/')||p.startsWith('/api/connectors/research'))return route.fulfill({status:503,json:{error:'Fixture provider unavailable'}});
  return route.fulfill({json:{objects:[],hasMore:false,engines:[],conversations:[],projects:[],entries:[],enabled:false,settings:{},records:[],entities:[],connections:[],sources:[],artifacts:[],runs:[],scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}}}});
 });
 return state;
}
const rect=(page:Page,selector:string)=>page.locator(selector).first().evaluate(node=>{const r=node.getBoundingClientRect();return {x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height)};});
const CAMERA='[title="Zoom In"],[aria-label="Zoom In"]';
const layout=async(page:Page)=>({build:await rect(page,'.node-studio'),camera:await rect(page,CAMERA)});
// After a node-cap reload the renderer remounts and its controls settle for a moment; measure once nothing moves.
async function settledLayout(page:Page){
 await expect(page.locator(CAMERA).first()).toBeVisible({timeout:20000});
 let last='';
 await expect.poll(async()=>{const now=JSON.stringify(await layout(page));const same=now===last;last=now;return same;},{timeout:20000,intervals:[700]}).toBe(true);
 return JSON.parse(last) as Awaited<ReturnType<typeof layout>>;
}

test('Neural Map keeps Build, the camera controls and the header steady while Memory changes',async({page},info)=>{
 test.setTimeout(150000);
 const state=await mock(page);
 await page.setViewportSize({width:1500,height:950});
 await page.goto('/tests/e2e/fixtures/neural-app-styles.html');
 const cap=page.getByLabel('Neural Map node load limit');await setNodeLimit(page,'1000');
 await loadMap(page).click();
 await expect(page.locator('.neural-header-stats')).toContainText('Nodes300',{timeout:60000});

 // Connections load although Memory moved before every batch's first page; no notice, nothing left to retry.
 await expect(page.getByRole('button',{name:'Retry connections'})).toHaveCount(0,{timeout:30000});
 await expect(page.getByText(/Connection loading did not finish/)).toHaveCount(0);
 expect(state.revision).toBeGreaterThan(1);

 // The node cap shows its whole number: the select is at least as wide as "100,000" plus the native arrow.
 await page.getByRole('button',{name:'View',exact:true}).click();
 for(const value of ['10000','100000']){
  await cap.selectOption(value);
  // The browser's own width for this select (its widest option plus the native arrow, same padding and font).
  const spare=await cap.evaluate((node:HTMLSelectElement)=>{const probe=node.cloneNode(true) as HTMLSelectElement;
   Object.assign(probe.style,{width:'auto',minWidth:'0',maxWidth:'none',position:'absolute',visibility:'hidden'});
   node.parentElement!.append(probe);const needed=probe.offsetWidth;probe.remove();return node.offsetWidth-needed;});
  expect(spare,`the field shows all of "${Number(value).toLocaleString()}"`).toBeGreaterThanOrEqual(0);
 }
 await cap.selectOption('1000');await page.getByRole('button',{name:'View',exact:true}).press('Escape');

 // Header: occasional actions live in one menu whose rows say what they do.
 await page.getByRole('button',{name:'Map tools',exact:true}).click();
 for(const name of [/^Import files/,/^Import map JSON/,/^Open map in its own window/,/^Send to World Map as a layer/])await expect(page.getByRole('menuitem',{name})).toBeVisible();
 await page.keyboard.press('Escape');await expect(page.getByRole('menu',{name:'Map tools'})).toHaveCount(0);
 await expect(page.locator('.neural-map-header')).toHaveClass(/ge-side-surface/);

 // Memory writes (background collection) never replace Build with "Checking source access".
 const build=page.getByRole('region',{name:'Build',exact:true});await expect(build).toBeVisible();
 for(let index=0;index<16;index++){
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('world-memory:invalidated')));
  await page.waitForTimeout(200);
  await expect(build.getByText('Checking source access')).toHaveCount(0);
 }
 await expect.poll(()=>state.accessReads,{timeout:15000}).toBeGreaterThan(0);

 // Opening a record moves neither Build nor the camera controls; the inspector is flush with the map's right edge and
 // ends above the camera row (owner, 30 Nov 2026: "the card is not aligned on the right").
 await expectView(page,'Labels',true);
 const before=await settledLayout(page);
 await page.locator('[data-story-node]:visible').first().click();
 const inspector=page.getByRole('complementary',{name:'Record details'});await expect(inspector).toBeVisible();
 // Sampled several times over two seconds: no frame may show Build or the camera controls elsewhere.
 for(let sample=0;sample<5;sample++){expect(await layout(page)).toEqual(before);await page.waitForTimeout(400);}
 const panel=await rect(page,'.neural-node-details');
 expect(panel.y+panel.h).toBeLessThanOrEqual(before.build.y);
 expect(panel.y+panel.h).toBeLessThanOrEqual(before.camera.y);
 const map=await rect(page,'[data-neural-stage]');expect(map.x+map.w-(panel.x+panel.w)).toBe(12);
 await page.screenshot({path:info.outputPath('synthetic-neural-inspector-floats.png')});
 await page.getByRole('button',{name:'Close record details'}).click();
 await toggleView(page,'Labels');

 // In a story, choosing, closing and choosing again moves nothing.
 await page.getByRole('button',{name:'Story',exact:true}).click();
 const chooser=page.getByRole('region',{name:'Choose a story'});
 const broad=chooser.getByRole('checkbox',{name:/Show broad topic groups/});if(await broad.count())await broad.check();
 await chooser.locator('.neural-story-options>button').first().click();
 await expect(inspector).toBeVisible();
 // The headless renderer sometimes fails in this story after the cap reloads (also at 6fcb807b; it then shows Retry
 // Neural Map renderer), so the camera box is compared whenever the controls exist.
 const storyLayout=async()=>({build:await rect(page,'.node-studio'),stage:await rect(page,'.neural-map-stage'),camera:await page.locator(CAMERA).count()?await rect(page,CAMERA):null});
 let last='';await expect.poll(async()=>{const now=JSON.stringify(await storyLayout());const same=now===last;last=now;return same;},{timeout:20000,intervals:[800]}).toBe(true);
 const story=JSON.parse(last);
 await page.getByRole('button',{name:'Close record details'}).click();await page.waitForTimeout(500);
 expect(await storyLayout()).toEqual(story);
 await expect(page.getByRole('note').filter({hasText:'Choose a publication'})).toBeVisible();
 await page.getByRole('region',{name:'Cluster publication timeline'}).getByRole('button').filter({hasText:/Synthetic report/}).first().click();
 await expect(inspector).toBeVisible();
 for(let sample=0;sample<4;sample++){expect(await storyLayout()).toEqual(story);await page.waitForTimeout(400);}
 await page.screenshot({path:info.outputPath('synthetic-neural-story-steady.png')});
});
