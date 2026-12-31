import {test,expect,type Page} from '@playwright/test';
import { openDates, returnToLiveFeed } from './liveFeed';

// The real default: no stored preference, so the Feed opens at today and yesterday (owner, 26 Nov 2026; F-194 began at one day).
test.use({storageState:{cookies:[],origins:[]}});

const day=86400_000;
function articles(now:number){
  const make=(index:number,age:number)=>({id:'window-'+index,title:`Synthetic window record ${index}`,source:'Synthetic Desk',publisherDisplayName:'Synthetic Desk',publisherResolution:'item-source',sourceId:'fixture-window',link:`https://example.com/window-${index}`,url:`https://example.com/window-${index}`,pubDate:new Date(now-age).toISOString(),contentSnippet:'Synthetic fixture text.',topic:'WORLD',category:'WORLD'});
  return [make(1,60_000),make(2,120_000),make(3,2*day),make(4,10*day)];
}
async function open(page:Page,today:boolean){
  const now=Date.now();const list=today?articles(now):articles(now).slice(2);
  await page.route('**/api/**',route=>{
    const url=new URL(route.request().url());
    if(url.pathname==='/api/news/feed')return route.fulfill({json:{articles:list,analysis:{sourceMix:{},factualityMix:{},clusters:[]},pagination:{hasMore:false,imagesEnriched:true,page:0}}});
    return route.fulfill({json:{items:[],articles:[],sources:[],engines:[],providers:[],keys:[],conversations:[]}});
  });
  await returnToLiveFeed(page);
}

test('the Feed opens at today and yesterday, widens on request and remembers the choice',async({page},info)=>{
  await page.setViewportSize({width:1500,height:1000});await open(page,true);
  await expect(page.locator('.global-article-card')).toHaveCount(2);
  await expect(page.getByTitle('Choose the dates of this list')).toHaveText('Today and yesterday');
  await openDates(page);
  const slider=page.getByRole('slider',{name:'Published within'});
  await expect(slider).toHaveAttribute('aria-valuetext','Today and yesterday');
  // The end of the list says what the window leaves out, with the way to it.
  await expect(page.locator('.feed-end')).toContainText('2 older stories are not shown');
  await expect(page.locator('.feed-end').getByRole('button',{name:'Show older'})).toBeVisible();
  await page.screenshot({path:info.outputPath('synthetic-feed-day-window-two-days.png')});
  await slider.focus();await page.keyboard.press('ArrowRight');
  await expect(slider).toHaveAttribute('aria-valuetext','Last 3 days');
  await expect(page.locator('.global-article-card')).toHaveCount(3);
  await page.keyboard.press('End');
  await expect(slider).toHaveAttribute('aria-valuetext','Any date');
  await expect(page.locator('.global-article-card')).toHaveCount(4);
  await expect(page.getByTitle('Choose the dates of this list')).toHaveText('Any date');
  await page.keyboard.press('Escape');
  await expect(slider,'Escape closes the menu').toHaveCount(0);
  await page.reload();
  await openDates(page);
  await expect(page.getByRole('slider',{name:'Published within'})).toHaveAttribute('aria-valuetext','Any date');
});

test('an empty day says so and offers the smallest window that shows the newest article',async({page},info)=>{
  await page.setViewportSize({width:1500,height:1000});await open(page,false);
  await expect(page.getByText('Nothing published today or yesterday')).toBeVisible();
  await expect(page.getByText('2 older articles are loaded')).toBeVisible();
  await page.screenshot({path:info.outputPath('synthetic-feed-day-window-empty.png')});
  await page.getByRole('button',{name:'Show last 3 days'}).click();
  await expect(page.locator('.global-article-card')).toHaveCount(1);
  await openDates(page);
  await expect(page.getByRole('slider',{name:'Published within'})).toHaveAttribute('aria-valuetext','Last 3 days');
});

test('search looks across every date',async({page})=>{
  await page.setViewportSize({width:1500,height:1000});await open(page,true);
  await expect(page.locator('.global-article-card')).toHaveCount(2);
  await page.getByPlaceholder('Search the feed').fill('Synthetic window record');
  await openDates(page);
  await expect(page.getByRole('slider',{name:'Published within'})).toBeDisabled();
  await expect(page.locator('.global-article-card')).toHaveCount(4);
});

test('a Today stored under the old one-day default moves to two days once; a later Today choice stays',async({page})=>{
  await page.addInitScript(()=>{if(!sessionStorage.getItem('seeded')){sessionStorage.setItem('seeded','1');localStorage.setItem('global-feed-day-window','1');}});
  await page.setViewportSize({width:1500,height:1000});await open(page,true);
  await openDates(page);
  const slider=page.getByRole('slider',{name:'Published within'});
  await expect(slider).toHaveAttribute('aria-valuetext','Today and yesterday');
  await slider.focus();await page.keyboard.press('Home');
  await expect(slider).toHaveAttribute('aria-valuetext','Today');
  await page.reload();
  await openDates(page);
  await expect(page.getByRole('slider',{name:'Published within'})).toHaveAttribute('aria-valuetext','Today');
});

test('as of a date: saved reporting published by then, with Back to today and the same date in Ask Feed',async({page},info)=>{
  await page.setViewportSize({width:1500,height:1000});
  const now=Date.now(),day0=new Date(now-3*day).toISOString().slice(0,10),asked:string[]=[];
  await page.route('**/api/**',route=>{
    const url=new URL(route.request().url());
    if(url.pathname==='/api/news/feed/articles/published'){asked.push(url.search);return route.fulfill({json:{articles:[{id:'asof-1',title:'Synthetic as-of record',source:'Synthetic Desk',publisherDisplayName:'Synthetic Desk',publisherResolution:'item-source',sourceId:'fixture-window',link:'https://example.com/asof-1',url:'https://example.com/asof-1',pubDate:new Date(now-3*day-3600_000).toISOString(),contentSnippet:'Saved before the chosen day ended.',category:'World'}],nextOffset:null,asOf:day0,from:null,to:null}});}
    if(url.pathname==='/api/news/feed')return route.fulfill({json:{articles:articles(now),analysis:{sourceMix:{},factualityMix:{},clusters:[]},pagination:{hasMore:false,imagesEnriched:true,page:0}}});
    return route.fulfill({json:{items:[],articles:[],sources:[],engines:[],providers:[],keys:[],conversations:[]}});
  });
  await returnToLiveFeed(page);
  await expect(page.locator('.global-article-card')).toHaveCount(2);
  await openDates(page);
  const field=page.getByRole('textbox',{name:'Feed as of'});
  await field.fill(day0);
  await expect(page.locator('.global-article-card')).toHaveCount(1);
  await expect(page.locator('.global-article-card')).toContainText('Synthetic as-of record');
  await expect(page.locator('.feed-selection-controls').first()).toContainText('published by');
  expect(asked.at(-1)).toContain('asOf='+day0);
  expect(asked.at(-1)).toContain('days=2');
  await page.screenshot({path:info.outputPath('synthetic-feed-as-of.png')});
  // The list of a past day is a list of its own: its dates are opened there.
  await openDates(page);
  await field.fill('');
  await expect(page.locator('.global-article-card')).toHaveCount(2);
});
