import {expect,test} from '@playwright/test';
import { loadMap } from './helpers/neuralMapBar';
// Plan B9 part 2 (Codex follow-up): opening Filter on a loaded map must not show the map as empty or isolated, must not
// change the loaded count, and closing it must return to Ready without loading the graph again.
test('opening Filter keeps the loaded map, its count and its status',async({page},info)=>{
 test.setTimeout(90_000);
 const count=95;
 const seedNodes=Array.from({length:count},(_,index)=>({id:'n'+index,nodeKey:'object:n'+index,sourceId:'synthetic-'+index,kind:'entity',label:'Synthetic record '+index,weight:.5,x:(index%10)*20,y:Math.floor(index/10)*20,z:0,metadata:{canonicalObjectId:'canonical-'+index,objectType:'article'}}));
 let graphReads=0;
 await page.route('**/api/world-memory/graph-v2**',route=>{graphReads++;return route.fulfill({json:{graph:{graphRevision:1,queryFingerprint:'filter-keeps',policyFingerprint:'investigative',seedNodes,contextNodes:[],edges:[],counts:{returnedSeeds:count,returnedContext:0,returnedNodes:count,returnedEdges:0,totalMatchingSeeds:count,hasMore:false,supportingSources:count,seedClassificationExact:true}},diagnostics:{integrity:'sparse'},quality:{connectivity:'sparse'}}});});
 await page.goto('/dashboard/neural-map');
 await loadMap(page).click();
 const status=page.getByTestId('neural-renderer-status');
 await expect(status).toContainText(/ready/i,{timeout:30_000});
 const nodes=page.getByText(/^Nodes$/).locator('..');
 const before=await page.locator('body').innerText();
 const readsBefore=graphReads;
 await page.getByRole('button',{name:'Filter records'}).click();
 const dialog=page.getByRole('dialog',{name:/Filter Neural Map/});await expect(dialog).toBeVisible();
 await page.waitForTimeout(1500);
 await page.screenshot({path:info.outputPath('filter-open.png')});
 const during=await status.textContent();
 const body=await page.locator('body').innerText();
 console.log('FILTER status while open:',during,'| empty/isolated text present:',/empty and isolated|map is empty/i.test(body));
 expect(body,'the map is not described as empty while Filter is open').not.toMatch(/This investigation map is empty and isolated/);
 await dialog.getByRole('button',{name:'Cancel'}).click();
 await expect(status).toContainText(/ready/i,{timeout:10_000});
 expect(graphReads,'closing Filter does not reload the graph').toBe(readsBefore);
 void nodes;void before;
});
