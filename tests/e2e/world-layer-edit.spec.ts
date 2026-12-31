import {expect,test,type Page} from '@playwright/test';

/** End to end (owner, 27 Nov 2026: "edit layer in neural map ... review changes and see them in world map edited and non
 * edited ... PLEASE test end to end"). Browser fixture with made-up power plants: World Map's Data layers opens the
 * plants in view in Neural Map; a capacity change, a move, a removal and an addition are drafted; review drops one;
 * the kept three are applied as one edit set through the app adapter (the ingest request is captured and served back
 * as the stored record); World Map then shows the layer edited, as published, and compared. No provider, no model. */
const shots=process.env.LAYER_EDIT_SHOTS||'test-results/world-layer-edit';
const plant=(id:string,label:string,kind:string,size:number,lat:number,lng:number)=>({id,label,kind,size,year:2001,lat,lng,country:'USA',region:'US-TX',detail:{owner:'Fixture owner'}});
const plants=[plant('USA0001','Fixture Bay Gas','Gas',3653,29.48,-95.63),plant('USA0002','Fixture Ridge Coal','Coal',1800,29.9,-96.2),plant('USA0003','Fixture Plains Wind','Wind',250,30.4,-97.1),
 plant('USA0004','Fixture Flats Solar','Solar',120,30.1,-96.6),plant('USA0005','Fixture Point Nuclear','Nuclear',2560,28.8,-96.05),plant('USA0006','Fixture Creek Gas','Gas',540,29.7,-95.2)];
const answer=(rows:typeof plants)=>({layer:'power-plants',revision:'2026-11-26-aaaaaaaaaaaa',attribution:'Global Energy Observatory, Google, KTH, Enipedia, World Resources Institute. 2021. Global Power Plant Database v1.3.0',
 publisher:'World Resources Institute',licence:'CC-BY-4.0',total:35000,unplaced:0,kinds:['Coal','Gas','Nuclear','Solar','Wind'],sizeUnit:'MW',years:null,inBox:rows.length,shown:rows.length,rows});

async function fixture(page:Page){
 const store:{payload:any|null;ingests:number}={payload:null,ingests:0};
 await page.route('**/*',async route=>{
  const url=new URL(route.request().url());
  if(!['localhost','127.0.0.1'].includes(url.hostname))return route.abort();
  const p=url.pathname;
  if(!p.startsWith('/api/'))return route.continue();
  if(p==='/api/config/client-env.json')return route.fulfill({json:{GOOGLE_MAPS_API_KEY:'world-map-e2e-not-a-real-key'}});
  if(p==='/api/world-map/layers/points/power-plants')return route.fulfill({json:answer(plants)});
  // Where the plants are: a made-up 8 x 8 ground (sea on the east), no borders, one town.
  if(p==='/api/world-map/terrain'){
   const [west,south,east,north]=String(url.searchParams.get('bbox')).split(',').map(Number),metres=new Int16Array(64);
   for(let index=0;index<64;index++)metres[index]=index%8>5?-12:20+(index%8)*15+Math.floor(index/8)*4;
   return route.fulfill({json:{west,south,east,north,columns:8,rows:8,zoom:8,tiles:1,missingTiles:0,min:-12,max:136,encoding:'int16le-metres',missing:-32768,metres:Buffer.from(metres.buffer).toString('base64'),attribution:'Fixture ground'}});
  }
  if(p==='/api/world-map/layers/outlines')return route.fulfill({json:{level:url.searchParams.get('level'),features:[]}});
  if(p==='/api/world-map/layers/points/towns')return route.fulfill({json:{rows:[{id:'geonames:1',label:'Fixture Town',lat:29.7,lng:-95.6,size:50000}]}});
  if(p==='/api/world-memory/ingest-v2'&&route.request().method()==='POST'){
   const body=route.request().postDataJSON();store.ingests+=1;
   // The adapter's packet text is the app record; keep it as the stored source data.
   const text=JSON.stringify(body);const match=/"text":"((?:[^"\\]|\\.)*gods-eye\.map-layer-edits\.v1(?:[^"\\]|\\.)*)"/.exec(text);
   if(match)store.payload=JSON.parse(JSON.parse(`"${match[1]}"`));
   return route.fulfill({json:{replayed:false,outcome:'created',receipt:{...(body.delivery||{}),id:'host-receipt',idempotencyKey:body.idempotencyKey,status:'completed',outcome:'created'}}});
  }
  if(p==='/api/world-memory/objects'){
   const own=url.search.includes('world-map-layer-edits')&&store.payload;
   return route.fulfill({json:{objects:own?[{id:'wmobj_layer_edits_fixture',kind:'claim',subtype:'map_layer_edits',displayLabel:'Map layer edits: Power plants',description:'',aliases:[],identifiers:{},
    metadata:{originSourceId:'wm_app_data_world-map-layer-edits_layer-edits-power-plants',payloadNamespace:'app-data'},sensitivity:'internal',createdAt:'2026-11-27T00:00:00Z',updatedAt:'2026-11-27T00:00:00Z'}]:[],
    total:own?1:0,hasMore:false,relations:[],relationsHasMore:false,graphRevision:1,policyProfile:'operator-catalog'}});
  }
  if(p==='/api/world-memory/records/wmobj_layer_edits_fixture/source-data')return store.payload?route.fulfill({json:store.payload}):route.fulfill({status:404,json:{error:'none'}});
  return route.fulfill({status:503,json:{error:'Outside the layer edit fixture'}});
 });
 return store;
}

