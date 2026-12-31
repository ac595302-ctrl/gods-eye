import {test,expect,type Locator,type Page} from '@playwright/test';
import {seedSourcedNotes} from './memorySeed';

// Send to / Open in works the same way in every feature (owner, 23 Nov 2026). Each host shows the one shared Handoff
// menu with the same destination names, never offers itself, and the real /api/world-memory/handoff route re-verifies
// the canonical records before the destination opens. SYNTHETIC records on the isolated test server; no model calls.
type Win={type:string;title:string;data:any};
const menu=(page:Page)=>page.getByRole('dialog',{name:'Universal record handoff'});
let modelCalls=0;
test.beforeEach(async({page})=>{
 modelCalls=0;
 await page.route('**/api/ai/**',route=>{modelCalls++;return route.abort();});
 await page.route(url=>!/^(127\.0\.0\.1|localhost)$/.test(url.hostname),route=>route.abort());
});
test.afterEach(()=>{expect(modelCalls,'opening and sending never runs a model').toBe(0);});
type Rec={id:string;displayLabel:string;metadata?:Record<string,unknown>};
/** Records with a live source behind them (the handoff route refuses records without one): the shared seed helper. */
const sourcedNotes=(page:Page,notes:Array<{title:string;body:string}>):Promise<Rec[]>=>seedSourcedNotes(page,notes);
/** The menu every feature shows: the same three groups, and the host never listed as its own destination. */
async function expectSharedMenu(dialog:Locator,self:RegExp[]){
 await expect(dialog).toBeVisible();
 // One row per destination with its action chips; never the host itself.
 await expect(dialog.getByRole('listitem').first()).toBeVisible();
 await expect(dialog.getByRole('button',{name:/^Send to Intel Search|^Open in Neural Map/}).first()).toBeVisible();
 for(const name of self)await expect(dialog.getByRole('button',{name})).toHaveCount(0);
}
const uniq=()=>Math.random().toString(36).slice(2,8);

test('Stock Desk, Investigations and Intel Search hand records on through the shared menu',async({page},info)=>{
 test.setTimeout(120000);await page.setViewportSize({width:1500,height:900});
 const tag=uniq(),symbol='HF'+tag.slice(0,3).toUpperCase();
 const [note,issuer,instrument]=await sourcedNotes(page,[{title:`Pier 7 berth log ${tag}`,body:'Crane four stayed in service during the high-tide inspection.'},
  {title:`Harbour Freight ${tag} Corp`,body:'Issuer profile note (fixture).'},{title:`${symbol} instrument note`,body:'Instrument note (fixture).'}]);
 // SYNTHETIC: the issuer card's read is pointed at two sourced fixture records; the handoff itself is the real route.
 await page.route('**/api/market/issuer?**',route=>route.fulfill({json:{symbol,instrument:{objectId:instrument.id,label:symbol},issuer:{objectId:issuer.id,label:issuer.displayLabel,basis:'Provider-reported issuer (fixture).'},identifiers:{}}}));
 await page.goto('/tests/e2e/fixtures/handoff-hosts.html?symbol='+symbol+'&memory='+encodeURIComponent(JSON.stringify([{id:note.id,title:note.displayLabel}])));
 const windows=()=>page.evaluate(()=>(window as any).__handoffWindows() as Win[]);

 // Stock Desk: the instrument and its issuer go together; Stock Desk is not offered as a destination of itself.
 const stock=page.getByRole('region',{name:'Stock Desk host'});
 await expect(stock.getByText(issuer.displayLabel)).toBeVisible({timeout:20000});
 await stock.getByRole('button',{name:'Handoff (2)'}).click();
 await expectSharedMenu(menu(page),[/^Open in Stock Desk/]);
 await page.screenshot({path:info.outputPath('stock-desk-handoff-menu.png')});
 await menu(page).getByRole('button',{name:/^Send to Report Studio/}).click();
 await expect(menu(page)).toHaveCount(0);
 let opened=(await windows()).at(-1)!;
 expect(opened.type).toBe('report-studio');
 expect(opened.data.returnTo.canonicalSelection.map((item:any)=>item.objectId)).toEqual([instrument.id,issuer.id]);
 expect(opened.data.returnTo.handoffId,'the server resolved the handoff').toMatch(/\S{8,}/);

 // Investigations: a pinned Memory record.
 const pinned=page.getByRole('region',{name:'Investigations host'});
 await pinned.getByRole('button',{name:'Handoff',exact:true}).click();
 await expectSharedMenu(menu(page),[]);
 await menu(page).getByRole('button',{name:/^Send to Intel Search/}).click();
 await expect(menu(page)).toHaveCount(0);
 opened=(await windows()).at(-1)!;
 expect(opened.type).toBe('intel-search');
 expect(opened.data.returnTo.canonicalSelection.map((item:any)=>item.objectId)).toEqual([note.id]);

 // Intel Search: the investigation's pinned records; Intel Search is not offered under Send to.
 const intel=page.getByRole('region',{name:'Intel Search host'});
 await intel.getByRole('button',{name:'Handoff',exact:true}).click();
 await expectSharedMenu(menu(page),[/^Send to Intel Search/]);
 await expect(menu(page).getByRole('button',{name:/^Refine with Intel Search/})).toBeVisible();
 await page.screenshot({path:info.outputPath('intel-search-handoff-menu.png')});
 await menu(page).getByRole('button',{name:/^Open in Unified Files/}).click();
 await expect(menu(page)).toHaveCount(0);
 opened=(await windows()).at(-1)!;
 expect(opened.type).toBe('files');
 expect(opened.data.returnTo.canonicalSelection.map((item:any)=>item.objectId)).toEqual([note.id]);

 // A record that no longer exists is refused by the server, and the menu says so instead of opening anything.
 await page.request.delete('/api/world-memory/objects/'+note.id);
 const before=(await windows()).length;
 await pinned.getByRole('button',{name:'Handoff',exact:true}).click();
 await menu(page).getByRole('button',{name:/^Send to Report Studio/}).click();
 await expect(menu(page).getByRole('alert')).toBeVisible();
 expect((await windows()).length).toBe(before);
 await page.screenshot({path:info.outputPath('handoff-refused-removed-record.png')});
});

