import {test,expect} from '@playwright/test';
import { openLiveFeed } from './liveFeed';

test('a pending photo keeps publisher identity and replaces it without moving the card',async({page})=>{
  let release!:()=>void;
  const pending=new Promise<void>(resolve=>release=resolve);
  await page.route('**/pending-photo.svg',async route=>{
    await pending;
    await route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"><rect width="1200" height="800" fill="#174d76"/></svg>'});
  });
  await page.route('**/api/**',route=>route.fulfill({json:new URL(route.request().url()).pathname==='/api/news/feed'?{articles:[{id:'pending',title:'Publisher photo loading fixture',source:'Fixture publisher',link:'https://publisher.test/story',image:'/pending-photo.svg',category:'world',pubDate:'2026-10-19T06:00:00Z'}],pagination:{hasMore:false,imagesEnriched:true}}:{items:[],articles:[],sources:[],providers:[]}}));
  try{
    await openLiveFeed(page);
    const card=page.locator('.global-article-card').first();
    // No placeholder icon or initials stand in for the photo (removed in 99cc81be); the
    // readable publisher name carries identity while the image request is pending.
    await expect(card.locator('img.global-article-image')).toHaveCount(1);
    await expect(card.getByText('Fixture publisher',{exact:true}).first()).toBeVisible();
    expect(await card.locator('img.global-article-image').evaluate((image:HTMLImageElement)=>image.naturalWidth)).toBe(0);
    const before=await card.boundingBox();
    release();
    await expect.poll(()=>card.locator('img.global-article-image').evaluate((image:HTMLImageElement)=>image.naturalWidth)).toBe(1200);
    await expect(card.getByText('Fixture publisher',{exact:true}).first()).toBeVisible();
    const after=await card.boundingBox();
    expect(after?.height).toBe(before?.height);
  }finally{release();}
});
