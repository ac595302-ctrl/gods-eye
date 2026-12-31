import {test,expect} from '@playwright/test';
// Native check, 25 Nov 2026: background intake committed to Memory while Neural Map read its connections, so the
// read was refused ("Unified Memory changed while loading connections") and Retry sent the same old revision again.
// Since 26 Nov a continuation names the last connection it read, so a commit between two pages refuses nothing: the
// next page starts below that connection and the read carries on at the revision the server reports.
// SYNTHETIC records; no live backend.
test('a connection read continues at the new Memory revision instead of stopping',async({page})=>{
 test.setTimeout(90000);
 const node=(id:string,label:string)=>({id,label,kind:'evidence',weight:1,sourceId:'s',metadata:{canonicalObjectId:id,objectType:'document'}});
 const nodes=[node('rev-a','Synthetic harbour article'),node('rev-b','Synthetic port authority')];
 const revisionsAsked:number[]=[],cursors:(string|undefined)[]=[];
 await page.route('**/api/**',async route=>{
  const p=new URL(route.request().url()).pathname;
  if(p==='/api/world-memory/graph-v2')return route.fulfill({json:{graph:{graphRevision:1,seedNodes:nodes,contextNodes:[],edges:[],counts:{returnedSeeds:2,returnedContext:0,returnedNodes:2,returnedEdges:0,totalMatchingSeeds:2,hasMore:false,supportingSources:1,seedClassificationExact:true},diagnostics:{integrity:'sparse'}}}});
  if(p==='/api/world-memory/graph-edges'){
   const body=route.request().postDataJSON();revisionsAsked.push(body.graphRevision);cursors.push(body.after?.id);
   const edge=(id:string)=>({id,sourceId:'s',sourceNodeKey:'object:rev-a',targetNodeKey:'object:rev-b',relation:'mentions',weight:1,metadata:{canonicalRelationId:id,label:'mentions'}});
   // Memory moved to revision 2 during the first page; the server reads on and reports it.
   if(!body.after)return route.fulfill({json:{graphRevision:2,edges:[edge('rel-1')],next:{updatedAt:'2026-11-26T00:00:00.000Z',id:'rel-1'}}});
   return route.fulfill({json:{graphRevision:2,edges:[edge('rel-2')]}});
  }
  if(p==='/api/world-memory/objects')return route.fulfill({json:{objects:[],hasMore:false,graphRevision:1}});
  if(p==='/api/world-memory/revision')return route.fulfill({json:{graphRevision:1}});
  if(p==='/api/world-memory/status')return route.fulfill({json:{status:{objectCount:2,sourceCount:1,relationCount:1}}});
  return route.fulfill({json:{engines:[],conversations:[],projects:[],entries:[],enabled:false,settings:{},scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}}}});
 });
 await page.setViewportSize({width:1350,height:950});
 await page.goto('/tests/e2e/fixtures/neural-audit.html?initial=rev-a&neighbours=1');
 await expect.poll(()=>revisionsAsked.includes(2),{timeout:30000}).toBe(true);
 expect(revisionsAsked[0],'the first read used the revision the records were loaded at').toBe(1);
 expect(cursors.slice(0,2),'the second page starts below the last connection read').toEqual([undefined,'rel-1']);
 // The scan finished without a retry. Its newer revision still warrants
 // a manual refresh of the older records, with no automatic reload.
 await expect(page.getByText(/Node\s*1/)).toBeVisible({timeout:15000});
 await page.waitForTimeout(1500);
 await expect(page.getByText(/Connection loading did not finish/)).toHaveCount(0);
 await expect(page.getByRole('button',{name:'Retry connections'})).toHaveCount(0);
 await expect(page.locator('.neural-graph-status').getByRole('button',{name:'Refresh',exact:true})).toBeVisible();
 expect(revisionsAsked).toEqual([1,2]);
});
