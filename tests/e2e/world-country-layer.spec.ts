import {expect,test} from '@playwright/test';
import {countryPlaces,countryValues} from './fixtures/world-bank';

// Browser fixture: made-up World Bank shaped answers, isolated app data, no live provider and no model.
const shots=process.env.COUNTRY_SHOTS||'test-results/world-country-layer';

test('a country figure is mapped with its source, kept once per revision and read back',async({page})=>{
 test.setTimeout(120000);
 let revision='2026-11-11';
 await page.route('**/api/world-bank/countries',route=>route.fulfill({contentType:'application/json',body:countryPlaces}));
 await page.route('**/api/world-bank/indicator/*',route=>route.fulfill({contentType:'application/json',body:countryValues(revision)}));
 await page.setViewportSize({width:1728,height:1000});
 const panel=page.getByRole('region',{name:'Your data on the map'});
 const open=async()=>{await page.goto('/tests/e2e/fixtures/world-view.html');await page.getByRole('button',{name:'Your data',exact:true}).click({timeout:30000});};
 await open();
 await page.screenshot({path:`${shots}/1-start.png`});

 await panel.getByLabel('Country figure').selectOption({label:'Life expectancy at birth'});
 await panel.getByRole('button',{name:'Map by country'}).click();
 const source=panel.locator('.computed-layer-source');
 await expect(source).toContainText('World Bank · CC BY 4.0 · years · figures from 2022 to 2024 · publisher revision 2026-11-11');
 await expect(source).toContainText('Drawn at the capital city. The value is for the whole country.');
 await expect(source).toContainText('Each country shows its latest year, so years differ.');
 await expect(source).toContainText("3 of 4 countries have a value; 1 has no capital coordinates and isn't drawn");
 await expect(page.getByTestId('computed-drawn')).toHaveText('2');
 await expect(panel.getByText(/1 without usable coordinates, 1 without a value to measure/)).toBeVisible();
 await expect(panel.locator('.computed-layer-list button').first()).toContainText('Alpha');
 await expect(panel.locator('.country-value-key b')).toHaveText(['1','1']);
 const search=panel.getByRole('searchbox',{name:'Find a country or code'});
 await search.fill('bet');
 await expect(panel.locator('.country-list button')).toHaveCount(1);
 await expect(panel.locator('.country-list button')).toContainText('Beta, Republic of · 2022');
 await expect(page.getByTestId('computed-drawn')).toHaveText('2');
 await search.clear();
 await page.screenshot({path:`${shots}/2-mapped.png`});

 const keep=async()=>{
  const committed=page.waitForResponse(response=>response.url().includes('/world-memory/ingest-v2')&&response.request().method()==='POST'&&!!response.request().postData()?.includes('computed-layer:'));
  await panel.getByRole('button',{name:'Keep this list'}).click();
  expect((await committed).status()).toBeLessThan(300);
  await expect(panel.getByText(/on its way to Unified Memory/)).toBeVisible({timeout:15000});
 };
 await keep();
 const kept=panel.getByRole('button',{name:'2 places from Life expectancy at birth · World Bank 2026-11-11'});

 // The same revision, loaded again in a new session, is still one record.
 await open();
 await expect(kept).toHaveCount(1,{timeout:15000});
 await panel.getByLabel('Country figure').selectOption({label:'Life expectancy at birth'});
 await panel.getByRole('button',{name:'Map by country'}).click();
 await keep();
 await open();
 await expect(kept).toHaveCount(1,{timeout:15000});

 // It reads back from Unified Memory with its source line.
 await kept.click();
 await expect(panel.getByText(/As kept, from Unified Memory/)).toBeVisible({timeout:15000});
 await expect(source).toContainText('publisher revision 2026-11-11');
 await expect(page.getByTestId('computed-drawn')).toHaveText('2');
 await page.screenshot({path:`${shots}/3-kept.png`});
 await page.setViewportSize({width:1100,height:800});
 await page.screenshot({path:`${shots}/4-kept-narrow.png`});

 // A new publisher revision is a second record.
 revision='2027-01-05';
 await open();
 await panel.getByLabel('Country figure').selectOption({label:'Life expectancy at birth'});
 await panel.getByRole('button',{name:'Map by country'}).click();
 await expect(source).toContainText('publisher revision 2027-01-05');
 await page.screenshot({path:`${shots}/5-mapped-narrow.png`});
 await keep();
 await open();
 await expect(kept).toHaveCount(1,{timeout:15000});
 await expect(panel.getByRole('button',{name:'2 places from Life expectancy at birth · World Bank 2027-01-05'})).toHaveCount(1);
});

test('a provider failure changes nothing and says so',async({page})=>{
 test.setTimeout(60000);
 await page.route('**/api/world-bank/**',route=>route.fulfill({status:503,body:'down'}));
 await page.setViewportSize({width:1728,height:1000});
 await page.goto('/tests/e2e/fixtures/world-view.html');
 await page.getByRole('button',{name:'Your data',exact:true}).click({timeout:30000});
 const panel=page.getByRole('region',{name:'Your data on the map'});
 await panel.getByRole('button',{name:'Map by country'}).click();
 await expect(panel.getByRole('alert')).toContainText("World Bank couldn't be read. World Bank answered 503 Nothing was changed.");
 await expect(page.getByTestId('computed-drawn')).toHaveText('0');
});
