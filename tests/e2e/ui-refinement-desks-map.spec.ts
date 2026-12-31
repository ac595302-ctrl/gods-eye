import {expect,test} from '@playwright/test';
import { openLiveFeed } from './liveFeed';
test('captured map supports event selection, zoom and time filtering without AI or network',async({page},info)=>{
  let apiCalls=0;page.on('request',request=>{if(request.url().includes('/api/'))apiCalls++;});
  await page.setViewportSize({width:1440,height:960});await page.goto('/tests/e2e/fixtures/map-context.html');
  const map=page.getByRole('group',{name:'Captured geographic events'});
  await expect(map.getByRole('button')).toHaveCount(3);
  await map.getByRole('button',{name:'Select map event: Red Sea context record',exact:true}).focus();await page.keyboard.press('Enter');
  await expect(page.locator('.map-context-selection')).toContainText('approximate location');
  const prior=await map.getAttribute('viewBox');await page.getByRole('button',{name:'Zoom in captured map',exact:true}).click();expect(await map.getAttribute('viewBox')).not.toBe(prior);
  await page.getByRole('slider',{name:'Captured event time'}).fill('0');await expect(map.getByRole('button')).toHaveCount(2);
  await expect(map.getByRole('button',{name:'Select map event: Undated regional record',exact:true})).toHaveCount(1);
  await page.getByRole('button',{name:'All dates',exact:true}).click();await expect(map.getByRole('button')).toHaveCount(3);
  await expect(page.locator('.map-context-time')).toContainText('10/3/2026 UTC');
  await page.getByRole('button',{name:'Reset captured map view',exact:true}).click();
  await map.getByRole('button',{name:'Select map event: Suez context record',exact:true}).focus();await page.keyboard.press('Enter');
  const question=page.getByRole('textbox',{name:'Unsent map draft'});await question.fill('Keep this question');
  await page.screenshot({path:info.outputPath('map-context-interactive.jpg')});
  await page.setViewportSize({width:850,height:750});await expect(question).toHaveValue('Keep this question');
  expect(await page.locator('.map-context-workbench').evaluate(n=>n.scrollWidth<=n.clientWidth+1)).toBe(true);expect(apiCalls).toBe(0);
});
test('Neural analysis composer meets the pane bottom at both host sizes',async({page},info)=>{
  await page.route('**/api/**',route=>route.fulfill({json:{engines:[],scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}},projects:[],conversations:[],text:'',enabled:false}}));
  await page.goto('/tests/e2e/fixtures/feed-research.html?neural');
  const pane=page.getByRole('complementary',{name:'Neural analysis'}),question=page.getByRole('textbox',{name:'Research question'});
  await question.fill('Preserve my neural draft');
  for(const size of [{width:1440,height:960},{width:900,height:720}]){
    await page.setViewportSize(size);const p=await pane.boundingBox(),composer=await pane.locator('.research-composer').boundingBox();
    expect(Math.abs(p!.y+p!.height-composer!.y-composer!.height)).toBeLessThan(3);await expect(question).toHaveValue('Preserve my neural draft');
  }
  await page.screenshot({path:info.outputPath('neural-composer-bottom.jpg')});
});
for(const desk of ['stock','sports'] as const)test('Ask Feed is accessible from '+desk+' desk without losing its session',async({page},info)=>{
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());if(!['127.0.0.1','localhost'].includes(url.hostname))return route.abort();
    if(url.pathname.endsWith('/research/engines'))return route.fulfill({json:{engines:[{id:'codex',installed:true,authenticated:true,models:[{id:'fixture',name:'Fixture',efforts:['low']}]}],scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}}}});
    if(url.pathname==='/api/news/feed')return route.fulfill({json:{articles:[],pagination:{page:1,pageSize:48,hasMore:false},generatedAt:new Date().toISOString()}});
    if(url.pathname==='/api/news/sources')return route.fulfill({json:{sources:[]}});
    if(url.pathname.startsWith('/api/'))return route.fulfill({json:{projects:[],conversations:[],text:'',enabled:false,events:[],feed:{news:[],headlines:[],videos:[]},games:[],teams:[],standings:[]}});
    return route.continue();
  });
  await openLiveFeed(page);await page.getByRole('button',{name:desk==='stock'?/^finance$/i:/^sports$/i}).click();
  await page.getByRole('button',{name:desk==='stock'?'Stock Desk':'Sports Desk',exact:true}).click();
  const ask=page.getByRole('button',{name:desk==='stock'?'Ask Feed about Stock Desk':'Ask Feed about Sports Desk',exact:true});await expect(ask).toBeVisible();await ask.click();
  const question=page.getByRole('textbox',{name:'Research question',exact:true});await question.fill('Keep the '+desk+' question');await ask.click();await ask.click();await expect(question).toHaveValue('Keep the '+desk+' question');
  await page.screenshot({path:info.outputPath(desk+'-ask-feed.jpg')});
});

test('captured map narrows to one area and date range together',async({page},info)=>{
  await page.setViewportSize({width:1440,height:960});await page.goto('/tests/e2e/fixtures/map-context.html');
  const map=page.getByRole('group',{name:'Captured geographic events'}),rail=page.getByRole('complementary',{name:'Captured map evidence'});
  await expect(map.getByRole('button')).toHaveCount(3);
  const whole=await map.getAttribute('viewBox');
  await page.getByRole('button',{name:'Select this area',exact:true}).click();
  await expect(rail).toContainText('In this area');await expect(rail).toContainText('3 records in this area');
  await expect(map.locator('.map-context-area')).toHaveCount(1);
  expect(await map.getAttribute('viewBox'),'selecting an area does not move the camera').toBe(whole);
  // The dates apply inside the area, and the undated record is counted rather than dropped.
  await page.getByRole('slider',{name:'Captured event time',exact:true}).fill('0');
  await expect(map.getByRole('button')).toHaveCount(2);
  await expect(rail).toContainText('2 records in this area and date range, 1 with no date');
  await expect(page.locator('.map-context-time')).toContainText('Through');
  // The two ends cannot cross.
  await page.getByRole('slider',{name:'Earliest record date',exact:true}).fill('1');
  await expect(map.getByRole('button')).toHaveCount(2);
  await expect(page.locator('.map-context-time')).toContainText('From');
  await page.screenshot({path:info.outputPath('synthetic-map-area-and-dates.png')});
  await page.getByRole('button',{name:'All dates',exact:true}).click();
  await page.getByRole('button',{name:'Clear area',exact:true}).click();
  await expect(map.getByRole('button')).toHaveCount(3);await expect(map.locator('.map-context-area')).toHaveCount(0);
  await expect(rail).toContainText('In this view');
});
