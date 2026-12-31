import {test,expect} from '@playwright/test';
import { returnToLiveFeed } from './liveFeed';

for(const [category,label] of [['SPORTS','Sports'],['CYBERSECURITY','Cyber']])test(`${label} discovery survives delayed category acquisition and repeated additions`,async({page},info)=>{
 test.setTimeout(60000);const requests:string[]=[];
 const rows=(topic:string,start=0)=>Array.from({length:35},(_,offset)=>{const i=start+offset;return {id:topic+i,title:`${topic==='SPORTS'?'Football league schedule':topic==='CYBERSECURITY'?'Software vulnerability CVE-2026-12345':'Global public reporting'} · synthetic ${i}`,source:'Synthetic '+topic+' desk '+i%7,sourceId:'fixture-'+i%7,link:`https://example.test/${topic}/${i}`,pubDate:new Date(Date.UTC(2026,9,19,0,0,200-i)).toISOString(),contentSnippet:'Synthetic source text for deterministic pagination qualification.',image:'/category-photo.svg',category:topic,language:'en',factualityRating:'high'};});
 await page.route('**/category-photo.svg',route=>route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="700"><rect width="1200" height="700" fill="#205876"/></svg>'}));
 await page.route('**/api/**',async route=>{
   const url=new URL(route.request().url());if(!url.pathname.startsWith('/api/'))return route.fallback();requests.push(url.pathname+url.search);
   if(url.pathname==='/api/news/feed'){
     const topic=url.searchParams.get('topic')||'WORLD',index=Number(url.searchParams.get('page')||0);
     if(topic===category)await new Promise(resolve=>setTimeout(resolve,700));
     return route.fulfill({json:{articles:rows(topic,index*35),pagination:{hasMore:index<6,page:index,imagesEnriched:true}}});
   }
   if(url.pathname.startsWith('/api/sports/scoreboard/'))return route.fulfill({json:{league:{id:'NFL',label:'NFL'},matches:[{id:'fixture-game',status:'Final',statusDetail:'Final · synthetic fixture',away:{name:'Fixture away team',score:'21'},home:{name:'Fixture home team',score:'24'}}],diagnostics:{source:'Synthetic scoreboard',generatedAt:'2026-10-19T12:00:00Z'}}});
   return route.fulfill({json:{articles:[],items:[],sources:[],engines:[],providers:[],keys:[],conversations:[]}});
 });
 await page.setViewportSize({width:1600,height:1050});await returnToLiveFeed(page);await expect(page.locator('.global-article-card').first()).toBeVisible();await page.getByRole('button',{name:'For You',exact:true}).click();
 const tab=page.getByRole('navigation',{name:'For You topics'}).getByRole('button',{name:label,exact:true});await tab.click();await expect(tab).toHaveAttribute('aria-pressed','true');
 await expect.poll(()=>requests.some(url=>url.includes(`topic=${category}`))).toBe(true);
 await expect(page.locator('.discovery-lead h2')).toContainText(category==='SPORTS'?'Football':'vulnerability');
 await expect(page.getByRole('heading',{name:'Market snapshot'})).toHaveCount(0);
 if(category==='SPORTS')await expect(page.getByRole('heading',{name:'Your scoreboard'})).toBeVisible();else await expect(page.getByRole('heading',{name:'Security watch'})).toBeVisible();
 for(let count=1;count<=5;count++){
   await expect(tab).toHaveAttribute('aria-pressed','true');
   // Reading on to the end brings the next page in by itself, as often as the list needs it.
   await expect.poll(async()=>{await page.locator('.global-feed-scroll').evaluate(node=>node.scrollTo({top:node.scrollHeight}));return requests.some(url=>url.includes(`topic=${category}`)&&url.includes(`page=${count}`));},{timeout:15000}).toBe(true);
   await expect.poll(()=>page.locator('.discovery-story').count()).toBeGreaterThan(16+(count-1)*20);
   await expect.poll(()=>page.locator('.global-feed-scroll').evaluate(node=>node.scrollTop)).toBeGreaterThan(0);
 }
 await expect(page.locator('.discovery-empty')).toHaveCount(0);await expect(page.locator('.discovery-lead h2')).toContainText(category==='SPORTS'?'Football':'vulnerability');
 await page.locator('.global-feed-scroll').evaluate(node=>node.scrollTo(0,0));await expect.poll(()=>page.locator('.global-feed-scroll').evaluate(node=>node.scrollTop)).toBe(0);await page.screenshot({path:info.outputPath(`${label.toLowerCase()}-wide.png`)});
 await page.setViewportSize({width:970,height:1000});await expect.poll(()=>page.locator('.global-feed-scroll').evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);await page.screenshot({path:info.outputPath(`${label.toLowerCase()}-narrow.png`)});
});
