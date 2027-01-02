import {test,expect,type Page} from '@playwright/test';
// Synthetic cameras and stories. Owner, 30 Nov 2026: pin a camera card open in place, open several news cards, and let the
// layers panel and the Live Geo Feed take priority.
const main=(page:Page)=>page.locator('.world-map-detail-popup:not(.map-kept-card)');
const pinned=(page:Page,label:string)=>page.getByRole('dialog',{name:`Pinned: ${label}`});
const box=async(locator:ReturnType<Page['locator']>)=>{await expect(locator).toBeVisible();return (await locator.boundingBox())!;};
const apart=(a:{x:number;y:number;width:number;height:number},b:{x:number;y:number;width:number;height:number})=>a.x+a.width<=b.x+1||b.x+b.width<=a.x+1||a.y+a.height<=b.y+1||b.y+b.height<=a.y+1;
const settled=async(page:Page,locator:ReturnType<Page['locator']>)=>{let last='';await expect.poll(async()=>{const now=JSON.stringify(await locator.boundingBox());const same=now===last;last=now;return same;},{timeout:8000,intervals:[250]}).toBe(true);return box(locator);};

test('a camera pins in place, stays while others open, folds and comes back',async({page},info)=>{
 await page.setViewportSize({width:1560,height:900});
 await page.route('**/api/**',route=>route.fulfill({status:503,json:{error:'Isolated pinned cards'}}));
 await page.goto('/tests/e2e/fixtures/kept-cards.html');
 await page.getByRole('button',{name:'Select camera 1'}).click();
 const before=await settled(page,main(page));
 await main(page).getByRole('button',{name:'Pin camera'}).click();
 const cameraOne=pinned(page,'Synthetic camera 1');
 const kept=await settled(page,cameraOne);
 expect(Math.abs(kept.x-before.x)).toBeLessThanOrEqual(1);expect(Math.abs(kept.y-before.y)).toBeLessThanOrEqual(1);
 expect(Math.round(kept.width)).toBe(Math.round(before.width));expect(Math.round(kept.height)).toBe(Math.round(before.height));
 await expect(main(page)).toHaveCount(0);await expect(cameraOne.locator('.camera-picture')).toBeVisible();
 // Another record opens in the right column; the pinned camera moves beside it and nothing covers anything.
 await page.getByRole('button',{name:'Select story 1'}).click();
 const story=await settled(page,main(page)),moved=await settled(page,cameraOne);
 expect(apart(story,moved)).toBe(true);
 await page.screenshot({path:info.outputPath('synthetic-kept-camera-and-story.png')});
 await main(page).getByRole('button',{name:'Pin card'}).click();
 await page.getByRole('button',{name:'Select story 2'}).click();
 await settled(page,main(page));await expect(pinned(page,'Synthetic story 1')).toBeVisible();await expect(cameraOne).toBeVisible();
 await main(page).getByRole('button',{name:'Close location details'}).click();
 // A single click on a background card raises it and still activates its button.
 await cameraOne.getByRole('button',{name:'Fold Synthetic camera 1'}).click();
 await expect(cameraOne).toHaveCount(0);
 await page.getByRole('region',{name:'Pinned cards'}).getByRole('button',{name:'Synthetic camera 1',exact:true}).click();
 await expect(cameraOne).toBeVisible();
 // Choosing a pinned record again shows its card, never a second one.
 await page.getByRole('button',{name:'Select camera 1'}).click();await expect(main(page)).toHaveCount(0);await expect(cameraOne).toHaveCount(1);
 // Drag, resize, fold, reopen where it was.
 const bar=await box(cameraOne.locator('.map-detail-drag-header'));
 await page.mouse.move(bar.x+90,bar.y+bar.height/2);await page.mouse.down();await page.mouse.move(bar.x-160,bar.y+60,{steps:6});await page.mouse.up();
 const dragged=await settled(page,cameraOne);
 const grip=await box(cameraOne.locator('.cursor-se-resize'));
 await page.mouse.move(grip.x+8,grip.y+8);await page.mouse.down();await page.mouse.move(grip.x-180,grip.y-320,{steps:6});await page.mouse.up();
 const small=await settled(page,cameraOne);expect(small.width).toBeLessThan(dragged.width-150);await expect(cameraOne.locator('.camera-find')).toBeHidden();
 await cameraOne.getByRole('button',{name:'Fold Synthetic camera 1'}).click();await expect(cameraOne).toHaveCount(0);
 const tray=page.getByRole('region',{name:'Pinned cards'});await expect(tray.getByRole('listitem')).toHaveCount(1);
 await page.screenshot({path:info.outputPath('synthetic-kept-cards-folded.png')});
 await tray.getByRole('button',{name:'Synthetic camera 1',exact:true}).click();
 const again=await settled(page,cameraOne);expect(Math.round(again.width)).toBe(Math.round(small.width));expect(Math.abs(again.x-small.x)).toBeLessThanOrEqual(1);
 // Restart: the cards are where they were.
 await page.reload();expect(Math.abs((await settled(page,cameraOne)).x-small.x)).toBeLessThanOrEqual(1);await expect(pinned(page,'Synthetic story 1')).toBeVisible();
 await cameraOne.getByRole('button',{name:'Unpin and close Synthetic camera 1'}).click();await expect(cameraOne).toHaveCount(0);
});

