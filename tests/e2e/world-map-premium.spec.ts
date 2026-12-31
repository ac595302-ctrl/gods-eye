import {askRowError} from './helpers/askMapRow';
import {expect,test,type Page,type Route} from '@playwright/test';

/** World Map chrome (owner, 28 Nov 2026): a centred search, a toolbar whose every control works (look, saved views,
 * measure, feed), the four map looks and the construct entrance on panels. Browser fixture with a placeholder Maps
 * key: the Google globe does not draw here, so screenshots show the chrome over the fallback frame (synthetic). The
 * looks over real imagery and the layer reveal are checked in the installed app. No provider, no model. */
const shots=process.env.WORLD_SHOTS||'test-results/world-map-premium';

async function serve(page:Page){
 await page.route('**/*',async(route:Route)=>{
  const url=new URL(route.request().url());
  if(!/^(127\.0\.0\.1|localhost)$/.test(url.hostname))return route.abort();
  const p=url.pathname;
  if(p==='/api/config/client-env.json')return route.fulfill({json:{GOOGLE_MAPS_API_KEY:'world-map-e2e-not-a-real-key'}});
  if(p.startsWith('/api/'))return route.fulfill({status:503,json:{error:'Outside the World Map chrome fixture'}});
  return route.continue();
 });
}

test('the map has one bar, clear of both panels, and every control in it works',async({page})=>{
 test.setTimeout(120_000);
 await serve(page);
 await page.setViewportSize({width:1600,height:1000});
 await page.goto('/dashboard/world-map');
 const toolbar=page.getByRole('toolbar',{name:'Map tools'});
 await expect(toolbar).toBeVisible({timeout:60_000});
 // Exactly the working controls, all in the one bar (18 Dec 2026: "minimal headers/menus").
 for(const name of ['Situations','Map look','Capture','Measure distance',/Live Geo Feed/])await expect(toolbar.getByRole('button',{name})).toBeVisible();
 const bar=page.locator('.world-map-bar');
 expect(await bar.evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);
 // Every control in the bar has one height and stands on one centre line.
 const rows=await bar.locator('.world-bar-button:visible').evaluateAll(all=>all.map(node=>{const box=node.getBoundingClientRect();return {h:box.height,mid:box.y+box.height/2};}));
 expect(Math.max(...rows.map(row=>row.h))-Math.min(...rows.map(row=>row.h))).toBeLessThan(1);
 expect(Math.max(...rows.map(row=>row.mid))-Math.min(...rows.map(row=>row.mid))).toBeLessThan(1);
 await expect(page.getByRole('button',{name:'Use device GPS'})).toHaveCount(0);
 await expect(page.getByRole('button',{name:'Open location history'})).toHaveCount(0);

 // Ask Map keeps clear of both panels; the panels open under the bar, level with each other.
 const feed=page.getByRole('region',{name:'Live Geo Feed'});
 const layers=page.getByRole('region',{name:'Data layers'});
 await expect.poll(()=>askRowError(page),{timeout:5_000}).toBeLessThan(26);
 await page.getByRole('button',{name:'Show data layers'}).click();
 await expect(layers).toBeVisible();
 await expect.poll(()=>askRowError(page),{timeout:5_000}).toBeLessThan(26);
 await expect.poll(async()=>{const left=(await layers.boundingBox())!,right=(await feed.boundingBox())!,top=(await bar.boundingBox())!;return Math.abs(left.y-right.y)<2&&left.y>=top.y+top.height;},{timeout:5_000}).toBe(true);
 await page.screenshot({path:`${shots}/0-lane-both-rails.png`});

 // Looks: the picker lists four; choosing one sets it on the frame and it survives a reload.
 await toolbar.getByRole('button',{name:'Map look'}).click();
 const menu=page.getByRole('menu',{name:'Map look'});
 await expect(menu.getByRole('menuitemradio')).toHaveText([/Realistic/,/Night/,/Construct/,/Neon/,/Ops/]);
 // Construct is the default look (owner, 30 Nov 2026: "it fits the app so well").
 await expect(menu.getByRole('menuitemradio',{name:/Construct/})).toHaveAttribute('aria-checked','true');
 await page.screenshot({path:`${shots}/1-look-menu.png`});
 await menu.getByRole('menuitemradio',{name:/Night/}).click();
 await expect(page.locator('.world-globe-frame')).toHaveAttribute('data-map-theme','night');
 await page.reload();
 await expect(page.locator('.world-globe-frame')).toHaveAttribute('data-map-theme','night',{timeout:60_000});

 // Saved views opens its panel. Panels carry no construct effect (owner, 29 Nov 2026: constructs are for the Ask Map
 // world and for layers forming on the map), so nothing paints over the panel's content.
 await page.getByRole('toolbar',{name:'Map tools'}).getByRole('button',{name:'Situations'}).click();
 const views=page.getByRole('dialog',{name:'Situations'});
 await expect(views).toBeVisible();
 await expect(page.locator('.construct-fx')).toHaveCount(0);
 await page.screenshot({path:`${shots}/3-saved-views.png`});
});

