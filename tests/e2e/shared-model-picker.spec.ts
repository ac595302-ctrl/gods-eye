import {test,expect} from '@playwright/test';
test('Build and API tools share a bounded picker with live catalogs, keyboard effort, retry and no model spend',async({page},info)=>{
 let runs=0,reads=0,fail=true;
 await page.route('**/api/connectors/research/engines**',route=>route.fulfill({json:{scope:{},engines:[{id:'codex',installed:true,authenticated:true,health:'healthy',models:[{id:'current-fast',name:'Current Fast',efforts:['low','high','max'],defaultEffort:'low'},{id:'current-deep',name:'Current Deep',efforts:['medium','high'],defaultEffort:'medium'}]}]}}));
 await page.route('**/api/ai/models?*',route=>{reads++;return fail?route.fulfill({status:503,json:{error:'Synthetic catalog offline'}}):route.fulfill({json:{models:[{id:'current-api',name:'Current API model'},{id:'other-api',name:'Other API model'}]}});});
 page.on('request',request=>{if(/\/(generate|node-scene|research\/run|research\/feed)$/.test(new URL(request.url()).pathname))runs++;});
 await page.setViewportSize({width:1240,height:900});await page.goto('/dashboard/neural-map');
 const trigger=page.getByRole('button',{name:'Model and reasoning picker',exact:true});await expect(trigger).toContainText('Current Fast');await trigger.click();
 const picker=page.getByRole('dialog',{name:'Build model and reasoning'}),rail=picker.getByRole('slider',{name:'Reasoning effort'});
 await rail.focus();await rail.press('End');await expect(rail).toHaveAttribute('aria-valuetext','max');
 await expect(picker.locator('.research-reasoning-value')).toHaveText('max');expect(await picker.getByText('max',{exact:true}).count(),'selected effort is shown once').toBe(1);
 await picker.getByRole('button',{name:'Choose model',exact:true}).click();await picker.getByRole('textbox',{name:'Find research model'}).fill('Deep');await picker.getByRole('button',{name:'Current Deep',exact:true}).click();await expect(rail).toHaveAttribute('aria-valuetext','medium');
 await page.screenshot({path:info.outputPath('shared-build-picker-synthetic.png')});await picker.press('Escape');await expect(trigger).toBeFocused();await expect(trigger).toContainText('Current Deep · medium');
 await page.getByRole('button',{name:'Settings',exact:true}).click();const settings=page.locator('.settings-workspace');await settings.getByRole('tab',{name:'API providers',exact:true}).click();
 for(const provider of ['gemini','openrouter','groq']){
  await settings.getByLabel('AI Provider',{exact:true}).selectOption(provider);const button=settings.getByRole('button',{name:provider+' model',exact:true});await button.click();const menu=page.getByRole('dialog',{name:provider+' models'});
  if(fail){await expect(menu.getByRole('alert')).toContainText('offline');fail=false;await menu.getByRole('button',{name:'Retry',exact:true}).click();}
  await menu.getByRole('textbox',{name:'Search API models'}).fill('Current');await menu.getByRole('button',{name:'Current API model',exact:true}).click();await expect(button).toContainText('Current API model');await expect(button).toBeFocused();
 }
 expect(reads).toBe(4);expect(runs,'opening controls never starts generation').toBe(0);
});

// Owner, 22 Dec 2026: "it resizes". The button said "Choose model" at every start and grew when the catalogue answered.
test('A model button has its words in the first frame of the next start, and the catalogue corrects them',async({page})=>{
 const model=(id:string,name:string)=>({id,name,efforts:['low','high'],defaultEffort:'low'});
 let models=[model('fast','SYNTHETIC Fast'),model('deep','SYNTHETIC Deep')],held:Array<()=>void>=[],hold=false;
 await page.route('**/api/connectors/research/engines**',async route=>{if(hold)await new Promise<void>(done=>held.push(done));await route.fulfill({json:{scope:{},engines:[{id:'codex',installed:true,authenticated:true,health:'healthy',models}]}});});
 const release=()=>{hold=false;for(const done of held.splice(0))done();};
 await page.setViewportSize({width:1240,height:900});await page.goto('/dashboard/intel-search');
 const trigger=page.getByRole('button',{name:'Model and reasoning picker',exact:true}).first(),width=async()=>(await trigger.boundingBox())!.width;
 await expect(trigger).toContainText('SYNTHETIC');await trigger.click();
 const picker=page.locator('.research-catalog-popover');
 await picker.getByRole('button',{name:'Choose model',exact:true}).click();await picker.getByRole('button',{name:'SYNTHETIC Deep',exact:true}).click();await page.keyboard.press('Escape');
 await expect(trigger).toContainText('SYNTHETIC Deep · low');const chosen=await width();
 // The next start: the catalogue does not answer yet, and the button already says what it said.
 hold=true;await page.reload();await expect(trigger).toContainText('SYNTHETIC Deep · low');expect(await width()).toBeCloseTo(chosen,0);
 release();await page.waitForTimeout(400);await expect(trigger).toContainText('SYNTHETIC Deep · low');expect(await width()).toBeCloseTo(chosen,0);
 // The model is gone: the old words stand only until the catalogue says so, and the start after that does not promise it.
 models=[model('fast','SYNTHETIC Fast')];hold=true;await page.reload();await expect(trigger).toContainText('SYNTHETIC Deep');release();
 await expect(trigger).toContainText('SYNTHETIC Deep: not available');
 hold=true;await page.reload();await expect(trigger).toContainText('SYNTHETIC Deep: not available');release();
});
