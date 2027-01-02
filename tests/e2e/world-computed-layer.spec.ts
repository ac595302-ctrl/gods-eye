import {expect,test} from '@playwright/test';

test('a table becomes a rule, a list and a download on World Map, with made-up data labelled',async({page},info)=>{
 test.setTimeout(90000);
 await page.setViewportSize({width:1728,height:1000});
 await page.goto('/tests/e2e/fixtures/world-view.html');
 await page.getByRole('button',{name:'Your data',exact:true}).click({timeout:30000});
 const panel=page.getByRole('region',{name:'Your data on the map'});
 await expect(panel.getByText(/latitude and longitude/)).toBeVisible();

 // A table with no coordinates is refused rather than guessed at.
 await panel.getByLabel('Choose a table').setInputFiles({name:'addresses.csv',mimeType:'text/csv',buffer:Buffer.from('address,value\n1 Oak St,3\n')});
 await expect(panel.getByRole('alert')).toContainText('latitude and longitude');

 await panel.getByRole('button',{name:'Try made-up sample data'}).click();
 await expect(panel.getByText(/Made-up data for trying this out/)).toBeVisible();
 await expect(panel.getByText('900',{exact:true}).first()).toBeVisible();
 await expect(panel.getByRole('button',{name:'Keep this list'})).toHaveCount(0);
 // All 900 matches draw: they go through the shared overlay, not one map marker each (F-155).
 await expect(page.getByTestId('computed-drawn')).toHaveText('900');
 const box=panel.getByLabel('Change the rule in plain words');
 await box.fill('older than 25 years, only Sample Bay, top 40');
 await box.press('Enter');
 await expect(panel.getByRole('status').first()).toContainText('At least 25 yrs');
 await expect(panel.getByRole('button',{name:'Remove Sample Bay'})).toBeVisible();
 await expect(panel.locator('.computed-layer-answer strong')).toHaveText(/^(?:[1-9]|[1-3]\d|40)$/);
 await box.fill('is this a nice street?');
 await box.press('Enter');
 await expect(panel.getByRole('status').first()).toContainText("isn't a rule");

 await panel.locator('.computed-layer-list button').first().click();
 await expect(panel.getByText('Neighborhood')).toBeVisible();
 await expect(panel.getByText('Sample Bay',{exact:true})).toBeVisible();
 await panel.getByRole('button',{name:'Back to the list'}).click();
 const download=page.waitForEvent('download');
 await panel.getByRole('button',{name:'Download'}).click();
 expect((await download).suggestedFilename()).toBe('Made-up sample-matches.csv');
 await panel.locator('.computed-layer-body').evaluate(node=>{node.scrollTop=0;});
 await page.screenshot({path:info.outputPath('computed-layer.png')});

 // The same rows, built by the Node Engine, with what position means stated.
 await panel.getByRole('button',{name:'See as nodes'}).click();
 const engine=panel.getByTestId('node-engine');
 await expect(engine.locator('canvas')).toBeVisible({timeout:15000});
 await expect(engine).toHaveAttribute('data-formation','place');
 await expect(engine).toContainText('north up');
 await expect(engine).toContainText('Made-up sample data');
 await engine.getByRole('button',{name:'By measure'}).click();
 await expect(engine).toHaveAttribute('data-formation','measure');
 await page.waitForTimeout(1400);
 await page.screenshot({path:info.outputPath('computed-nodes.png')});
 await panel.getByRole('button',{name:'Back to the list'}).click();
 await expect(panel.locator('.computed-layer-answer strong')).toBeVisible();
});

