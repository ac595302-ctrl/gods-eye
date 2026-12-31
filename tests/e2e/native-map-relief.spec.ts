import {test,expect} from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
test('complete native Map output uses packaged relief and working date/source controls in the current document',async({page})=>{
  test.skip(!fs.existsSync('output/ask-ai-repair/native/map-relief.json'),'Explicit native Map qualification unavailable.');
  const capture=JSON.parse(fs.readFileSync('output/ask-ai-repair/native/map-relief.json','utf8'));
  let runs=0;
  await page.route('**/api/**',route=>{
    const url=new URL(route.request().url());if(url.pathname.endsWith('scene-frame.html'))return route.continue();
    if(url.pathname.endsWith('/map/context'))return route.fulfill({json:{id:'fictional-native-context'}});
    if(url.pathname.endsWith('/goal'))return route.fulfill({json:{goal:null}});
    if(url.pathname.endsWith('/feed/run')){runs++;return route.fulfill({contentType:'application/x-ndjson',body:capture.events.map((event:unknown)=>JSON.stringify(event)).join('\n')+'\n'});}
    return route.fulfill({json:{engines:[{id:'codex',installed:true,authenticated:true,models:[{id:'gpt-6-luna',name:'Luna native fictional replay',efforts:['xhigh']}]}],scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}},projects:[],conversations:[],enabled:false,text:''}});
  });
  await page.setViewportSize({width:1550,height:1050});await page.goto('/tests/e2e/fixtures/feed-research.html?map');
  await page.getByRole('button',{name:'Ask Map',exact:true}).click();await page.getByRole('button',{name:'Expand research chat',exact:true}).click();
  const input=page.getByRole('textbox',{name:'Research question'});await input.fill('Replay the three supplied fictional geography points and dates');await page.getByRole('button',{name:'Run research',exact:true}).click();
  const frame=page.frameLocator('iframe[title="Model-authored interactive scene"]');await expect(frame.locator('image[data-host-world-relief]')).toHaveCount(1);
  await expect(frame.locator('svg [data-scene-event="point"]')).toHaveCount(3);await expect(frame.locator('body')).toContainText('static relief, not live imagery');
  await frame.getByRole('combobox').selectOption('2024-01-02');await expect(frame.locator('svg [data-scene-event="point"]')).toHaveCount(1);await expect(frame.locator('.detail')).toContainText('Red Sea');
  const source=frame.locator('[data-scene-source]'),id=await source.getAttribute('data-scene-source');await source.click();await expect(page.getByTestId('map-action')).toHaveText('source:'+id);
  await frame.getByRole('button',{name:'Reset',exact:true}).click();await expect(frame.locator('svg [data-scene-event="point"]')).toHaveCount(3);
  await input.fill('Keep the geographic evidence context');await page.locator('.research-panel-scroll').evaluate(node=>{const target=node.querySelector('.ask-scene-canvas')!;node.scrollTop+=target.getBoundingClientRect().top-node.getBoundingClientRect().top;});
  const root=path.resolve('artifacts/refinement-oct11-renewed');fs.mkdirSync(root,{recursive:true});await page.screenshot({path:root+'/map-relief-complete-native-replay.png'});
  await page.setViewportSize({width:780,height:900});await expect(input).toHaveValue('Keep the geographic evidence context');await expect(input).toBeVisible();
  expect(await frame.locator('body').evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);expect(runs).toBe(1);
});
