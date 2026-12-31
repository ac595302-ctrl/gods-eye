import { expect, test, type Page } from '@playwright/test';
import { standInMaps } from './helpers/standInMaps';
import { mapProviders } from './helpers/mapProviders';

const source = {url:'https://source.example/document',state:'fresh'};
const iso = (hours=0) => new Date(Date.now()-hours*3600_000).toISOString();
function sample(kind:string) {
  const now=iso(), long = 'General cargo non-specialised vessels over 100 gross tons';
  const periods = [1250,1000,null,1060].map((value,i) => ({
    quarter:'2025-Q'+(4-i), arrivals:{value,status:i===2?':':null},
    vesselClasses:[{code:'general',label:long,observation:{value:414,status:null}}],
  }));
  const stats = {total:{source:{...source,id:'total',name:'Reported totals'},periods:[{month:'2025-11',preliminary:true,arrivals:{value:8190}}],
    latestMonth:'2025-11'},breakdown:{source:{...source,id:'breakdown',name:'Class counts',state:'unavailable'},periods:[]}};
  const data=kind==='airRestrictions'||kind==='seaRestrictions'?{stale:false,rows:[{
    id:'fixture-'+kind,kind:kind==='airRestrictions'?'air-restriction':'sea-warning',title:kind==='airRestrictions'?'Flight notice · Atlas':'Sea exercises · Sample',
    url:source.url,issuer:'Fixture authority',area:'Test waters',scope:'Applies to designated operators only.',starts:iso(1),ends:iso(-1),
    rings:[[-84,21,-82,21,-82,23,-84,23,-84,21]],geometrySource:source.url
  }]}:kind==='europe'? {ports:[{id:'port1',sourceCode:'NL_0NLRTM',name:'Rotterdam',periods,latestQuarter:'2025-Q4'}],unreturnedPortCodes:[]}:
    kind==='singapore'?stats:kind==='passages'?[{name:'Strait of Malacca',lat:3.1,lng:100.9,areaKm:1140,flows:[2,3,4,5,6,7]}]:{
      updated:now,windowMinutes:15,received:36,excluded:8,
      rows:Array.from({length:28},(_,i)=>({id:kind==='air'?'ac000'+i:'2000000'+(i+10),group:kind==='air'?'Heavy':i%3?'Under way':'At anchor',
        seenAt:now,lat:60+i*.01,lng:24+i*.02,knots:i?3.4:null,course:null})),
    };
  return {version:1,objectId:'record-'+kind,sourceId:'source-'+kind,versionId:'v1',credit:'Example data · For testing',coverage:'Test sample only',
    source:source.url,terms:source.url,method:'Example method',readAt:now,state:kind==='passages'?'historical':'current',
    history:[{at:iso(29),count:16},{at:iso(2),count:19},{at:now,count:28}],snapshot:{kind,data}};
}
function coverage() {
  return {version:1, asOf:iso(),windowStart:iso(24),scope:{locatedArticles:60,dayTruncated:false,sampleLimit:120,note:'Articles from the local archive.'},
    regions:['Latin America','North America','Europe','Middle East','Asia-Pacific','Africa'].map((label,i) => ({
      id:'area'+i,label,articles:15-2*i,share:(15-2*i)/60,publisherCount:3,
      trend:[0,1,2,3].map(n=>({count:Math.floor((15-2*i+n)/4)})),
      changePercent:(15-2*i-10)*10,baseline:{average24h:10,days:7,articles:70},
      topPlace:i ? undefined : {label:'Havana',lat:23.13,lng:-82.36},
      latest:i?[ ]:['Ferry services return to Havana','Port authority releases a revised timetable'].map((title,n) => ({
        articleId:'example-region-'+n,revisionId:'rev-'+n,recordId:'item-'+n,title,publisher:'Example Ledger',url:'https://news.example/'+n,publishedAt:iso(2+n),
      })),
    }))};
}
async function open(page:Page) {
  const calls:string[]=[], saved=new Set<string>();
  const state={revoked:false,offline:false};
  await page.route(/^https?:\/\/(?!127\.0\.0\.1:|localhost:)/,r=>r.abort());
  await standInMaps(page);
  await mapProviders(page);
  await page.route('**/api/world-map/activity/*',route=>{
    const key=new URL(route.request().url()).pathname.split('/').at(-1)!,method=route.request().method();
    calls.push(method+' '+key);
    if (state.revoked) return route.fulfill({status:410,json:{error:'withdrawn'}});
    if (key==='coverage') return route.fulfill({json:{coverage:coverage()}});
    if (method==='POST') {
      if (state.offline) return route.fulfill({status:503,json:{error:'unavailable'}});
      saved.add(key);
    }
    return route.fulfill({json:{observation:saved.has(key)?sample(key):null}});
  });
  await page.setViewportSize({width:1440,height:900});
  await page.goto('/dashboard/world-map');
  await expect(page.locator('gmp-map-3d').first()).toBeVisible({timeout:45000});
  const toggle=page.getByRole('button',{name:'World activity',exact:true});
  await expect(toggle).toBeVisible();
  expect(calls).toEqual([]);
  await toggle.click();
  const panel=page.getByRole('region',{name:'World activity',exact:true});
  await expect(panel.getByRole('button',{name:/^Ferry services return/})).toBeVisible();
  const choose=(name:string)=>panel.getByRole('button',{name,exact:true}).click();
  return {toggle,panel,calls,choose,state};
}
async function capture(page:Page,name:string) {
  const dir=process.env.WORLD_SHOTS;
  if (dir) await page.screenshot({path:dir+'/activity-'+name+'.png',animations:'disabled',style:'body::after{content:"Example data · test map";position:fixed;bottom:4px;left:50%;transform:translateX(-50%);font:12px system-ui;z-index:2147483647;color:white;background:#111c;padding:4px 10px;border-radius:6px;pointer-events:none}'});
}
test('activity reads only on demand, returns to layers, and checks withdrawal even on other windows',async ({page})=>{
  test.setTimeout(75_000);
  const {toggle,panel,calls,choose,state}=await open(page);
  expect(calls).toEqual(['GET coverage']);
  await capture(page,'coverage');
  await choose('Ships');
  await expect(panel.getByText('ship positions',{exact:false})).toBeVisible();
  await expect(panel.getByRole('button',{name:/^At anchor\s*10/})).toBeVisible();
  await panel.getByRole('button',{name:/At anchor 10/}).click();
  await expect(panel.locator('.ma-position')).toHaveCount(10);
  await panel.locator('.ma-position').first().click();
  await expect(panel.getByText('MMSI 200000010',{exact:false})).toBeVisible();
  await panel.locator('.ma-scroll').evaluate(node=>node.scrollTo({top:0}));
  await capture(page,'sea');
  await choose('Air');
  await expect(panel.getByText('aircraft positions',{exact:false})).toBeVisible();
  await choose('Ships');
  await expect(panel.getByRole('button',{name:/At anchor 10/})).toBeVisible();
  expect(calls.filter(c=>c==='POST baltic')).toHaveLength(1);
  state.offline=true;
  await choose('Refresh from source');
  await expect(panel.getByText(/Update unavailable/)).toBeVisible();
  state.revoked=true;
  await page.evaluate(()=>{ const bc=new BroadcastChannel('wm-ingest-v1');bc.postMessage({type:'invalidated'});bc.close(); });
  await expect(panel.getByText(/withdrawn/)).toBeVisible();
  await expect(panel.locator('.ma-position')).toHaveCount(0);
  expect(calls.filter(c=>c==='POST baltic')).toHaveLength(2);
  await page.getByRole('button',{name:'Show data layers'}).click();
  await expect(page.getByRole('region',{name:'Data layers'})).toBeVisible();
  await expect(panel).toHaveCount(0);
  state.revoked=false;
  await toggle.click();
  await expect(page.getByRole('region',{name:'Data layers'})).toHaveCount(0);
  await choose('Ships');
  await panel.getByRole('button',{name:'Close world activity'}).press('Escape');
  await expect(toggle).toBeFocused();
  await expect(panel).toHaveCount(0);
});
test('port periods, partial counts, oil route and place-to-situation are reachable',async ({page})=>{
  test.setTimeout(70_000);
  const {panel,choose}=await open(page);
  await choose('Ports');
  await panel.getByRole('button',{name:/Rotterdam/}).click();
  await panel.getByText('Arrivals by vessel class').click();
  await expect(panel.getByText(/General cargo/)).toBeVisible();
  await capture(page,'ports');
  await choose('Singapore');
  await expect(panel.getByText('Class counts unavailable.')).toBeVisible();
  await expect(panel.getByText('Preliminary figure')).toBeVisible();
  await choose('Oil routes');
  await panel.getByRole('button',{name:/Strait of Malacca/}).click();
  await expect(panel.getByText('Historical · EIA estimates')).toBeVisible();
  await expect(panel.getByText('1H 2025',{exact:true})).toBeVisible();
  await capture(page,'route');
  await choose('Regions');
  await choose('Start situation');
  await expect(panel).toHaveCount(0);
  await expect(page.getByRole('textbox',{name:'Situation name'})).toHaveValue('Havana');
});
test('both looks keep controls reachable at actual rail widths',async ({page})=>{
  test.setTimeout(80_000);
  const {panel,toggle,choose}=await open(page);
  await choose('Ships');
  for(const width of [1550,1440,1370,1280,1200,1120,1080,1024,960,900,820,760,700,600,520]) {
    await page.setViewportSize({width,height:width<950?710:860});
    await page.evaluate(dark=>document.documentElement.classList.toggle('theme-dark',dark),width%3!==0);
    await expect(toggle).toBeVisible();
    await expect(panel).toBeVisible();
    await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    const problems=await page.evaluate(()=>{
      const bar=document.querySelector<HTMLElement>('.world-map-bar')!, ma=document.querySelector<HTMLElement>('.ma-scroll')!;
      const errors:string[]=[];
      for (const node of [bar,ma,...ma.querySelectorAll<HTMLElement>('button, .ma-tabs')]) {
        if(node.scrollWidth>node.clientWidth+1)errors.push((node.className||node.textContent)+' overflow '+(node.scrollWidth-node.clientWidth));
      }
      for (const node of ma.querySelectorAll<HTMLElement>('.ma-tabs button')) {
        const r = node.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(node);
        const text = range.getBoundingClientRect();
        if (Math.abs((text.left + text.right - r.left - r.right) / 2) > 1 ||
          Math.abs((text.top + text.bottom - r.top - r.bottom) / 2) > 1.5) errors.push(node.textContent+' off centre');
        if (r.height < 31 || text.width > r.width - 2) errors.push(node.textContent+' clipped');
        if (!node.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))) errors.push(node.textContent+' is covered');
      }
      for(const el of bar.querySelectorAll<HTMLElement>('button.world-bar-button')) {
        const box=el.getBoundingClientRect();
        if(box.width && (!el.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2))||box.height<29))
          errors.push(el.getAttribute('aria-label')+' unreachable');
      }
      return errors;
    });
    if ([1440,1120,900,760,520].includes(width) || problems.length) await capture(page,'fit-'+width);
    expect.soft(problems,'Width '+width).toEqual([]);
  }
});

