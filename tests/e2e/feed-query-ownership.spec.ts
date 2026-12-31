import {test,expect} from '@playwright/test';
import { openLiveFeed } from './liveFeed';
import {classifyArticleTopics,articleTopicDisplayAssignments} from '../../src/features/global-feed/runtime/canonical-news/canonicalArticleTopics';
test('actual Feed keeps query-owned results, rejects ranking-only hits and retires cancelled reads',async({page},info)=>{
 const article=(id:string,title:string,link='https://publisher.test/'+id)=>({id,title,contentSnippet:'Retained synthetic reporting.',link,source:'Harbor Gazette',pubDate:'2026-10-24T12:00:00Z',image:'',category:'WORLD'});
 const local=[article('musk','Elon Musk opens the pier'),article('trump','Donald Trump visits the harbor'),article('official','Water quality bulletin','https://agency.gov/bulletin')];
 const retained={...article('retained-trump','Donald Trump current retained plan'),source:'BBC News',sourceId:'bbc-news',
   canonicalRevisionId:'retained-fixture-revision',factualityRating:'mixed',biasRating:'lean-left',sourceRatingBasis:'registered-source',
   originalTitle:'Donald Trump current retained plan',originalContentSnippet:'',
   contentSnippet:'The Olympics is the subject of a different body excerpt.',
   articleTopics:classifyArticleTopics({title:'Donald Trump current retained plan',snippet:''})};
 await page.addInitScript(items=>{
  localStorage.setItem('gods-eye:canonical-news:auto-project:v1','0');
  localStorage.setItem('news-feed-cache-v4',JSON.stringify({version:1,state:{currentTopic:'WORLD',globalNews:{WORLD:items},lastFetched:{WORLD:Date.now()}}}));
 },local);
 let releaseMusk=()=>{},releaseTrump=()=>{},releaseNever=()=>{};
 const muskGate=new Promise<void>(r=>releaseMusk=r),trumpGate=new Promise<void>(r=>releaseTrump=r),neverGate=new Promise<void>(r=>releaseNever=r);
 let muskStarted=()=>{},trumpStarted=()=>{},neverStarted=()=>{};
 const beganMusk=new Promise<void>(r=>muskStarted=r),beganTrump=new Promise<void>(r=>trumpStarted=r),beganNever=new Promise<void>(r=>neverStarted=r);
 let retries=0;
 await page.route('**/*',async route=>{
  const u=new URL(route.request().url());
  if(!['127.0.0.1','localhost'].includes(u.hostname))return route.abort();
  if(!u.pathname.startsWith('/api/'))return route.continue();
  if(u.pathname==='/api/news/feed/articles/search'){
   const q=u.searchParams.get('q');
   if(q==='Elon Musk'){muskStarted();await muskGate;return route.fulfill({json:{articles:[article('late-musk','Elon Musk abandoned retained result')]}}).catch(()=>{});}
   if(q==='Donald Trump'){trumpStarted();await trumpGate;return route.fulfill({json:{articles:[retained]}}).catch(()=>{});}
   if(q==='Zed'){retries++;return retries===1?route.fulfill({status:503,json:{error:'Synthetic interrupted read'}}):route.fulfill({json:{articles:[article('zed','Zed recovered retained result')]}});}
   if(q==='Never'){neverStarted();await neverGate;return route.fulfill({json:{articles:[article('never','Never abandoned result')]}}).catch(()=>{});}
   return route.fulfill({json:{articles:[]}});
  }
  if(u.pathname==='/api/news/feed')return route.fulfill({json:{articles:local,analysis:{},diagnostics:{},generatedAt:new Date().toISOString(),pagination:{page:0,hasMore:false,imagesEnriched:true}}});
  return route.fulfill({status:503,json:{error:'Isolated fixture; no account or provider read.'}});
 });
 try{
  await openLiveFeed(page);
  const search=page.getByPlaceholder('Search the feed');
  await expect(search).toBeVisible();await expect(page.getByRole('heading',{name:local[0].title,exact:true})).toBeVisible();
  await search.fill('Elon Musk');await beganMusk;
  await expect(page.getByRole('heading',{name:local[0].title,exact:true})).toBeVisible();
  await expect(page.getByRole('heading',{name:local[1].title,exact:true})).toHaveCount(0);
  await expect(page.getByRole('heading',{name:local[2].title,exact:true})).toHaveCount(0);
  await search.fill('Donald Trump');await beganTrump;
  await expect(page.getByRole('heading',{name:local[0].title,exact:true})).toHaveCount(0);
  await expect(page.getByRole('heading',{name:local[1].title,exact:true})).toBeVisible();
  releaseMusk();releaseTrump();
  await expect(page.getByRole('heading',{name:'Donald Trump current retained plan',exact:true})).toBeVisible();
  const retainedCard=page.locator('.global-article-card').filter({has:page.getByRole('heading',{name:retained.title,exact:true})});
  await expect(retainedCard.locator('.global-article-factuality')).toHaveText('Mixed factuality');
  await expect(retainedCard.locator('.global-article-tag')).toHaveCount(articleTopicDisplayAssignments(retained.articleTopics).length);
  await expect(retainedCard.locator('.global-article-tags')).not.toContainText('Olympics');
  await expect(page.getByRole('heading',{name:'Elon Musk abandoned retained result',exact:true})).toHaveCount(0);
  await page.screenshot({path:info.outputPath('synthetic-feed-owned-query.png')});
  await search.fill('Zed');
  await expect(page.getByRole('heading',{name:'Donald Trump current retained plan',exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:'Retry search',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Zed recovered retained result',exact:true})).toBeVisible();expect(retries).toBe(2);
  await page.screenshot({path:info.outputPath('synthetic-feed-search-retry.png')});
  await search.fill('Never');await beganNever;
  await page.getByRole('button',{name:'Stop search',exact:true}).click();
  releaseNever();await expect(page.getByRole('heading',{name:'Never abandoned result',exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:'Clear search',exact:true}).click();
  await expect(page.getByRole('heading',{name:local[0].title,exact:true})).toBeVisible();
 }finally{releaseMusk();releaseTrump();releaseNever();}
});
