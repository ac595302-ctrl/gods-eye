import {test,expect} from '@playwright/test';
import { showWorkspaceView } from './helpers/neuralMapBar';
// Data flows run in the full app (/dashboard/neural-map), so they use the default Playwright config. They were in
// neural-controls.spec.ts, whose fixture server only serves the neural-audit page, so they could not load there.
test('Data flows says what has not reached Memory and opens recovery',async({page})=>{
 await page.addInitScript(()=>localStorage.setItem('wm-ingest-dead-letter-v1',JSON.stringify([{id:'held-1'}])));
 await page.route('**/api/world-memory/flow-summary',route=>route.fulfill({json:{objects:5,relations:0,flows:[{app:'analytics',kind:'file',sources:5,latestAt:1}]}}));
 await page.goto('/dashboard/neural-map');
 await showWorkspaceView(page,'flows');
 const line=page.locator('.neural-flows-delivery');
 await expect(line).toContainText("1 saved change hasn't reached Memory yet. These aren't counted here.");
 await line.getByRole('button',{name:'Open recovery',exact:true}).click();
 await expect(page.locator('[role=dialog][data-window-app=settings]')).toBeVisible();
});

test('Data flows keeps delivery recovery available after a failed summary',async({page})=>{
 await page.addInitScript(()=>localStorage.setItem('wm-ingest-dead-letter-v1',JSON.stringify([{id:'held-1'}])));
 let attempts=0;
 await page.route('**/api/world-memory/flow-summary',route=>++attempts===1
  ?route.fulfill({status:503})
  :route.fulfill({json:{objects:0,relations:0,flows:[]}}));
 await page.goto('/dashboard/neural-map');
 await showWorkspaceView(page,'flows');
 await expect(page.getByRole('alert').filter({hasText:'Memory could not be read just now.'})).toBeVisible();
 await expect(page.getByRole('button',{name:'Open recovery'})).toBeVisible();
 await page.getByRole('button',{name:'Retry',exact:true}).click();
 await expect(page.getByText('Nothing is retained yet.',{exact:false})).toBeVisible();
 await expect(page.getByRole('button',{name:'Open recovery'})).toBeVisible();
});

test('Data flows shows what Memory holds and filters the map from a chosen source',async({page})=>{
 const graphRequests:string[]=[];
 await page.route('**/api/world-memory/flow-summary',route=>route.fulfill({json:{objects:1200,relations:3400,flows:[{app:'global-feed',kind:'news',sources:900,latestAt:2},{app:'analytics',kind:'file',sources:20,latestAt:1}]}}));
 await page.route('**/api/world-memory/graph-v2**',route=>{graphRequests.push(route.request().url()+(route.request().postData()||''));return route.continue();});
 await page.goto('/dashboard/neural-map');
 await showWorkspaceView(page,'flows');
 const chart=page.getByRole('group',{name:'Data flows'});
 await expect(chart.locator('.stage-flow-stage strong')).toHaveText(['Came from','Kind of source','Held in']);
 await expect(chart.getByText('1,200 records · 3,400 links')).toBeVisible();
 await expect(chart.locator('.react-flow__edge')).toHaveCount(4);
 if(process.env.FLOW_SHOTS)await page.screenshot({path:process.env.FLOW_SHOTS+'/data-flows.png'});
 await chart.locator('.react-flow__node[data-id="app:analytics"]').click();
 await expect(page.getByRole('button',{name:'Back to map',exact:true})).toHaveCount(0);
 await expect(page.getByLabel('Active evidence filters')).toContainText(/analytics/i);
});
