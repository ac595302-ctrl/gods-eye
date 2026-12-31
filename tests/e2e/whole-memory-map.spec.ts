import {test,expect,type Page} from '@playwright/test';
import Database from 'better-sqlite3';
import {MemoryGraphTiles} from '../../src/platform/memory/server/graph/memoryGraphTiles';
import { openBuild, toggleView } from './helpers/neuralMapBar';

// Whole Memory streamed by view, end to end: the real tile server module over SYNTHETIC records (20,000 in six
// meaning clusters) answers the real Neural Map view. Only the tile and record routes are served from this process.
const kinds=['source','person','organization','event','place','topic'];
async function syntheticTiles(){
 const db=new Database(':memory:');
 db.exec("CREATE TABLE intel_world_memory_objects(id TEXT PRIMARY KEY,kind TEXT,display_label TEXT,deleted_at TEXT,quarantine_status TEXT,review_status TEXT NOT NULL DEFAULT 'unreviewed')");
 const vectors=new Map<string,Float32Array>();let seed=11;const r=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296-.5;};
 const insert=db.prepare('INSERT INTO intel_world_memory_objects(id,kind,display_label) VALUES(?,?,?)');
 db.transaction(()=>{for(let i=0;i<20000;i++){const cluster=i%6,id='rec-'+i;insert.run(id,kinds[cluster],`Synthetic ${kinds[cluster]} ${i}`);
  const v=new Float32Array(32);v[cluster*2]=4;v[cluster*2+1]=2*Math.sin(i);for(let k=0;k<32;k++)v[k]+=r()*1.4;vectors.set(id,v);}})();
 // SYNTHETIC relationships: each record links to a neighbour in its cluster, every 25th to the next cluster, and
 // every 50th of those as a reported cause; a few are withdrawn.
 db.exec("CREATE TABLE intel_world_memory_relations(id TEXT PRIMARY KEY,source_object_id TEXT NOT NULL,target_object_id TEXT NOT NULL,relation_type TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'draft',deleted_at TEXT,metadata_json TEXT NOT NULL DEFAULT '{}')");
 const relate=db.prepare('INSERT INTO intel_world_memory_relations(id,source_object_id,target_object_id,relation_type,deleted_at) VALUES(?,?,?,?,?)');
 db.transaction(()=>{for(let i=0;i<20000;i++){relate.run('n'+i,'rec-'+i,'rec-'+((i+6)%20000),'linked_to',i%997===0?'2026-11-01':null);
  if(i%25===0)relate.run('x'+i,'rec-'+i,'rec-'+((i+1)%20000),i%50===0?'contributes_to':'linked_to',null);}})();
 const tiles=new MemoryGraphTiles({db,marker:()=>'m',vectors:ids=>new Map(ids.flatMap(id=>vectors.has(id)?[[id,vectors.get(id)!] as const]:[])),
  records:(after,limit)=>db.prepare("SELECT rowid,id,kind,display_label label FROM intel_world_memory_objects WHERE rowid>? AND deleted_at IS NULL ORDER BY rowid LIMIT ?").all(after,limit) as never});
 await tiles.ensure();return tiles;
}
async function serve(page:Page,tiles:MemoryGraphTiles){
 let requests=0;
 await page.route('**/api/world-memory/graph-tiles/status',route=>route.fulfill({json:tiles.status()}));
 await page.route('**/api/world-memory/graph-tiles?*',route=>{requests++;const q=new URL(route.request().url()).searchParams;
  return route.fulfill({json:tiles.tile({mode:q.get('mode')==='records'?'records':'cells',level:Number(q.get('level')),x0:Number(q.get('x0')),y0:Number(q.get('y0')),x1:Number(q.get('x1')),y1:Number(q.get('y1'))})});});
 await page.route('**/api/world-memory/records/**',route=>{const id=decodeURIComponent(new URL(route.request().url()).pathname.split('/').pop()!);
  return route.fulfill({json:{schema:'gods-eye.memory-record/v1',object:{id,kind:'evidence',subtype:'article',canonicalKey:'k:'+id,displayLabel:'Synthetic record '+id,description:'Synthetic fixture record.',aliases:[],identifiers:{},epistemicClass:'raw_observation',reviewStatus:'unreviewed',sensitivity:'internal',updatedAt:'2026-11-22T12:00:00Z',metadata:{}},
   sources:[],selectedSource:'',sourceHasMore:false,chunks:[],chunkHasMore:false,relations:[],neighbours:[],relationHasMore:false,graphRevision:1,analysis:null}});});
 return ()=>requests;
}
test('Whole Memory streams clusters, then records, and opens a record without moving the camera',async({page},info)=>{
 test.setTimeout(120_000);await page.setViewportSize({width:1500,height:1000});
 const tiles=await syntheticTiles();const requests=await serve(page,tiles);
 await page.goto('/dashboard/neural-map');await page.evaluate(()=>localStorage.removeItem('ge:whole-memory-camera'));
 await toggleView(page,'Whole Memory');
 const map=page.getByTestId('whole-memory-map');
 await expect(map).toHaveAttribute('data-mode','cells',{timeout:20_000});
 await expect(map.getByRole('status').filter({hasText:'20,000 records'})).toBeVisible();
 await expect(page.getByRole('region',{name:'Build',exact:true})).toBeHidden();
 // Lines are recorded relationships between clusters; the Links toggle hides and restores them.
 await expect.poll(async()=>Number(await map.getAttribute('data-links'))).toBeGreaterThan(0);
 await page.waitForTimeout(600);await page.screenshot({path:info.outputPath('synthetic-whole-memory-overview.png')});
 const linksButton=map.getByRole('button',{name:'Links',exact:true});await expect(linksButton).toHaveAttribute('aria-pressed','true');
 await linksButton.click();await expect(map).toHaveAttribute('data-links','0');await expect(map.getByRole('status').filter({hasText:'clusters in view'})).not.toContainText('link');
 await linksButton.click();await expect.poll(async()=>Number(await map.getAttribute('data-links'))).toBeGreaterThan(0);
 const first=requests();
 // Zoom towards the centre: cells give way to the records themselves, with a bounded number of requests.
 // Zoom where a cluster is: its label sits just right of it. Labels are placed after the frame that restores the links,
 // so wait for one to show before reading its box (under a long run's load the box was read too early, 7 Dec 2026).
 const firstLabel=map.locator('.neural-tile-label').first();await expect(firstLabel).toBeVisible();
 // Labels are drawn again as the view settles, so the first one can be replaced between the two reads.
 let label:{x:number;y:number}|null=null;await expect.poll(async()=>(label=await firstLabel.boundingBox())!==null).toBe(true);
 const box=(await map.boundingBox())!;
 await page.mouse.move(label!.x-10,label!.y+10);
 for(let i=0;i<14&&(await map.getAttribute('data-mode'))!=='records';i++){await page.mouse.wheel(0,-600);await page.waitForTimeout(260);}
 await expect(map).toHaveAttribute('data-mode','records',{timeout:10_000});
 expect(Number(await map.getAttribute('data-count'))).toBeGreaterThan(0);expect(Number(await map.getAttribute('data-count'))).toBeLessThanOrEqual(2500);
 expect(requests()-first).toBeLessThan(40);
 await page.waitForTimeout(500);await page.screenshot({path:info.outputPath('synthetic-whole-memory-records.png')});
 // Find a record under the pointer, then open it in the shared inspector.
 let found=false;
 for(let gx=.05;gx<=.95&&!found;gx+=.03)for(let gy=.1;gy<=.9&&!found;gy+=.03){await page.mouse.move(box.x+box.width*gx,box.y+box.height*gy);
  if(await map.locator('.neural-tile-hover').isVisible()){found=true;await page.mouse.down();await page.mouse.up();}}
 expect(found,'a record is reachable under the pointer').toBe(true);
 await expect(map.getByRole('complementary',{name:'Selected record'})).toContainText('Synthetic',{timeout:10_000});
 await page.screenshot({path:info.outputPath('synthetic-whole-memory-record-open.png')});
 // The camera is the operator's: it survives leaving and returning.
 const before=await page.evaluate(()=>localStorage.getItem('ge:whole-memory-camera'));expect(before).toBeTruthy();
 await toggleView(page,'Whole Memory');await expect(map).toHaveCount(0);
 await toggleView(page,'Whole Memory');
 await expect(page.getByTestId('whole-memory-map')).toHaveAttribute('data-mode','records',{timeout:20_000});
 expect(await page.evaluate(()=>localStorage.getItem('ge:whole-memory-camera'))).toBe(before);
});

