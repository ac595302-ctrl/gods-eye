import { expect, test } from '@playwright/test';
import { openLiveFeed } from './liveFeed';
async function seedFeed(page: any) {
 const articles=Array.from({length:36},(_value,index)=>({id:`scroll-${index}`,title:`Scroll regression story ${index}`,source:'Fixture News',link:`https://publisher.test/${index}`,pubDate:'2026-10-06T17:00:00Z',image:'',contentSnippet:'Deterministic public news fixture for scrolling, layout and category control qualification.',category:'WORLD',provider:'configured-feed'}));
 await page.route('**/api/**',async(route:any)=>{
  const url=new URL(route.request().url());
  if(url.pathname==='/api/news/feed')return route.fulfill({json:{articles,total:36,page:1,hasMore:true}});
  return route.fulfill({json:{articles:[],items:[],projects:[],conversations:[],engines:[],scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}},sources:[],nodes:[],edges:[],status:'ok',enabled:false}});
 });
 await openLiveFeed(page);
 await expect(page.locator('.global-article-card').first()).toBeVisible();
}
test('cold Global Feed scrolls before Ask Feed is opened and all category buttons fit',async({page},info)=>{
 await page.setViewportSize({width:1800,height:1050});
 await seedFeed(page);
 const feed=page.locator('.global-feed-scroll');
 expect(await page.locator('.ask-feed-layout').evaluate((element:any)=>getComputedStyle(element).display)).toBe('flex');
 const metrics=await feed.evaluate((element:any)=>({height:element.clientHeight,content:element.scrollHeight,overflow:getComputedStyle(element).overflowY}));
 expect(metrics.content).toBeGreaterThan(metrics.height+100);expect(metrics.overflow).toBe('auto');
 await feed.hover();await page.mouse.wheel(0,900);
 await expect.poll(()=>feed.evaluate((element:any)=>element.scrollTop)).toBeGreaterThan(100);
 await page.mouse.wheel(0,-2000);await expect.poll(()=>feed.evaluate((element:any)=>element.scrollTop)).toBe(0);
 const tabs=page.locator('.global-topic-tabs'),cyber=tabs.getByRole('button',{name:'Cyber',exact:true});
 const a=await tabs.boundingBox(),b=await cyber.boundingBox();expect(a).not.toBeNull();expect(b).not.toBeNull();expect(b!.x+b!.width).toBeLessThanOrEqual(a!.x+a!.width+1);
 await expect(cyber).toBeInViewport();
 await page.screenshot({path:info.outputPath('global-feed-cold-scroll-restored.png')});
});
test('feed shell remains scrollable and categories fully reachable in a narrow modal-sized host',async({page})=>{
 await page.setViewportSize({width:1800,height:1050});await seedFeed(page);
 // Constrain the actual feature root, independent of wide viewport media queries.
 await page.locator('[data-global-feed-surface]').evaluate((element:any)=>{element.style.width='550px';element.style.height='730px';});
 const tabs=page.locator('.global-topic-tabs');
 const clips=await tabs.evaluate((element:any)=>{const box=element.getBoundingClientRect();return Array.from(element.querySelectorAll('button')).some((button:any)=>{const rect=button.getBoundingClientRect();return rect.left<box.left-1||rect.right>box.right+1;});});
 expect(clips).toBe(false);await expect(tabs.getByRole('button',{name:'Cyber',exact:true})).toBeInViewport();
 const feed=page.locator('.global-feed-scroll');await feed.hover();await page.mouse.wheel(0,700);await expect.poll(()=>feed.evaluate((element:any)=>element.scrollTop)).toBeGreaterThan(100);
});
