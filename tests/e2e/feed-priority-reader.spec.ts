import {test,expect}from '@playwright/test';
import { returnToLiveFeed } from './liveFeed';
import { expectMaterial, tokenMaterial } from './mapMaterial';
test('public image failures recover without base64 and retain source layout and sidebar material',async({page},info)=>{
  await page.route('https://cdn.example.com/**',route=>route.abort());
  await page.route('**/api/news/reader-media?**',route=>route.fulfill({contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jqN0AAAAASUVORK5CYII=','base64')}));
  await page.goto('/tests/e2e/fixtures/public-reader.html');
  const image=page.getByAltText('Original source logo');await expect(image).toHaveAttribute('src',/\/api\/news\/reader-media/);
  await expect.poll(()=>image.evaluate((element:HTMLImageElement)=>element.naturalWidth)).toBeGreaterThan(0);
  expect(await image.evaluate(element=>Math.round(element.getBoundingClientRect().width))).toBe(110);
  await expect(page.getByRole('heading',{name:'Source section'})).toBeVisible();await expect(page.getByRole('listitem')).toHaveText('Original point');
  await expectMaterial(page.locator('.reader-context'),await tokenMaterial(page,'--ge-sidebar-card'));
  await page.screenshot({path:info.outputPath('public-reader-layout.png')});
});
test('Live Feed does not eagerly request inactive sections or discovery; interaction pauses background warming',async({page})=>{
  const requests:string[]=[];
  await page.route('**/api/**',route=>{requests.push(route.request().url());const url=new URL(route.request().url());return route.fulfill({json:url.pathname==='/api/news/feed'?{articles:[{id:'priority',title:'Priority visible story',source:'Fixture',link:'https://example.com/story',pubDate:new Date().toISOString(),contentSnippet:'Visible reporting.',category:'WORLD'}],pagination:{page:0,pageSize:36,hasMore:false,imagesEnriched:true}}:{keys:[],sources:[],providers:[],items:[]}});});
  await returnToLiveFeed(page);await expect(page.getByRole('heading',{name:'Priority visible story',exact:true})).toBeVisible();
  for(let i=0;i<12;i++){await page.mouse.move(250+i,150);await page.waitForTimeout(180);}
  expect(requests.filter(url=>url.includes('/research/engines'))).toHaveLength(0);
  expect(requests.filter(url=>url.includes('/api/news/feed?')&&!url.includes('topic=WORLD'))).toHaveLength(0);
  await page.getByRole('button',{name:'Social Feed',exact:true}).click();await expect(page.getByRole('heading',{name:'Priority visible story',exact:true})).toHaveCount(0);
});
