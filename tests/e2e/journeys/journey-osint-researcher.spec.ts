import fs from 'node:fs';
import {expect,test} from '@playwright/test';

// Scenario 4, whole journey: select an approximate area and time -> the report's canonical
// record -> a verification task with its uncertainty on a saved investigation -> export the
// evidence timeline. Limit, stated plainly: the World Map screen needs a Google Maps key,
// which an isolated profile does not have, so the area/date step drives the real
// MapWorkbench component on its harness page with synthetic captured events. Every other
// step runs on the real app and server. No network, credential or model call.
test('journey: OSINT researcher narrows by area and date, records a verification task and exports the evidence timeline',async({page,request})=>{
 const external:string[]=[];
 await page.route('**/*',route=>{const url=new URL(route.request().url());if(['127.0.0.1','localhost'].includes(url.hostname))return route.fallback();external.push(url.hostname);return route.abort();});
 await page.route('**/api/news/parse',route=>route.fulfill({status:503,json:{error:'Journey: no publisher fetch'}}));
 await page.setViewportSize({width:1440,height:960});

 // 1. Area and date range together (component harness, synthetic captured events).
 await page.goto('/tests/e2e/fixtures/map-context.html');
 const map=page.getByRole('group',{name:'Captured geographic events'}),rail=page.getByRole('complementary',{name:'Captured map evidence'});
 await expect(map.getByRole('button')).toHaveCount(3);
 await page.getByRole('button',{name:'Select this area',exact:true}).click();
 await expect(rail).toContainText('3 records in this area');
 await page.getByRole('slider',{name:'Captured event time',exact:true}).fill('0');
 await expect(rail).toContainText('2 records in this area and date range, 1 with no date');

 // 2. The report as one canonical record on the real server.
 const title='Smoke seen over Rotterdam container terminal';
 const admitted=await request.post('/api/news/canonical/auto-project-batch',{data:{topic:'WORLD',articles:[{id:'journey-osint-1',title,link:'https://example.test/journey-osint-1',pubDate:'2026-11-04T06:00:00.000Z',source:'Fixture Wire',sourceId:'fixture-wire',contentSnippet:'Smoke rose over a container terminal in the port area early on Tuesday; the exact berth is not stated.',category:'WORLD',provider:'rss'}]}});
 expect([200,201]).toContain(admitted.status());
 const project=await(await request.post('/api/connectors/research/conversations/projects',{data:{name:'Journey OSINT',workspace:'Intel Search'}})).json();
 const chat=await(await request.post('/api/connectors/research/conversations',{data:{projectId:project.id,title:'Terminal smoke check'}})).json();

 // 3. A verification task, recorded from the Reader on that source.
 await page.goto('/dashboard/files');
 await page.getByRole('button',{name:'All records'}).click();
 const search=page.getByLabel('Search your library');
 await search.fill('Rotterdam container terminal');await search.press('Enter');
 await page.getByText(title).first().click();
 await page.getByRole('complementary',{name:'Selected library record'}).getByRole('button',{name:'Read article'}).click();
 const pin=page.locator('.investigation-pin-add').first();
 await expect(pin).toBeVisible({timeout:20_000});
 await pin.click();await page.getByRole('button',{name:/Pin to a research chat/}).click();
 await page.getByRole('combobox',{name:'Saved investigation'}).selectOption({label:'Terminal smoke check'});
 await page.getByRole('button',{name:'Verification task'}).click();
 await page.getByRole('textbox',{name:'What needs checking'}).fill('Confirm the berth from a second, independent source; the report does not state it.');
 await page.getByRole('button',{name:/Add task|Add verification task|Keep task/}).click();
 const investigation=async()=>JSON.stringify((await(await request.get('/api/connectors/research/conversations/'+chat.id)).json()).investigation);
 await expect.poll(investigation,{timeout:20_000}).toContain('Confirm the berth from a second');

 // 4. Export the evidence timeline from the investigation workspace.
 await page.goto('/dashboard/intel-search');
 await page.getByRole('button',{name:'Investigation workspace'}).first().click();
 await page.getByRole('navigation',{name:'Investigation views'}).getByRole('button',{name:'Scope'}).click();
 await page.getByRole('combobox',{name:'Shared investigation'}).selectOption({label:'Terminal smoke check'});
 const exported=page.waitForEvent('download');
 await page.getByRole('button',{name:'Timeline CSV'}).click();
 const csv=fs.readFileSync((await(await exported).path())!,'utf8');
 expect(csv,'the timeline names the source').toContain(title);
 expect(csv,'and the open verification task').toContain('Confirm the berth from a second');
 expect(external,'no network call').toEqual([]);
});