test('Whole Memory 3D lifts records by meaning, keeps links, and remembers its own camera',async({page},info)=>{
 test.setTimeout(120_000);await page.setViewportSize({width:1500,height:1000});
 const tiles=await syntheticTiles();await serve(page,tiles);
 await page.goto('/dashboard/neural-map');await page.evaluate(()=>{localStorage.removeItem('ge:whole-memory-camera-3d');localStorage.removeItem('ge:whole-memory-view');});
 await toggleView(page,'Whole Memory');
 const map=page.getByTestId('whole-memory-map');await expect(map).toHaveAttribute('data-mode','cells',{timeout:20_000});
 await map.getByRole('button',{name:'3D',exact:true}).click();
 await expect(map).toHaveAttribute('data-dim','3d');await expect(map.getByRole('button',{name:'3D',exact:true})).toHaveAttribute('aria-pressed','true');
 await expect(map).toHaveAttribute('data-mode','cells',{timeout:20_000});await expect.poll(async()=>Number(await map.getAttribute('data-links'))).toBeGreaterThan(0);
 await expect(map.getByRole('status').filter({hasText:'Drag to orbit'})).toBeVisible();
 // Orbit, then zoom towards a cluster until the records themselves load, still in 3D.
 const box=(await map.boundingBox())!;await page.mouse.move(box.x+box.width/2,box.y+box.height/2);
 await page.mouse.down();await page.mouse.move(box.x+box.width/2+120,box.y+box.height/2-40,{steps:8});await page.mouse.up();
 await page.waitForTimeout(500);await page.screenshot({path:info.outputPath('synthetic-whole-memory-3d.png')});
 const label=(await map.locator('.neural-tile-label').first().boundingBox())!;await page.mouse.move(label.x-10,label.y+10);
 for(let i=0;i<24&&(await map.getAttribute('data-mode'))!=='records';i++){await page.mouse.wheel(0,-500);await page.waitForTimeout(220);}
 await expect(map).toHaveAttribute('data-mode','records',{timeout:10_000});
 await page.waitForTimeout(500);await page.screenshot({path:info.outputPath('synthetic-whole-memory-3d-records.png')});
 const saved=await page.evaluate(()=>localStorage.getItem('ge:whole-memory-camera-3d'));expect(saved).toBeTruthy();
 // The choice and the 3D camera survive leaving and returning.
 await toggleView(page,'Whole Memory');await expect(map).toHaveCount(0);
 await toggleView(page,'Whole Memory');
 await expect(page.getByTestId('whole-memory-map')).toHaveAttribute('data-dim','3d');
 await expect(page.getByTestId('whole-memory-map')).toHaveAttribute('data-mode','records',{timeout:20_000});
 expect(await page.evaluate(()=>localStorage.getItem('ge:whole-memory-camera-3d'))).toBe(saved);
});