test('a real table can be kept in Unified Memory, and problems in it are counted',async({page},info)=>{
 test.setTimeout(90000);
 await page.setViewportSize({width:1728,height:1000});
 await page.goto('/tests/e2e/fixtures/world-view.html');
 await page.getByRole('button',{name:'Your data',exact:true}).click({timeout:30000});
 const panel=page.getByRole('region',{name:'Your data on the map'});
 await panel.getByLabel('Choose a table').setInputFiles({name:'permits.csv',mimeType:'text/csv',buffer:Buffer.from('address,county,lat,lng,last_roof\n1 Oak St,Pinellas,27.9,-82.8,2008\n2 Elm St,Pinellas,bad,-82.81,2020\n3 Ash St,Hillsborough,28.0,-82.4,\n')});
 await expect(panel.locator('.computed-layer-answer strong')).toHaveText('1');
 await expect(panel.getByText(/1 without usable coordinates, 1 without a value to measure/)).toBeVisible();
 const committed=page.waitForResponse(response=>response.url().includes('/world-memory/ingest-v2')&&response.request().method()==='POST'&&!!response.request().postData()?.includes('computed-layer:'));
 await panel.getByRole('button',{name:'Keep this list'}).click();
 expect((await committed).status()).toBe(201);
 await expect(panel.getByText(/on its way to Unified Memory/)).toBeVisible({timeout:15000});

 // The record is the app's own: Unified Files finds it, with its rule and numbers readable.
 await page.goto('/dashboard/files');
 await page.getByPlaceholder(/Search your library/).fill('permits');
 await page.getByPlaceholder(/Search your library/).press('Enter');
 await expect(page.getByText('1 place from permits.csv').first()).toBeVisible({timeout:30000});
 await page.getByText('1 place from permits.csv').first().click();
 await expect(page.getByText(/1 of 3 rows match/).first()).toBeVisible({timeout:15000}); await expect(page.getByText(/cannot be opened by this build/)).toHaveCount(0);
 await page.screenshot({path:info.outputPath('computed-kept.png')});

 // It reads back too: after leaving, the layer returns to the map from Unified Memory, labelled as kept.
 await page.goto('/tests/e2e/fixtures/world-view.html');
 await page.getByRole('button',{name:'Your data',exact:true}).click({timeout:30000});
 await panel.getByRole('button',{name:'1 place from permits.csv'}).click({timeout:15000});
 await expect(panel.getByText(/As kept, from Unified Memory/)).toBeVisible({timeout:15000});
 await expect(panel.locator('.computed-layer-list button').first()).toContainText('1 Oak St');
 await expect(page.getByTestId('computed-drawn')).toHaveText('1');
 await panel.getByRole('button',{name:'Take it off the map'}).click();
 await expect(page.getByTestId('computed-drawn')).toHaveText('0');
});

test('a real public table loads with its largest first, refreshes under the same rule, and a failed read changes nothing',async({page})=>{
 test.setTimeout(60000);
 const row=(mag:number,place:string)=>`2026-10-30T00:00:00.000Z,10,20,5,${mag},"${place}"`;
 let answer=`time,latitude,longitude,depth,mag,place\n${row(7.7,'Fixture Panama')}\n${row(1.2,'Fixture Alaska')}\n`,status=200;
 await page.route('**/api/usgs/**',route=>route.fulfill({status,contentType:'text/csv',body:answer}));
 await page.goto('/tests/e2e/fixtures/world-view.html');
 await page.getByRole('button',{name:'Your data',exact:true}).click({timeout:30000});
 const panel=page.getByRole('region',{name:'Your data on the map'});
 await panel.getByRole('button',{name:'Use real earthquakes from USGS'}).click();
 await expect(panel.locator('.computed-layer-answer strong')).toHaveText('2');
 await expect(panel.getByText(/USGS public feed, read at/)).toBeVisible();
 // Every action fits inside the panel, including the longest set a real table gets.
 const fits=await panel.locator('footer').evaluate(node=>node.scrollWidth<=node.clientWidth);
 expect(fits).toBe(true);
 await expect(panel.locator('.computed-layer-list button').first()).toContainText('Fixture Panama');
 await expect(panel.getByText('Made-up data',{exact:false})).toHaveCount(0);
 const box=panel.getByLabel('Change the rule in plain words');
 await box.fill('mag over 5');await box.press('Enter');
 await expect(panel.locator('.computed-layer-answer strong')).toHaveText('1');
 answer=`time,latitude,longitude,depth,mag,place\n${row(7.7,'Fixture Panama')}\n${row(6.1,'Fixture Fiji')}\n${row(1.2,'Fixture Alaska')}\n`;
 await panel.getByRole('button',{name:'Refresh'}).click();
 await expect(panel.locator('.computed-layer-answer strong')).toHaveText('2');
 await expect(panel.locator('.computed-layer-rule')).toContainText('at least 5');
 status=503;
 await panel.getByRole('button',{name:'Refresh'}).click();
 await expect(panel.getByRole('alert')).toContainText("USGS couldn't be read");
 await expect(panel.locator('.computed-layer-answer strong')).toHaveText('2');
});

