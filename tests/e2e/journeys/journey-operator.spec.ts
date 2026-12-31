import {expect,test} from '@playwright/test';

// Scenario 6, whole journey on the real app: a source fails -> the operator sees the
// failure and a bounded retry/recovery action -> recovery delivers exactly once -> the
// record survives a reload. Synthetic data; the feed and the outage are simulated at the
// network edge only; Memory admission runs on the real server. No model or paid call.
test('journey: operator recovers a failed feed and a failed Memory delivery without duplicate records',async({page,request})=>{
 const external:string[]=[];
 await page.route('**/*',route=>{const url=new URL(route.request().url());if(['127.0.0.1','localhost'].includes(url.hostname))return route.fallback();external.push(url.hostname);return route.abort();});
 await page.setViewportSize({width:1500,height:950});

 // 1. Feed outage: loading can be stopped, then retried to real content.
 let feedReply=false,feedDown=true;const pending:Array<()=>void>=[];
 await page.route('**/api/news/feed?*',async route=>{
  if(feedDown)return route.fulfill({status:503,json:{error:'Synthetic outage'}});
  if(!feedReply)await new Promise<void>(resolve=>pending.push(resolve));
  try{await route.fulfill({json:{articles:[{id:'journey-recovered',title:'Journey recovered feed story',source:'Fixture News',link:'https://example.test/journey',pubDate:new Date().toISOString(),image:'',contentSnippet:'A recovered synthetic article.',category:'WORLD'}],pagination:{page:0,pageSize:48,hasMore:false,nextPage:null,imagesEnriched:true},generatedAt:new Date().toISOString()}});}catch{/* request was abandoned by the stop */}
 });
 await page.goto('/dashboard/global-feed');
 const tab=(name:string)=>page.getByRole('navigation').getByRole('button',{name,exact:true}).or(page.getByRole('tab',{name,exact:true})).first();
 // For You says that the feed is down; it does not ask the reader to change their interests.
 await expect(page.getByRole('heading',{name:'Feed temporarily unavailable'})).toBeVisible({timeout:30_000});
 feedDown=false;await page.getByRole('button',{name:'Try again',exact:true}).click();
 await tab('Live Feed').click();
 await page.getByRole('button',{name:'Stop waiting',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Feed loading stopped'})).toBeVisible();await expect(page.getByRole('button',{name:'Try again',exact:true})).toBeVisible();
 await expect(page.getByText(/Feed loading stopped/).first()).toBeVisible();
 feedReply=true;pending.splice(0).forEach(resolve=>resolve());
 await page.getByRole('button',{name:'Refresh Global Feed'}).click();
 await expect(page.locator('.global-article-card').filter({hasText:'Journey recovered feed story'})).toBeVisible();
 await expect(page.getByText(/Feed loading stopped/)).toHaveCount(0);

 // 2. Memory outage: the save is kept on this device and shown as needing recovery.
 let memoryUp=false,ingestCalls=0;
 await page.route('**/api/world-memory/ingest-v2',route=>{ingestCalls++;return memoryUp?route.fallback():route.fulfill({status:403,json:{error:'Synthetic outage: Memory refused this delivery'}});});
 const title='Journey operator recovery note';
 await page.goto('/dashboard/notepad');
 await page.getByRole('button',{name:'Note',exact:true}).first().click();
 await page.getByPlaceholder('Note title').fill(title);
 await page.getByPlaceholder(/Write here, or paste/).fill('Synthetic note saved during a Memory outage.');
 await page.getByRole('button',{name:'Save to Memory',exact:true}).click();
 await expect.poll(()=>ingestCalls,{timeout:20_000}).toBeGreaterThan(0);
 const recovery=page.getByRole('button',{name:/Open Memory recovery/});
 await expect(recovery).toBeVisible({timeout:20_000});
 const callsWhilePaused=ingestCalls;await page.waitForTimeout(1500);
 expect(ingestCalls,'a refused delivery is not hammered automatically').toBe(callsWhilePaused);

 // 3. Recovery delivers once.
 memoryUp=true;
 await recovery.click();
 await page.getByRole('button',{name:'Resume Memory sync',exact:true}).click();
 const records=async()=>((await(await request.get('/api/world-memory/objects?'+new URLSearchParams({query:title,limit:'10',includeTotal:'0'}))).json()).objects as any[]).filter(object=>object.displayLabel===title);
 await expect.poll(async()=>(await records()).length,{timeout:30_000}).toBe(1);

 // 4. A repeat save and a reload do not duplicate it.
 await page.getByRole('button',{name:'Save to Memory',exact:true}).click();
 await page.waitForTimeout(2000);
 await page.reload();
 await page.waitForTimeout(2000);
 expect((await records()).length,'exactly one canonical record').toBe(1);
 expect(external,'no network call').toEqual([]);
});
