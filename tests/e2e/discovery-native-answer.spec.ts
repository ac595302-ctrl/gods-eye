import {test,expect} from '@playwright/test';
import fs from 'node:fs';
import type {ResearchEvent} from '../../src/shared/externalResearch';

// Replays an explicitly captured, unedited native answer on public reporting.
// This review never starts inference or accesses an operator profile.
test('native editorial answer fills the feature canvas with working topics, photos and source links',async({page},info)=>{
 test.setTimeout(60000);
 const file='output/discovery-refinement/native/editorial.json';
 test.skip(!fs.existsSync(file),'An explicit successful native public-reporting receipt is required.');
 const {events}:{events:ResearchEvent[]}=JSON.parse(fs.readFileSync(file,'utf8'));
 const citations=events.flatMap(event=>event.type==='citation'?[event.citation]:[]).filter(item=>item.provider==='news');
 const recording=JSON.parse(fs.readFileSync('output/discovery-refinement/public-reporting.json','utf8'));
 let runs=0;
 await page.route('**/api/**',route=>{
  const path=new URL(route.request().url()).pathname;
  if(!path.startsWith('/api/'))return route.fallback();
  if(path.endsWith('scene-frame.html')||path.endsWith('artifact-frame.html')||path.endsWith('/research/image'))return route.continue();
  if(path.endsWith('/feed/run')){runs++;return route.fulfill({contentType:'application/x-ndjson',body:events.map(event=>JSON.stringify(event)).join('\n')+'\n'});}
  if(path==='/api/news/feed')return route.fulfill({json:{...recording,pagination:{page:0,hasMore:false,imagesEnriched:true}}});
  return route.fulfill({json:{engines:[{id:'codex',installed:true,authenticated:true,models:[{id:'gpt-6-luna',name:'Luna · captured native answer',efforts:['high'],defaultEffort:'high'}]}],scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}},sources:[],articles:[],projects:[],conversations:[],text:'',enabled:false}});
 });
 await page.setViewportSize({width:1600,height:1050});await page.goto('/dashboard/global-feed');
 await page.getByRole('button',{name:'Ask Feed about Global News',exact:true}).click();await page.getByRole('button',{name:'Expand research chat',exact:true}).click();
 const draft=page.getByRole('textbox',{name:'Research question'});await draft.fill('Give me a visual briefing of the selected public reports.');await page.getByRole('button',{name:'Run research',exact:true}).click();
 await expect(page.locator('.ask-scene-canvas')).toHaveAttribute('data-built','true');
 const scene=page.frameLocator('iframe[title="Model-authored interactive scene"]');
 await expect(scene.locator('button[data-scene-event="select"]')).toHaveCount(citations.length);
 const select=scene.getByRole('combobox',{name:'Filter reports by topic'});await select.selectOption({index:1});await expect(scene.locator('button[data-scene-event="select"]')).toHaveCount(1);await select.selectOption('all');await expect(scene.locator('button[data-scene-event="select"]')).toHaveCount(citations.length);
 await scene.locator('button[data-scene-event="select"]').last().click();await expect(scene.locator('button[data-scene-event="select"]').last()).toHaveAttribute('aria-pressed','true');
 await scene.locator('button[data-scene-event="select"]').first().click();await expect(scene.locator('button[data-scene-event="select"]').first()).toHaveAttribute('aria-pressed','true');
 await draft.fill('Keep this editorial follow-up');
 await scene.locator('body').evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));
 await expect.poll(()=>scene.locator('.lead img[data-scene-media]:not([hidden])').evaluateAll(images=>images.length>0&&images.every(image=>(image as HTMLImageElement).complete&&(image as HTMLImageElement).naturalWidth>0)),{timeout:20000}).toBe(true);
 await page.screenshot({path:info.outputPath('actual-ui-native-answer-wide.png')});
 await expect(page.locator('.research-assistant-message')).toBeVisible();await expect(draft).toHaveValue('Keep this editorial follow-up');
 await page.setViewportSize({width:900,height:900});await scene.locator('body').evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));expect(await scene.locator('body').evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);await page.screenshot({path:info.outputPath('actual-ui-native-answer-narrow.png')});
 // Sidebar collapse and the child frame commit on different compositor clocks.
 // Wait for a stable iframe rectangle before the source gesture after resizing.
 await expect.poll(()=>page.locator('iframe[title="Model-authored interactive scene"]').evaluate(node=>new Promise<boolean>(resolve=>{
   const before=node.getBoundingClientRect();requestAnimationFrame(()=>requestAnimationFrame(()=>{const after=node.getBoundingClientRect();resolve(Math.abs(before.x-after.x)<.1&&Math.abs(before.width-after.width)<.1);}));
 }))).toBe(true);
 await expect(page.locator('iframe[title="Model-authored interactive scene"]')).toHaveAttribute('aria-busy','false');
 await scene.locator('[data-scene-source]').first().click();await expect(page.locator('.article-reader-window')).toBeVisible({timeout:15000});expect(runs).toBe(1);
});
