import {test,expect} from '@playwright/test';
import { returnToLiveFeed } from './liveFeed';
test('actual Feed transfer owner stays readable with an unfocused exposed tile, and rests when covered',async({page},info)=>{
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
 await page.route('**/api/**',route=>route.fulfill({status:503,json:{error:'Isolated window visibility qualification; no account or provider access'}}));
 await page.setViewportSize({width:1600,height:1000});await returnToLiveFeed(page,'/dashboard');
 await page.evaluate(async()=>{const {useAppStore}=await import(/* @vite-ignore */String('/src/store/useAppStore.ts'));const store=useAppStore.getState();const feed=store.openWindow('global-feed','Fixture Feed'),note=store.openWindow('notepad','Fixture Notes');store.updateWindow(feed,{snapPosition:'left',position:{x:0,y:0},size:{width:800,height:1000}});store.updateWindow(note,{snapPosition:'right',position:{x:800,y:0},size:{width:800,height:1000}});(window as any).visibleTileIds={feed,note};});
 const feed=page.locator('[data-window-app="global-feed"]');const search=feed.getByPlaceholder(/Search the feed/);await expect(search).toBeVisible();await search.fill('Retained visible-tile search');
 await page.locator('[data-window-app="notepad"]').click({position:{x:200,y:22}});await expect(search).toBeVisible();await expect(search).toHaveValue('Retained visible-tile search');await expect(feed.locator('[data-window-rested]')).toHaveCount(0);
 await page.screenshot({path:info.outputPath('actual-feed-transfer-exposed-tile.png')});
 await page.evaluate(async()=>{const {useAppStore}=await import(/* @vite-ignore */String('/src/store/useAppStore.ts'));const store=useAppStore.getState();const cover=store.openWindow('notepad','Fixture covering note');store.updateWindow(cover,{snapPosition:'left',position:{x:0,y:0},size:{width:800,height:1000}});});
 await expect(feed.locator('[data-window-rested]')).toHaveCount(1);await expect(search).toHaveCount(0);expect(errors).toEqual([]);
});
