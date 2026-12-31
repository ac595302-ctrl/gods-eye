import {readFileSync} from 'node:fs';
import {expect,test,type Page} from '@playwright/test';

// Memory Review end to end on the test server's own Memory (SYNTHETIC FIXTURES): statements, companies and waiting
// articles become decisions; an answer, one unticked record, Undo and Later change the records themselves; the lists In
// Memory and Left out agree; an item of the attention list lands on its own decision; pictures in both looks.
test.use({serviceWorkers:'block',viewport:{width:1440,height:900}});
const PHOTOS=['public/launcher-artwork.jpg','public/art/city.avif','public/art/water.avif','public/art/junction.avif','public/art/leaves.avif'];
const post=async(page:Page,url:string,data:unknown)=>{const response=await page.request.post(url,{data});expect(response.ok(),await response.text()).toBeTruthy();return response.json();};
const get=async(page:Page,url:string)=>{const response=await page.request.get(url);expect(response.ok(),await response.text()).toBeTruthy();return response.json();};
const object=(page:Page,data:Record<string,unknown>)=>post(page,'/api/world-memory/objects',{sensitivity:'internal',...data}).then(value=>value.object);
const statusOf=async(page:Page,id:string)=>(await get(page,'/api/world-memory/records/'+encodeURIComponent(id))).object.reviewStatus;

async function seed(page:Page,another=false){
 const stamp=Date.now().toString(36);
 const article=async(key:string,title:string,publisher:string,photo:number,summary:string)=>post(page,'/api/news/canonical/observations',{provider:'rss',producerId:'review-fixture-'+stamp,externalId:key+stamp,url:`https://example.com/${stamp}/${key}`,title,summary,content:summary,publisher,publisherDisplayName:publisher,topic:'WORLD',publishedAt:new Date(Date.now()-7_200_000).toISOString(),imageUrl:`https://example.com/photo-${photo}.jpg`,metadata:{publisherDisplayName:publisher}});
 const read=async(key:string,title:string,publisher:string,photo:number,lines:Array<[kind:'event'|'claim',label:string,quote:string,extra?:Record<string,unknown>]>)=>{
  const seen=await article(key,title,publisher,photo,lines.map(line=>line[2]).join(' '));
  await post(page,`/api/news/canonical/projections/${seen.projection.id}/review`,{decision:'approve',reason:'Synthetic fixture'});
  await post(page,`/api/news/canonical/projections/${seen.projection.id}/promote`,{reason:'Synthetic fixture'});
  const {objects}=await get(page,'/api/world-memory/objects?'+new URLSearchParams({query:title,kinds:'evidence',limit:'10'}));
  const record=objects.find((row:any)=>JSON.stringify(row).includes(seen.article.id));expect(record,'the article has a record').toBeTruthy();
  // Records of the same kind and label are one record in Memory: each test needs its own, or the second test gets the answered ones.
  const made:any[]=[];
  for(const [kind,label,quote,extra] of lines){
   const row=await object(page,{kind,subtype:kind==='event'?'reader_reported_event':'reader_relation_claim',displayLabel:label,metadata:{reviewRequired:true,externalId:`review-fixture:${stamp}:${key}:${made.length}`,canonicalRevisionId:seen.revision.id,...extra}});
   await post(page,'/api/world-memory/relations',kind==='event'?{sourceObjectId:record.id,targetObjectId:row.id,relationType:'reports_on',evidence:[{text:quote}]}:{sourceObjectId:row.id,targetObjectId:record.id,relationType:'derived_from',evidence:[{text:quote}]});
   made.push(row);
  }
  return made;
 };
 const harbour=await read('harbour',`Harbour reopens after a week of repairs ${stamp}`,`Harbour Gazette ${stamp}`,0,[
  ['event','The harbour reopened to ferries','The harbour reopened to ferries on Saturday morning, a week after the storm tore away part of the quay.'],
  ['event','Two cranes return to work','Two of the four cranes are back at work, the port said.'],
  ['claim','Northgate pays for the repairs','Northgate, which owns the terminal, will pay for the repairs.',{modality:'predicted'}],
  ['claim','The port was warned in May','An inspector had warned the port in May about the state of the wall.'],
  ['event','Fishing boats lost four days of income','Crews of 31 fishing boats lost four days of income.']]);
 const bridge=await read('bridge',`City council votes for a second river bridge ${stamp}`,`City Paper ${stamp}`,1,[
  ['event','The council approved the bridge','The council approved the bridge by nine votes to four.'],
  ['claim','Work starts in the spring','Work starts in the spring, the mayor said.',{modality:'predicted'}]]);
 const water=await read('water',`River level falls below the summer mark ${stamp}`,`Delta Wire ${stamp}`,2,[['event','Ships carry half loads','Ships now carry half loads on the lower river.']]);
 // A decision that the test leaves alone: the list of all decisions is there only while there is more than one.
 if(another)await read('clock',`Old station clock runs again ${stamp}`,`Evening Post ${stamp}`,3,[['event','The station clock runs again','The station clock runs again after nine years.']]);
 const wire=`Coast Wire ${stamp}`,waiting=[];
 for(const [index,title] of ['Storm shelters open along the coast','Rail line closed for tree work','School term starts a week late'].entries())waiting.push(await article('wait-'+index,`${title} ${stamp}`,wire,index+2,`${title}, officials said on Sunday.`));
 return {stamp,harbour,bridge,water,waiting,wire};
}
async function offline(page:Page){
 // With automatic adding on, the feed would add the waiting articles itself while the test looks at them.
 await page.addInitScript(()=>localStorage.setItem('gods-eye:canonical-news:auto-project:v1','0'));
 await page.route(/^https:\/\/example\.com\/photo-(\d)\.jpg/,route=>{const file=PHOTOS[Number(route.request().url().match(/photo-(\d)/)![1])%PHOTOS.length];return route.fulfill({body:readFileSync(file),contentType:file.endsWith('jpg')?'image/jpeg':'image/avif'});});
 await page.route('**/api/news/feed**',route=>route.fulfill({json:{articles:[],pagination:{page:0,hasMore:false,imagesEnriched:true}}}));
}
const look=(page:Page,dark:boolean)=>page.evaluate(on=>document.documentElement.classList.toggle('theme-dark',on),dark);

