import {test,expect,type Page} from '@playwright/test';

// One loop over canonical records (SYNTHETIC FIXTURES, isolated fixture server): the attention list names model output
// waiting for review and a coverage gap; Review opens the record focused on its decision; Confirm writes the review and
// the history; a company's journey orders its dated events and keeps a milestone across a reload; link reasons tell an
// identifier join from a model extraction; and the overview gains the list once.
const post=async(page:Page,url:string,data:unknown)=>{const response=await page.request.post(url,{data});expect(response.ok(),await response.text()).toBeTruthy();return response.json();};
async function seed(page:Page){
 const stamp=Date.now().toString(36);
 const company=(await post(page,'/api/world-memory/objects',{kind:'entity',subtype:'organization',displayLabel:`Kestrel Harbour Co. ${stamp}`,sensitivity:'internal'})).object;
 const dates=['2026-03-07','2026-01','2025','2026-02-14','March 9, 2026'];
 const events=[];for(const [index,date] of dates.entries())events.push((await post(page,'/api/world-memory/objects',{kind:'event',subtype:'reader_reported_event',displayLabel:`Harbour event ${index+1} ${stamp}`,metadata:{reportedTime:date},sensitivity:'internal'})).object);
 const undated=[];for(const [index,time] of ['Monday','At the end of the trip','unknown'].entries())undated.push((await post(page,'/api/world-memory/objects',{kind:'event',subtype:'reader_reported_event',displayLabel:`Undated harbour event ${index+1} ${stamp}`,metadata:{reportedTime:time},sensitivity:'internal'})).object);
 for(const event of [...events,undated[0]])await post(page,'/api/world-memory/relations',{sourceObjectId:event.id,targetObjectId:company.id,relationType:'participates_in',metadata:{basis:'source_supported_model_event',modelRoute:'fixture'}});
 const instrument=(await post(page,'/api/world-memory/objects',{kind:'entity',subtype:'market_instrument',displayLabel:`KHC ${stamp}`,identifiers:{namespace:'stock-desk',symbol:'KHC'},sensitivity:'internal'})).object;
 await post(page,'/api/world-memory/relations',{sourceObjectId:instrument.id,targetObjectId:company.id,relationType:'issued_by',metadata:{basis:'provider_profile_assertion'}});
 const claim=(await post(page,'/api/world-memory/objects',{kind:'claim',subtype:'reader_relation_claim',displayLabel:`Kestrel owns the north terminal ${stamp}`,metadata:{reviewRequired:true},sensitivity:'internal'})).object;
 await post(page,'/api/world-memory/relations',{sourceObjectId:claim.id,targetObjectId:company.id,relationType:'mentions',metadata:{basis:'source_supported_model_mention',modelRoute:'fixture'}});
 return {stamp,company,claim,undated};
}

