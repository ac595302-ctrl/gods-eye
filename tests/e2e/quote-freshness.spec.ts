import {test,expect} from '@playwright/test';
test('failed refresh retains an inspected price but ages it to stale independently of a closed market',async({page},info)=>{
  const at=Date.parse('2026-10-11T09:00:00Z');let unavailable=false,reads=0;
  await page.clock.install({time:at});
  await page.route('**/api/**',route=>{
    const path=new URL(route.request().url()).pathname;
    if(!path.startsWith('/api/'))return route.continue();
    if(path.includes('/market/quote')){
      reads++;if(unavailable)return route.fulfill({status:503,json:{error:'Isolated provider outage'}});
      return route.fulfill({json:{TEST:{c:100,d:2,dp:2,h:102,l:98,o:99,pc:98,provider:'Fixture',source:'Synthetic qualification',sourceQuality:'live',delayed:false,stale:false,receivedAt:at,marketTimestamp:at-2*86400000,marketState:'CLOSED'}}});
    }
    return route.fulfill({json:{}});
  });
  await page.goto('/tests/e2e/fixtures/quote-freshness.html');
  await expect(page.getByLabel('Quote status')).toHaveText('Real-time');
  await expect(page.getByLabel('Market session')).toHaveText('Market closed');
  unavailable=true;await page.clock.fastForward(181000);
  await expect(page.getByLabel('Quote status')).toHaveText('Stale');
  await expect(page.getByLabel('Retained price')).toHaveText('100');
  await expect(page.getByLabel('Market session')).toHaveText('Market closed');expect(reads).toBeGreaterThan(1);
  await page.screenshot({path:info.outputPath('retained-source-is-stale.png')});
});
