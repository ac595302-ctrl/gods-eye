import { expect, test } from '@playwright/test';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jFqkAAAAASUVORK5CYII=', 'base64');
const engines = { engines: [{ id:'codex',installed:true,authenticated:true,models:[{id:'fixture',name:'Fixture',efforts:['low'],defaultEffort:'low'}]}],scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}} };
test('generated raster displays inline through exact operator-owned URL and downloads without external navigation',async({page},info)=>{
 const imagePath='/api/connectors/research/generated-image/873d9a60-b20b-4ef5-92da-12aaf9ac09bb';let decoded=0;
 await page.route('**/api/**',async route=>{
  const path=new URL(route.request().url()).pathname;
  if(path===imagePath){decoded++;return route.fulfill({contentType:'image/png',body:png});}
  if(path.endsWith('/feed/run'))return route.fulfill({contentType:'application/x-ndjson',body:JSON.stringify({type:'completed',runId:'fixture',state:'completed',answer:`![Generated illustration — not source evidence](${imagePath})`})+'\n'});
  if(path.endsWith('/conversations'))return route.fulfill({json:route.request().method()==='GET'?{projects:[],conversations:[]}:{id:'46b272bc-0341-4933-88c9-c4c89b717e6c',title:'Generated fixture',turns:[],updatedAt:'2026-10-07T12:00:00Z'}});
  return route.fulfill({json:{...engines,text:'',enabled:false,items:[],servers:[],automations:[]}});
 });
 await page.goto('/tests/e2e/fixtures/intel-search.html');await page.getByLabel('Research question').fill('Show a generated illustration.');await page.getByRole('button',{name:'Run research'}).click();
 const image=page.getByRole('img',{name:'Generated illustration — not source evidence'});await expect(image).toBeVisible();await expect.poll(()=>image.evaluate((item:HTMLImageElement)=>item.naturalWidth)).toBe(1);expect(decoded).toBe(1);
 const download=page.waitForEvent('download');await page.getByRole('button',{name:'Download image',exact:true}).click();expect((await download).suggestedFilename()).toBe('generated-illustration.png');expect(decoded).toBe(2);
 await page.screenshot({path:info.outputPath('intel-generated-inline.png')});
});
test('native-web Markdown photographs display inline, retry failures and release offscreen decoding',async({page},info)=>{
 let failed = true, requests = 0;
 await page.route('**/api/**',async route=>{
  const path = new URL(route.request().url()).pathname;
  if(path.endsWith('/image')){requests++;return failed ? route.fulfill({status:422,json:{error:'Publisher unavailable'}}):route.fulfill({contentType:'image/png',body:png});}
  if(path.endsWith('/feed/run'))return route.fulfill({contentType:'application/x-ndjson',body:JSON.stringify({type:'completed',runId:'fixture',state:'completed',answer:'## Source photograph\n\n![News source photo](https://publisher.test/photo.png)\n\n[Publisher reporting](https://publisher.test/story)'})+'\n'});
  if(path.endsWith('/conversations'))return route.fulfill({json:route.request().method()==='GET'?{projects:[{id:'053d9a60-b20b-4ef5-92da-12aaf9ac09bb',name:'Investigations',workspace:'Intel Search'}],conversations:[]}:{id:'46b272bc-0341-4933-88c9-c4c89b717e6c',projectId:'053d9a60-b20b-4ef5-92da-12aaf9ac09bb',title:'Image fixture',summary:'',turns:[],updatedAt:'2026-10-06T12:00:00Z'}});
  return route.fulfill({json:{...engines,text:'',enabled:false,items:[],servers:[],automations:[]}});
 });
 await page.goto('/tests/e2e/fixtures/intel-search.html');
 await page.getByLabel('Research question').fill('Show me the source photographs.');await page.getByRole('button',{name:'Run research'}).click();
 // The run's summary comes first; an image is read only when it is in view.
 await page.locator('.research-inline-image').first().scrollIntoViewIfNeeded();
 await expect(page.getByText('Image unavailable from this source.')).toBeVisible();
 failed=false;await page.getByRole('button',{name:'Retry image'}).click();
 const image=page.getByRole('img',{name:'News source photo'});
 await expect(image).toBeVisible();await expect.poll(()=>image.evaluate((img:HTMLImageElement)=>img.naturalWidth)).toBe(1);
 expect(requests).toBe(2);await expect(page.getByRole('link',{name:'Publisher reporting'})).toHaveAttribute('href','https://publisher.test/story');
 await expect(page.getByText('View image: News source photo')).toHaveCount(0);
 await page.screenshot({path:info.outputPath('intel-inline-source-image.png')});
 // Hide only this test fixture: inactive media must release its decoded img.
 await image.evaluate(img=>{(img.closest('[data-research-answer-block]') as HTMLElement).style.display='none';});
 await expect(image).toHaveCount(0);
});