test('the attention list, record dossier and link reasons close one loop on canonical records',async({page},info)=>{
 test.setTimeout(180_000);await page.setViewportSize({width:1400,height:950});
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
 await page.goto('/dashboard/files');
 const {stamp,company,claim,undated}=await seed(page);
 // Other specs may have counted coverage moments ago; ask for a fresh count, as the Data health control does.
 expect((await page.request.post('/api/world-memory/record-types/recount')).ok()).toBeTruthy();
 await page.reload();
 await page.getByText('Needs attention',{exact:true}).first().click();
 const list=page.getByRole('region',{name:'Needs attention'});
 const review=list.getByRole('listitem',{name:claim.displayLabel});
 await expect(review).toBeVisible({timeout:30_000});
 await expect(review).toContainText('A model drew this connection from an article. Nobody has confirmed it.');
 await expect(review).toContainText('Listed for: AI result waiting for review');
 // Coverage gaps arrive when the background count finishes; the list reads again while it runs.
 const gap=list.getByRole('listitem').filter({hasText:/of \d+ events have no date/});
 await expect(gap).toBeVisible({timeout:30_000});
 await page.screenshot({path:info.outputPath('synthetic-attention-list.png')});

 // Review opens the record, focused on its decision; Confirm writes the review and the history.
 await review.getByRole('button',{name:'Review'}).click();
 const record=page.getByRole('complementary',{name:'Selected library record'});
 const decision=record.getByRole('region',{name:'Needs attention on this record'});
 await expect(decision.getByRole('button',{name:'Confirm'})).toBeFocused({timeout:20_000});
 await expect(record.getByText('Why linked: Extracted by a model from a quoted passage · unreviewed')).toBeVisible();
 await page.screenshot({path:info.outputPath('synthetic-record-review.png')});
 await decision.getByRole('button',{name:'Confirm'}).click();
 const history=record.getByRole('region',{name:'History'});
 await expect(history.getByText('Confirmed',{exact:true})).toBeVisible({timeout:20_000});
 await expect(record.getByRole('region',{name:'Needs attention on this record'})).toHaveCount(0);
 await expect(list.getByRole('listitem',{name:claim.displayLabel})).toHaveCount(0);

 // The company's journey: dated events in order at their written precision, the undated one apart; a milestone stays.
 await record.getByRole('button',{name:new RegExp(company.displayLabel.replace(/\./g,'\\.'))}).first().click();
 const journey=record.getByRole('region',{name:'Journey'});
 await expect(journey.locator('time')).toHaveText(['2025','Jan 2026','14 Feb 2026','7 Mar 2026','9 Mar 2026'],{timeout:20_000});
 await expect(journey.getByText('Date unknown')).toBeVisible();
 await expect(journey.getByText('“Monday”')).toBeVisible();
 await expect(record.getByRole('region',{name:'Facts'})).toContainText('Organization');
 await expect(record.getByText('Why linked: Same identifier in a provider profile')).toBeVisible();
 await journey.getByRole('listitem').filter({hasText:`Harbour event 1 ${stamp}`}).getByRole('button',{name:'Mark milestone'}).click();
 await expect(journey.getByRole('button',{name:'Milestone',exact:true})).toBeVisible({timeout:20_000});
 await page.screenshot({path:info.outputPath('synthetic-record-journey.png')});

 // The gap opens Data health on the exact records that lack a date.
 await gap.getByRole('button',{name:'Show the records'}).click();
 const missing=page.getByRole('group',{name:'Records without date'});
 await expect(missing.getByRole('button',{name:undated[1].displayLabel})).toBeVisible({timeout:20_000});
 await missing.getByRole('button',{name:undated[1].displayLabel}).click();
 // Two required facts are missing on this synthetic event: its date, and a source receipt (it was created through the API).
 const facts=record.getByRole('region',{name:'Facts'});
 await expect(facts.locator('li[data-missing="true"][data-need="required"]')).toHaveCount(2,{timeout:20_000});
 await expect(facts.locator('li').filter({has:page.locator('span',{hasText:/^Date$/})})).toContainText('Missing · required');
 await expect(facts.locator('li').filter({has:page.locator('span',{hasText:/^Source$/})})).toContainText('Missing · required');
 await page.screenshot({path:info.outputPath('synthetic-coverage-gap.png')});

 // After a reload the milestone and the review are still on the records.
 await page.reload();
 const dossier=await (await page.request.get('/api/world-memory/records/'+company.id+'/dossier')).json();
 expect(dossier.journey.dated.filter((entry:{milestone:boolean})=>entry.milestone).map((entry:{label:string})=>entry.label)).toEqual([`Harbour event 1 ${stamp}`]);
 expect((await (await page.request.get('/api/world-memory/records/'+claim.id+'/dossier')).json()).history.some((entry:{text:string})=>entry.text==='Confirmed')).toBe(true);

 // Narrow width: the list and the record stay readable.
 await page.setViewportSize({width:390,height:844});await page.waitForTimeout(400);
 // At this width the library checks wait behind one button.
 await page.getByRole('button',{name:'Checks',exact:true}).click();await page.getByText('Needs attention',{exact:true}).first().click();
 await expect(page.getByRole('region',{name:'Needs attention'}).getByRole('listitem').first()).toBeVisible({timeout:20_000});
 const toolbar=await page.getByTitle('Refresh',{exact:true}).first().boundingBox();expect(toolbar!.x+toolbar!.width,'the toolbar wraps instead of clipping').toBeLessThanOrEqual(390);
 await page.screenshot({path:info.outputPath('synthetic-attention-390.png'),fullPage:false});
 expect(errors).toEqual([]);
});