/** Fixture cable network: three cables, two through the Red Sea area, and their stations. Records' ids are the
 * canonical ids the intake writes, so map search finds the cable card by its Memory record. */
const ring=(points:number[][])=>points.flat();
const cableFixture={state:'ready',revision:'2026-11-17-fixture',attribution:'TeleGeography Submarine Cable Map (submarinecablemap.com)',licence:'telegeography-map-terms',inMemory:true,details:{read:3,total:3},
 cables:[
  {id:'fixture-europe-asia',name:'Fixture Europe–Asia',color:'#3fa9f5',lengthKm:18_000,lengthText:'18,000 km',rfsYear:2018,rfs:'2018',planned:false,owners:'Alpha Telecom, Beta Networks',suppliers:null,url:null,
   landingIds:['marseille','jeddah','mumbai'],parts:[ring([[5.4,43.3],[12,37],[32.3,31.3],[33.5,27],[38.5,21.5],[43.3,12.6],[55,14],[72.8,19]])],objectId:'wmobj_fixture_cable_1'},
  {id:'fixture-red-sea-local',name:'Fixture Red Sea Local',color:'#3fa9f5',lengthKm:1_200,lengthText:'1,200 km',rfsYear:2021,rfs:'2021',planned:false,owners:null,suppliers:null,url:null,
   landingIds:['jeddah','port-sudan'],parts:[ring([[39.1,21.5],[37.2,19.6]])],objectId:'wmobj_fixture_cable_2'},
  {id:'fixture-atlantic',name:'Fixture Atlantic',color:'#3fa9f5',lengthKm:6_500,lengthText:'6,500 km',rfsYear:2024,rfs:'2024',planned:true,owners:'Gamma Cloud',suppliers:null,url:null,
   landingIds:['marseille','new-york'],parts:[ring([[5.4,43.3],[-9,38],[-40,40],[-74,40.6]])],objectId:'wmobj_fixture_cable_3'}],
 landings:[
  {id:'marseille',name:'Marseille, France',country:'France',lat:43.3,lng:5.4,cableIds:['fixture-europe-asia','fixture-atlantic'],objectId:'wmobj_fixture_landing_1'},
  {id:'jeddah',name:'Jeddah, Saudi Arabia',country:'Saudi Arabia',lat:21.5,lng:39.1,cableIds:['fixture-europe-asia','fixture-red-sea-local'],objectId:'wmobj_fixture_landing_2'},
  {id:'mumbai',name:'Mumbai, India',country:'India',lat:19,lng:72.8,cableIds:['fixture-europe-asia'],objectId:'wmobj_fixture_landing_3'},
  {id:'port-sudan',name:'Port Sudan, Sudan',country:'Sudan',lat:19.6,lng:37.2,cableIds:['fixture-red-sea-local'],objectId:'wmobj_fixture_landing_4'},
  {id:'new-york',name:'New York, United States',country:'United States',lat:40.6,lng:-74,cableIds:['fixture-atlantic'],objectId:'wmobj_fixture_landing_5'}]};