test('one question after the other: answers, one left out, Undo and Later change Memory itself',async({page},info)=>{
 test.setTimeout(150_000);await offline(page);
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
 const {stamp,harbour,bridge,water,waiting,wire}=await seed(page,true);
 await page.goto('/dashboard/global-feed');
 await page.getByRole('navigation',{name:'Global Feed sections'}).getByRole('button',{name:'Memory Review',exact:true}).click();
 const review=page.getByRole('region',{name:'Decisions'}),all=review.getByRole('group',{name:'All decisions'}),left=page.getByTestId('review-left');
 await all.getByRole('button',{name:new RegExp(`Harbour Gazette ${stamp}`)}).click();
 await expect(review.getByRole('heading',{name:'Does the article say these things?'})).toBeVisible();
 await expect(review.getByRole('heading',{name:`Harbour reopens after a week of repairs ${stamp}`})).toBeVisible();
 await expect(review.getByText('The harbour reopened to ferries on Saturday morning, a week after the storm tore away part of the quay.')).toBeVisible();
 await expect(review.locator('.rv-photo img')).toHaveJSProperty('complete',true);
 const before=Number((await left.textContent())!.match(/^(\d+)/)![1]);

 // Every screen state of the first decision, both looks, the owner's window and a narrow panel.
 for(const [name,width,height] of [['1440',1440,900],['1111',1111,722],['760',760,900]] as const)for(const dark of [false,true]){
  await page.setViewportSize({width,height});await look(page,dark);
  await expect(review.getByRole('button',{name:'Yes, keep all 5'})).toBeInViewport({ratio:1});
  await expect(review.getByRole('button',{name:'Later'})).toBeInViewport({ratio:1});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:info.outputPath(`synthetic-review-statements-${name}-${dark?'dark':'blue'}.png`)});
 }
 await page.setViewportSize({width:1440,height:900});await look(page,false);

 // One statement is not what the article says: it is left out, the others are kept.
 await review.getByRole('checkbox',{name:'The port was warned in May'}).uncheck();
 await review.getByRole('button',{name:'Keep 4, leave out 1'}).click();
 await expect(review.getByText(`Kept 4 statements from Harbour Gazette ${stamp}, left out 1`).last()).toBeVisible();
 await expect(left).toContainText(new RegExp(`^${before-1} decision`));
 await expect.poll(()=>Promise.all(harbour.map(row=>statusOf(page,row.id)))).toEqual(['verified','verified','verified','rejected','verified']);
 // Undo brings the decision back on screen, and the records wait again.
 await page.keyboard.press('z');
 await expect(review.getByRole('heading',{name:`Harbour reopens after a week of repairs ${stamp}`})).toBeVisible();
 await expect.poll(()=>Promise.all(harbour.map(row=>statusOf(page,row.id)))).toEqual(Array(5).fill('unreviewed'));
 await expect(left).toContainText(new RegExp(`^${before} decision`));
 // Keys answer the decision on screen, and the next one takes its place.
 await page.keyboard.press('y');
 await expect.poll(()=>Promise.all(harbour.map(row=>statusOf(page,row.id)))).toEqual(Array(5).fill('verified'));
 await all.getByRole('button',{name:new RegExp(`City Paper ${stamp}`)}).click();await page.keyboard.press('n');
 await expect.poll(()=>Promise.all(bridge.map(row=>statusOf(page,row.id)))).toEqual(['rejected','rejected']);
 await all.getByRole('button',{name:new RegExp(`Delta Wire ${stamp}`)}).click();await expect(review.getByRole('heading',{name:'Does the article say this?'})).toBeVisible();await page.keyboard.press('l');
 await expect(review.getByText('Put off 1 statement until tomorrow').last()).toBeVisible();
 expect(await statusOf(page,water[0].id)).toBe('unreviewed');
 await expect(all.getByRole('button',{name:new RegExp(`Delta Wire ${stamp}`)})).toHaveCount(0);
 await review.getByRole('button',{name:/^Show \d+ put off$/}).click();await expect(all.getByRole('button',{name:new RegExp(`Delta Wire ${stamp}`)})).toHaveCount(1);
 await review.getByRole('button',{name:'Hide what you put off'}).click();

 // Articles of one publisher: photos, one is left out. Both lists show the outcome.
 await all.getByRole('button',{name:new RegExp(wire)}).click();
 await expect(review.getByRole('heading',{name:'Add these 3 articles to Memory?'})).toBeVisible();
 await expect(review.locator('.rv-thumb img')).toHaveCount(3);
 for(const dark of [false,true]){await look(page,dark);await page.screenshot({path:info.outputPath(`synthetic-review-articles-${dark?'dark':'blue'}.png`)});}
 await look(page,false);
 await review.getByRole('checkbox',{name:`Rail line closed for tree work ${stamp}`}).uncheck();
 await review.getByRole('button',{name:'Add 2, leave out 1'}).click();
 const projection=async(index:number)=>(await get(page,'/api/news/canonical/projections/'+waiting[index].projection.id)).item.projection;
 await expect.poll(async()=>(await Promise.all([0,1,2].map(projection))).map(row=>[row.status,Boolean(row.promotionBatchId)]),{timeout:20_000}).toEqual([['projected',true],['skipped',false],['projected',true]]);
 const tabs=page.getByRole('navigation',{name:'Memory Review sections'});
 await tabs.getByRole('button',{name:'In Memory',exact:true}).click();
 await page.getByRole('textbox',{name:'Search the review queue'}).fill(`coast ${stamp}`);
 await expect(page.getByRole('heading',{name:`Storm shelters open along the coast ${stamp}`})).toBeVisible();
 await expect(page.getByText('In Memory with its people and places')).toBeVisible();
 await page.screenshot({path:info.outputPath('synthetic-review-in-memory.png')});
 // The search stays when the list changes; this one names only what was added.
 await page.getByRole('textbox',{name:'Search the review queue'}).fill(stamp);
 await tabs.getByRole('button',{name:'Left out',exact:true}).click();
 await page.getByRole('button',{name:new RegExp(`Rail line closed for tree work ${stamp}`)}).click();
 await page.getByRole('button',{name:'Put it back'}).click();
 await expect.poll(async()=>(await projection(1)).status).toBe('pending');
 await tabs.getByRole('button',{name:/^To decide/}).click();
 await expect(all.getByRole('button',{name:new RegExp(wire)})).toContainText('1 article');
 expect(errors).toEqual([]);
});