test('a World Map layer is edited in Neural Map, reviewed, applied, and shown edited, as published and compared',async({page})=>{
 test.setTimeout(240_000);
 const store=await fixture(page);
 await page.setViewportSize({width:1600,height:1000});
 await page.goto('/dashboard/world-map');
 const find=page.getByRole('textbox',{name:'Find a data layer'});
 if(!await find.isVisible().catch(()=>false))await page.getByRole('button',{name:'Show data layers'}).click();
 await find.fill('Power plants');
 const toggle=page.getByRole('switch',{name:'Power plants',exact:true});
 await toggle.click();
 await expect(toggle).toHaveAttribute('aria-checked','true');
 const layerRow=page.locator('.map-layer-entry[data-layer-id="worldPowerPlants"]');
 await expect(layerRow.getByRole('button',{name:'Edit in Neural Map'})).toBeVisible({timeout:20_000});
 await expect(layerRow.getByRole('radiogroup')).toHaveCount(0);
 await layerRow.getByRole('button',{name:'Edit in Neural Map'}).click();

 // Neural Map opens on the plants in view: the scene and the table.
 const editor=page.getByRole('region',{name:'Edit power plants from World Map'});
 await expect(editor).toBeVisible({timeout:30_000});
 await expect(editor.getByText('6 of 6 in the World Map view')).toBeVisible({timeout:15_000});
 const table=editor.getByRole('region',{name:'Points in view'});
 await expect(table.locator('tbody tr')).toHaveCount(6);
 await expect(editor.locator('canvas').first()).toBeVisible();
 // On the land by default: the plants stand on the ground of their own box, with nothing missing.
 await expect(editor.getByRole('button',{name:'On the land'})).toHaveAttribute('aria-pressed','true');
 await expect(editor.getByTestId('node-engine')).toHaveAttribute('data-formation','land',{timeout:15_000});
 await expect(editor.locator('.layer-edit-scene-note')).toHaveCount(0);
 await page.waitForTimeout(800);
 await page.screenshot({path:`${shots}/1-neural-layer-editor.png`});

 // Change a capacity, move a plant, remove one and add one: each becomes a draft for review.
 const form=editor.locator('form.layer-edit-form');
 await table.locator('tbody tr',{hasText:'Fixture Bay Gas'}).click();
 await form.getByLabel('Capacity (MW)').fill('3900');
 await form.getByRole('button',{name:'Save change'}).click();
 await table.locator('tbody tr',{hasText:'Fixture Plains Wind'}).click();
 await form.getByLabel('Latitude').fill('30.9');
 await form.getByRole('button',{name:'Save change'}).click();
 await table.locator('tbody tr',{hasText:'Fixture Creek Gas'}).click();
 await form.getByRole('button',{name:'Remove point'}).click();
 await editor.getByRole('button',{name:'Add point'}).click();
 // A new point starts at the middle of the points in view, not at 0°, 0°.
 const latitude=Number(await form.getByLabel('Latitude').inputValue());
 expect(latitude).toBeGreaterThan(28);expect(latitude).toBeLessThan(31);
 await form.getByLabel('Name').fill('Fixture New Battery');
 await form.getByLabel('Fuel').fill('Storage');
 await form.getByLabel('Capacity (MW)').fill('100');
 await form.getByRole('button',{name:'Add to draft'}).click();
 await expect(table.locator('tbody tr[data-edit]')).toHaveCount(4);
 await expect(editor.getByRole('button',{name:/Review\s*4/})).toBeVisible();
 await page.screenshot({path:`${shots}/2-drafted.png`});

 // Review: every change in plain words; drop the move, apply the other three.
 await editor.getByRole('button',{name:/Review/}).click();
 const review=editor.getByRole('region',{name:'Changes to review'});
 await expect(review.locator('li')).toHaveCount(4);
 await expect(review).toContainText('Capacity: 3,653 MW → 3,900 MW');
 await expect(review).toContainText('Latitude: 30.4° → 30.9°');
 await expect(review).toContainText('Removed Fixture Creek Gas');
 await expect(review).toContainText('Added Fixture New Battery');
 await review.locator('li',{hasText:'Latitude'}).getByRole('checkbox').uncheck();
 await expect(review.getByRole('heading')).toContainText('3 of 4 kept');
 await page.screenshot({path:`${shots}/3-review.png`});
 await review.getByRole('button',{name:'Apply 3 changes to World Map'}).click();
 await expect(editor.getByRole('status').last()).toContainText(/Saved in Unified Memory|confirming the save/,{timeout:15_000});
 await expect(editor.getByRole('region',{name:'Applied edits'}).locator('li')).toHaveCount(3);
 // Delivered by the adapter's queue (its own timer), then confirmed by reading the record back.
 await expect.poll(()=>store.ingests,{timeout:15_000}).toBeGreaterThan(0);
 expect(store.payload?.content?.data?.edits?.map((edit:any)=>edit.op).sort()).toEqual(['add','delete','update']);
 await expect(editor.getByRole('status').last()).toContainText('Saved in Unified Memory',{timeout:15_000});
 await page.screenshot({path:`${shots}/4-applied.png`});
 // The same points as a chart, and back.
 await editor.getByRole('button',{name:'As a chart'}).click();
 await expect(editor.getByTestId('node-engine')).toHaveAttribute('data-formation','kind');
 await editor.getByRole('button',{name:'On the land'}).click();
 await expect(editor.getByTestId('node-engine')).toHaveAttribute('data-formation','land');
 await editor.getByRole('button',{name:'Close layer editing'}).click();
 await expect(editor).toHaveCount(0);
 // Back to the map: the window is an ordinary Neural Map window again (title no longer names the layer); minimize it.
 await page.getByRole('button',{name:'Minimize Neural Map',exact:true}).click();

 // World Map: the layer now has edits; Edited, Published and Compare each change what the layer shows.
 await expect(layerRow.getByRole('button',{name:'3 edits · Edit in Neural Map'})).toBeVisible({timeout:15_000});
 const modes=layerRow.getByRole('radiogroup',{name:'How power plants show'});
 await expect(modes.getByRole('radio',{name:'Edited'})).toHaveAttribute('aria-checked','true');
 const health=layerRow.locator('.map-layer-health');
 await expect(health).toContainText('edited in view');
 await modes.getByRole('radio',{name:'Published'}).click();
 await expect(health).toContainText('as published');
 await modes.getByRole('radio',{name:'Compare'}).click();
 await expect(health).toContainText('compared in view');
 await page.screenshot({path:`${shots}/5-world-map-compare.png`});
 // The choice is the viewer's and survives a reload; the edits come back from Unified Memory.
 await page.reload();
 if(!await find.isVisible().catch(()=>false))await page.getByRole('button',{name:'Show data layers'}).click();
 await find.fill('Power plants');
 await expect(layerRow.getByRole('radiogroup',{name:'How power plants show'}).getByRole('radio',{name:'Compare'})).toHaveAttribute('aria-checked','true',{timeout:20_000});
});