test('submarine cables: the layer, a cable card from search, and chokepoint scenarios inside the card',async({page})=>{
 test.setTimeout(120_000);
 const reads:string[]=[];
 await page.route('**/*',async(route:Route)=>{
  const url=new URL(route.request().url());
  if(!/^(127\.0\.0\.1|localhost)$/.test(url.hostname))return route.abort();
  const p=url.pathname;
  if(p==='/api/config/client-env.json')return route.fulfill({json:{GOOGLE_MAPS_API_KEY:'world-map-e2e-not-a-real-key'}});
  if(p==='/api/world-map/layers/cables'){reads.push(p);return route.fulfill({json:cableFixture});}
  if(p==='/api/world-memory/search')return route.fulfill({json:{query:'',hits:[],lanes:{keyword:'skipped',meaning:'used'},graphRevision:1,policyProfile:'legacy-compatible'}});
  if(p==='/api/world-memory/objects/by-ids')return route.fulfill({json:{objects:[],graphRevision:1}});
  if(p==='/api/world-memory/objects'){
   const query=(url.searchParams.get('query')||'').toLowerCase();
   const objects=query.includes('fixture')?[{id:'wmobj_fixture_cable_1',kind:'entity',subtype:'submarine_cable',displayLabel:'Fixture Europe–Asia',description:'Submarine cable, 18,000 km.',metadata:{sourceApp:'world-map'}}]:[];
   return route.fulfill({json:{objects,total:objects.length,hasMore:false,relations:[],relationsHasMore:false,graphRevision:1,policyProfile:'legacy-compatible'}});
  }
  if(p==='/api/geo/search')return route.fulfill({json:{results:[]}});
  if(p.startsWith('/api/'))return route.fulfill({status:503,json:{error:'Outside the cable fixture'}});
  return route.continue();
 });
 await page.setViewportSize({width:1600,height:1000});
 await page.goto('/dashboard/world-map');
 await expect(page.getByRole('toolbar',{name:'Map tools'})).toBeVisible({timeout:60_000});
 expect(reads).toHaveLength(0);// nothing is fetched until the layer is switched on

 await page.getByRole('button',{name:'Show data layers'}).click();
 const layers=page.getByRole('region',{name:'Data layers'});
 await layers.getByRole('button',{name:/World data/}).click();
 await layers.getByRole('switch',{name:'Submarine cables'}).click();
 // No separate cable panel (owner, 29 Nov 2026): cable data is seen in the layer's own row and when a cable or station
 // is clicked.
 await expect(page.getByRole('region',{name:'Cable network'})).toHaveCount(0);
 await expect(layers).toBeVisible();
 // Turning the layer on opens its own view in the row: figures, decades, the map's legend and the longest cables.
 const insight=layers.locator('#layer-insight-worldCables');
 await expect(insight).toBeVisible();
 await expect(insight.locator('.layer-insight-figures')).toContainText('3');
 await expect(insight).toContainText('Ready for service, by decade');
 await expect(insight).toContainText('Cut in a scenario');
 await expect(insight.getByRole('button',{name:/Fixture Europe–Asia/})).toContainText('18,000 km');
 await page.screenshot({path:`${shots}/4b-cable-layer-view.png`});
 // Choosing a cable there opens the same card as clicking it on the map.
 await insight.getByRole('button',{name:/Fixture Europe–Asia/}).click();
 await expect(page.locator('.world-map-detail-popup')).toContainText('Owners as listed');
 await page.locator('.world-map-detail-popup').getByRole('button',{name:/Close/}).first().click();
 // The view folds away and back from the row.
 await layers.getByRole('button',{name:'Less'}).click();
 await expect(insight).toHaveCount(0);
 await layers.getByRole('button',{name:'Details'}).click();
 await expect(layers.locator('#layer-insight-worldCables')).toBeVisible();

 // Search finds the cable's Memory record; selecting it opens the cable card in the right rail.
 const search=page.getByRole('combobox',{name:''});
 await search.fill('Fixture Europe');
 const option=page.locator('#world-map-search-suggestions').getByRole('option',{name:/Fixture Europe–Asia/});
 await expect(option.first()).toBeVisible({timeout:20_000});
 await expect(option.first()).toContainText('Cable layer');
 // A click previews the row; its main action places it on the map (as in the place card spec).
 await option.first().click();
 await page.locator('#world-map-search-suggestions').locator('..').getByRole('button',{name:'Place on map'}).click();
 const card=page.locator('.world-map-detail-popup');
 await expect(card).toContainText('Submarine cable');
 await expect(card).toContainText('18,000 km');
 await expect(card).toContainText('Owners as listed');
 await expect(card).toContainText(/#1 of 3/);
 await expect(card.getByRole('button',{name:'Open in Unified Memory'})).toBeEnabled();
 // The card docks in the right rail: the feed steps aside, and the search stays clear of the card.
 const cardBox=(await card.boundingBox())!,searchBox=(await page.locator('.world-map-search-column').boundingBox())!;
 const apart=searchBox.y+searchBox.height<=cardBox.y||searchBox.x+searchBox.width<=cardBox.x;
 expect(apart).toBe(true);
 // The chokepoints on this cable's route are in its card; cutting one shows the model's result there.
 const chokepoints=card.locator('.infra-chokepoints');
 await expect(chokepoints).toContainText('Red Sea and Bab-el-Mandeb');
 await expect(chokepoints).toContainText('Egypt land crossing');
 await expect(chokepoints).not.toContainText('Strait of Malacca');
 await page.screenshot({path:`${shots}/6-cable-card.png`});
 await chokepoints.getByRole('button',{name:/Red Sea and Bab-el-Mandeb/}).click();
 await expect(chokepoints.getByRole('button',{name:/Red Sea and Bab-el-Mandeb/})).toHaveAttribute('aria-pressed','true');
 const result=card.getByRole('status').filter({hasText:'If these are cut'});
 await expect(result).toContainText('2 cables cut');
 await expect(result).toContainText(/3 countries with none: Saudi Arabia, India, Sudan/);
 await expect(result).toContainText('traffic are not in the data');
 await expect(result).toContainText('splits a cable where it crosses');
 await page.screenshot({path:`${shots}/5-red-sea-scenario.png`});
 await result.getByRole('button',{name:'Restore all'}).click();
 await expect(card.getByText('If these are cut')).toHaveCount(0);
 await card.getByRole('button',{name:'Cut in scenario'}).click();
 await expect(card.getByText('If these are cut')).toBeVisible();
 await expect(card.getByRole('button',{name:'Restore',exact:true})).toBeVisible();
});

test('Ask Map expanded is the full view: the construct globe at the core, its interface assembled around it',async({page})=>{
 test.setTimeout(120_000);
 let runs=0;
 await page.route('**/*',async(route:Route)=>{
  const url=new URL(route.request().url());
  if(!/^(127\.0\.0\.1|localhost)$/.test(url.hostname))return route.abort();
  const p=url.pathname;
  if(p==='/api/config/client-env.json')return route.fulfill({json:{GOOGLE_MAPS_API_KEY:'world-map-e2e-not-a-real-key'}});
  if(p.endsWith('/feed/run'))runs++;
  if(p.startsWith('/api/connectors/research/'))return route.fulfill({json:{engines:[{id:'codex',installed:true,authenticated:true,models:[{id:'fixture',name:'Fixture model',efforts:['low','high'],defaultEffort:'low'}]}],projects:[],conversations:[],text:'',enabled:false,scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}}}});
  if(p.startsWith('/api/'))return route.fulfill({status:503,json:{error:'Outside the hologram fixture'}});
  return route.continue();
 });
 await page.setViewportSize({width:1600,height:1000});
 await page.goto('/dashboard/world-map');
 await expect(page.getByRole('toolbar',{name:'Map tools'})).toBeVisible({timeout:60_000});
 const frame=page.locator('.world-globe-frame'),feed=page.getByRole('region',{name:'Live Geo Feed'});
 await expect(feed).toBeVisible();
 await page.getByRole('button',{name:'Ask Map',exact:true}).click();
 await page.getByRole('button',{name:'Expand research chat',exact:true}).click();
 await expect(frame).toHaveAttribute('data-hologram','true');
 await expect(page.locator('.world-map-chrome')).toHaveClass(/is-hologram/);
 // The map's own chrome folds away; the research panel's parts lie on the map itself (29 Nov 2026, the owner's reference).
 await expect.poll(async()=>page.locator('.world-map-header').evaluate(node=>getComputedStyle(node).opacity),{timeout:5_000}).toBe('0');
 // The row keeps only the zoom and fit controls, in the corner beside the message bar (19 Dec 2026).
 await expect(page.locator('.ask-map-row .ask-map-pill')).toBeHidden();
 // Once folded it is not painted at all (at opacity 0 every panel kept its GPU layers).
 await expect.poll(async()=>page.locator('.world-map-header').evaluate(node=>getComputedStyle(node).visibility),{timeout:5_000}).toBe('hidden');
 const dock=page.locator('.ask-map-dock'),anchor=page.locator('.ask-map-anchor');
 // Its wrappers have no box, so nothing invisible lies over the map or the tabs.
 await expect.poll(async()=>(await dock.boundingBox())?.height??0,{timeout:5_000}).toBe(0);
 expect(await dock.evaluate(node=>getComputedStyle(node).backgroundColor)).toBe('rgba(0, 0, 0, 0)');
 await expect(page.locator('[data-map-obstruction="right"][data-yielded="true"]')).toHaveCount(1);
 const hud=page.getByRole('region',{name:'Ask Map view of the map'});
 await expect(hud).toBeVisible();
 for(const label of ['On the map','records','Last 24 hours','Newest signals'])await expect(hud).toContainText(label);
 await page.waitForTimeout(1200);
 // The message bar is wide, centred and clear of the map's attribution; the tabs stand on it; the globe keeps its left
 // and bottom edges.
 const bar=(await dock.locator('.research-composer-box').boundingBox())!,map=(await anchor.boundingBox())!,tabs=(await page.getByRole('tablist',{name:'Ask Map views'}).boundingBox())!;
 expect(Math.abs((bar.x+bar.width/2)-(map.x+map.width/2))).toBeLessThan(2);
 expect(bar.x-map.x).toBeGreaterThan(170);expect(tabs.y+tabs.height).toBeLessThanOrEqual(bar.y-6);
 const globe=(await frame.boundingBox())!;
 expect(Math.abs(globe.x-map.x)).toBeLessThan(2);expect(Math.abs(globe.y+globe.height-(map.y+map.height))).toBeLessThan(2);expect(globe.width).toBeGreaterThan(map.width);
 // Nothing in the pieces is cut off sideways, and none overlaps another.
 expect(await page.locator('.askv-card').evaluateAll(cards=>cards.filter(card=>card.scrollWidth>card.clientWidth+1).length)).toBe(0);
 const apart=async()=>page.evaluate(()=>{const boxes=[...document.querySelectorAll('.askv [data-keep-out], .ask-map-dock .research-composer-box')].map(node=>node.getBoundingClientRect()).filter(box=>box.width>2);
  return boxes.flatMap((a,i)=>boxes.slice(i+1).filter(b=>a.left<b.right-1&&a.right>b.left+1&&a.top<b.bottom-1&&a.bottom>b.top+1)).length;});
 expect(await apart()).toBe(0);
 await page.screenshot({path:`${shots}/7-hologram.png`});
 // Every tab is a working view of the capture or Memory; none of them runs anything.
 const tab=(name:string)=>page.getByRole('tab',{name:new RegExp('^'+name)});
 await tab('Layers').click();
 const coverage=page.getByRole('region',{name:'Layers',exact:true});
 await expect(coverage).toContainText('with records');
 await expect(coverage.getByRole('switch').first()).toBeVisible();
 expect(await apart()).toBe(0);
 await tab('Relations').click();
 await expect(page.getByRole('region',{name:'Relations',exact:true})).toContainText('The stories on this map are not in Unified Memory yet');
 await tab('Timeline').click();
 const timeline=page.getByRole('region',{name:'Timeline',exact:true});
 await expect(timeline).toContainText('When it was reported');
 await timeline.getByRole('button',{name:'3 days'}).click();
 await expect(timeline.getByRole('button',{name:'3 days'})).toHaveAttribute('aria-pressed','true');
 expect(await apart()).toBe(0);
 // Arrow keys move between the tabs.
 await tab('Timeline').focus();await page.keyboard.press('ArrowRight');
 await expect(tab('Analysis')).toHaveAttribute('aria-selected','true');
 await expect(dock).toContainText('Ask about this view');
 const questions=dock.getByRole('list',{name:'Questions about this view'});
 await expect(questions.getByRole('button')).toHaveCount(2);// no snapshot records in this fixture: the two general questions
 expect(await apart()).toBe(0);
 // A question there fills the message bar; nothing runs until Send.
 const question='What is happening in this view right now?';
 await questions.getByRole('button',{name:question}).click();
 await expect(dock.getByRole('textbox',{name:'Research question'})).toHaveValue(question);
 expect(runs).toBe(0);
 // Docking folds the pieces back and restores the map and its feed.
 await page.getByRole('button',{name:'Dock research sidebar',exact:true}).click();
 await expect(frame).not.toHaveAttribute('data-hologram','true');
 await expect(hud).toHaveCount(0,{timeout:3_000});
 await dock.getByRole('button',{name:'Back to map',exact:true}).click();
 await expect(feed).toBeVisible();
 await expect(page.locator('[data-map-obstruction="right"][data-yielded="true"]')).toHaveCount(0);
});