test('Report Studio hands a saved report\'s Memory evidence on through the shared menu',async({page},info)=>{
 test.setTimeout(120000);await page.setViewportSize({width:1500,height:950});
 const tag=uniq();
 const [evidence]=await sourcedNotes(page,[{title:`Harbour inspection notes ${tag}`,body:'Synthetic inspection notes: crane four in service.'}]);
 const report={version:1,id:crypto.randomUUID(),title:`Harbour readiness ${tag}`,question:'Is the harbour ready?',answer:'## Summary\nThe harbour inspection found crane four in service [1].',
  citations:[{id:'c1',provider:'memory',remoteId:evidence.id,title:evidence.displayLabel}],createdAt:Date.now(),updatedAt:Date.now()};
 await page.addInitScript(value=>{if(!sessionStorage.getItem('handoff-seeded')){localStorage.setItem('gods-eye:report-studio:v1',JSON.stringify({state:{reports:[value],selected:value.id},version:0}));sessionStorage.setItem('handoff-seeded','1');}},report);
 await page.goto('/dashboard/report-studio');
 const trigger=page.getByRole('button',{name:'Handoff',exact:true});
 await expect(trigger).toBeVisible({timeout:30000});
 await trigger.click();
 await expectSharedMenu(menu(page),[/^Send to Report Studio/]);
 await page.screenshot({path:info.outputPath('report-studio-handoff-menu.png')});
 await menu(page).getByRole('button',{name:/^Send to Intel Search/}).click();
 const trail=page.locator('.evidence-navigation-bar').filter({hasText:'1 record from Memory'});
 await expect(trail).toBeVisible({timeout:30000});
 await page.screenshot({path:info.outputPath('report-studio-to-intel-search.png')});
});

