import {test,expect} from '@playwright/test';
import fs from 'node:fs';
// Explicit recorded public publisher data and original photographs. Quotes are
// unavailable here rather than invented for a nicer screenshot. No model call.
const recording=fs.existsSync('output/discovery-refinement/public-reporting.json')?JSON.parse(fs.readFileSync('output/discovery-refinement/public-reporting.json','utf8')):null;
test('editorial layouts use real reporting and source photos at desktop and narrow widths',async({page},info)=>{
 test.setTimeout(90000);
 const settlePhotos=async()=>{await expect.poll(()=>page.locator('.discovery-lead img,.discovery-headlines img,.cv-photo img').evaluateAll(images=>images.every(image=>(image as HTMLImageElement).complete)),{timeout:25000}).toBe(true);};
 test.skip(!recording,'Explicit recorded public reporting is unavailable; this review never initiates external acquisition.');
 await page.route('**/api/**',route=>{const path=new URL(route.request().url()).pathname;if(!path.startsWith('/api/'))return route.fallback();if(path==='/api/news/feed')return route.fulfill({json:{...recording,pagination:{page:0,hasMore:false,imagesEnriched:true}}});if(path.includes('/market/'))return route.fulfill({status:503,json:{error:'No quotes in recorded-news layout review'}});return route.fulfill({json:{articles:[],items:[],sources:[],engines:[],providers:[],keys:[],conversations:[]}});});
 await page.setViewportSize({width:1600,height:1050});await page.goto('/dashboard/global-feed');await expect(page.locator('.global-article-card').first()).toBeVisible();await page.getByRole('button',{name:'For You',exact:true}).click();
 await expect(page.locator('.discovery-lead h2')).not.toBeEmpty();await expect.poll(()=>page.locator('.discovery-lead img').evaluateAll(images=>images.some(image=>(image as HTMLImageElement).complete&&(image as HTMLImageElement).naturalWidth>0)),{timeout:20000}).toBe(true);
 await settlePhotos();await page.screenshot({path:info.outputPath('actual-ui-recorded-public-for-you-wide.png')});
 await page.locator('.discovery-body').scrollIntoViewIfNeeded();await page.screenshot({path:info.outputPath('actual-ui-recorded-public-for-you-explore.png')});
 await page.getByRole('button',{name:'Coverage Lens',exact:true}).click();await expect(page.locator('.cv-card strong').first()).not.toBeEmpty();await expect.poll(()=>page.locator('.global-feed-scroll').evaluate(node=>node.scrollTop)).toBe(0);await expect(page.getByRole('region',{name:'Coverage Lens',exact:true})).toBeVisible();await settlePhotos();await page.screenshot({path:info.outputPath('actual-ui-recorded-public-coverage-wide.png')});
 await page.setViewportSize({width:970,height:1000});await expect.poll(()=>page.locator('.global-feed-scroll').evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);await page.screenshot({path:info.outputPath('actual-ui-recorded-public-coverage-narrow.png')});
 await page.getByRole('button',{name:'For You',exact:true}).click();await expect(page.locator('.discovery-lead')).toBeVisible();await expect.poll(()=>page.locator('.discovery-layout').evaluate(node=>getComputedStyle(node).gridTemplateColumns.split(' ').length)).toBe(1);await settlePhotos();await page.screenshot({path:info.outputPath('actual-ui-recorded-public-for-you-narrow.png')});
});
