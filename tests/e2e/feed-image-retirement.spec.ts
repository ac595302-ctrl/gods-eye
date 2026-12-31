import {test,expect} from '@playwright/test';
import { returnToLiveFeed } from './liveFeed';
test('scrolling retires offscreen photos without removing articles or changing their original image URLs',async({page})=>{
 const articles=Array.from({length:36},(_value,index)=>({id:`image-${index}`,title:`Image lifecycle story ${index}`,source:'Fixture publisher',link:`https://publisher.test/story-${index}`,pubDate:'2026-10-06T17:00:00Z',image:`/fixture-image-${index}.svg`,contentSnippet:'A complete deterministic caption for decoded-media ownership and unchanged source quality.',category:'WORLD',provider:'configured-feed'}));
 await page.route('**/api/**',route=>route.fulfill({json:new URL(route.request().url()).pathname==='/api/news/feed'?{articles,page:1,hasMore:false}:{items:[],articles:[],engines:[],projects:[],sources:[],conversations:[],enabled:false}}));
 await page.route('**/fixture-image-*.svg',route=>route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1000"><rect width="1600" height="1000" fill="#174d76"/></svg>'}));
 await returnToLiveFeed(page);
 const cards=page.locator('.global-article-card'),feed=page.locator('.global-feed-scroll');await expect(cards).toHaveCount(36);
 const image=cards.first().locator('img.global-article-image');await expect(image).toBeVisible();await expect(image).toHaveAttribute('src','/fixture-image-0.svg');
 expect(await cards.locator('img.global-article-image').count()).toBeLessThan(12);
 await feed.hover();await page.mouse.wheel(0,2500);await expect(image).toHaveCount(0);await expect(cards).toHaveCount(36);
 expect(await cards.locator('img.global-article-image').count()).toBeLessThan(12);
 await page.mouse.wheel(0,-10000);await expect(image).toBeVisible();await expect(image).toHaveAttribute('src','/fixture-image-0.svg');
});