test('Predictions hands its subject on through the shared menu',async({page},info)=>{
 test.setTimeout(120000);await page.setViewportSize({width:1500,height:950});
 const tag=uniq();
 const [subject]=await sourcedNotes(page,[{title:`Port Authority ${tag}`,body:'Synthetic prediction subject.'}]);
 const id='fixture-prediction-'+tag,question=`Will the Port Authority ${tag} reopen berth 7 by January?`;
 await page.route('**/api/predictions**',route=>{const path=new URL(route.request().url()).pathname;
  if(path==='/api/predictions')return route.fulfill({json:{predictions:[{predictionId:id,question,subjectId:subject.id,subjectLabel:subject.displayLabel,status:'committed',outcome:'yes',outcomeLabel:'Yes',probability:0.62,createdAt:'2026-11-20T10:00:00Z',available:true}]}});
  if(path==='/api/predictions/'+id)return route.fulfill({json:{status:'available',predictionId:id,recordId:subject.id,prediction:{status:'committed',subjectId:subject.id,subjectLabel:subject.displayLabel,model:'fixture',cutoff:'2026-11-20T00:00:00Z',outcome:'yes',band:'likely',probabilities:{yes:.62,no:.38},argument:'Repairs to the berth wall finished on 14 November [ev-1], and the harbour master scheduled a load test for early December [ev-2]. A storm delay of two weeks or more would push reopening past January [ev-3].',question:{text:question,horizon:'2027-01-31T00:00:00Z',outcomes:[{id:'yes',label:'Yes'},{id:'no',label:'No'}]}},history:[{predictionId:id,outcome:'yes',probability:.62,status:'committed',createdAt:'2026-11-20T10:00:00Z',cutoff:'2026-11-20T00:00:00Z'}],supersededBy:null,newEvidence:{count:0,items:[]},pack:{packId:'pack-1',cutoff:'2026-11-20T00:00:00Z',window:null,exclusions:0,limits:[],members:[{sourceId:'ev-1',title:'Berth 7 wall repairs completed',sourceApp:'global-feed',knownAt:'2026-11-14T09:00:00Z',publishedAt:'2026-11-14T08:00:00Z',access:'available',cited:true},{sourceId:'ev-2',title:'Harbour master schedules December load test',sourceApp:'global-feed',knownAt:'2026-11-18T09:00:00Z',access:'available',cited:true},{sourceId:'ev-3',title:'Winter storm season outlook for the North Sea',sourceApp:'global-feed',knownAt:'2026-11-19T09:00:00Z',access:'available',cited:true}]},recommendations:[]}});
  if(path.endsWith('/runs/active'))return route.fulfill({json:{job:null}});
  if(path.endsWith('/attention'))return route.fulfill({json:{items:[],due:[],newEvidence:[]}});
  return route.fulfill({status:404,json:{error:'Not in this fixture'}});});
 await page.goto('/dashboard/predictions');
 await page.getByRole('button',{name:/^Your predictions/}).click();
 await page.getByRole('listitem').filter({hasText:question}).click();
 const trigger=page.getByRole('button',{name:'Handoff',exact:true});
 await expect(trigger).toBeVisible({timeout:30000});
 await trigger.click();
 await expectSharedMenu(menu(page),[/^Send to Predictions/]);
 await page.screenshot({path:info.outputPath('predictions-handoff-menu.png')});
 await page.keyboard.press('Escape');
 await page.getByRole('button',{name:'Investigation',exact:true}).click();
 const chooser=page.getByRole('dialog',{name:'Add to investigation'}),kept='Forecast watch '+Date.now().toString(36);
 await chooser.getByLabel('New investigation name').fill(kept);await chooser.getByRole('button',{name:'Create'}).click();
 await expect(page.getByRole('button',{name:'Added to '+kept})).toBeVisible();
 const listed=(await (await page.request.get('/api/investigations')).json()).investigations.find((item:any)=>item.name===kept);expect(listed.kinds).toEqual({record:1});
 await page.request.delete('/api/investigations/'+listed.id);
 await trigger.click();
 await menu(page).getByRole('button',{name:/^Send to Intel Search/}).click();
 await expect(page.locator('.evidence-navigation-bar').filter({hasText:'1 record from Memory'})).toBeVisible({timeout:30000});
});

test('World Map hands a placed Memory record on through the shared menu',async({page},info)=>{
 test.setTimeout(150000);await page.setViewportSize({width:1500,height:950});
 const tag=uniq(),label=`Pier seven gantry ${tag}`;
 const [place]=await sourcedNotes(page,[{title:label,body:'Synthetic placed note at a fixture harbour.'}]);
 // Give the sourced note a recorded place (metadata coordinates, as a located source would carry).
 const patched=await page.request.patch('/api/world-memory/objects/'+place.id,{data:{metadata:{...(place.metadata||{}),lat:51.505,lng:-0.09,locationName:'Fixture harbour'}}});
 expect(patched.ok(),await patched.text()).toBeTruthy();
 await page.route('**/api/config/client-env.json',route=>route.fulfill({json:{GOOGLE_MAPS_API_KEY:'world-map-e2e-not-a-real-key'}}));
 await page.goto('/dashboard/world-map');
 const search=page.getByRole('combobox').first();
 await search.fill(label);
 const options=page.locator('#world-map-search-suggestions').getByRole('option');
 const appData=page.getByRole('tab',{name:'App data',exact:true});
 if(await appData.isVisible({timeout:15000}).catch(()=>false))await appData.click();
 // The keyword lane carries the recorded place; wait for it rather than the meaning lane's copy.
 const located=options.filter({hasText:label}).filter({hasNotText:'No location recorded'}).first();
 await expect(located).toBeVisible({timeout:30000});
 await located.click();
 const placeOnMap=page.getByRole('button',{name:'Place on map',exact:true});
 if(await placeOnMap.isVisible().catch(()=>false))await placeOnMap.click();
 const popup=page.locator('.world-map-detail-popup');
 await expect(popup).toBeVisible({timeout:20000});
 await popup.getByRole('button',{name:'Handoff',exact:true}).click();
 await expectSharedMenu(menu(page),[/^Open in World Map/,/^Send to World Map/]);
 await page.screenshot({path:info.outputPath('world-map-handoff-menu.png')});
 await menu(page).getByRole('button',{name:/^Send to Intel Search/}).click();
 await expect(page.locator('.evidence-navigation-bar').filter({hasText:'1 record from Memory'})).toBeVisible({timeout:30000});
});
