import {expect,test} from '@playwright/test';
import { loadMap, openBuild } from './helpers/neuralMapBar';
test('a map arrangement saves complete canonical references and reopens after reload without inference',async({page})=>{
 test.setTimeout(90000);let paid=0;await page.route('**/api/connectors/research/node-scene',route=>{paid++;return route.abort();});
 for(let i=0;i<3;i++){
  await page.goto('/dashboard/notepad');await page.locator('aside').getByRole('button',{name:'Note',exact:true}).click();await page.getByPlaceholder('Note title').fill('Layout qualification '+i);await page.getByPlaceholder(/Write here, or paste/).fill('Synthetic retained note '+i+' for the canonical arrangement lifecycle.');
  const saved=page.waitForResponse(response=>response.url().endsWith('/api/world-memory/notepad/save')&&response.request().method()==='POST');await page.getByRole('button',{name:'Save to Memory',exact:true}).click();expect((await saved).ok()).toBe(true);
 }
 const catalog=await page.request.get('/api/world-memory/objects?collection=sources&query=Layout%20qualification&limit=20&policyProfile=operator-catalog');const records=(await catalog.json()).objects.filter((row:any)=>row.displayLabel.startsWith('Layout qualification'));expect(records).toHaveLength(3);
 const seedNodes=records.map((row:any)=>({id:row.id,nodeKey:'object:'+row.id,sourceId:row.metadata.originSourceId,kind:row.kind,label:row.displayLabel,weight:.5,metadata:{canonicalObjectId:row.id,objectType:row.subtype}}));
 await page.route('**/api/world-memory/graph-v2**',route=>route.fulfill({json:{graph:{graphRevision:1,queryFingerprint:'layout-save',policyFingerprint:'investigative',seedNodes,contextNodes:[],edges:[],counts:{returnedSeeds:3,returnedContext:0,returnedNodes:3,returnedEdges:0,totalMatchingSeeds:3,hasMore:false,supportingSources:3,seedClassificationExact:true}},diagnostics:{integrity:'sparse'},quality:{connectivity:'sparse'}}}));
 await page.goto('/dashboard/neural-map');await loadMap(page).click();
 const build=page.getByRole('region',{name:'Build',exact:true});await expect(page.getByRole('group',{name:'Arrange nodes'})).toBeVisible();await openBuild(page);await expect(build.getByRole('button',{name:/Examples & saved constructs/})).toHaveAttribute('aria-expanded','false');
 const engine=page.getByTestId('node-engine');await expect(engine.getByTestId('node-count')).toContainText('3 nodes');
 await build.getByRole('button',{name:'Save to Unified Memory',exact:true}).click();await expect(build.getByText('Saved to Unified Memory. Available in saved constructs.')).toBeVisible({timeout:30000});
 const saved=await page.request.get('/api/world-memory/objects?collection=sources&query=This%20map&limit=20&policyProfile=operator-catalog');const layouts=(await saved.json()).objects.filter((row:any)=>row.metadata.sourceApp==='node-scenes');expect(layouts).toHaveLength(1);
 const record=layouts[0],sourceId=record.metadata.originSourceId;const read=await page.request.get(`/api/world-memory/records/${record.id}/source-data?${new URLSearchParams({sourceId,namespace:record.metadata.payloadNamespace})}`);const content=(await read.json()).content;
 expect(content.layoutRecordIds.sort()).toEqual(records.map((row:any)=>row.id).sort());expect(content.spec.points).toHaveLength(3);expect(content.spec.arrangements).toHaveLength(3);expect(record.metadata.parentRecords.map((row:any)=>row.objectId).sort()).toEqual(content.layoutRecordIds.sort());
 await page.reload();await expect(engine.getByTestId('node-count')).toContainText('3 nodes',{timeout:30000});
 await page.goto('/dashboard/files');await page.getByLabel('Search your library').fill('This map');const library=page.getByTestId('canonical-library');await library.getByRole('button',{name:/Node construct.*This map/}).click();const detail=library.getByRole('region',{name:'Saved construct'});await detail.getByText('Referenced Memory records',{exact:true}).click();await expect(detail.getByRole('button',{name:/Layout qualification/})).toHaveCount(3);
 expect(paid).toBe(0);await page.screenshot({path:'/private/tmp/ge-map-layout-save-browser.png'});
 await page.goto('/dashboard/neural-map');await expect(engine.getByTestId('node-count')).toContainText('3 nodes',{timeout:30000});
 const canvas=page.locator('[data-neural-stage] canvas'),currentCanvas=await canvas.elementHandle();
 const checked=page.waitForResponse(response=>response.url().includes('/api/world-memory/objects/by-ids'));
 await page.evaluate(()=>window.dispatchEvent(new CustomEvent('world-memory:invalidated')));await checked;
 expect(await canvas.evaluate((node,prior)=>node===prior,currentCanvas)).toBe(true);
 // The canonical owner performs the withdrawal; the viewport must not keep a cached copy visible.
 const removed=await page.request.delete('/api/world-memory/sources/'+encodeURIComponent(records[0].metadata.originSourceId),{data:{reason:'layout lifecycle qualification'}});expect(removed.ok()).toBe(true);
 await page.evaluate(()=>window.dispatchEvent(new CustomEvent('world-memory:invalidated')));
 await expect(build.getByRole('status')).toContainText(/lost its last live source|saved construct is unavailable/);await expect(engine).toHaveCount(0);
 await build.getByRole('button',{name:'Retry source access',exact:true}).click();await expect(build.getByRole('alert')).toContainText("couldn't be read back",{timeout:20000});await expect(engine).toHaveCount(0);
 await page.reload();await expect(build.getByRole('alert')).toContainText("couldn't be read back",{timeout:30000});await expect(engine).toHaveCount(0);expect(paid).toBe(0);
});
