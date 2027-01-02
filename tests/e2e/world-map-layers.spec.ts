import {test,expect} from '@playwright/test';
import {MAP_LAYERS} from '../../src/features/world-map/ui/layerRegistry';
import {expectMaterial,expectSidebarReflections,sidebarMaterial} from './mapMaterial';
import sharp from 'sharp';
const fixture='/tests/e2e/fixtures/world-map-layers.html';

test('every registered layer is reachable, searchable and toggles both ways',async({page})=>{
  test.setTimeout(90000);
  await page.goto(fixture);
  const search=page.getByRole('textbox',{name:'Find a data layer'});
  for(const layer of MAP_LAYERS){
    await search.fill(layer.label);
    const toggle=page.getByRole('switch',{name:layer.label,exact:true});
    await expect(toggle).toHaveAttribute('aria-checked',String(layer.defaultEnabled));
    await toggle.click();await expect(toggle).toHaveAttribute('aria-checked',String(!layer.defaultEnabled));
    await toggle.click();await expect(toggle).toHaveAttribute('aria-checked',String(layer.defaultEnabled));
    if(layer.unavailableReason) await expect(page.locator(`[data-layer-id="${layer.id}"]`)).toContainText(layer.unavailableReason);
  }
  await search.fill('no-such-layer');await expect(page.getByText('No matching layer.',{exact:false})).toBeVisible();
  await page.getByRole('button',{name:'Clear layer search'}).click();
  await page.getByRole('button',{name:/Saved news searches/}).click();await page.getByRole('button',{name:'Existing saved-search editor'}).click();await expect(page.getByTestId('action')).toHaveText('saved-search');
  // The World briefing was removed (owner, 17 Dec 2026); the bar must not offer it.
  await expect(page.getByRole('toolbar',{name:'Layer tools'}).getByRole('button',{name:'World briefing',exact:true})).toHaveCount(0);
});

test('layer inspector wraps full evidence, preserves selection, and reads camera stills only on demand',async({page},info)=>{
  const jpeg=await sharp({create:{width:320,height:180,channels:3,background:'#57666f'}}).jpeg().toBuffer();
  let stillRequests=0;
  await page.route('**/api/txdot/DistrictIts/GetCctvSnapshotByIcdId?*',route=>{
    stillRequests++;
    return new URL(route.request().url()).searchParams.get('icdId')==='a'
      ? route.fulfill({json:{snippet:jpeg.toString('base64'),timestampFormatted:'12:34 fixture time'}})
      : route.fulfill({status:503});
  });
  await page.route('https://example.test/photo.jpg',route=>route.fulfill({contentType:'image/jpeg',body:jpeg}));
  await page.route('https://example.test/broken.jpg',route=>route.fulfill({status:404}));
  await page.goto(fixture+'?inspector');
  const panel=page.getByRole('region',{name:'Data layers'});
  const search=panel.getByRole('textbox',{name:'Find a data layer'});
  await search.fill('Breaking news');
  const newsRow=panel.locator('[data-layer-id=newsBreaking]');
  await newsRow.getByRole('button',{name:'Details'}).click();
  const news=panel.locator('#layer-insight-newsBreaking'), headline=news.getByRole('button',{name:/An unusually long report headline/});
  await expect(headline).toContainText('regional authorities');
  await expect(headline).toContainText('North American Regional Reporting Service');
  await expect(headline.locator('img')).toBeVisible();
  await expect(news.getByRole('button',{name:/subsequent advisory/})).toBeVisible();
  await expect(news.locator('.layer-insight-item')).toHaveCount(2);
  await headline.click();
  await expect(page.getByTestId('action')).toHaveText('newsBreaking:latest');
  expect(await news.evaluate(node=>node.scrollWidth<=node.clientWidth)).toBeTruthy();
  await panel.screenshot({path:info.outputPath('news-inspector-blue.png')});
  expect(stillRequests).toBe(0);
  await search.fill('TxDOT');
  const cameraRow=panel.locator('[data-layer-id=txdot]');
  await cameraRow.getByRole('switch').click();
  const cameras=panel.locator('#layer-insight-txdot'), first=cameras.getByRole('button',{name:/Northbound State Highway/}), second=cameras.getByRole('button',{name:/Westbound highway/});
  await expect(cameraRow.locator('.map-layer-health-state')).toHaveText('Partial coverage');
  await expect(cameraRow.locator('.map-layer-health-message')).toHaveText('One provider still is unavailable');
  await expect(cameraRow.locator('time')).toBeVisible();
  await first.scrollIntoViewIfNeeded();
  await expect(first.locator('img')).toBeVisible();
  await expect(first).toContainText('northeast approach');
  await expect(first).toContainText('TxDOT');
  await expect(first).toContainText('12:34 fixture time');
  await second.scrollIntoViewIfNeeded();
  await expect(second).toContainText('Still unavailable');
  await expect(cameras.getByRole('button',{name:/East ramp camera/})).toContainText('Offline');
  await expect.poll(()=>stillRequests).toBe(2);
  await first.click();
  await expect(page.getByTestId('action')).toHaveText('txdot:a');
  expect(await cameras.evaluate(node=>node.scrollWidth<=node.clientWidth)).toBeTruthy();
  await page.locator('html').evaluate(node=>node.classList.add('theme-dark'));
  await panel.screenshot({path:info.outputPath('camera-inspector-dark.png')});
  await search.fill('Active fires');
  const fire=panel.locator('[data-layer-id=firms]');
  await fire.getByRole('switch').click();
  await expect(fire.locator('.map-layer-health-state')).toHaveText('Credentials needed');
  await expect(fire.locator('.map-layer-count')).toHaveCount(0);
  await expect(fire.locator('.map-layer-health-message')).toContainText('FIRMS MAP_KEY');
  await search.fill('Power plants');
  await panel.getByRole('switch',{name:'Power plants'}).click();
  const world=panel.locator('#layer-insight-worldPowerPlants');
  await expect(world.locator('.layer-insight-facts')).toContainText('2,105,000 MW');
  expect(await world.evaluate(node=>node.scrollWidth<=node.clientWidth)).toBeTruthy();
  await panel.screenshot({path:info.outputPath('dataset-inspector-dark.png')});
});

