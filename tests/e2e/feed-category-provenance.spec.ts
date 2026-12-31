import {test,expect} from '@playwright/test';
import { returnToLiveFeed } from './liveFeed';

test('Finance retains a dual-category publisher without admitting unrelated World rows',async({page})=>{
  const titles=['PAC profiles and outside spending','Organizations disclose lobbying clients','Election contributions by employer'];
  const rows=titles.map((title,index)=>({id:'dual-'+index,title,source:'OpenSecrets Watch',link:`https://example.test/finance/${index}`,pubDate:'2026-10-19T06:00:00Z',category:'world',feedScopeTags:['feed-category:WORLD','feed-category:FINANCE'],contentSnippet:'Public source preview.'}));
  rows.push({...rows[0],id:'unrelated',title:'Court joins regional judiciary union',link:'https://example.test/world',feedScopeTags:['feed-category:WORLD']});
  await page.route('**/api/**',route=>route.fulfill({json:new URL(route.request().url()).pathname==='/api/news/feed'?{articles:rows,pagination:{hasMore:false,imagesEnriched:true}}:{items:[],articles:[],sources:[],providers:[],engines:[]}}));
  await returnToLiveFeed(page);
  await page.getByRole('button',{name:'Finance',exact:true}).click();
  await expect(page.locator('.global-article-card')).toHaveCount(3);
  for(const title of titles)await expect(page.getByRole('heading',{name:title,exact:true})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Court joins regional judiciary union',exact:true})).toHaveCount(0);
});