test('an item of the attention list lands on its own decision, and one answer empties both lists',async({page},info)=>{
 test.setTimeout(200_000);await offline(page);
 const {stamp,bridge}=await seed(page);
 // The attention list may be one minute old (memoryAttention.ts keeps it that long).
 await expect.poll(async()=>(await get(page,'/api/world-memory/attention?group=review&limit=200')).items.some((item:any)=>item.key==='review-required:'+bridge[0].id),{timeout:75_000,intervals:[2_000]}).toBe(true);
 await page.goto('/dashboard/files');
 await page.getByText('Needs attention',{exact:true}).first().click();
 const list=page.getByRole('region',{name:'Needs attention'});
 await list.getByRole('navigation',{name:'Show items'}).getByRole('button',{name:/^Review/}).click();
 await expect(list.getByRole('listitem',{name:bridge[0].displayLabel}).first()).toBeVisible({timeout:30_000});
 await list.getByRole('button',{name:'Decide one by one'}).click();
 const review=page.getByRole('region',{name:'Decisions'});
 await expect(review).toBeVisible();
 // A press on one named item opens Review at that item (what a widget or an alert sends).
 await page.evaluate(async id=>{const {openReview}=await import('/src/features/unified-memory/ui/attention/attentionClient.ts' as string);openReview('review-required:'+id);},bridge[1].id);
 await expect(review.getByRole('heading',{name:`City council votes for a second river bridge ${stamp}`})).toBeVisible();
 await page.screenshot({path:info.outputPath('synthetic-review-from-attention.png')});
 await review.getByRole('button',{name:'Yes, keep all 2'}).click();
 await expect.poll(async()=>(await get(page,'/api/world-memory/attention?group=review&limit=200')).items.filter((item:any)=>bridge.some(row=>item.key==='review-required:'+row.id)).length).toBe(0);
});