test('retaining and reopening more matches than the map draws keeps the full list without expanding the drawing budget',async({page})=>{
 test.setTimeout(120000);
 const csv='name,latitude,longitude,value\r\n'+Array.from({length:10_050},(_,i)=>`Retained site ${i},27.9,-82.8,${i+1}`).join('\r\n')+'\r\nUnplaced,bad,-82.8,10051\r\n';
 await page.goto('/tests/e2e/fixtures/world-view.html');
 await page.getByRole('button',{name:'Your data',exact:true}).click({timeout:30000});
 const panel=page.getByRole('region',{name:'Your data on the map'});
 await panel.getByLabel('Choose a table').setInputFiles({name:'full-retained-sites.csv',mimeType:'text/csv',buffer:Buffer.from(csv)});
 await expect(panel.locator('.computed-layer-answer strong')).toHaveText('10,050');
 await expect(page.getByTestId('computed-drawn')).toHaveText('10000');
 const saved=page.waitForResponse(response=>response.url().includes('/world-memory/ingest-v2')&&response.request().method()==='POST'&&!!response.request().postData()?.includes('computed-layer:'));
 await panel.getByRole('button',{name:'Keep this list'}).click();
 expect((await saved).status()).toBe(201);
 // Over the app's 1 MiB local item bound: kept straight in Unified Memory, the complete body in parts (F-163).
 await expect(panel.getByText(/Kept in Unified Memory with the complete table/)).toBeVisible({timeout:30000});
 await page.goto('/tests/e2e/fixtures/world-view.html');
 await page.getByRole('button',{name:'Your data',exact:true}).click({timeout:30000});
 await panel.getByRole('button',{name:'10,050 places from full-retained-sites.csv'}).click({timeout:15000});
 await expect(panel.locator('.computed-layer-answer strong')).toHaveText('10,050');
 await expect(page.getByTestId('computed-drawn')).toHaveText('10000');
 await expect(panel.getByText('Unified Memory retains all 10,050 kept places.',{exact:false})).toBeVisible();
 await expect(panel.locator('.computed-layer-list button').first()).toContainText('Retained site 10049');
 await expect(panel.locator('.computed-layer-list button')).toHaveCount(60);
});

test('an Analytics table opens on World Map from its retained original and is kept under the Analytics source',async({page,request})=>{
 test.setTimeout(120000);
 // Made-up rows. Created through the real Analytics intake; World Map receives only the source id and reads the original.
 const rows=Array.from({length:40},(_,i)=>`Depot ${i},${(29.5+i*0.01).toFixed(2)},${(-98.5+i*0.01).toFixed(2)},${i+1}`);
 const created=await request.post('/api/analytics/sources',{data:{name:'synthetic-depots.csv',text:'name,latitude,longitude,trucks\n'+rows.join('\n')+'\nNo place,,,3\n'}});
 expect(created.ok()).toBe(true);
 const {source}=await created.json();
 const original=page.waitForResponse(response=>response.url().includes(`/api/analytics/sources/${source.id}/original`));
 await page.goto(`/tests/e2e/fixtures/world-view.html?analyticsTable=${source.id}&name=synthetic-depots.csv`);
 expect((await original).status()).toBe(200);
 const panel=page.getByRole('region',{name:'Your data on the map'});
 await expect(panel.locator('.computed-layer-answer strong')).toHaveText('40',{timeout:20000});
 await expect(page.getByTestId('computed-drawn')).toHaveText('40');
 const saved=page.waitForRequest(request=>request.url().includes('/world-memory/ingest-v2')&&request.method()==='POST'&&!!request.postData()?.includes('computed-layer:'));
 await panel.getByRole('button',{name:'Keep this list'}).click();
 const body=(await saved).postData()||'';
 expect(body).toContain(`computed-layer:analytics-${source.id}`);
 // The record text is JSON inside the packet's JSON, so its quotes arrive escaped.
 expect(body.replace(/\\/g,'')).toContain(`"analyticsSourceId":"${source.id}"`);
 await expect(panel.getByText(/on its way to Unified Memory/)).toBeVisible({timeout:15000});
 // A source id that is not an Analytics source changes nothing and says so.
 await page.goto('/tests/e2e/fixtures/world-view.html?analyticsTable=00000000-0000-4000-8000-000000000000&name=missing.csv');
 await expect(panel.getByRole('alert')).toContainText("The Analytics table couldn't be read");
});