test('live cards keep real media, complete titles and all existing actions; all loaded news is reachable',async({page},info)=>{
  const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
  await page.route('https://example.test/photo.jpg',route=>route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="76" height="70"><rect width="76" height="70" fill="#61798b"/></svg>'}));
  await page.route('https://example.test/broken.jpg',route=>route.fulfill({status:404}));
  await page.goto(fixture);
  const feed=page.getByRole('region',{name:'Live Geo Feed'});
  const material=await sidebarMaterial(page);
  await expectMaterial(feed,material);
  await expectMaterial(page.locator('.map-layer-panel'),material);
  await expectSidebarReflections(page,feed);
  await expectSidebarReflections(page,page.locator('.map-layer-panel'));
  // A story is a row of the list: breaking is a word beside its time, not a second card colour.
  await expect(feed.locator('.map-geo-card[data-priority=breaking] .map-geo-priority').first()).toHaveText('Breaking');
  await expect(feed.locator('.map-geo-card').nth(1)).toContainText('Earlier reporting');
  await expect(feed.locator('.map-geo-card').nth(1)).not.toContainText('Breaking');
  await expect(feed.locator('.map-geo-card').nth(2)).toContainText('Date not recorded');
  await expect(feed.locator('.map-geo-card')).toHaveCount(60);
  await expect(feed.locator('.map-geo-media img')).toHaveCount(1);
  await feed.getByRole('button',{name:'Show location details: Story 0: reporting in Austin'}).click();await expect(page.getByTestId('action')).toHaveText('detail:0');
  await feed.getByRole('button',{name:'Fly to Austin: Story 0: reporting in Austin'}).click();await expect(page.getByTestId('action')).toHaveText('fly:0');
  await feed.getByRole('button',{name:'Reader: Story 0: reporting in Austin'}).click();await expect(page.getByTestId('action')).toHaveText('reader:0');
  await feed.getByRole('button',{name:'Refresh Flash Wire'}).click();await expect(page.getByTestId('action')).toHaveText('refresh');
  await feed.getByRole('button',{name:/Show more/}).click();await expect(feed.locator('.map-geo-card')).toHaveCount(120);
  await page.getByRole('button',{name:'Append news'}).click();await expect(feed.locator('.map-geo-card')).toHaveCount(120);
  await feed.getByRole('button',{name:/Show more/}).click();await expect(feed.locator('.map-geo-card')).toHaveCount(126);
  expect(errors).toEqual([]);
  await page.screenshot({path:info.outputPath('world-map-layer-cards.png')});
});

test('layer requests are disabled until selected and unrelated renders do not refetch',async({page})=>{
  let calls=0;await page.route('**/api/fixture/map-layer?*',route=>{calls++;return route.fulfill({json:{rows:['first']}});});
  await page.goto(fixture);await expect(page.getByTestId('request-health')).toContainText('idle');expect(calls).toBe(0);
  await page.getByRole('button',{name:'Toggle request'}).click();await expect(page.getByTestId('request-data')).toContainText('first');expect(calls).toBe(1);
  await page.getByRole('button',{name:'Unrelated render'}).click();await expect(page.getByTestId('request-version')).toHaveText('1');expect(calls).toBe(1);
  await page.getByRole('button',{name:'Change scope'}).click();await expect.poll(()=>calls).toBe(2);
  await page.getByRole('button',{name:'Toggle request'}).click();await expect(page.getByTestId('request-health')).toContainText('idle');expect(calls).toBe(2);
});

test('a failed refresh retains the last good snapshot and distinguishes missing credentials',async({page})=>{
  let calls=0;await page.route('**/api/fixture/map-layer?*',route=>{calls++;return calls===1?route.fulfill({json:{rows:['kept']}}):route.fulfill({status:503,json:{error:'MAP_KEY not configured'}});});
  await page.clock.install();await page.goto(fixture);await page.getByRole('button',{name:'Toggle request'}).click();await expect(page.getByTestId('request-data')).toContainText('kept');
  await page.clock.fastForward(60_001);
  await expect(page.getByTestId('request-health')).toContainText('credentials');await expect(page.getByTestId('request-health')).toContainText('last successful snapshot');await expect(page.getByTestId('request-data')).toContainText('kept');
});

test('hidden tabs pause; resume refreshes once; timed-out and unmounted reads cannot publish',async({page})=>{
  let calls=0;await page.route('**/api/fixture/map-layer?*',route=>{calls++;return route.fulfill({json:{rows:[String(calls)]}});});
  await page.clock.install();await page.goto(fixture);await page.getByRole('button',{name:'Toggle request'}).click();await expect(page.getByTestId('request-data')).toContainText('1');
  await page.evaluate(()=>{Object.defineProperty(document,'visibilityState',{configurable:true,get:()=> 'hidden'});document.dispatchEvent(new Event('visibilitychange'));});
  await page.clock.fastForward(120_000);expect(calls).toBe(1);await expect(page.getByTestId('request-health')).toContainText('paused');
  await page.evaluate(()=>{Object.defineProperty(document,'visibilityState',{configurable:true,get:()=> 'visible'});document.dispatchEvent(new Event('visibilitychange'));});
  await expect(page.getByTestId('request-data')).toContainText('2');expect(calls).toBe(2);
  let release!:()=>void;const pending=new Promise<void>(resolve=>release=resolve);
  await page.route('**/api/fixture/map-layer?scope=second',async route=>{await pending;await route.fulfill({json:{rows:['obsolete']}}).catch(()=>{});});
  await page.getByRole('button',{name:'Change scope'}).click();await expect(page.getByTestId('request-health')).toContainText('loading');
  await page.clock.fastForward(2_001);await expect(page.getByTestId('request-health')).toContainText('error');
  await page.getByRole('button',{name:'Mount request'}).click();release();await expect(page.getByTestId('request-data')).toHaveCount(0);
});

test('HTTP-200 partial camera failures retain the failed provider, but authoritative empty and revoked credentials clear it',async({page})=>{
  let calls=0;
  const camera=(provider:string)=>({id:`camera-${provider}`,provider,providerLabel:provider,jurisdiction:'test',name:provider,latitude:30,longitude:-97,sourceType:'official-city',requiresKey:false});
  await page.route('**/api/public-traffic-cameras?*',route=>{
    calls++;
    const providers=[{id:'a',label:'a',status:calls===1?'ok':calls===2?'error':'missing-key',count:calls===1?1:0},{id:'b',label:'b',status:'ok',count:calls===1?1:0}];
    return route.fulfill({json:{cameras:calls===1?[camera('a'),camera('b')]:[],providers}});
  });
  await page.clock.install();await page.goto(fixture);
  await page.getByRole('button',{name:'Toggle camera request'}).click();
  await expect(page.getByTestId('camera-data')).toContainText('camera-a');await expect(page.getByTestId('camera-data')).toContainText('camera-b');
  await page.clock.fastForward(60_001);
  await expect(page.getByTestId('camera-health')).toContainText('partial');await expect(page.getByTestId('camera-health')).toContainText('last successful snapshot');
  await expect(page.getByTestId('camera-data')).toContainText('camera-a');await expect(page.getByTestId('camera-data')).not.toContainText('camera-b');
  await page.clock.fastForward(60_001);
  await expect(page.getByTestId('camera-health')).toContainText('need credentials');await expect(page.getByTestId('camera-data')).not.toContainText('camera-a');
  expect(calls).toBe(3);
});

test('Data layers keeps its search and sources with a compact header, and the feed opens its topics on request',async({page},info)=>{
 // Data layers no longer minimizes (29 Nov 2026): on the map the layer bar's arrow opens and closes it.
 await page.goto(fixture);await page.getByRole('textbox',{name:'Find a data layer'}).fill('Weather');const toggle=page.getByRole('switch',{name:'Weather · forecast & history',exact:true});await toggle.click();await expect(toggle).toHaveAttribute('aria-checked','true');
 await expect(page.getByRole('button',{name:/Minimize data layers/})).toHaveCount(0);await expect(page.locator('.map-layer-panel .map-panel-heading p')).toHaveCount(0);
 // The feed's topics and search stay folded until asked for (18 Dec 2026: "minimal headers/menus").
 const topics=page.getByRole('button',{name:'Topics and search',exact:true});await expect(page.getByRole('navigation',{name:'Geo Feed topics'})).toHaveCount(0);await topics.click();await expect(page.getByRole('navigation',{name:'Geo Feed topics'})).toBeVisible();await page.screenshot({path:info.outputPath('actual-components-compact-layer-news-controls.png')});
 await expect(page.getByRole('textbox',{name:'Find a data layer'})).toHaveValue('Weather');await expect(toggle).toHaveAttribute('aria-checked','true');await topics.click();await expect(page.getByRole('navigation',{name:'Geo Feed topics'})).toHaveCount(0);await expect(page.locator('.map-geo-card')).toHaveCount(60);
});


test('layer source browsing preserves enabled layers while separating app and external data',async({page})=>{
 await page.goto(fixture);const sources=page.getByRole('navigation',{name:'Layer sources'}),search=page.getByRole('textbox',{name:'Find a data layer'});
 await sources.getByRole('button',{name:'App data',exact:true}).click();await search.fill('Breaking news');await expect(page.getByRole('switch',{name:'Breaking news',exact:true})).toHaveAttribute('aria-checked','true');
 await sources.getByRole('button',{name:'External',exact:true}).click();await expect(page.getByRole('switch',{name:'Breaking news',exact:true})).toHaveCount(0);await search.fill('Austin Mobility');await expect(page.getByRole('switch',{name:'Austin Mobility',exact:true})).toBeVisible();
 await sources.getByRole('button',{name:'App data',exact:true}).click();await search.fill('Breaking news');await expect(page.getByRole('switch',{name:'Breaking news',exact:true})).toHaveAttribute('aria-checked','true');
});

test('Your layers from Neural Map live in the Data layers panel, not a floating pill',async({page},info)=>{
  await page.goto(fixture);
  const panel=page.getByRole('region',{name:'Data layers'});
  const scopes=panel.getByRole('navigation',{name:'Layer sources'});
  // All lists them as a group with the same switches as the other layers.
  await expect(scopes.getByRole('button',{name:'Yours',exact:true})).toBeVisible();
  const group=panel.getByRole('button',{name:/^Your layers\s*\d\/2/});
  await expect(group).toHaveAccessibleName(/^Your layers\s*0\/2/);
  await expect(group).toBeVisible();
  await group.click();
  const harbour=panel.getByRole('switch',{name:'Harbour research map',exact:true});
  await expect(harbour).toHaveAttribute('aria-checked','false');
  await harbour.click();await expect(harbour).toHaveAttribute('aria-checked','true');
  await expect(group).toHaveAccessibleName(/^Your layers\s*1\/2/);
  await expect(panel.getByText(/\d+ layers on$/)).toBeVisible();
  // Its own tab shows only these layers, always expanded, with the placement summary and Go to.
  await scopes.getByRole('button',{name:'Yours',exact:true}).click();
  await expect(panel.getByRole('switch',{name:'Unplaced people',exact:true})).toBeVisible();
  await expect(panel.getByRole('heading',{name:/^Your layers\s*1\/2/})).toBeVisible();
  await expect(panel.getByRole('button',{name:/^Your layers/})).toHaveCount(0);
  await expect(panel.getByRole('switch',{name:MAP_LAYERS.find(layer=>layer.kind!=='setting')!.label,exact:true})).toHaveCount(0);
  await expect(panel.getByText(/2 of 5 placed \(1 region level\) · 3 without a location · 1 relation ·/)).toBeVisible();
  await panel.getByRole('button',{name:'Go to Harbour research map'}).click();await expect(page.getByTestId('action')).toHaveText('goto:layer-ports');
  await expect(panel.getByRole('button',{name:'Go to Unplaced people'})).toBeDisabled();
  await expect(panel.getByRole('button',{name:/Saved news searches/})).toHaveCount(0);
  await page.screenshot({path:info.outputPath('synthetic-your-layers-tab.png'),clip:{x:0,y:0,width:380,height:760}});
  // Search narrows them; External does not show them.
  await panel.getByRole('textbox',{name:'Find a data layer'}).fill('harbour');
  await expect(panel.getByRole('switch',{name:'Unplaced people',exact:true})).toHaveCount(0);
  await panel.getByRole('button',{name:'Clear layer search'}).click();
  await scopes.getByRole('button',{name:'External',exact:true}).click();
  await expect(panel.getByRole('switch',{name:'Harbour research map',exact:true})).toHaveCount(0);
});

test('unavailable saved layers offer an in-view retry',async({page})=>{
  await page.goto(fixture+'?retry-layers');
  const panel=page.getByRole('region',{name:'Data layers'});
  await panel.getByRole('button',{name:'Yours',exact:true}).click();
  await expect(panel.getByText('Saved layers are unavailable.')).toBeVisible();
  await panel.getByRole('button',{name:'Retry saved layers'}).click();
  await expect(page.getByTestId('action')).toHaveText('retry-layers');
});

test('after a restart a layer shows its last response at once, labelled with its time, until the live refresh lands',async({page})=>{
  let calls=0,release:()=>void=()=>{};
  await page.route('**/api/fixture/map-layer?*',async route=>{calls++;if(calls===1)return route.fulfill({json:{rows:['stored']}});await new Promise<void>(resolve=>{release=resolve;});return route.fulfill({json:{rows:['live']}});});
  await page.goto(fixture);await page.getByRole('button',{name:'Toggle request'}).click();await expect(page.getByTestId('request-data')).toContainText('stored');
  // A reload drops the in-memory copy; the bounded disk copy remains (written after the response).
  await page.waitForTimeout(300);await page.reload();
  await page.getByRole('button',{name:'Toggle request'}).click();
  await expect(page.getByTestId('request-data')).toContainText('stored');
  await expect(page.getByTestId('request-health')).toContainText('Showing snapshot from');await expect(page.getByTestId('request-health')).toContainText('refreshing');
  await expect.poll(()=>calls).toBe(2);release();
  await expect(page.getByTestId('request-data')).toContainText('live');await expect(page.getByTestId('request-health')).toContainText('"ready"');
  await expect(page.getByTestId('request-health')).not.toContainText('snapshot');
  // Another scope never borrows the stored response.
  await page.getByRole('button',{name:'Change scope'}).click();await expect(page.getByTestId('request-data')).not.toContainText('stored');
});

test('saved layers can arrive without moving a group under the pointer', async ({page}, info) => {
  await page.goto(fixture + '?pending-layers');
  const group = page.getByRole('button', {name:/^Aviation & satellite/});
  await expect(group).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await group.screenshot({animations:'disabled'});
  const bounds = (await group.boundingBox())!;
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await page.screenshot({path:info.outputPath('before-saved-layer-load.png')});
  await page.evaluate(() => (window as Window & {finishLoadingLayers?: () => void}).finishLoadingLayers!());
  await expect(page.getByRole('button', {name:/^Your layers\s*0\/2/})).toBeVisible();
  await expect(group).toHaveAttribute('aria-expanded','false');
  await page.screenshot({path:info.outputPath('after-saved-layer-load.png')});
  expect(Math.abs((await group.boundingBox())!.y - bounds.y)).toBeLessThan(1);
  await page.mouse.down();
  await page.mouse.up();
  await expect(group).toHaveAttribute('aria-expanded','true');
});

test('the layer bar counts layers that need attention, and Data layers can show only those',async({page})=>{
  await page.goto(fixture);
  const bar=page.getByRole('toolbar',{name:'Layer tools'}),panel=page.getByRole('region',{name:'Data layers'}),search=page.getByRole('textbox',{name:'Find a data layer'});
  // The fixture reports a missing key for active fires and a partial camera group: turn both on.
  for(const id of ['firms','trafficCaliforniaCams']){const label=MAP_LAYERS.find(layer=>layer.id===id)!.label;await search.fill(label);const toggle=page.getByRole('switch',{name:label,exact:true});if(await toggle.getAttribute('aria-checked')==='false')await toggle.click();}
  await page.getByRole('button',{name:'Clear layer search'}).click();
  const attention=bar.getByRole('button',{name:/layers? need attention$/});
  await expect(attention).toBeVisible();
  const count=Number((await attention.getAttribute('aria-label'))!.match(/^(\d+)/)![1]);expect(count).toBeGreaterThanOrEqual(2);
  await attention.click();
  const note=panel.locator('.map-layer-attention-note');
  await expect(note).toContainText(`${count} layer`);
  await expect(panel.getByRole('switch')).toHaveCount(count);
  for(const id of ['firms','trafficCaliforniaCams'])await expect(panel.getByRole('switch',{name:MAP_LAYERS.find(layer=>layer.id===id)!.label,exact:true})).toBeVisible();
  await panel.getByRole('button',{name:'Show all'}).click();
  await expect(note).toHaveCount(0);
  await expect(panel.getByRole('button',{name:/Environment & alerts/})).toBeVisible();
});

test('a camera answer with a failed provider is asked again soon, at most three times, then on the usual refresh',async({page})=>{
  let calls=0,failing=true;
  await page.route('**/api/public-traffic-cameras?*',route=>{
    calls++;
    const ok=!failing;
    return route.fulfill({json:{cameras:ok?[{id:'camera-r',provider:'r',providerLabel:'r',jurisdiction:'test',name:'r',latitude:30,longitude:-97,sourceType:'official-city',requiresKey:false}]:[],providers:[{id:'r',label:'r',status:ok?'ok':'error',count:ok?1:0}]}});
  });
  await page.clock.install();await page.goto(fixture);
  await page.getByRole('button',{name:'Toggle retrying camera request'}).click();
  await expect.poll(()=>calls).toBe(1);
  // Still failing: retried after 1 s, 2 s and 4 s, then nothing more until the 60 s refresh.
  for(const [step,expected] of [[1_001,2],[2_001,3],[4_001,4]] as const){await page.clock.fastForward(step);await expect.poll(()=>calls).toBe(expected);}
  await page.clock.fastForward(20_000);expect(calls).toBe(4);
  // Recovered at the usual refresh; a complete answer schedules no early retry.
  failing=false;await page.clock.fastForward(40_000);await expect.poll(()=>calls).toBe(5);
  await expect(page.getByTestId('retry-health')).toContainText('"state":"ready"');
  await page.clock.fastForward(10_000);expect(calls).toBe(5);
});

test('regional aircraft keep coverage after restart and retire during a long pause', async ({ page }) => {
  const at = Date.now() - 5000;
  let fail = false;
  let openSkyCalls=0;
  await page.route('**/api/aircraft/provider-access', route => route.fulfill({json:{openSkyOperational:false}}));
  await page.route('**/api/opensky/states/all', route => {openSkyCalls++;return route.fulfill({status:429});});
  await page.route('**/api/adsb/point/**', route => fail ? route.fulfill({status:503}) : route.fulfill({
    headers:{'X-Feed-Fetched-At':new Date(at).toISOString()},
    json:{now:at,ac:[{hex:'ac0001',lat:22,lon:-80,seen_pos:4}]}
  }));
  await page.goto(fixture+'?air');
  const button = page.getByText('Test aircraft', {exact:true}), result = page.getByTestId('air-result');
  await button.click();
  await expect(result).toHaveText('|partial|22/-79|1');
  await page.getByText('Test old reply').click();
  await expect(result).toHaveText('current|partial|22/-79|1');
  fail = true;
  await page.reload();
  await button.click();
  await expect(result).toHaveText('|error|22/-79|1');
  await button.click();
  await expect(result).toHaveText('|idle||0');
  await page.clock.setFixedTime(new Date(at + 31 * 60_000));
  await button.click();
  await expect(result).toHaveText('|error||0');
  expect(openSkyCalls).toBe(0);
});

test('a corrected aircraft position at identical provider time survives restart and outage', async ({page}) => {
  await page.clock.install();
  const at=Date.now()-5000;
  let longitude=-80, fail=false, requests=0;
  await page.route('**/api/aircraft/provider-access',route=>route.fulfill({json:{openSkyOperational:false}}));
  await page.route('**/api/opensky/states/all',route=>route.fulfill({status:429}));
  await page.route('**/api/adsb/point/**',route=>{
    requests++;
    return fail ? route.fulfill({status:503}) : route.fulfill({
      headers:{'X-Feed-Fetched-At':new Date(at).toISOString()},
      json:{now:at,ac:[{hex:'ac0001',lat:22,lon:longitude,seen_pos:4}]},
    });
  });
  await page.goto(fixture+'?air');
  const button=page.getByText('Test aircraft',{exact:true});
  const position=page.getByTestId('air-position');
  await button.click();
  await expect(position).toHaveText('-80');
  await page.getByText('Read stored position').click();
  await expect(page.getByTestId('air-stored')).toHaveText('-80');
  longitude=-81;
  await page.clock.fastForward(401_000);
  await expect.poll(()=>requests).toBe(2);
  await expect(position).toHaveText('-81');
  await page.getByText('Read stored position').click();
  await expect(page.getByTestId('air-stored')).toHaveText('-81');
  fail=true;
  await page.reload();
  await button.click();
  await expect(page.getByTestId('air-result')).toHaveText('|error|22/-79|1');
  await expect(position).toHaveText('-81');
});

test('an earlier viewer cannot roll back an equal-time correction by finishing late', async ({page,context}) => {
  const at=Date.now()-5000;
  let release!:()=>void;
  const paused=new Promise<void>(resolve=>{release=resolve;});
  let requests=0;
  await context.route('**/api/aircraft/provider-access',route=>route.fulfill({json:{openSkyOperational:false}}));
  await context.route('**/api/opensky/states/all',route=>route.fulfill({status:429}));
  await context.route('**/api/adsb/point/**',async route=>{
    const first=++requests===1;
    if(first)await paused;
    return route.fulfill({headers:{'X-Feed-Fetched-At':new Date(at).toISOString()},
      json:{now:at,ac:[{hex:'ac0001',lat:22,lon:first?-80:-81,seen_pos:4}]}});
  });
  await page.goto(fixture+'?air');
  await page.getByText('Test aircraft').click();
  await expect.poll(()=>requests).toBe(1);
  const other=await context.newPage();
  try {
    await other.goto(fixture+'?air');
    await other.getByText('Test aircraft').click();
    await expect(other.getByTestId('air-position')).toHaveText('-81');
  } finally {release();}
  await expect(page.getByTestId('air-position')).toHaveText('-81');
  await page.getByText('Read stored position').click();
  await expect(page.getByTestId('air-stored')).toHaveText('-81');
  expect(requests).toBe(2);
});

test('a changed aircraft region retires rows and receipt together while the camera settles',async({page})=>{
  await page.clock.install();
  const regions:string[]=[];
  await page.route('**/api/aircraft/provider-access',route=>route.fulfill({json:{openSkyOperational:false}}));
  await page.route('**/api/opensky/states/all',route=>route.fulfill({status:429}));
  await page.route('**/api/adsb/point/**',route=>{
    const name=new URL(route.request().url()).pathname;
    regions.push(name);
    return route.fulfill({json:{now:Date.now(),ac:name.includes('/22/')?[{hex:'001',lat:22,lon:-80,seen_pos:4}]:[]}});
  });
  await page.goto(fixture+'?air');
  const result=page.getByTestId('air-result');
  await page.getByText('Test aircraft').click();
  await expect(result).toHaveText('|partial|22/-79|1');
  await page.getByText('Move region').click();
  await expect(result).toHaveText('|loading||0');
  await expect(page.getByTestId('air-note')).toContainText('new aircraft coverage');
  await page.clock.fastForward(900);
  expect(regions).toHaveLength(1);
  await page.clock.fastForward(900);
  await expect(result).toHaveText('|partial|23/-82|0');
  expect(regions).toEqual(['/api/adsb/point/22/-79/250','/api/adsb/point/23/-82/250']);
});

test('withdrawing operational permission retires global aircraft even if the regional source fails',async({page})=>{
  await page.clock.install();
  let allowed=true, globalCalls=0, regionalCalls=0;
  await page.route('**/api/aircraft/provider-access',route=>route.fulfill({json:{openSkyOperational:allowed}}));
  await page.route('**/api/opensky/states/all',route=>{globalCalls++;return route.fulfill({headers:{'X-Feed-Fetched-At':new Date().toISOString()},json:{states:[['global','SYN','XX',Date.now()/1000,0,-80,22]]}});});
  await page.route('**/api/adsb/point/**',route=>{regionalCalls++;return route.fulfill({status:503});});
  await page.goto(fixture+'?air');
  const toggle=page.getByText('Test aircraft',{exact:true}), result=page.getByTestId('air-result');
  await toggle.click();
  await expect(result).toHaveText('|ready||1');
  expect(globalCalls).toBe(1);
  allowed=false;
  await page.clock.fastForward(401_000);
  await expect(page.getByTestId('air-licensed')).toHaveText('false');
  await expect(result).toHaveText('|error||0');
  expect(globalCalls).toBe(1);
  expect(regionalCalls).toBeGreaterThan(0);
  await page.reload();
  await toggle.click();
  await expect(result).toHaveText('|error||0');
  expect(globalCalls).toBe(1);
});

test('map translation retires on restriction changes even with identical article text and revision',async({page})=>{
  let release!:()=>void;
  const paused=new Promise<void>(resolve=>{release=resolve;});
  let calls=0;
  await page.route('**/api/news/translate',async route=>{
    const first=++calls===1;
    if(first)await paused;
    return route.fulfill({json:{translations:[{id:'story',title:first?'Late reply':'The port'}]}}).catch(()=>{});
  });
  await page.goto(fixture+'?translation');
  const button=page.getByRole('button',{name:'Translate to English'});
  await button.click();
  await expect.poll(()=>calls).toBe(1);
  const aborted=page.waitForEvent('requestfailed',req=>req.url().endsWith('/api/news/translate'));
  await page.getByRole('button',{name:'private'}).click();
  await aborted;
  release();
  for(const name of ['private','custom','mixed','synthetic','generated']){
    await page.getByRole('button',{name}).click();
    await expect(button).toHaveCount(0);
    await expect(page.getByTestId('display-title')).toHaveText('El puerto');
  }
  await page.getByRole('button',{name:'public'}).click();
  await expect(button).toBeEnabled();
  expect(calls).toBe(1);
  await button.click();
  await expect(page.getByTestId('display-title')).toHaveText('The port');
  await page.getByRole('button',{name:'synthetic'}).click();
  await page.getByRole('button',{name:'public'}).click();
  await expect(page.getByTestId('display-title')).toHaveText('El puerto');
  expect(calls).toBe(2);
});
