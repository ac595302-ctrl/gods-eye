import {test,expect} from '@playwright/test';
// Backlog item 4: an explicit enrichment shows progress in Neural Map, results reload the graph
// and the camera stays where the operator left it. Stop reaches the server. No model runs here.
test('enrichment progress reloads the graph, keeps the camera, and can be stopped',async({page})=>{
 test.setTimeout(150000);
 const object={id:'enrich-root',kind:'evidence',subtype:'article',displayLabel:'Synthetic retained article',description:'Synthetic.',updatedAt:'2026-10-23T12:00:00Z',aliases:[],identifiers:{},metadata:{}};
 let graphReads=0,polls=0,cancels=0,withNeighbour=false;
 const progress=(done:number,active:boolean)=>({total:2,done,queued:active?2-done:0,running:0,failed:0,unavailable:0,active,note:'',state:'idle'});
 await page.route('**/api/**',async route=>{
  const url=new URL(route.request().url()),p=url.pathname;
  if(p.endsWith('/selection/progress')){polls++;return route.fulfill({json:polls<=4?progress(0,true):polls===5?progress(1,true):progress(2,false)});}
  if(p.endsWith('/selection/cancel')){cancels++;return route.fulfill({json:progress(0,false)});}
  if(p==='/api/world-memory/graph-v2'){
   graphReads++;withNeighbour=polls>=5;
   const node=(id:string,label:string)=>({id,label,kind:'evidence',weight:1,sourceId:'s',metadata:{canonicalObjectId:id,objectType:'document'}});
   const nodes=[node(object.id,object.displayLabel),...(withNeighbour?[node('enriched-person','Enriched person')]:[])];
   return route.fulfill({json:{graph:{graphRevision:graphReads,seedNodes:nodes,contextNodes:[],edges:[],counts:{returnedSeeds:nodes.length,returnedContext:0,returnedNodes:nodes.length,returnedEdges:0,totalMatchingSeeds:nodes.length,hasMore:false,supportingSources:1,seedClassificationExact:true},diagnostics:{integrity:'sparse'},quality:{connectivity:'sparse'}}}});
  }
  if(p==='/api/world-memory/objects')return route.fulfill({json:{objects:[object],hasMore:false,graphRevision:9}});
  if(p==='/api/world-memory/revision')return route.fulfill({json:{graphRevision:9}});
  if(p==='/api/world-memory/status')return route.fulfill({json:{status:{objectCount:1,sourceCount:1,relationCount:0}}});
  if(p==='/api/world-memory/graph-edges')return route.fulfill({json:{edges:[],graphRevision:9}});
  return route.fulfill({json:{engines:[],conversations:[],projects:[],entries:[],enabled:false,settings:{},scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}}}});
 });
 const pose=()=>page.evaluate(()=>{const state=JSON.parse(localStorage.getItem('neural-map-workspaces-v1')||'{}');return JSON.parse(localStorage.getItem('neural-map-view-preferences-v1')||'[]').find((row:any)=>row.workspaceId===state.activeId)?.camera||null;});
 await page.setViewportSize({width:1350,height:950});await page.goto('/tests/e2e/fixtures/neural-audit.html?initial='+object.id+'&neighbours=1&enrich=rev-a,rev-b');
 const strip=page.getByTestId('neural-enrichment-status');
 await expect(strip).toContainText('Enriching: 0 of 2 articles');
 await expect.poll(pose,{timeout:15000}).not.toBeNull();
 // First-load framing moves off the empty renderer's default pose; measure only what a results reload does after it.
 await expect.poll(async()=>{const now=await pose();return now?Math.hypot(now.position.x-now.target.x,now.position.y-now.target.y,now.position.z-now.target.z):Infinity;},{timeout:15000}).toBeLessThan(300);
 const settled=await pose();
 const before=settled,readsBefore=graphReads;
 await page.screenshot({path:'/private/tmp/claude-501/shots/neural-enrichment.png'});
 await expect(strip).toContainText('Enriching: 1 of 2 articles',{timeout:30000});
 await expect.poll(()=>graphReads,{timeout:8000}).toBeGreaterThan(readsBefore);
 await expect(strip).toContainText('Enrichment finished: 2 of 2 articles',{timeout:30000});
 const pollsAtEnd=polls;await page.waitForTimeout(6000);expect(polls,'polling stops when the work does').toBe(pollsAtEnd);
 const after=await pose();
 for(const key of ['position','target'])for(const axis of ['x','y','z'])expect(Math.abs(after[key][axis]-before[key][axis]),`camera ${key}.${axis} stays put`).toBeLessThan(0.5);
 await strip.getByRole('button',{name:'Dismiss',exact:true}).click();await expect(strip).toHaveCount(0);

 // A second load, still active: Stop reaches the server.
 polls=0;await page.reload();
 await expect(strip).toContainText('Enriching: 0 of 2 articles');
 await strip.getByRole('button',{name:'Stop',exact:true}).click();
 await expect.poll(()=>cancels).toBe(1);
 await expect(strip.getByRole('button',{name:'Stop',exact:true})).toHaveCount(0);
});
