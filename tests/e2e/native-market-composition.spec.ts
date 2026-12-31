import {test,expect} from '@playwright/test';
import fs from 'node:fs';
test('captured real provider series and events compose into one working price/event scene',async({page},info)=>{
  test.skip(!fs.existsSync('output/ask-ai-repair/native/stock-ui.json'),'Explicit opt-in public-source composition unavailable.');
  const capture=JSON.parse(fs.readFileSync('output/ask-ai-repair/native/stock-ui.json','utf8'));
  let runs=0;
  await page.route('**/api/**',route=>{
    const path=new URL(route.request().url()).pathname;
    if(!path.startsWith('/api/'))return route.continue();
    if(path.endsWith('/feed/run')){runs++;return route.fulfill({contentType:'application/x-ndjson',body:capture.events.map((event:any)=>JSON.stringify(event)).join('\n')+'\n'});}
    if(path.endsWith('/goal'))return route.fulfill({json:{goal:null}});
    return route.fulfill({json:{engines:[{id:'codex',installed:true,authenticated:true,models:[{id:'gpt-6-luna',name:'Luna captured composition',efforts:['xhigh']}]}],scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}},projects:[],conversations:[],enabled:false,text:''}});
  });
  await page.setViewportSize({width:1550,height:1050});await page.goto('/tests/e2e/fixtures/native-market.html');
  const question=page.getByRole('textbox',{name:'Research question'});await question.fill('Replay the captured provider-close/event composition');await page.getByRole('button',{name:'Run research',exact:true}).click();
  const frame=page.frameLocator('iframe[title="Model-authored interactive scene"]');
  await expect(page.locator('iframe[title="Model-authored interactive scene"]')).toHaveCount(1);await expect(frame.locator('body')).toContainText('TSLA');
  const event=frame.locator('[data-scene-event]:visible').filter({hasText:/Q2|Second|July|Jul/i}).first();await expect(event).toBeVisible();await event.click();
  const citation=capture.events.find((event:any)=>event.type==='citation'&&/second-quarter/i.test(event.citation.title))?.citation;expect(citation).toBeTruthy();
  const source=frame.locator('[data-scene-source="'+citation.id+'"]:visible');await expect(source).toBeVisible();await expect(page.locator('iframe[title="Model-authored interactive scene"]')).toHaveAttribute('aria-busy','false');await source.scrollIntoViewIfNeeded();await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));await source.click();await expect(page.getByLabel('Opened market source')).toContainText(citation.title);
  const historyCitation=capture.events.find((event:any)=>event.type==='citation'&&/historical closes/i.test(event.citation.title))?.citation;await frame.locator('[data-scene-source="'+historyCitation.id+'"]:visible').click();await expect(page.getByLabel('Opened market source')).toContainText(historyCitation.title);
  await question.fill('Keep my combined-chart follow-up');await page.locator('.research-panel-scroll').evaluate(node=>{const target=node.querySelector('.ask-scene-canvas');if(!target)throw Error('No scene to align');node.scrollTop+=target.getBoundingClientRect().top-node.getBoundingClientRect().top;});await page.screenshot({path:info.outputPath('actual-provider-price-event-composition.png')});
  await page.setViewportSize({width:780,height:900});await expect(question).toHaveValue('Keep my combined-chart follow-up');await expect(question).toBeVisible();expect(await frame.locator('body').evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1)).toBe(true);expect(runs).toBe(1);
});