test('leaving Whole Memory returns to the same Build scene',async({page})=>{
 test.setTimeout(120_000);await page.setViewportSize({width:1500,height:1000});
 const tiles=await syntheticTiles();await serve(page,tiles);
 await page.goto('/dashboard/neural-map');const studio=page.getByRole('region',{name:'Build',exact:true});await openBuild(page);
 await studio.getByRole('button',{name:/Examples & saved constructs/}).click();await studio.getByRole('button',{name:/Rubber duck/}).click();
 const count=page.getByTestId('node-count');await expect(count).toContainText('nodes',{timeout:30_000});const before=await count.textContent();
 await toggleView(page,'Whole Memory');await expect(page.getByTestId('whole-memory-map')).toHaveAttribute('data-mode','cells',{timeout:20_000});
 await toggleView(page,'Whole Memory');await expect(page.getByTestId('whole-memory-map')).toHaveCount(0);
 await expect(count).toHaveText(before!);await expect(page.locator('canvas[data-occlusion-bake]').first()).toBeVisible();
});

test('Whole Memory without meaning vectors explains what it needs and does not poll each second',async({page},info)=>{
 // SYNTHETIC records with no meaning vectors: the real tile module refuses the layout and waits.
 const db=new Database(':memory:');
 db.exec("CREATE TABLE intel_world_memory_objects(id TEXT PRIMARY KEY,kind TEXT,display_label TEXT,deleted_at TEXT,quarantine_status TEXT,review_status TEXT NOT NULL DEFAULT 'unreviewed')");
 for(let i=0;i<50;i++)db.prepare('INSERT INTO intel_world_memory_objects(id,kind,display_label) VALUES(?,?,?)').run('rec-'+i,'source','Synthetic source '+i);
 const tiles=new MemoryGraphTiles({db,marker:()=>'m',vectors:()=>new Map(),records:(after,limit)=>db.prepare('SELECT rowid,id,kind,display_label label FROM intel_world_memory_objects WHERE rowid>? ORDER BY rowid LIMIT ?').all(after,limit) as never});
 await tiles.ensure().catch(()=>{});
 let polls=0;await page.route('**/api/world-memory/graph-tiles/status',route=>{polls++;return route.fulfill({json:{...tiles.status(),...(tiles.lastError?{error:tiles.lastError}:{})}});});
 await page.setViewportSize({width:1300,height:900});await page.goto('/dashboard/neural-map');
 await toggleView(page,'Whole Memory');
 const waiting=page.getByTestId('whole-memory-map').getByRole('status').filter({hasText:'Whole Memory places records by meaning'});
 await expect(waiting).toBeVisible({timeout:20_000});
 await expect(waiting).toContainText('at least 8 sampled records; none are indexed yet');
 await expect(waiting).toContainText('The graph view works without it.');
 await expect(page.getByTestId('whole-memory-map').getByText('Too few records have meaning vectors')).toHaveCount(0);
 await page.screenshot({path:info.outputPath('whole-memory-waiting.png')});
 const seen=polls;await page.waitForTimeout(3500);expect(polls-seen,'no fast polling while waiting').toBe(0);
});
