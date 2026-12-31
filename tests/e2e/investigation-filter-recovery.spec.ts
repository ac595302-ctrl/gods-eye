import {test,expect} from '@playwright/test';
import { returnToLiveFeed } from './liveFeed';
const id='10000000-0000-4000-8000-000000000001';
const article=(id:string,title:string,category:string)=>({id,title,category,link:'https://fixture.invalid/'+id,source:'Synthetic news desk',pubDate:'2026-10-18T14:00:00Z',image:'',provider:'configured-feed',contentSnippet:title+'. Synthetic retained reporting for filter qualification.'});
const world=[article('riyadh','Saudi Arabia announces Riyadh airport reopening','WORLD'),article('london','London station opens after inspection','WORLD')],tech=[article('saudi-ai','Saudi Arabia launches artificial intelligence research laboratory','TECHNOLOGY'),article('london-ai','London researchers publish a machine learning compiler','TECHNOLOGY')];
const chat={id,projectId:'20000000-0000-4000-8000-000000000001',title:'Synthetic Saudi reporting investigation',summary:'',updatedAt:'2026-10-18T00:00:00Z',turns:[],investigation:{version:'intel-investigation/v1',revision:3,focus:{terms:[],entities:[{objectId:'saudi',kind:'location',label:'Saudi Arabia'}]},annotations:[]}};

test('a visible shared scope intersects category and clears across Feed and World Map without altering the investigation',async({page},info)=>{
 let writes=0;await page.addInitScript(id=>{if(!sessionStorage.getItem('scope-fixture-started')){localStorage.setItem('gods-eye:active-investigation',id);sessionStorage.setItem('scope-fixture-started','1');}},id);
 await page.route('**/*',route=>{const url=new URL(route.request().url());if(!['localhost','127.0.0.1'].includes(url.hostname))return route.abort();const p=url.pathname;
  if(p.endsWith('/'+id)){if(route.request().method()!=='GET')writes++;return route.fulfill({json:chat});}
  if(p.endsWith('/research/conversations'))return route.fulfill({json:{conversations:[chat],projects:[]}});
  if(p==='/api/world-memory/entity-evidence')return route.fulfill({json:{graphRevision:19,entities:[{requestedId:'saudi',objectId:'saudi',state:'active',kind:'location',label:'Saudi Arabia',aliases:[],urls:[],sourceCount:0,truncated:false}]}});
  if(p==='/api/news/feed/articles/scope')return route.fulfill({json:{articles:[...world,...tech],truncated:false}});
  if(p==='/api/news/feed'){const topic=url.searchParams.get('topic')||'WORLD';return route.fulfill({json:{articles:topic==='TECHNOLOGY'?[...tech,world[0]]:topic==='ALL'?[...world,...tech]:world,generatedAt:'2026-10-18T15:00:00Z',pagination:{page:0,pageSize:36,hasMore:false,nextPage:null}}});}
  if(p==='/api/config/client-env.json')return route.fulfill({json:{GOOGLE_MAPS_API_KEY:'isolated-no-real-key'}});
  if(p==='/api/news/sources')return route.fulfill({json:{sources:[]}});
  // The map asks the test server's deterministic resolver for each story's place (news program pass 2, places at admission).
  if(p==='/api/world-map/article-places')return route.continue();
  if(p.startsWith('/api/'))return route.fulfill({status:503,json:{error:'Outside isolated reporting-filter fixture'}});return route.continue();
 });
 await page.setViewportSize({width:1500,height:1000});await returnToLiveFeed(page);const cards=page.locator('.global-article-card'),scope=page.getByRole('group',{name:'Shared reporting filter'});
 await expect(scope).toContainText('Scope: Saudi Arabia');await expect(cards).toContainText(['Saudi Arabia announces Riyadh airport reopening']);
 await page.locator('.global-topic-tabs').getByRole('button',{name:'Tech',exact:true}).click();await expect(page.locator('.global-topic-tabs').getByRole('button',{name:'Tech',exact:true})).toHaveAttribute('aria-pressed','true');await expect(cards).toHaveCount(1);await expect(cards).toContainText(['Saudi Arabia launches artificial intelligence research laboratory']);await expect(page.locator('.global-feed-scroll')).not.toContainText('Saudi Arabia announces Riyadh airport reopening');
 await page.screenshot({path:info.outputPath('actual-synthetic-feed-scope-category-intersection.png')});
 await page.getByRole('link',{name:'World Map',exact:true}).click();const geo=page.getByRole('region',{name:'Live Geo Feed'});await expect(scope).toContainText('Saudi Arabia');await expect(geo).toContainText('Saudi Arabia announces Riyadh airport reopening',{timeout:20000});await expect(geo).not.toContainText('London station opens after inspection');
 await page.screenshot({path:info.outputPath('actual-synthetic-world-map-visible-shared-scope-provider-disabled.png')});
 await scope.getByRole('button',{name:'Show all reporting',exact:true}).click();await expect(scope).toHaveCount(0);await expect(geo).toContainText('London station opens after inspection',{timeout:20000});expect(await page.evaluate(()=>localStorage.getItem('gods-eye:active-investigation'))).toBeNull();
 await page.screenshot({path:info.outputPath('actual-synthetic-world-map-shared-filter-cleared-provider-disabled.png')});
 await page.getByRole('link',{name:'Global Feed',exact:true}).click();await page.locator('.global-topic-tabs').getByRole('button',{name:'Tech',exact:true}).click();await expect(cards).toHaveCount(2);await expect(page.locator('.global-feed-scroll')).toContainText('London researchers publish a machine learning compiler');await page.reload();await expect(scope).toHaveCount(0);expect(writes,'Clearing a view filter never rewrites the saved investigation.').toBe(0);
 await page.setViewportSize({width:740,height:900});await page.screenshot({path:info.outputPath('actual-synthetic-feed-unscoped-narrow.png')});
});