test('notice layers share one Memory reading with Activity, respect visibility and withdraw geometry', async ({page})=>{
  test.setTimeout(90_000);
  const {panel,calls,choose,state}=await open(page);
  await choose('Airspace');
  await expect(panel.getByText('Flight notice · Atlas')).toBeVisible();
  expect(calls.filter(r=>r.includes('Restrictions'))).toEqual(['GET airRestrictions','POST airRestrictions']);
  await expect(panel.getByRole('button',{name:'Fit outline'})).toBeVisible();
  await expect(panel.getByText(/Applies to designated/)).toBeVisible();
  await expect(panel.getByRole('link',{name:/Original notice/})).toHaveAttribute('href',source.url);
  await capture(page,'air-notice');
  await choose('Sea notices');
  await expect(panel.getByText('Sea exercises · Sample')).toBeVisible();
  await expect(panel.getByText(/Sea warning · In effect/)).toBeVisible();
  await expect(panel.getByText(/Flight notice/)).toHaveCount(0);
  const toggle=panel.getByRole('switch',{name:'Hide maritime layer'});
  await toggle.click();
  await expect(panel.getByText('Sea exercises · Sample')).toHaveCount(0);
  await choose('Airspace');
  await expect(panel.getByText('Flight notice · Atlas')).toBeVisible();
  expect(calls.filter(r=>r==='POST airRestrictions')).toHaveLength(1);
  await page.setViewportSize({width:760,height:740});
  await expect(panel.getByRole('button',{name:'Fit outline'})).toBeVisible();
  await capture(page,'air-narrow');
  state.revoked=true;
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('world-memory:invalidated')));
  await expect(panel.getByText(/withdrawn from Unified Memory/)).toBeVisible();
  await expect(panel.getByRole('button',{name:'Fit outline'})).toHaveCount(0);
  expect(calls.filter(r=>r==='POST airRestrictions')).toHaveLength(1);
});

