import {test,expect} from '@playwright/test';
import {captionEndsOnCompleteWord} from '../../src/features/global-feed/runtime/for-you/completeLineClamp';
import { returnToLiveFeed } from './liveFeed';
test('Skipped cards fit complete captions when scrolling makes their content visible',async({page})=>{
  const caption='Original field reporting connects specific observations with evidence and context. '.repeat(25);
  const articles=Array.from({length:36},(_,i)=>({id:'caption-'+i,title:'Visible caption report '+i,source:'Fixture',link:`https://example.test/${i}`,category:'WORLD',pubDate:new Date().toISOString(),contentSnippet:caption}));
  await page.route('**/api/**',route=>new URL(route.request().url()).pathname==='/api/news/feed'
    ?route.fulfill({json:{articles,pagination:{page:0,pageSize:36,hasMore:false,imagesEnriched:true}}})
    :route.fulfill({status:503,json:{error:'Isolated caption visibility'}}));
  await returnToLiveFeed(page);
  const cards=page.locator('.global-article-card');await expect(cards).toHaveCount(36);
  // The browser's actual skip state, not a mocked rectangle or a private profile.
  const last=cards.last().locator('.global-article-caption');
  await expect.poll(()=>last.evaluate(el=>el.checkVisibility({contentVisibilityAuto:true}))).toBe(false);
  await cards.last().scrollIntoViewIfNeeded();
  await expect.poll(()=>last.evaluate(el=>el.checkVisibility({contentVisibilityAuto:true}))).toBe(true);
  await expect(last).toHaveAttribute('data-clamped','complete-sentences');
  await expect.poll(async()=>{const value=await last.evaluate(el=>({text:(el as HTMLElement).innerText,source:el.getAttribute('title'),height:el.clientHeight,scroll:el.scrollHeight}));return Boolean(value.source&&captionEndsOnCompleteWord(value.text,value.source)&&value.scroll<=value.height+1);}).toBe(true);
  await page.getByTestId('sidebar-nav-notepad').click();await expect(cards).toHaveCount(0);
});
