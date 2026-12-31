import {test,expect} from '@playwright/test';
// These measure Google-drawn markers and models, which every look but Construct (the default) draws.
test.beforeEach(({page})=>page.addInitScript(()=>localStorage.setItem('world-map-theme-v2','ops')));
// Records are drawn by the canvas overlay since 29 Nov 2026; the overlay host reports how many it draws.
const drawn=(page:import('@playwright/test').Page)=>page.locator('[data-drawn-records]').getAttribute('data-drawn-records').then(Number);
test('panel and health updates leave the existing globe and markers untouched; actual layer changes still render',async({page})=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/api/**',r=>r.fulfill({status:503,json:{error:'Isolated globe ownership fixture'}}));
 await page.goto('/tests/e2e/fixtures/world-globe-performance.html');
 await expect.poll(()=>drawn(page)).toBeGreaterThan(10);
 await page.waitForTimeout(100);
 const count=await drawn(page),before=await page.evaluate(()=>(window as any).globeFixtureCommits);
 for(let i=0;i<8;i++)await page.getByRole('button',{name:'Update unrelated panel status'}).click();
 expect(await page.evaluate(()=>(window as any).globeFixtureCommits)).toEqual(before);
 await page.getByRole('button',{name:'Toggle actual news layer'}).click();await expect.poll(()=>drawn(page)).toBe(0);
 await page.getByRole('button',{name:'Toggle actual news layer'}).click();await expect.poll(()=>drawn(page)).toBe(count);
 expect(await page.evaluate(()=>(window as any).globeFixtureCommits.mounts)).toBe(1);
 expect(errors).toEqual([]);
 console.log('Synthetic SDK ownership only: unrelated panel updates add zero globe/marker commits; layer changes preserve the same map owner.');
});

test('satellite card, orbit, local model renderer and fly-to share one selection',async({page},info)=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 const geometryRequests:string[]=[];page.on('request',r=>{if(r.url().endsWith('.glb'))geometryRequests.push(r.url());});
 await page.addInitScript(()=>localStorage.setItem('world-map-active-layers-v1',JSON.stringify({satellitesStarlink:true,performanceMode:true})));
 await page.route('**/api/**',route=>{
  const p=new URL(route.request().url()).pathname;
  if(p==='/api/world-view/satellites')return route.fulfill({json:{group:'starlink',label:'Starlink',fetchedAt:new Date().toISOString(),elements:[{OBJECT_NAME:'STARLINK FIXTURE',OBJECT_ID:'2026-001A',EPOCH:'2026-11-11T23:58:46.240896',MEAN_MOTION:15.49,ECCENTRICITY:.0007,INCLINATION:51.6,RA_OF_ASC_NODE:302.4,ARG_OF_PERICENTER:5.2,MEAN_ANOMALY:354.8,EPHEMERIS_TYPE:0,CLASSIFICATION_TYPE:'U',NORAD_CAT_ID:25544,ELEMENT_SET_NO:999,REV_AT_EPOCH:59423,BSTAR:.00015,MEAN_MOTION_DOT:.00008,MEAN_MOTION_DDOT:0}]}});
  return route.fulfill({json:{records:[],objects:[],entries:[],entities:[],connections:[],sources:[],projects:[],articles:[],pins:[],layers:[],news:[],headlines:[],videos:[]}});
 });
 await page.goto('/tests/e2e/fixtures/world-satellite-workflow.html');
 // Exercise the production layer toggle instead of injecting a selected card.
 const satelliteToggle=page.getByRole('checkbox',{name:/Satellites · Starlink/});
 if(await satelliteToggle.count())await satelliteToggle.check();
 // The finder lives in Data layers › Aviation & satellite (no separate drop-down on the map).
 await expect(page.locator('.world-satellite-browser')).toHaveCount(0);
 const finder=page.getByLabel('Find a satellite');
 if(!(await finder.isVisible().catch(()=>false))){const group=page.getByRole('button',{name:/Aviation & satellite/});if(!(await group.isVisible().catch(()=>false)))await page.getByRole('button',{name:'Show data layers'}).click();if((await group.getAttribute('aria-expanded'))!=='true')await group.click();}
 await expect(finder).toBeVisible({timeout:20000});await finder.fill('starlink');
 await page.getByRole('button',{name:'Inspect STARLINK FIXTURE'}).click();
 const card=page.getByRole('dialog',{name:'Satellite: STARLINK FIXTURE'});await expect(card).toBeVisible();await expect(page.locator('gmp-polyline-3d')).not.toHaveCount(0);
 const model=page.getByLabel('Schematic satellite models');await expect(model).toHaveAttribute('data-model-count','1');
 await expect.poll(()=>model.getAttribute('data-draw-calls').then(Number)).toBeGreaterThan(1);
 // The models are built in code: no geometry download, then or on later position ticks.
 await page.waitForTimeout(3300);expect(geometryRequests).toHaveLength(0);
 // The selected satellite keeps its full glyph while its model draws.
 await expect(page.locator('[data-map-symbol="satellite"]:not([data-quiet])')).toHaveCount(1);
 await card.getByRole('button',{name:'Fly to location',exact:true}).click();
 await expect.poll(()=>page.evaluate(()=>(window as any).satelliteFixtureCamera?.endCamera?.center?.altitude)).toBeGreaterThan(80_000);
 // A record's card docks at a side rail, clear of the map's centre; an open panel (here Data layers) takes priority,
 // so the card never covers it (30 Nov 2026).
 {const bounds=(await card.boundingBox())!,panel=(await page.getByRole('region',{name:'Data layers'}).boundingBox())!,width=page.viewportSize()!.width;
  expect(bounds.x>width/2||bounds.x+bounds.width<width/2).toBe(true);
  expect(bounds.x+bounds.width<=panel.x||bounds.x>=panel.x+panel.width||bounds.y+bounds.height<=panel.y||bounds.y>=panel.y+panel.height).toBe(true);}
 await page.keyboard.press('Escape');await expect(card).toHaveCount(0);await expect(page.locator('gmp-polyline-3d')).toHaveCount(0);
 await page.getByRole('button',{name:'Inspect STARLINK FIXTURE'}).click();await expect(card).toBeVisible();await card.getByRole('button',{name:/Close/}).click();await expect(card).toHaveCount(0);
 // Clicking the drawn model itself opens the same card: its screen point comes from the renderer's own projection.
 const sample=await model.getAttribute('data-first-model-point'),box=await page.locator('canvas[data-map-overlay]').boundingBox();
 expect(sample&&box).toBeTruthy();const [px,py]=sample!.split(',').map(Number);
 // The synthetic map is a detached element (no real hit-testing), so the click is dispatched to it at the
 // model's point; the native check covers the Google host.
 await page.evaluate(([x,y])=>{const map=(window as any).globeFixtureMap as HTMLElement;for(const type of ['pointerdown','pointerup'])map.dispatchEvent(new PointerEvent(type,{clientX:x,clientY:y,button:0,bubbles:true}));},[box!.x+px,box!.y+py]);await expect(card).toBeVisible();await card.getByRole("button",{name:/Close/}).click();await expect(card).toHaveCount(0);await expect(page.locator('gmp-polyline-3d')).toHaveCount(0);
 // Deselected, no symbol is drawn over it: the model is what shows, and it stays the click target.
 await expect(page.locator('[data-map-symbol="satellite"]')).toHaveCount(0);expect(await drawn(page)).toBe(0);
 expect(errors).toEqual([]);await page.screenshot({path:info.outputPath('synthetic-satellite-selection-closed.png')});
});

test('aviation layers draw aircraft models at their reported heading beside the clickable markers',async({page},info)=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(()=>localStorage.setItem('world-map-active-layers-v1',JSON.stringify({aviation:true,milAviation:true,performanceMode:true})));
 await page.route('**/api/**',route=>{
  const p=new URL(route.request().url()).pathname;
  // Synthetic flights: one civil (OpenSky state vector) and one military (ADS-B), with headings.
  if(p==='/api/aircraft/provider-access')return route.fulfill({json:{openSkyOperational:true}});
  if(p==='/api/opensky/states/all')return route.fulfill({json:{time:1,states:[['abc123','FIX101 ','Fixture',null,null,-97.74,30.27,10_000,false,230,90,0,null,10_200,null,false,0]]}});
  if(p==='/api/adsb/mil')return route.fulfill({json:{ac:[{hex:'ae0001',flight:'FIXMIL',t:'C17',desc:'Fixture transport',lat:31.2,lon:-98.4,alt_baro:30_000,gs:420,track:180}]}});
  return route.fulfill({json:{records:[],objects:[],entries:[],entities:[],connections:[],sources:[],projects:[],articles:[],pins:[],layers:[],news:[],headlines:[],videos:[]}});
 });
 await page.goto('/tests/e2e/fixtures/world-satellite-workflow.html');
 const models=page.getByLabel('Schematic aircraft models');
 await expect(models).toHaveAttribute('data-model-count','2',{timeout:20000});
 await expect.poll(()=>models.getAttribute('data-draw-calls').then(Number)).toBeGreaterThan(0);
 // Clicking the drawn aircraft opens its card (the synthetic map is detached, so the click is dispatched at the
 // model's own screen point after the camera moves over Texas, where the fixture flights are).
 const before=await models.getAttribute('data-first-model-point');
 await page.evaluate(()=>{const map=(window as any).globeFixtureMap;Object.assign(map,{center:{lat:30.6,lng:-98,altitude:0},range:900_000,tilt:0});map.dispatchEvent(new Event('gmp-centerchange'));});
 await expect.poll(()=>models.getAttribute('data-first-model-point')).not.toBe(before);
 {const [px,py]=(await models.getAttribute('data-first-model-point'))!.split(',').map(Number),box=(await page.locator('canvas[data-map-overlay]').boundingBox())!;
  await page.evaluate(([x,y])=>{const map=(window as any).globeFixtureMap as HTMLElement;for(const type of ['pointerdown','pointerup'])map.dispatchEvent(new PointerEvent(type,{clientX:x,clientY:y,button:0,bubbles:true}));},[box.x+px,box.y+py]);}
 await expect(page.getByRole('dialog').filter({hasText:/FIX101/})).toBeVisible();
 // Move a settled location card by transform only. Neither its size nor its visible state changes.
 const header = page.locator('.map-detail-drag-header');
 await expect(header).toBeVisible();
 await page.waitForTimeout(800); // Let the initial 700 ms rail spring finish before the drag.
 const beforeDrag = (await header.boundingBox())!;
 const dock = page.locator('.world-view-dock');
 await expect(page.locator('.world-map-detail-popup')).toHaveCSS('position', 'absolute');
 const gap = async () => {
   const a = (await header.boundingBox())!, b = (await dock.boundingBox())!;
   return Math.abs(a.x - (b.x + b.width) - 16);
 };
 await expect.poll(gap).toBeLessThan(3);
 await page.mouse.move(beforeDrag.x + 28, beforeDrag.y + 10);
 await page.mouse.down();
 await page.mouse.move(beforeDrag.x - 60, beforeDrag.y + 10, { steps: 6 });
 await page.mouse.up();
 await expect.poll(async () => (await header.boundingBox())!.x).toBeLessThan(beforeDrag.x - 60);
 await expect.poll(gap).toBeLessThan(3);
 await page.keyboard.press('Escape');
 // With models drawing, the overlay draws no symbol on top of them; the model itself is the click target.
 expect(await drawn(page)).toBe(0);
 expect(errors).toEqual([]);await page.screenshot({path:info.outputPath('synthetic-aircraft-models.png')});
});

test('paused tracks, area changes and camera scopes share the loaded records through a refresh failure', async ({ page }) => {
  const time = Date.parse('2026-11-12T00:00:00Z');
  await page.clock.install({ time: new Date(time + 60_000) });
  let cameras = 0, flights = 0;
  let releaseFlight!: () => void, failRefresh!: () => void;
  const waiting = new Promise<void>(resolve => { releaseFlight = resolve; });
  const refreshing = new Promise<void>(resolve => { failRefresh = resolve; });
  await page.route(/^https?:\/\/(?!(?:localhost|127\.0\.0\.1):)/, route => route.abort());
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/aircraft/provider-access') return route.fulfill({ json: { openSkyOperational: true } });
    if (url.pathname === '/api/opensky/states/all') {
      flights++;
      if (flights === 1) await waiting;
      const seconds = time / 1000;
      return route.fulfill({ json: { states: [
        ...Array.from({ length: 200 }, (_, i) => ['far' + i, 'SYN', 'Fixture', seconds - 40, null, 5, 45]),
        flights === 1 ? ['a', 'WEST', 'Fixture', seconds - 30, null, -97, 30]
          : ['a', 'EAST', 'Fixture', seconds - 5, null, -82, 27],
        ['b', 'LATER', 'Fixture', seconds + 20, null, -97, 30],
      ] } });
    }
    if (url.pathname === '/api/public-traffic-cameras') {
      cameras++;
      if (!url.searchParams.get('providers')!.split(',').includes('fl511')) {
        await refreshing;
        return route.fulfill({ status: 503, json: { error: 'Synthetic refresh failure' } });
      }
      const rows = [
        { id: 'east', name: 'East camera', provider: 'fl511', providerLabel: 'Florida 511', latitude: 27, longitude: -82 },
        { id: 'west', name: 'West camera', provider: 'nyc-manhattan', latitude: 30, longitude: -97 },
      ];
      const providers = url.searchParams.get('providers')!.split(',').map(id => ({
        id, label: id, status: 'ok', count: Number(rows.some(row => row.provider === id)),
      }));
      return route.fulfill({ json: { cameras: rows, providers } });
    }
    return route.fulfill({ status: 503, json: { error: 'Isolated globe fixture' } });
  });
  await page.goto('/tests/e2e/fixtures/world-globe-performance.html?watched-layers');
  const count = (id: string, value: string) => expect(page.getByTestId(id)).toHaveAttribute('data-count', value);
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
  const aggregate = page.getByTestId('publicTrafficCams');
  await count('publicTrafficCams', '1');
  await expect(aggregate).toContainText('Current locations');
  await expect(page.getByTestId('camera-search')).toHaveText('publicTrafficCams/west,trafficFlorida511/east');
  await expect(page.getByTestId('aviation')).toHaveAttribute('data-state', 'loading');
  releaseFlight();
  await count('aviation', '1');
  await click('Read camera research');
  await expect(page.getByTestId('research-aircraft')).toHaveText('WEST');
  await click('Change area');
  await count('aviation', '0');
  await count('trafficFlorida511', '1');
  await count('publicTrafficCams', '0');
  expect(cameras).toBe(1);
  expect(flights).toBe(1);
  // The second report belongs to the same paused time, even though it arrived later.
  await page.clock.fastForward(30_100);
  expect(flights).toBe(1); // Aircraft reads use the existing 400 s provider budget, not the camera cadence.
  await page.clock.fastForward(370_000);
  await count('aviation', '1');
  expect(flights).toBe(2);
  expect(cameras).toBe(2);
  await page.evaluate(() => {
    const map = (window as any).globeFixtureMap;
    Object.assign(map, { center: { lat: 27, lng: -82, altitude: 0 }, range: 20_000 });
    map.dispatchEvent(new Event('gmp-centerchange'));
  });
  await click('Read pose');
  await expect(page.getByTestId('pose')).toContainText('"steady":false');
  await expect(page.getByTestId('pose')).toContainText('"range":20000');
  await page.evaluate(() => (window as any).globeFixtureSteady());
  await click('Read pose');
  await expect(page.getByTestId('pose')).toContainText('"steady":true');
  const east = page.locator('[data-fixture-marker] [aria-label="East camera"]');
  await expect(east).toHaveCount(1);
  await click('Read camera research');
  await expect(page.getByTestId('research')).toContainText('trafficFlorida511/publicTrafficCams:east/Florida 511');
  await expect(page.getByTestId('research-loaded')).toHaveText('1,1');
  await expect(page.getByTestId('research-aircraft')).toHaveText('EAST');
  await click('Turn off Florida');
  await expect(aggregate).toHaveAttribute('data-state', 'loading');
  await expect(east).toHaveCount(0);
  await expect(page.getByTestId('camera-search')).toHaveText('publicTrafficCams/west');
  await expect(page.getByTestId('trafficFlorida511')).toHaveCount(0);
  await click('Read camera research');
  await expect(page.getByTestId('research')).toHaveText('publicTrafficCams/publicTrafficCams:west/nyc-manhattan');
  await expect(page.getByTestId('research-loaded')).toHaveText('0,1');
  failRefresh();
  await expect(aggregate).toHaveAttribute('data-state', 'error');
  await click('Read camera research');
  await expect(page.getByTestId('research-loaded')).toHaveText('0,1');
  await click('Change area');
  await count('publicTrafficCams', '1');
  await expect(aggregate).toContainText('Refresh failed');
  await count('aviation', '0');
  await click('Change map time');
  await count('aviation', '1');
  await expect(aggregate).not.toContainText('Current locations');
  await click('Read camera research');
  await expect(page.getByTestId('research-aircraft')).toHaveText('EAST,LATER');
  await click('Turn off aircraft');
  await click('Read camera research');
  await expect(page.getByTestId('research-aircraft')).toBeEmpty();
  expect(cameras).toBe(3);
  await click('Remove map');
  await click('Read pose');
  await expect(page.getByTestId('pose')).toHaveText('null');
  await click('Read camera research');
  await expect(page.getByTestId('research')).toBeEmpty();
  await page.goto('/tests/e2e/fixtures/world-globe-performance.html?watched-layers&named-only');
  await click('Change area');
  await count('trafficFlorida511', '1');
  await click('Read camera research');
  await expect(page.getByTestId('research-loaded')).toHaveText('1,0');
  await expect(page.getByTestId('research')).toHaveText('trafficFlorida511/publicTrafficCams:east/Florida 511');
});


test('a provider refresh updates satellite models at a frozen map time with the same record count',async({page})=>{
 let requests=0;
 await page.clock.install({time:new Date('2026-11-12T00:00:00Z')});
 await page.route('**/api/world-view/satellites?group=starlink',route=>{
  const id=25544+requests++;
  return route.fulfill({json:{
   group:'starlink',label:'Starlink',fetchedAt:'2026-11-12T00:00:00Z',elements:[{
    OBJECT_NAME:'STARLINK '+id,OBJECT_ID:'2026-001A',EPOCH:'2026-11-11T23:58:46.240896',
    MEAN_MOTION:15.49,ECCENTRICITY:.0007,INCLINATION:51.6,RA_OF_ASC_NODE:302.4,ARG_OF_PERICENTER:5.2,
    MEAN_ANOMALY:354.8,EPHEMERIS_TYPE:0,CLASSIFICATION_TYPE:'U',NORAD_CAT_ID:id,ELEMENT_SET_NO:999,
    REV_AT_EPOCH:59423,BSTAR:.00015,MEAN_MOTION_DOT:.00008,MEAN_MOTION_DDOT:0,
   }],
  }});
 });
 await page.goto('/tests/e2e/fixtures/world-globe-performance.html?frozen-satellites');
 const models=page.getByTestId('model-positions');
 await expect(models).toHaveText('25544');
 await page.clock.fastForward(2*60*60*1000+100);
 await expect(page.locator('[data-fixture-marker]')).toContainText('STARLINK 25545');
 await expect(models).toHaveText('25545');
 expect(requests).toBe(2);
});