test('notice map opens without Maps credentials, keeps one source per layer and clears withdrawn shapes',async({page})=>{
  const calls:string[]=[];
  let revoked=false;
  await page.route('**/api/world-map/activity/*',route=>{
    const key=new URL(route.request().url()).pathname.split('/').at(-1)!;
    calls.push(key);
    return revoked?route.fulfill({status:410,json:{error:'withdrawn'}}):route.fulfill({json:{observation:sample(key)}});
  });
  await page.goto('/dashboard/world-map');
  const openMap=page.getByRole('button',{name:'Open notice map'});
  await expect(openMap).toBeVisible({timeout:45000});
  expect(calls).toEqual([]);
  await openMap.click();
  const modal=page.getByRole('dialog',{name:'World Map notices'});
  const canvas=modal.locator('canvas');
  await expect(canvas).toHaveAttribute('aria-label',/Published outline · Flight notice/);
  await expect(modal.getByText(/1 published outline/)).toBeVisible();
  await modal.getByRole('button',{name:/^Maritime/}).click();
  await expect(canvas).toHaveAttribute('aria-label',/Published outline · Sea exercises/);
  for(const width of [1440,980,520,360]){
    await page.setViewportSize({width,height:750});
    expect(await modal.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
    await expect(canvas).toBeVisible();
  }
  await modal.getByRole('button',{name:'Browse notices'}).click();
  const input=modal.getByRole('searchbox');
  await input.fill('unrelated');
  await expect(modal.getByText('No matching notices').first()).toBeVisible();
  await input.fill('Test waters');
  await modal.getByRole('button',{name:/Test waters/}).click();
  await expect(canvas).toBeVisible();
  expect(calls.sort()).toEqual(['airRestrictions','seaRestrictions']);
  revoked=true;
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('world-memory:invalidated')));
  await expect(canvas).toHaveAttribute('aria-label',/withdrawn/);
  await expect(modal.locator('.na-legend')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);
  await expect(openMap).toBeFocused();
});
