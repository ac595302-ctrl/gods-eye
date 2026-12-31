import {expect,test} from '@playwright/test';
import {execFileSync} from 'node:child_process';

// Browser fixture: made-up World Bank answers. The place view is built by the real server read (worldPlaceRoutes) on an
// isolated temporary store and served to the page; no live provider, no model.
const shots=process.env.PLACE_SHOTS||'test-results/world-place-memory';
const body=JSON.parse(execFileSync('npx',['tsx','tests/e2e/helpers/worldPlaceBody.ts'],{encoding:'utf8',maxBuffer:8_000_000}));

test('an opened country shows its Unified Memory record, parents, children and kept figures',async({page})=>{
 test.setTimeout(120000);
 await page.route('**/api/world-bank/countries',route=>route.fulfill({contentType:'application/json',body:body.places}));
 await page.route('**/api/world-bank/indicator/*',route=>route.fulfill({contentType:'application/json',body:body.life}));
 const asked:string[]=[];
 await page.route('**/api/world-map/places/country/*',route=>{asked.push(new URL(route.request().url()).pathname);return route.fulfill({json:body.place});});
 await page.setViewportSize({width:1728,height:1000});
 await page.goto('/tests/e2e/fixtures/world-view.html');
 await page.getByRole('button',{name:'Your data',exact:true}).click({timeout:30000});
 const panel=page.getByRole('region',{name:'Your data on the map'});
 await panel.getByLabel('Country figure').selectOption({label:'Life expectancy at birth'});
 await panel.getByRole('button',{name:'Map by country'}).click();
 await panel.locator('.computed-layer-list button',{hasText:'Alpha'}).first().click();
 const memory=panel.getByRole('region',{name:'In Unified Memory'});
 await expect(memory.getByRole('button',{name:'Alpha',exact:true})).toBeVisible({timeout:15000});
 expect(asked).toEqual(['/api/world-map/places/country/ALP']);
 // Region and income group are groupings: listed as "Member of", never as containment (27 Nov 2026).
 expect((await memory.locator('dt').allTextContents()).slice(0,3)).toEqual(['Record','Member of','Contains']);
 const memberOf=memory.locator('div:has(> dt:text-is("Member of")) > dd');
 await expect(memberOf).toContainText('High income (World Bank income group)');
 await expect(memberOf).toContainText('Test Region A (World Bank region)');
 // The comma between them belongs to the first link (it never starts a line) and is not part of its name.
 await expect(memberOf.getByRole('button',{name:'High income (World Bank income group)',exact:true})).toBeVisible();
 await expect(memberOf.locator('.computed-layer-comma')).toHaveCount(1);
 await expect(memory.locator('div:has(> dt:text-is("Contains")) > dd').getByRole('button',{name:'Alpha North'})).toBeVisible();
 await expect(memory.locator('div:has(> dt:text-is("Borders")) > dd').getByRole('button',{name:'Beta, Republic of'})).toBeVisible();
 await expect(memory.locator('dt',{hasText:'Part of'})).toHaveCount(0);
 // The figure shown above is not repeated in the Memory section.
 await expect(memory).not.toContainText('81.5 years');
 await expect(memory).toContainText('The figure above is kept here with its World Bank revision.');
 await expect(memory).toContainText('8.9 million people, 2024');
 await expect(memory).toContainText('Figures for different places are never added together.');
 // Calculated figures (27 Nov 2026): one group per dataset, counted from the publisher's rows, four shown at first.
 const airports=memory.getByRole('region',{name:'OurAirports airports'});
 await expect(airports.locator('h5')).toHaveText("OurAirports airportscounted from the publisher's rows");
 await expect(airports.locator('dt')).toHaveText(['Open airports and airfields','Large airports','Medium airports','Small airports']);
 await expect(airports.locator('dd')).toHaveText(['6 places','1 place','2 places','3 places']);
 const conflict=memory.getByRole('region',{name:'UCDP Georeferenced Event Dataset 26.1'});
 await expect(conflict.locator('dl > div')).toHaveCount(4);
 await conflict.getByRole('button',{name:'Show all 6'}).click();
 await expect(conflict.locator('dl > div')).toHaveCount(6);
 await expect(conflict.locator('div:has(> dt:has-text("Deaths (best estimate)2024-2025")) > dd')).toHaveText('22 deaths');
 await expect(memory).toContainText('Each figure is for the whole of Alpha.');
 await page.screenshot({path:`${shots}/1-country-open.png`});
 await memory.screenshot({path:`${shots}/2-memory-section.png`});
 await page.setViewportSize({width:1100,height:800});
 await memory.scrollIntoViewIfNeeded();
 await page.screenshot({path:`${shots}/3-narrow.png`});
});