test('a saved view is kept in Unified Memory and withdrawn when removed',async({page})=>{
 test.setTimeout(120_000);
 await page.route('**/*',async(route:Route)=>{
  const url=new URL(route.request().url());
  if(!/^(127\.0\.0\.1|localhost)$/.test(url.hostname))return route.abort();
  const p=url.pathname;
  if(p==='/api/config/client-env.json')return route.fulfill({json:{GOOGLE_MAPS_API_KEY:'world-map-e2e-not-a-real-key'}});
  // Unified Memory is the isolated test server's own store; everything else is outside this fixture.
  if(p.startsWith('/api/world-memory/'))return route.continue();
  if(p.startsWith('/api/'))return route.fulfill({status:503,json:{error:'Outside the saved-view fixture'}});
  return route.continue();
 });
 await page.setViewportSize({width:1600,height:1000});
 await page.goto('/dashboard/world-map');
 await page.getByRole('toolbar',{name:'Map tools'}).getByRole('button',{name:'Situations'}).click({timeout:60_000});
 const views=page.getByRole('dialog',{name:'Situations'});
 await views.getByRole('button', { name: 'Save map settings' }).click();
 await views.getByLabel('View name').fill('Fixture Red Sea watch');
 await views.getByRole('button',{name:/Save current view/}).click();
 await expect(views).toContainText('queued for Unified Memory',{timeout:20_000});
 const id=await page.evaluate(()=>JSON.parse(localStorage.getItem('world-map-scenes-v1')||'[]')[0]?.id as string);
 expect(id).toBeTruthy();
 const read=(sourceId:string)=>page.evaluate(async sourceId=>{const response=await fetch('/api/world-memory/sources/'+encodeURIComponent(sourceId)+'/intelligence',{credentials:'same-origin'});return {status:response.status,text:await response.text()};},sourceId);
 // Delivered from the bridge's journal to the isolated server's Memory, as the view's own app record (18 Dec 2026).
 await expect.poll(async()=>(await read(`wm_app_data_world-map-views_${id}`)).status,{timeout:30_000}).toBe(200);
 // Removing the view withdraws its record; undo would restore it.
 await views.getByRole('button',{name:/Remove/}).first().click();
 await expect(views).toContainText('Removed Fixture Red Sea watch');
 await expect.poll(async()=>{const answer=await read(`wm_app_data_world-map-views_${id}`);return answer.status===404||/"deletedAt":"/.test(answer.text)?'withdrawn':'present';},{timeout:30_000}).toBe('withdrawn');
});

test('Live Geo Feed charts the last day of located stories from the stories it holds',async({page})=>{
 await page.goto('/tests/e2e/fixtures/world-map-layers.html?recent-news');
 const feed=page.getByRole('region',{name:'Live Geo Feed'});
 const chart=feed.getByRole('group',{name:/located stories in the last 24 hours/});
 await expect(chart).toBeVisible();
 // 125 fixture stories, all within the day; every ninth (and the first) is breaking.
 await expect(chart).toHaveAttribute('aria-label',/^125 located stories in the last 24 hours, 14 breaking; busiest hour \d{1,2}\s[AP]M with \d+; busiest regions: Europe 42, Africa 21, Middle East 21$/);
 await expect(chart.locator('.map-geo-pulse-bars > button')).toHaveCount(24);
 await expect(chart).toContainText('14 breaking');
 // A bar brings its hour's stories to the front; the same bar again shows all (owner, 29 Nov 2026).
 const bars=chart.locator('.map-geo-pulse-bars > button'),busiest=await bars.evaluateAll(all=>all.reduce((best,bar,index)=>Number(bar.getAttribute('aria-label')!.match(/, (\d+) stories/)![1])>Number(all[best].getAttribute('aria-label')!.match(/, (\d+) stories/)![1])?index:best,0));
 const held=Number((await bars.nth(busiest).getAttribute('aria-label'))!.match(/, (\d+) stories/)![1]);
 await bars.nth(busiest).click();
 await expect(bars.nth(busiest)).toHaveAttribute('aria-pressed','true');
 await expect(feed.getByRole('status').filter({hasText:'in these hours'})).toContainText(`${held} stor`);
 await expect(feed.locator('.map-geo-card[data-front]')).toHaveCount(held);
 await page.waitForTimeout(900);
 await feed.screenshot({path:`${shots}/8-geo-feed-activity.png`});
 await bars.nth(busiest).click();
 await expect(feed.locator('.map-geo-card[data-front]')).toHaveCount(0);
 // Older stories alone draw no chart rather than an empty one.
 await page.goto('/tests/e2e/fixtures/world-map-layers.html');
 await expect(page.getByRole('region',{name:'Live Geo Feed'}).getByRole('img',{name:/located stories/})).toHaveCount(0);
});
