import {expect,test,type Page} from '@playwright/test';
import {standInMaps} from './helpers/standInMaps';
import {mapProviders} from './helpers/mapProviders';

const footprints = (source:string) => Buffer.from(JSON.stringify({
  type:'FeatureCollection', source, license:'Synthetic test only', observed_at:'2026-11-30',
  features:[
    {type:'Feature',id:'A',properties:{name:'South Hall',building:true,height_m:16,height_basis:'measured'},
      geometry:{type:'Polygon',coordinates:[
        [[-79,22],[-78.9995,22],[-78.9995,22.0004],[-79,22.0004],[-79,22]],
        [[-78.9999,22.0001],[-78.9996,22.0001],[-78.9996,22.0003],[-78.9999,22.0003],[-78.9999,22.0001]],
      ]}},
    {type:'Feature',id:'B',properties:{name:'Gatehouse',building:true},
      geometry:{type:'Polygon',coordinates:[[[-79,22.0005],[-78.9998,22.0005],[-78.9998,22.0007],[-79,22.0007],[-79,22.0005]]]}}
  ],
}));
async function open(page:Page){
  await page.route(/^https?:\/\/(?!127\.0\.0\.1:|localhost:)/,route=>route.abort());
  await standInMaps(page);
  await mapProviders(page);
  await page.route('**/api/workspace/originals**',route=>route.continue());
  await page.setViewportSize({width:1500,height:980});
  await page.goto('/dashboard/files');
}
async function save(page:Page,name:string,map:boolean){
  await page.getByRole('button',{name:'Building footprints',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Building footprints'});
  await dialog.getByLabel('New GeoJSON file').setInputFiles({name,mimeType:'application/geo+json',buffer:footprints(name)});
  const grant=dialog.getByRole('checkbox',{name:/Also allow/});
  await expect(grant).not.toBeChecked();
  if(map)await grant.check();
  const button=dialog.getByRole('button',{name:'Save in Unified Files'});
  await expect(button).toBeDisabled();
  await dialog.getByRole('checkbox',{name:/I have permission/}).check();
  await button.click();
  await dialog.getByRole('button',{name:'Find '+name}).click({timeout:10000});
  const library=page.getByTestId('canonical-library');
  await library.getByRole('button',{name:new RegExp(name)}).first().click({timeout:12000});
  return library.getByRole('complementary',{name:'Selected library record'});
}

test('a Files-only footprint import stays local on replay with a wider request', async ({page},info)=>{
  await open(page);
  const name='Synthetic courtyard.geojson';
  for(const map of [false,true]){
    const detail=await save(page,name,map);
    await expect(detail.getByText(/World Map access was not granted/)).toBeVisible();
    await expect(detail.getByRole('button',{name:'View footprints in World Map'})).toHaveCount(0);
    await detail.getByRole('button',{name:'Inspect in Files'}).click();
    const plan=detail.getByRole('region',{name:'Building footprints'});
    await expect(plan.getByRole('img',{name:'Selected footprint'})).toBeVisible();
    await plan.getByRole('button',{name:'3D schematic'}).click();
    await expect(plan.getByRole('img',{name:'Height schematic'})).toBeVisible();
    await plan.evaluate(el=>el.scrollIntoView({block:'center'}));
    if(!map)await page.screenshot({path:info.outputPath('synthetic-files.png')});
    await plan.getByRole('button',{name:'Next building'}).press('Enter');
    await expect(plan.getByRole('combobox',{name:'Building'})).toHaveValue('1');
    await expect(plan.getByRole('combobox',{name:'Building'})).toHaveAttribute('title','Gatehouse');
    await expect(plan.getByRole('button',{name:'3D schematic'})).toHaveCount(0);
    await plan.getByRole('button',{name:'Close'}).click();
  }
});
test('a temporary World Map plan only moves the camera by choice and retires on refusal', async ({page},info)=>{
  await open(page);
  const detail=await save(page,'Synthetic port.geojson',true);
  await detail.getByRole('button',{name:'View footprints in World Map'}).click();
  const plan=page.getByRole('region',{name:'Building footprints'});
  const globe=page.locator('gmp-map-3d').first();
  const pose=()=>globe.evaluate(el=>JSON.stringify((el as HTMLElement & {center:unknown}).center));
  await expect(plan.getByRole('button',{name:'Outline on globe'})).toBeVisible({timeout:12000});
  const before=await pose();
  await plan.getByRole('button',{name:'3D schematic'}).click();
  await plan.evaluate(el=>{el.scrollTop=0;});
  await expect(plan.getByRole('button',{name:'Outline on globe'})).toBeInViewport({ratio:.99});
  await page.screenshot({path:info.outputPath('synthetic-map.png'),animations:'disabled'});
  await plan.getByRole('button',{name:'Outline on globe'}).click();
  const go=plan.getByRole('button',{name:'Go to selection'});
  await expect(go).toBeVisible();
  expect(await pose()).toEqual(before);
  await go.click();
  await expect.poll(pose).not.toBe(before);
  await page.evaluate(()=>document.documentElement.classList.add('theme-dark'));
  await page.screenshot({path:info.outputPath('synthetic-compact.png'),animations:'disabled'});
  // Broadcast from a different sender. A seen-media receipt cannot
  // revoke the plan, an unknown policy or linked record change can.
  await page.evaluate(()=>{
    const channel=new BroadcastChannel('wm-ingest-v1');
    channel.postMessage({type:'invalidated',version:1,kind:'seen',scope:'feed-media',at:Date.now()});
    channel.close();
  });
  await expect(plan.getByRole('button',{name:'Remove outline'})).toBeVisible();
  await page.evaluate(()=>{
    const channel=new BroadcastChannel('wm-ingest-v1');
    channel.postMessage({type:'invalidated',at:Date.now()});
    channel.close();
  });
  await expect(plan.getByRole('alert')).toBeVisible();
  await expect(plan).not.toContainText('South Hall');
  await expect(plan.getByRole('button',{name:'Remove outline'})).toHaveCount(0);
  await plan.getByRole('button',{name:'Close'}).click();
  await expect(plan).toHaveCount(0);
});

for(const phase of ['launch','viewer']){
  test('an adapter change during the footprint '+phase+' check discards the delayed response',async({page})=>{
    await open(page);
    const detail=await save(page,'Synthetic private plan.geojson',true);
    let release!:()=>void;
    const paused=new Promise<void>(resolve=>{release=resolve;});
    let suspended=false, haveContent=false;
    await page.route('**/api/workspace/originals/*/building-view',async route=>{
      const {action,host}=route.request().postDataJSON();
      if(action==='content'&&host==='world-map')haveContent=true;
      if(action!=='check'||host!=='world-map'||(phase==='viewer'&&!haveContent))return route.continue();
      const response=await route.fetch();
      suspended=true;
      await paused;
      await route.fulfill({response}).catch(()=>{});
    });
    await detail.getByRole('button',{name:'View footprints in World Map'}).click();
    const plan=page.getByRole('region',{name:'Building footprints'});
    try {
      await expect.poll(()=>suspended).toBe(true);
      if(phase==='viewer')await expect(plan).toBeVisible();
      await expect(plan.getByRole('img')).toHaveCount(0);
      await page.evaluate(()=>window.dispatchEvent(new Event('memory-adapter:changed')));
      await expect((phase==='launch'?detail:plan).getByRole('alert')).toBeVisible();
    } finally { release(); }
    if(phase==='launch'){
      await expect(detail.getByRole('button',{name:'View footprints in World Map'})).toBeEnabled();
      await expect(plan).toHaveCount(0);
      expect(haveContent).toBe(false);
      return;
    }
    await expect(plan.getByRole('img')).toHaveCount(0);
    await expect(plan).not.toContainText('South Hall');
    await plan.getByRole('button',{name:'Close'}).click();
    await expect(plan).toHaveCount(0);
  });
}