// Owner, 6 Dec 2026: every feature keeps its last view. The map opens at the camera it was left at in this window.
test('the map opens at the camera it was left at in this window, and remembers where it settles',async({page})=>{
 await page.route('**/api/**',r=>r.fulfill({status:503,json:{error:'Isolated globe fixture'}}));
 await page.addInitScript(()=>{if(!sessionStorage.getItem('gods-eye:place:world-map:camera'))sessionStorage.setItem('gods-eye:place:world-map:camera',JSON.stringify({lat:48.85,lng:2.35,range:90000,heading:30,tilt:40}));});
 await page.goto('/tests/e2e/fixtures/world-globe-performance.html');
 await expect.poll(()=>page.evaluate(()=>(window as any).globeFixtureMap?.range)).toBe(90000);
 expect(await page.evaluate(()=>{const map=(window as any).globeFixtureMap;return {lat:map.center.lat,lng:map.center.lng,heading:map.heading,tilt:map.tilt};})).toEqual({lat:48.85,lng:2.35,heading:30,tilt:40});
 // A move the map settles at is what the next visit opens at.
 await page.evaluate(()=>{const map=(window as any).globeFixtureMap;map.center={lat:-33.9,lng:151.2,altitude:0};map.range=250000;});
 await page.evaluate(()=>(window as any).globeFixtureSteady?.());
 await expect.poll(()=>page.evaluate(()=>JSON.parse(sessionStorage.getItem('gods-eye:place:world-map:camera')||'null'))).toEqual({lat:-33.9,lng:151.2,range:250000,heading:30,tilt:40});
 await page.reload();
 await expect.poll(()=>page.evaluate(()=>(window as any).globeFixtureMap?.range)).toBe(250000);
});
