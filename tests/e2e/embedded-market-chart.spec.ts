import {test,expect} from '@playwright/test';
const candles={s:'ok',t:Array.from({length:90},(_,i)=>1760000000+i*86400),o:Array.from({length:90},(_,i)=>100+i/4),h:Array.from({length:90},(_,i)=>103+i/4),l:Array.from({length:90},(_,i)=>98+i/4),c:Array.from({length:90},(_,i)=>101+i/4),v:Array.from({length:90},(_,i)=>100000+i*500)};
test('embedded chart renders local candles, retains attribution, resizes without another fetch and releases on unmount',async({page},info)=>{
  let reads=0;const external:string[]=[],errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));page.on('request',request=>{if(/tradingview\.com|s3\.tradingview/.test(request.url()))external.push(request.url());});
  await page.route('**/api/chart?**',route=>{reads++;return route.fulfill({json:candles});});
  await page.clock.setFixedTime(new Date((candles.t.at(-1)!+10)*1000));
  await page.goto('/tests/e2e/fixtures/market-chart.html');
  await expect(page.locator('.native-market-chart-status')).toHaveCount(0);await expect(page.locator('canvas').first()).toBeVisible();
  await expect(page.getByRole('link',{name:/TradingView Lightweight/})).toBeVisible();expect(external).toEqual([]);
  const initial=reads;await page.setViewportSize({width:1000,height:800});expect(reads).toBe(initial);
  await page.getByRole('button',{name:'1M',exact:true}).click();await expect.poll(()=>reads).toBe(initial+1);await expect(page.locator('.native-market-chart-status')).toHaveCount(0);
  await page.screenshot({path:info.outputPath('embedded-market-chart.jpg')});
  await page.getByRole('button',{name:'Switch symbol'}).click();await expect(page.getByRole('region',{name:'QQQ price and volume chart'})).toBeVisible();
  await page.getByRole('button',{name:'Toggle chart'}).click();await expect(page.locator('canvas')).toHaveCount(0);expect(errors).toEqual([]);
});
test('legacy pseudo-price fallback is unavailable, never presented as source history',async({page})=>{
  await page.route('**/api/chart?**',route=>route.fulfill({json:{...candles,s:'fallback'}}));
  await page.clock.setFixedTime(new Date((candles.t.at(-1)!+10)*1000));
  await page.goto('/tests/e2e/fixtures/market-chart.html');
  await expect(page.getByRole('status')).toContainText('no usable candles');await expect(page.locator('canvas')).toHaveCount(0);await expect(page.getByRole('button',{name:'Retry source'})).toBeVisible();
});
