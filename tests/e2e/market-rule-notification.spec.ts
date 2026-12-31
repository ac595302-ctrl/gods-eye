import {test,expect} from '@playwright/test';

// F-331 (7 Dec 2026): a fired Stock Desk rule used to wait only in the attention list, so a finance user who was not
// looking there never heard of it. Each new firing now reaches the open window as one notification that opens the stock.
// SYNTHETIC symbol NWND. The rule list and the server's event stream are served here; the server side (one event per new
// firing, none while a condition still holds) is covered by tests/stockDeskMarketRules.test.ts. No model runs.
const fired={id:'mr_fixture:1:1',ruleId:'mr_fixture',title:'NWND price at or above 160.00',
 reason:'The last sale was 161.25 (Nov 24, 2:31 PM ET), at or above your level of 160.00.',symbol:'NWND'};
const rule={id:'mr_fixture',version:1,kind:'quote',symbol:'NWND',enabled:true,origin:'operator',params:{metric:'price',comparator:'above',value:160},
 createdAt:'2026-11-24T15:00:00.000Z',activeSince:'2026-11-24T15:00:00.000Z',updatedAt:'2026-11-24T15:00:00.000Z',state:{}};

test('a fired market rule shows one notification, and it opens the stock',async({page})=>{
 test.setTimeout(60000);let streams=0;
 await page.route(/\/api\/market\/rules(\?.*)?$/,route=>route.fulfill({json:{rules:[rule],limit:200,forms:[]}}));
 // The served stream ends after its events, so the browser opens it again: the same firing must not be shown twice.
 await page.route('**/api/market/rules/events',route=>{streams++;return route.fulfill({status:200,headers:{'Content-Type':'text/event-stream','Cache-Control':'no-store'},
  body:`event: ready\ndata: {}\n\nevent: fired\ndata: ${JSON.stringify(fired)}\n\n`});});
 await page.goto('/dashboard/global-feed');
 const card=page.locator('.app-notification').filter({hasText:fired.title});
 await expect(card).toHaveCount(1,{timeout:20000});
 await expect(card).toContainText('Stock Desk');await expect(card).toContainText(fired.reason);
 await expect.poll(()=>streams,{timeout:15000}).toBeGreaterThan(1);
 await expect(card).toHaveCount(1);
 await card.locator('.app-notification-content').click();
 await expect(page.locator('[data-window-app="alco"]')).toBeVisible({timeout:20000});
 await expect(card).toHaveCount(0);
});

test('with no rule switched on, no event stream is opened',async({page})=>{
 let streams=0;
 await page.route(/\/api\/market\/rules(\?.*)?$/,route=>route.fulfill({json:{rules:[{...rule,enabled:false}],limit:200,forms:[]}}));
 await page.route('**/api/market/rules/events',route=>{streams++;return route.abort();});
 await page.goto('/dashboard/global-feed');await page.waitForTimeout(3000);
 expect(streams).toBe(0);
});