test('the overview gains the attention widget once, and removing it sticks',async({page})=>{
 test.setTimeout(90_000);await page.setViewportSize({width:1400,height:950});
 const key='gods-eye:command-center:original-overview-widgets:v2';
 await page.addInitScript(([storageKey])=>{if(!sessionStorage.getItem('seeded')){sessionStorage.setItem('seeded','1');localStorage.removeItem('gods-eye:widgets:introduced:attention');for(const id of ['memory','videos','world-map','today','watchlist','opened','radio','predictions','report-studio'])localStorage.setItem('gods-eye:widgets:introduced:'+id,'1');
  localStorage.setItem(storageKey,JSON.stringify([{id:'for-you',size:'full',variant:'detail'},{id:'gmail',size:'column',variant:'detail'}]));}},[key]);
 await page.route('**/api/world-memory/attention?**',route=>route.fulfill({json:{checkedAt:new Date().toISOString(),items:['Synthetic harbour','Synthetic ferry'].map((title,index)=>({key:`item-${index}`,rule:'identity',group:'review',objectId:`object-${index}`,title,typeLabel:'Place',reason:'Two records may be the same place',facts:[],owner:'review',priority:{score:5-index,because:[]},open:{app:'files',data:{objectId:`object-${index}`}}})),total:2,hidden:{deferred:0,handled:0},counts:{review:2,changed:0,gaps:0,tasks:0},limits:[],counting:false}}));
 await page.goto('/dashboard');
 // With no record that waits, the section takes no room (22 Dec 2026): two answers stand in for the records of other specs.
 await expect(page.locator('[data-widget-id="attention"]')).toBeVisible({timeout:30_000});
 const saved=await page.evaluate(storageKey=>JSON.parse(localStorage.getItem(storageKey)||'[]').map((item:{id:string})=>item.id),key);
 expect(saved).toEqual(['for-you','attention','gmail']);
 // A layout saved by the first nov22m build gave it a column; it still spans the overview as a strip.
 await page.evaluate(storageKey=>localStorage.setItem(storageKey,JSON.stringify([{id:'for-you',size:'full',variant:'detail'},{id:'attention',size:'column',variant:'detail'},{id:'gmail',size:'column',variant:'detail'},{id:'workspace',size:'column',variant:'detail'},{id:'reasoning',size:'column',variant:'summary'}])),key);
 await page.reload();
 const strip=await page.locator('[data-widget-id="attention"]').boundingBox(),forYou=await page.locator('[data-widget-id="for-you"]').boundingBox();
 // Mail without an account takes no room; the other lists stay on one row.
 const columns=await Promise.all(['workspace','reasoning'].map(id=>page.locator(`[data-widget-id="${id}"]`).boundingBox()));
 expect(Math.abs(strip!.width-forYou!.width)).toBeLessThan(2);
 expect(Math.abs(columns[0]!.y-columns[1]!.y),'the columns stay on one row').toBeLessThan(2);
 await page.evaluate(storageKey=>localStorage.setItem(storageKey,JSON.stringify([{id:'for-you',size:'full',variant:'detail'}])),key);
 await page.reload();
 await expect(page.locator('[data-widget-id="for-you"]')).toBeVisible({timeout:30_000});
 await expect(page.locator('[data-widget-id="attention"]')).toHaveCount(0);
});
