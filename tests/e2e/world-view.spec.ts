import {test,expect} from '@playwright/test';
test('public saved views persist on reload and compare without capturing private grants',async({page})=>{
 // This test checks this device's list. Saved views from Unified Memory also join the list (18 Dec 2026), and this shared
 // test server keeps views from other runs, so Memory's saved-view listing answers with none here.
 // Only hide the shared listing. Compare, restore and remove must still recheck each exact source.
 await page.route(url=>{
  if (url.pathname !== '/api/world-memory/objects') return false;
  const filter = JSON.parse(url.searchParams.get('provenance') || '{}');
  return !filter.sourceId && filter.apps?.includes('world-map-views') === true;
 },route=>route.fulfill({json:{objects:[]}}));
 await page.goto('/tests/e2e/fixtures/world-view.html');
 await page.getByRole('button',{name:'Situations',exact:true}).click();
 await page.getByRole('button', { name: 'Save map settings' }).click();
 await page.getByRole('textbox',{name:'View name'}).fill('Fixture first view');await page.getByRole('button',{name:'Save current view'}).click();
 await expect(page.getByRole('dialog').getByRole('status')).toContainText('View saved and queued for Unified Memory');
 const stored=await page.evaluate(()=>JSON.parse(localStorage.getItem('world-map-scenes-v1')!));expect(stored).toHaveLength(1);expect(stored[0].layers.gmailEvidence).toBeUndefined();expect(stored[0].cameras).toHaveLength(5);
 await page.getByRole('button', { name: 'Save map settings' }).click();
 await page.getByRole('textbox',{name:'View name'}).fill('Fixture second view');await page.getByRole('button',{name:'Save current view'}).click();
 await expect(page.getByText('Fixture second view',{exact:true})).toBeVisible();await expect(page.getByRole('button',{name:'Compare settings'})).toHaveCount(2);
 // The fixed actions still belong to the form in tab order even with several saved rows below it.
 await page.getByRole('button',{name:'Save map settings'}).click();
 const draft=page.getByRole('textbox',{name:'View name'}), back=page.getByRole('button',{name:'Back',exact:true});
 await draft.fill('Unsaved');
 await page.keyboard.press('Tab');
 await expect(back).toBeFocused();
 await page.keyboard.press('Tab');
 await expect(page.getByRole('button',{name:'Save current view'})).toBeFocused();
 await page.keyboard.press('Shift+Tab');
 await expect(back).toBeFocused();
 await page.keyboard.press('Enter');
 await expect(page.getByRole('combobox',{name:'Find a country, region or city'})).toBeFocused();
 await expect(page.getByRole('button',{name:'Compare settings'})).toHaveCount(2);
 await page.getByRole('button',{name:'Compare settings'}).nth(0).click();
 await expect(page.getByRole('region',{name:'Settings comparison'})).toContainText('Current map');
 await page.getByRole('button',{name:'Compare settings'}).nth(1).click();
 await expect(page.getByText('Same public layer settings.')).toBeVisible();
 await page.reload();await page.getByRole('button',{name:'Situations',exact:true}).click();await expect(page.getByText('Fixture first view',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Restore',exact:true}).nth(1).click();await expect(page.getByRole('dialog').getByRole('status')).toContainText('Restored Fixture first view');
 await expect(page.getByTestId('restored-conditions')).toHaveText('{"lat":30,"lng":-97}');
 await page.getByRole('button',{name:'Remove Fixture first view',exact:true}).click();await expect(page.getByText('Fixture first view',{exact:true})).toHaveCount(0);
 await page.getByRole('button',{name:'Undo removal'}).click();await expect(page.getByText('Fixture first view',{exact:true})).toBeVisible();
 await page.getByRole('textbox',{name:'Find a data layer'}).focus();await page.keyboard.press('Escape');await expect(page.getByRole('dialog')).toBeVisible();
 await page.getByRole('button', { name: 'Save map settings' }).click();
 await page.getByRole('textbox',{name:'View name'}).focus();await page.keyboard.press('Escape');await expect(page.getByRole('dialog')).toHaveCount(0);
 await page.getByRole('button',{name:'Situations',exact:true}).click();
 await page.getByRole('button',{name:'Close situations'}).click();await expect(page.getByRole('dialog')).toHaveCount(0);
});
import {expectMaterial,expectSidebarReflections,sidebarMaterial} from './mapMaterial';
const fixture='/tests/e2e/fixtures/world-view.html';
const weather=(mode='forecast',date='2026-10-04')=>({location:{lat:30,lng:-97},mode,model:'Fixture model',attribution:'Open-Meteo fixture',fetchedAt:'2026-10-04T00:00:00Z',runAt:null,frames:[0,1].map(hour=>({validAt:`${date}T0${hour}:00:00Z`,temperatureC:21+hour,windKmh:12,windDirection:0,code:0,precipitationMm:0,pressureHpa:1013}))});
test.beforeEach(async({page})=>{
 await page.route('https://example.test/camera.svg',r=>r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="200" height="130"><rect width="200" height="130" fill="#394d65"/><text x="15" y="70" fill="white">Fixture DOT · still image</text></svg>'}));
 await page.route('**/api/world-view/weather?*',r=>{const url=new URL(r.request().url());return r.fulfill({json:weather(url.searchParams.get('mode')||'forecast',url.searchParams.get('date')||'2026-10-04')});});
 await page.route('**/api/world-view/traffic?*',r=>r.fulfill({json:{location:{lat:30,lng:-97},features:[{id:'flow',kind:'flow',title:'Fixture road',currentSpeedKmh:20,freeFlowSpeedKmh:50,confidence:.9,path:[{lat:30,lng:-97},{lat:30.01,lng:-97.01}]}],attribution:'TomTom fixture',remaining:99,coverage:'Nearest road only',fetchedAt:'2026-10-04T00:00:00Z'}}));
});
test('all pinned cameras are in one strip of pictures; folding hides them, each opens its card and can be unpinned',async({page},info)=>{
 let videoReads=0;await page.route('https://example.test/camera.mp4',r=>{videoReads++;return r.abort();});
 await page.route('**/api/public-traffic-camera-media?**',r=>r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="200" height="130"><rect width="200" height="130" fill="#394d65"/></svg>'}));
 await page.goto(fixture);const tray=page.getByRole('region',{name:'Pinned cards'});
 // The strip is pictures, not players (30 Nov 2026): every pinned camera is in it, and none of them reads a video.
 await expect(tray.getByRole('listitem')).toHaveCount(5);await expect(tray.locator('video')).toHaveCount(0);
 const material=await sidebarMaterial(page);
 await expectMaterial(tray,material);
 await expectSidebarReflections(page,tray);
 await expectMaterial(page.getByRole('region',{name:'Weather and traffic timeline'}),material);
 await tray.getByRole('button',{name:'Hide pinned cards'}).click();await expect(tray.getByRole('listitem')).toHaveCount(0);
 await tray.getByRole('button',{name:'Show pinned cards'}).click();await expect(tray.getByRole('listitem')).toHaveCount(5);
 await tray.getByRole('button',{name:'Official camera 2',exact:true}).click();await expect(page.getByTestId('selected')).toHaveAttribute('data-value','2');
 await tray.getByRole('listitem').nth(4).hover();await tray.getByRole('button',{name:'Unpin Official camera 4'}).click();await expect(tray.getByRole('listitem')).toHaveCount(4);
 await page.screenshot({path:info.outputPath('world-view-cameras-timeline.png')});
 expect(videoReads).toBe(0);
 const conditions=(await page.getByRole('region',{name:'Weather and traffic timeline'}).boundingBox())!;
 let box=(await tray.boundingBox())!;expect(conditions.y).toBeGreaterThanOrEqual(box.y+box.height);
 await page.setViewportSize({width:900,height:640});box=(await tray.boundingBox())!;expect(box.x+box.width).toBeLessThanOrEqual(900);
});
test('forecast/history stays explicitly time scoped and playback stops with layer disable',async({page})=>{
 await page.clock.install();await page.goto(fixture);const panel=page.getByRole('region',{name:'Weather and traffic timeline'});await panel.getByRole('button',{name:'Expand conditions'}).click();await expect(panel).toContainText('21°C');await panel.getByRole('button',{name:'Play weather timeline'}).click();await page.clock.fastForward(1201);await expect(panel).toContainText('22°C');await panel.getByRole('button',{name:'History · ERA5'}).click();await panel.getByLabel('Historical date').fill('2026-01-02');await expect(panel).toContainText('Historical model reconstruction');await expect(panel).toContainText('02 Jan 2026');
 await panel.getByRole('button',{name:'Play weather timeline'}).click();await page.getByRole('textbox',{name:'Find a data layer'}).fill('Weather · forecast & history');await page.getByRole('switch',{name:'Weather · forecast & history',exact:true}).click();await expect(panel.getByRole('slider')).toHaveCount(0);await page.clock.fastForward(5000);await expect(panel).toContainText('Weather history does not replay');
});
test('source-only evidence, paging, connections and late-read retirement work',async({page},info)=>{
 await page.route('**/api/world-view/coverage',r=>r.fulfill({json:{groups:[{sourceApp:'global-feed',sourceKind:'feed_item',records:101,located:1,withTopics:100,ambiguous:0,invalid:1}],news:{articles:100,projected:99,pending:1,failed:0,orphanCurrentRevisions:0,orphanProjectionSources:0},orphanObjectSources:0}}));
 await page.route('**/api/world-view/sources?*',r=>{const next=new URL(r.request().url()).searchParams.get('after');return r.fulfill({json:{records:[{sourceId:next?'last':'first',label:next?'Older unlocated evidence':'Located source',sourceApp:'global-feed',topics:['ai'],revision:'rev',anchor:{state:next?'unlocated':'located',coordinate:next?null:{lat:30,lng:-97}}}],next:next?null:'first'}});});
 await page.route('**/api/world-view/connections?*',r=>r.fulfill({json:{objects:[{id:'obj',display_label:'Recorded claim',kind:'claim',review_status:'unreviewed'}],relations:[{id:'rel',relation_type:'mentions',status:'draft'}]}}));
 await page.goto(fixture);await page.getByRole('button',{name:'Coverage & evidence'}).click();const panel=page.getByRole('region',{name:'Unified Memory coverage and evidence'});await panel.getByRole('button',{name:'Check coverage'}).click();await expect(panel).toContainText('101');await panel.getByRole('button',{name:'Located source',exact:true}).click();await expect(panel).toContainText('Recorded claim');await panel.getByRole('button',{name:/Next page/}).click();await expect(panel.getByRole('button',{name:'Older unlocated evidence',exact:true})).toBeVisible();await expect(panel.getByRole('button',{name:/Focus/})).toHaveCount(0);await page.screenshot({path:info.outputPath('world-view-memory-evidence.png')});await panel.getByRole('button',{name:'Older unlocated evidence',exact:true}).click();
 await expect(panel).toContainText('Recorded claim');
 await panel.getByRole('button',{name:'First page'}).click();
 await expect(panel.getByRole('button',{name:'Located source',exact:true})).toBeVisible();
 await expect(panel).not.toContainText('Older unlocated evidence');
 await expect(panel).not.toContainText('Recorded claim');
 await panel.getByRole('button',{name:'Close memory coverage'}).click();await expect(panel).toHaveCount(0);
});
test('the evidence list is read at once; the coverage scan runs only when asked for (F-022)',async({page})=>{
 const calls:string[]=[];
 await page.route('**/api/world-view/coverage',async r=>{calls.push('coverage');await new Promise(done=>setTimeout(done,2500));await r.fulfill({json:{groups:[{sourceApp:'global-feed',sourceKind:'feed_item',records:7,located:0,withTopics:7,ambiguous:0,invalid:0}],news:{articles:7,projected:7,pending:0,failed:0,orphanCurrentRevisions:0,orphanProjectionSources:0},orphanObjectSources:0}});});
 await page.route('**/api/world-view/sources?*',r=>{calls.push('sources');return calls.filter(call=>call==='sources').length===1
  ?r.fulfill({status:503,json:{error:'Waiting for another Unified Memory read. Retry shortly.',waiting:true}})
  :r.fulfill({json:{records:[{sourceId:'s1',label:'Queued source',sourceApp:'global-feed',topics:[],revision:'r',anchor:{state:'unlocated',coordinate:null}}],next:null}});});
 await page.goto(fixture);await page.getByRole('button',{name:'Coverage & evidence'}).click();
 const panel=page.getByRole('region',{name:'Unified Memory coverage and evidence'});
 await expect(panel).toContainText('Waiting for another Unified Memory read. Retry shortly.');
 expect(calls[0],'the evidence list is requested first').toBe('sources');
 await panel.getByRole('button',{name:'Retry'}).click();
 await expect(panel.getByRole('button',{name:'Queued source',exact:true})).toBeVisible();
 expect(calls.filter(call=>call==='coverage').length,'opening the panel scans nothing').toBe(0);
 await panel.getByRole('button',{name:'Check coverage'}).click();
 await expect(panel).toContainText(/7\s*eligible durable sources/);
 expect(calls.filter(call=>call==='coverage').length,'one scan for one request').toBe(1);
 expect(calls.filter(call=>call==='sources').length).toBe(2);
});
test('private Gmail selection disappears after revoke or failed permission read',async({page})=>{
 let revoked=false;await page.route('**/api/connectors/gmail/map',r=>r.fulfill({json:{pins:revoked?[]:[{sourceId:'private-one',label:'Private local grant',location:{lat:0,lng:0},topics:['reviewed'],modelProcessing:'prohibited'}],next:null}}));await page.route('**/api/connectors/gmail/map/private-one',r=>{revoked=true;return r.fulfill({json:{revoked:true}});});
 await page.goto(fixture);await page.getByRole('textbox',{name:'Find a data layer'}).fill('Gmail');await page.getByRole('switch',{name:'Gmail · granted saved evidence'}).click();const panel=page.getByRole('region',{name:'Private Gmail map evidence'});await panel.getByRole('button',{name:'Private local grant',exact:true}).click();await expect(page.getByTestId('selected-pin')).toHaveText('Private local grant');await panel.getByRole('button',{name:'Revoke map access'}).click();await expect(page.getByTestId('gmail-pins')).toHaveText('0');await expect(page.getByTestId('selected-pin')).toBeEmpty();
});

test('coverage and private Gmail panels use the sidebar material without changing grants',async({page})=>{
 await page.route('**/api/world-view/coverage',r=>r.fulfill({json:{groups:[],news:{articles:0,projected:0,pending:0,failed:0},orphanObjectSources:0}}));
 await page.route('**/api/world-view/sources?*',r=>r.fulfill({json:{records:[],next:null}}));
 await page.route('**/api/connectors/gmail/map',r=>r.fulfill({json:{pins:[{sourceId:'approved',label:'Fixture-only granted evidence',location:{lat:30,lng:-97},topics:['reviewed'],modelProcessing:'prohibited'}],next:null}}));
 await page.goto(fixture);
 const material=await sidebarMaterial(page);
 await page.getByRole('button',{name:'Coverage & evidence'}).click();
 await expectMaterial(page.getByRole('region',{name:'Unified Memory coverage and evidence'}),material);
 await page.getByRole('button',{name:'Close memory coverage'}).click();
 await page.getByRole('textbox',{name:'Find a data layer'}).fill('Gmail');
 await page.getByRole('switch',{name:'Gmail · granted saved evidence'}).click();
 await expectMaterial(page.getByRole('region',{name:'Private Gmail map evidence'}),material);
 await expect(page.getByTestId('selected-pin')).toBeEmpty();
});

test('conditions start glanceable; expansion preserves time selection and minimizing stops playback without disabling the layer',async({page},info)=>{
 await page.clock.install();await page.goto(fixture);const panel=page.getByRole('region',{name:'Weather and traffic timeline'});await expect(panel).toHaveAttribute('data-expanded','false');await expect(panel.getByRole('slider')).toHaveCount(0);await expect(panel.getByRole('button',{name:'Expand conditions'})).toContainText('21°C');expect((await panel.boundingBox())!.height).toBeLessThan(70);await panel.getByRole('button',{name:'Expand conditions'}).click();await panel.getByRole('slider',{name:'Weather valid time'}).fill('1');await panel.getByRole('button',{name:'Play weather timeline'}).click();await panel.getByRole('button',{name:'Minimize conditions'}).click();await page.clock.fastForward(5000);await expect(panel.getByRole('button',{name:'Expand conditions'})).toContainText('22°C');await panel.getByRole('button',{name:'Expand conditions'}).click();await expect(panel.getByRole('button',{name:'Play weather timeline'})).toBeVisible();await expect(panel.getByRole('slider')).toHaveValue('1');await page.screenshot({path:info.outputPath('actual-component-expandable-weather-controls.png')});
});

test('malformed condition JSON and invalid shapes surface useful layer errors and leave other layers usable',async({page})=>{
 await page.route('**/api/world-view/weather?*',route=>route.fulfill({contentType:'application/json',body:'{not json'}));await page.goto(fixture);await expect(page.getByTestId('view-health')).toContainText('malformed JSON');await expect(page.getByTestId('view-health')).toContainText('"tomtomFlow":{"state":"ready"');await page.getByRole('button',{name:'Expand conditions'}).click();await expect(page.getByRole('region',{name:'Weather and traffic timeline'})).not.toContainText('21°C');
});
test('the weather panel says what the data layers hold around its point',async({page},info)=>{
 // Owner, 28 Nov 2026: the data layers reach the live features. Counted server side (tests/worldPointExposure.test.ts).
 let asked='';await page.route('**/api/world-map/layers/exposure?*',r=>{asked=r.request().url();return r.fulfill({json:{lat:30,lng:-97,radiusKm:50,people:{value:2350000,hexagons:5,approximate:true},
  plants:{count:12,capacityMw:5453,byFuel:[{fuel:'Gas',count:5,capacityMw:3653},{fuel:'Coal',count:1,capacityMw:1800}]},airports:{count:31,byType:[]},conflict:{events:0,deaths:0,years:{from:2023,to:2025}},sources:[]}});});
 await page.goto(fixture);const panel=page.getByRole('region',{name:'Weather and traffic timeline'});
 expect(asked,'nothing is read while the panel is closed').toBe('');
 await panel.getByRole('button',{name:'Expand conditions'}).click();
 await expect(panel).toContainText('About 2,400,000 people');await expect(panel).toContainText('12 power plants, 5,453 MW: gas\u00a03,653\u00a0MW, coal\u00a01,800\u00a0MW');await expect(panel).toContainText('31 airports and airfields');
 await expect(panel).not.toContainText('organised violence');expect(new URL(asked).searchParams.get('radiusKm')).toBe('50');
 // The block may sit below the fold: the body scrolls under a fixed header and the summary is reachable.
 const block=panel.locator('.world-condition-exposure');await block.scrollIntoViewIfNeeded();await expect(block).toBeInViewport();
 await expect(panel.getByRole('button',{name:'Minimize conditions'})).toBeInViewport();
 await panel.screenshot({path:info.outputPath('weather-panel-around-this-point.png')});
});
