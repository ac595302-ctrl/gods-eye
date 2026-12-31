import {test,expect} from '@playwright/test';
import { loadMap } from './helpers/neuralMapBar';
test('large node limit remains readable and map feedback cannot overlap actions',async({page},info)=>{
 await page.setViewportSize({width:1500,height:960});
 await page.route('**/api/**',route=>{
  const p=new URL(route.request().url()).pathname;
  if(p==='/api/world-memory/revision')return route.fulfill({json:{graphRevision:1}});
  if(p==='/api/world-memory/status')return route.fulfill({json:{status:{graphRevision:1,objectCount:1,sourceCount:1,relationCount:0}}});
  if(p==='/api/world-memory/graph-v2')return route.fulfill({json:{graph:{graphRevision:1,queryFingerprint:'scope',policyFingerprint:'investigative',seedNodes:[{id:'r1',nodeKey:'object:r1',sourceId:'s1',kind:'entity',label:'Synthetic record without location',weight:.5,metadata:{canonicalObjectId:'r1',objectType:'person'}}],contextNodes:[],edges:[],counts:{returnedSeeds:1,returnedContext:0,returnedNodes:1,returnedEdges:0,totalMatchingSeeds:1,hasMore:false,supportingSources:1,seedClassificationExact:true},diagnostics:{integrity:'sparse'},quality:{connectivity:'disconnected'}}}});
  return route.fulfill({json:{records:[],settings:{},entries:[],entities:[],connections:[],sources:[],projects:[],artifacts:[],runs:[]}});
 });
 await page.goto('/tests/e2e/fixtures/neural-audit.html');
 await page.getByRole('button',{name:'View',exact:true}).click();const cap=page.getByLabel('Neural Map node load limit');await cap.selectOption('100000');
 await expect(cap).toHaveValue('100000');
 expect(await cap.evaluate(node=>{const el=node as HTMLSelectElement,ctx=document.createElement('canvas').getContext('2d')!;ctx.font=getComputedStyle(el).font;return el.clientWidth-ctx.measureText('100,000').width;})).toBeGreaterThan(28);
 await loadMap(page).click();
 await expect(page.locator('.neural-header-stats')).toContainText('Node1');
 await page.getByRole('button',{name:'Map tools',exact:true}).click();await page.getByRole('menuitem',{name:/^Send to World Map/}).click();
 const notice=page.locator('.neural-map-layer-notice');await expect(notice).toContainText('None of the 1 records');
 for(const width of [1500,900]){
  await page.setViewportSize({width,height:960});
  const n=await notice.boundingBox(),header=await page.locator('.neural-map-header').boundingBox();
  expect(n!.y).toBeGreaterThanOrEqual(header!.y+header!.height-1);
  await expect(page.getByRole('button',{name:'Browse library'})).toBeVisible();
 }
 await page.screenshot({path:info.outputPath('synthetic-neural-header-feedback.png')});
});