test('the layers panel and the Live Geo Feed have priority over pinned cards',async({page},info)=>{
 await page.setViewportSize({width:1560,height:900});
 await page.route('**/api/**',route=>route.fulfill({status:503,json:{error:'Isolated pinned cards'}}));
 await page.goto('/tests/e2e/fixtures/kept-cards.html');
 const feed=page.locator('[data-map-obstruction=right]:not(.world-map-detail-popup)'),layers=page.locator('[data-map-obstruction=left]');
 await page.getByRole('button',{name:'Select camera 1'}).click();await settled(page,main(page));
 await main(page).getByRole('button',{name:'Pin camera'}).click();
 const cameraOne=pinned(page,'Synthetic camera 1'),home=await settled(page,cameraOne);
 // The pinned card has the feed's column until the feed is asked for.
 await expect(feed).toHaveAttribute('data-visible','false');
 await page.getByRole('button',{name:'Show Live Geo Feed'}).click();
 await expect(feed).toHaveAttribute('data-visible','true');await page.waitForTimeout(700);
 expect(apart(await settled(page,feed),await settled(page,cameraOne))).toBe(true);
 // A new card opens beside the feed, and the feed stays.
 await page.getByRole('button',{name:'Select story 1'}).click();await page.waitForTimeout(500);
 const feedBox=await settled(page,feed),story=await settled(page,main(page));
 expect(apart(feedBox,story)).toBe(true);expect(apart(story,await settled(page,cameraOne))).toBe(true);
 await page.screenshot({path:info.outputPath('synthetic-kept-cards-feed-priority.png')});
 await main(page).getByRole('button',{name:'Close location details'}).click();
 await page.getByRole('button',{name:'Hide Live Geo Feed'}).click();await page.waitForTimeout(700);
 expect(Math.abs((await settled(page,cameraOne)).x-home.x)).toBeLessThanOrEqual(1);
 // A card on the left moves out from under the layers panel and returns.
 const bar=await box(cameraOne.locator('.map-detail-drag-header'));
 await page.mouse.move(bar.x+60,bar.y+10);await page.mouse.down();await page.mouse.move(70,bar.y+40,{steps:8});await page.mouse.up();
 const left=await settled(page,cameraOne);
 await page.getByRole('button',{name:'Show data layers'}).click();
 await expect(layers).toHaveAttribute('data-visible','true');await page.waitForTimeout(700);
 expect(apart(await settled(page,layers),await settled(page,cameraOne))).toBe(true);
 await page.screenshot({path:info.outputPath('synthetic-kept-cards-layers-priority.png')});
 await page.getByRole('button',{name:'Hide data layers'}).click();await page.waitForTimeout(700);
 expect(Math.abs((await settled(page,cameraOne)).x-left.x)).toBeLessThanOrEqual(1);
});


test('news and nearby reporting preserve the left layers and right feed, and folded news stays reachable', async ({page},info) => {
 await page.setViewportSize({width:1260,height:880});
 await page.route('**/api/**',route=>route.fulfill({status:503,json:{error:'Synthetic isolated map'}}));
 await page.goto('/tests/e2e/fixtures/kept-cards.html');
 const left=page.locator('.map-layer-rail[data-visible=true]'), feed=page.locator('.map-geo-rail[data-visible=true]');
 await page.getByRole('button',{name:'Show data layers'}).click();
 await page.getByRole('button',{name:'Select cluster'}).click();
 const card=main(page);
 await expect(card.getByRole('button',{name:'3 nearby stories'})).toBeVisible();
 expect(apart(await settled(page,left),await settled(page,card))).toBe(true);
 expect(apart(await settled(page,feed),await settled(page,card))).toBe(true);
 await card.getByRole('button',{name:'3 nearby stories'}).click();
 const nearby=card.getByRole('region',{name:'3 stories near Fixture City'});
 await expect(nearby).toBeVisible();
 expect(apart(await settled(page,left),await settled(page,card))).toBe(true);
 expect(apart(await settled(page,feed),await settled(page,card))).toBe(true);
 await nearby.getByRole('button',{name:/Synthetic story 2/}).first().click();
 await expect(card.getByRole('heading',{name:'Synthetic story 2'})).toBeVisible();
 await card.getByRole('button',{name:'Pin card'}).click();
 const pinnedStory=pinned(page,'Synthetic story 2');
 await expect(pinnedStory).toBeVisible();
 await expect(left).toBeVisible(); await expect(feed).toBeVisible();
 await pinnedStory.getByRole('button',{name:'Fold Synthetic story 2'}).click();
 const tray=page.getByRole('region',{name:'Pinned cards'});
 expect(apart(await settled(page,feed),await settled(page,tray))).toBe(true);
 await tray.getByRole('button',{name:'Synthetic story 2',exact:true}).click();
 await expect(pinnedStory).toBeVisible();
 await page.screenshot({path:info.outputPath('synthetic-news-card-preserved-rails.png')});
});
