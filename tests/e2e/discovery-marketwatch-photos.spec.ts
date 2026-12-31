import fs from 'node:fs';
import {test,expect} from '@playwright/test';
// Explicit production-adapter recording, supplied by a bounded public RSS
// audit. Running the suite alone never initiates publisher discovery.
const file=process.env.GODS_EYE_MARKETWATCH_RECORDING;
test('retained direct MarketWatch feed photographs decode in the discovery page',async({page},info)=>{
 test.skip(!file||!fs.existsSync(file),'Supply an explicit current public RSS recording.');test.setTimeout(60000);
 const recording=JSON.parse(fs.readFileSync(file!,'utf8'));const articles=recording.articles;
 await page.route('**/api/**',route=>{
   const url=new URL(route.request().url());if(!url.pathname.startsWith('/api/'))return route.fallback();
   return route.fulfill({json:url.pathname==='/api/news/feed'?{articles,pagination:{hasMore:false,imagesEnriched:true}}:{items:[],articles:[],sources:[],engines:[],providers:[],keys:[],conversations:[],goal:null}});
 });
 await page.setViewportSize({width:1600,height:1050});await page.goto('/dashboard/global-feed');await page.getByRole('button',{name:'For You',exact:true}).click();await page.getByRole('navigation',{name:'For You topics'}).getByRole('button',{name:'Markets',exact:true}).click();
 await expect(page.getByText('Latest reporting is ready · refining your mix…')).toHaveCount(0);await expect(page.locator('.discovery-lead h2')).not.toBeEmpty();
 const stories=page.locator('.discovery-lead,.discovery-headlines article,.discovery-story');await expect(stories).toHaveCount(articles.length);
 const decoded=[];for(let index=0;index<articles.length;index++){
   const story=stories.nth(index);await story.scrollIntoViewIfNeeded();const image=story.locator('img');await expect(image).toHaveCount(1);await expect.poll(()=>image.evaluate(node=>(node as HTMLImageElement).naturalWidth),{timeout:10000}).toBeGreaterThan(0);
   decoded.push(await image.getAttribute('src'));
 }
 expect(decoded.every(url=>articles.some((article:any)=>article.image===url))).toBe(true);
 await page.locator('.global-feed-scroll').evaluate(node=>node.scrollTo(0,0));await expect.poll(()=>page.locator('.discovery-lead img,.discovery-headlines img').evaluateAll(images=>images.length===4&&images.every(image=>(image as HTMLImageElement).naturalWidth>0))).toBe(true);await page.screenshot({path:info.outputPath('direct-marketwatch-photos.png')});
 await info.attach('photo-decode-result',{body:JSON.stringify({checkedAt:recording.checkedAt,decoded:decoded.length,source:'MarketWatch direct RSS',articleBodiesRequested:false}),contentType:'application/json'});
});
