import {expect,test} from '@playwright/test';
import { expectView, loadMap, toggleView, openBuild } from './helpers/neuralMapBar';
test('Build opens compactly and can be hidden without losing the draft',async({page})=>{
 let calls=0;
 await page.route('**/api/connectors/research/node-scene',route=>{calls++;return route.abort();});
 await page.goto('/dashboard/neural-map');
 const build=page.getByRole('region',{name:'Build',exact:true});
 const prompt=build.getByLabel('What should the nodes build?');
 await expect(prompt).toBeVisible({timeout:30000});await openBuild(page);
 await expect(build.getByRole('region',{name:'Construct library'})).toHaveCount(0);
 await prompt.fill('Preserve this draft while the island is hidden');
 await expectView(page,'Build bar',true);
 await toggleView(page,'Build bar');await expect(build).toBeHidden();
 await toggleView(page,'Build bar');await expect(prompt).toHaveValue('Preserve this draft while the island is hidden');
 await expect(build.getByRole('region',{name:'Construct library'})).toHaveCount(0);
 expect(calls).toBe(0);
 await page.screenshot({path:'/private/tmp/ge-build-visibility-browser.png'});
});

test('opening filters keeps the loaded graph canvas in main and floating hosts',async({page})=>{
 await page.setViewportSize({width:1500,height:950});
 const seedNodes=['alpha','beta','gamma'].map(id=>({id,nodeKey:'object:'+id,sourceId:'fixture',kind:'entity',label:id,weight:.5,metadata:{canonicalObjectId:id,objectType:'person'}}));
 await page.route('**/api/world-memory/graph-v2**',route=>route.fulfill({json:{graph:{graphRevision:1,queryFingerprint:'filter-live',policyFingerprint:'investigative',seedNodes,contextNodes:[],edges:[],counts:{returnedSeeds:3,returnedContext:0,returnedNodes:3,returnedEdges:0,totalMatchingSeeds:3,hasMore:false,supportingSources:1,seedClassificationExact:true}},diagnostics:{integrity:'sparse'},quality:{connectivity:'sparse'}}}));
 await page.goto('/dashboard/neural-map');await loadMap(page).click();
 const canvas=page.locator('[data-neural-stage] canvas');await expect(canvas).toBeVisible();
 const original=await canvas.elementHandle();
 await page.getByRole('button',{name:'Filter records',exact:true}).click();
 await expect(page.getByRole('dialog',{name:'Filter Neural Map'})).toBeVisible();await expect(page.getByRole('button',{name:'Close filters',exact:true})).toBeFocused();
 await expect(canvas).toBeVisible();expect(await canvas.evaluate((node,prior)=>node===prior,original)).toBe(true);
 await page.keyboard.press('Escape');await expect(page.getByRole('button',{name:'Filter records',exact:true})).toBeFocused();
 await page.getByRole('button',{name:'Map tools',exact:true}).click();await page.getByRole('menuitem',{name:/^Open map in its own window/}).click();await expect(canvas).toBeVisible();
 const floating=await canvas.elementHandle();await page.getByRole('button',{name:'Filter records',exact:true}).click();await expect(canvas).toBeVisible();expect(await canvas.evaluate((node,prior)=>node===prior,floating)).toBe(true);
 await page.keyboard.press('Escape');await page.getByRole('button',{name:'Close Neural Map',exact:true}).click();await expect(canvas).toBeVisible();
});
