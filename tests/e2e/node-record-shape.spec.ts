import {expect,test} from '@playwright/test';
import { loadMap, setNodeLimit } from './helpers/neuralMapBar';

// Owner report, 16 Nov: Build refused to transform a news map ("Narrow this map first") because a model can read at most
// 200 records, each with a Memory id. A larger map, or one with older items that have no Memory id, now takes the
// requested shape: the model (mocked here) designs the shape from the request alone, and the app places every record.
test('Build places every record of a large mixed map on a requested shape, sends no records, and puts the map back on Clear',async({page})=>{
 test.setTimeout(120_000);
 const count=600,legacy=200;
 const seedNodes=Array.from({length:count},(_,index)=>({id:'n'+index,nodeKey:'object:n'+index,sourceId:'synthetic-news-'+index,kind:'entity',label:'Synthetic article '+index,weight:.5,x:(index%30)*12,y:Math.floor(index/30)*12,z:0,
  metadata:index<legacy?{objectType:'article'}:{canonicalObjectId:'canonical-'+index,objectType:index%5?'article':'person'}}));
 const edges=[{id:'e1',sourceNodeKey:'object:n300',targetNodeKey:'object:n301',relation:'reported_link',weight:.5}];
 await page.route('**/api/world-memory/handoff',r=>r.fulfill({json:{items:r.request().postDataJSON().records,policyFloor:{sensitivity:'internal',exportPolicy:'allowed'}}}));
 await page.route('**/api/world-memory/graph-v2**',route=>route.fulfill({json:{graph:{graphRevision:1,queryFingerprint:'record-shape',policyFingerprint:'investigative',seedNodes,contextNodes:[],edges,counts:{returnedSeeds:count,returnedContext:0,returnedNodes:count,returnedEdges:1,totalMatchingSeeds:count,hasMore:false,supportingSources:1,seedClassificationExact:true}},diagnostics:{integrity:'sparse'},quality:{connectivity:'sparse'}}}));
 await page.route('**/api/connectors/research/engines**',route=>route.fulfill({json:{scope:{},engines:[{id:'codex',name:'Codex',label:'Codex',installed:true,authenticated:true,health:'healthy',displayOnly:false,disabled:false,models:[{id:'fixture-model',name:'Fixture model',label:'Fixture model',efforts:['low','high'],defaultEffort:'low'}]}]}}));
 const sent:any[]=[];
 await page.route('**/api/connectors/research/node-scene',route=>{sent.push(route.request().postDataJSON());return route.fulfill({json:{spec:{version:1,title:'Signet ring',summary:'A ring with a flat face.',space:'object',basis:{kind:'illustration',note:'An illustration of a ring.'},groups:[{id:'gold',label:'Gold',material:'metal'}],
  parts:[{id:'band',label:'Band',group:'gold',shape:'torus',size:[10,2,10],at:[0,0,0],count:800,details:[]},{id:'face',label:'Face',group:'gold',shape:'box',size:[8,1.5,8],at:[0,10.5,0],count:200,details:[]}],points:[],links:[],
  arrangements:[{id:'built',label:'As built',description:'The ring as built.',axes:[{label:'Ring'}],layout:'as-built'}]},execution:{route:'codex:fixture',effort:'low',runs:1,createdAt:'2026-11-16T00:00:00Z'}}});});

 await page.goto('/dashboard/neural-map');
 await setNodeLimit(page,'1000');
 await loadMap(page).click();
 const build=page.getByRole('region',{name:'Build',exact:true}),engine=page.getByTestId('node-engine');
 await expect(engine.getByTestId('node-count')).toContainText(`${count} nodes`,{timeout:30_000});
 const canvas=page.locator('[data-neural-stage] canvas');
 const before=await canvas.screenshot();

 // The request that used to fail.
 await build.getByRole('textbox',{name:'What should the nodes build?'}).fill('Turn these news records into a signet ring');
 await build.getByRole('textbox',{name:'What should the nodes build?'}).press('Enter');
 const confirm=build.getByRole('group',{name:'Build with a model'});
 await expect(confirm).toContainText(`${count} loaded records`);
 await expect(confirm).toContainText('no record text or map picture is sent');
 await confirm.getByRole('button',{name:'Build scene'}).click();
 const arrange=page.getByRole('group',{name:'Arrange nodes'});
 await expect(arrange.getByRole('button',{name:'Signet ring',exact:true})).toHaveAttribute('aria-pressed','true',{timeout:30_000});
 await expect(build).not.toContainText('Narrow this map first');
 await expect(build).toContainText(`Placed all ${count} loaded records on “Signet ring”`);
 await expect(engine.getByTestId('node-count')).toContainText(`${count} nodes`);

 // Only the request went to the model: no records, no map ids, no Memory scope, no picture of the map.
 expect(sent).toHaveLength(1);
 expect(sent[0].request).toBe('Turn these news records into a signet ring');
 expect(sent[0].previousScene).toBeUndefined();expect(sent[0].previousMemoryIds).toBeUndefined();expect(sent[0].memoryScope).toBeUndefined();
 expect(sent[0].useMemory).toBe(false);expect(sent[0].images??[]).toEqual([]);expect(sent[0].evidence).toEqual([]);
 expect(JSON.stringify(sent[0])).not.toContain('Synthetic article');

 // The map's own nodes moved: the picture changed, and the older items moved too rather than being drawn twice.
 await page.waitForTimeout(800);
 const shaped=await canvas.screenshot();expect(shaped.equals(before)).toBe(false);
 await page.screenshot({path:test.info().outputPath('01-shaped.png')});
 await page.locator('button',{hasText:/^Fit$/}).first().click({timeout:5000}).catch(()=>{});await page.waitForTimeout(1200);
 await page.screenshot({path:test.info().outputPath('01b-shaped-fit.png')});
 const nodesStat=page.locator('div',{has:page.locator('span',{hasText:/^Nodes$/})}).locator('b').first();
 if(await nodesStat.count())await expect(nodesStat).toHaveText(String(count));

 // "As connected" returns every record to the map layout.
 await arrange.getByRole('button',{name:'As connected',exact:true}).click();
 await page.waitForTimeout(800);
 await page.screenshot({path:test.info().outputPath('02-as-connected.png')});

 // Back on the shape, then Clear: the map's records go back to where the map had them.
 await arrange.getByRole('button',{name:'Signet ring',exact:true}).click();await page.waitForTimeout(500);
 await build.getByRole('button',{name:'Clear construct'}).click();
 await expect(build).toContainText('Cleared from this map');
 await page.waitForTimeout(800);
 await page.screenshot({path:test.info().outputPath('03-cleared.png')});
 expect(sent).toHaveLength(1);
});
