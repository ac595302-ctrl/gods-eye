import {expect,test,type Page} from '@playwright/test';

// What a prediction reads, and several of them at once (owner, 23 Dec 2026). SYNTHETIC fixture: every route is mocked, no
// model runs and no news site is asked.
const day=new Date(Date.now()+40*86_400_000),said=day.toLocaleDateString('en-US',{month:'long',day:'numeric',year:'numeric',timeZone:'UTC'});
const maker={id:'maker',label:'Example Motors',kind:'entity',subtype:'organization',description:'Maker of electric cars'};
const TITLES=['Example Motors opens its second plant a month early','Deliveries of Example Motors rose in the third quarter','Regulators ask Example Motors for its brake tests','Example Motors lowers the price of its small car','Battery supplier signs a new contract with Example Motors','Example Motors recalls 4,000 cars to repair a door lock','Analysts expect more cars from Example Motors by the end of the year','Example Motors names a new head of production','Shipping delays hold cars of Example Motors in two ports','A rival cuts its prices after Example Motors','Example Motors says that its plant runs two shifts','Dealers report longer waiting times for Example Motors','Example Motors starts tests of a delivery van','Example Motors publishes its production numbers next week'];
const NAMES=['Harbour Wire','Coast Daily','City Post','Market Letter','The Example Times'];
const reports=TITLES.map((title,index)=>({id:`r${index}`,title,source:NAMES[index%NAMES.length],link:`https://example.test/r${index}`,url:`https://example.test/r${index}`,contentSnippet:title,pubDate:new Date(Date.now()-index*5*3_600_000).toISOString(),category:'business',tags:[]}));
const table={id:'table-1',label:'Monthly deliveries by model',type:'Live table',at:new Date(Date.now()-3*86_400_000).toISOString()},note={id:'note-1',label:'Call with the plant about its second shift',type:'Note',at:new Date(Date.now()-9*86_400_000).toISOString()};
const answers=[{id:'yes',label:'Yes',value:.62},{id:'no',label:'No',value:.38}];
interface Kit{runs:any[];saved:any[];jobs:Map<string,any>;news:{held:Array<()=>void>;hold:boolean};made:any[]}
async function fixture(page:Page,look:'blue'|'dark'='blue'):Promise<Kit>{
 const kit:Kit={runs:[],saved:[],jobs:new Map(),news:{held:[],hold:false},made:[]};
 await page.route('**/api/**',async route=>{const url=new URL(route.request().url()),path=url.pathname;if(!path.startsWith('/api/'))return route.fallback();
  let json:unknown={items:[],articles:[],sources:[],engines:[],providers:[],keys:[],conversations:[],records:[]};
  if(path==='/api/connectors/research/engines')json={engines:[{id:'codex',installed:true,authenticated:true,models:[{id:'fixture-model',name:'Fixture model',efforts:['low']}]}],scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}}};
  if(path==='/api/predictions')json={predictions:kit.made};
  if(path==='/api/predictions/runs/active')json={job:null,jobs:[...kit.jobs.values()]};
  if(path==='/api/predictions/attention')json={checkedAt:new Date().toISOString(),watched:0,items:[]};
  if(path==='/api/predictions/subjects')json={subjects:/example motors/i.test(url.searchParams.get('q')||'')?[maker]:[]};
  if(path==='/api/predictions/memory-about')json={subjects:[{id:'maker',count:412,more:false}]};
  if(path==='/api/predictions/evidence')json={records:/deliver|table/i.test(url.searchParams.get('q')||'')?[table,note]:[]};
  if(path==='/api/news/new-reports'){if(kit.news.hold)await new Promise<void>(resolve=>kit.news.held.push(resolve));json={articles:/deliver.* model/i.test(url.searchParams.get('q')||'')?[]:reports};}
  if(path==='/api/predictions/report-records')json={records:(route.request().postDataJSON().links as string[]).map(link=>({link,objectId:`object-${link.split('/').pop()}`}))};
  if(/news\/.*(automatic|project)/.test(path)){kit.saved.push(route.request().postDataJSON());json={results:[],projected:0,failed:[]};}
  if(path==='/api/predictions/run'){const body=route.request().postDataJSON();kit.runs.push(body);const jobId=`job-${kit.runs.length}`,now=new Date().toISOString();
   const job={jobId,status:'running',step:'predict',steps:[{step:'bind',at:now},{step:'pack',at:now},{step:'predict',at:now}],startedAt:now,model:'fixture-model',question:{text:body.question.text,horizon:body.question.horizon,outcomes:body.question.outcomes}};kit.jobs.set(jobId,job);json=job;}
  const one=/^\/api\/predictions\/runs\/(job-\d+)(\/cancel)?$/.exec(path);
  if(one){const job=kit.jobs.get(one[1]);if(one[2]&&job)Object.assign(job,{status:'cancelled',finishedAt:new Date().toISOString()});json=job;}
  const record=/^\/api\/predictions\/(made-\d+)$/.exec(path);
  if(record){const item=kit.made.find(value=>value.predictionId===record[1]);json={status:'available',predictionId:record[1],recordId:`record-${record[1]}`,recordIds:[`record-${record[1]}`],about:['Example Motors'],history:[],supersededBy:null,resolved:null,newEvidence:{count:0,items:[]},recommendations:[],pack:{packId:'pack',cutoff:item.createdAt,window:null,selection:{considered:412,kept:14},exclusions:0,limits:[],members:TITLES.map((title,index)=>({sourceId:`s${index}`,title,sourceApp:'news',publisher:NAMES[index%NAMES.length],link:`https://example.test/r${index}`,knownAt:item.createdAt,publishedAt:reports[index].pubDate,access:'available',cited:index<6}))},
   prediction:{status:'committed',question:{text:item.question,horizon:item.horizon,outcomes:[{id:'yes',label:'Yes',criterion:'',resolvingSourceKind:'report'},{id:'no',label:'No',criterion:'',resolvingSourceKind:'report'}]},outcome:'yes',probabilities:{yes:.62,no:.38},argument:'Example Motors will probably deliver more cars this quarter than last quarter [s0][s1]. The second plant adds cars that the third quarter did not have, and the held cars can still arrive before the quarter ends [s0][s8].',
    reasons:{startingRate:{probability:.55,why:'A growing car maker delivers more cars than in the quarter before in a little more than half of the quarters.'},points:[{toward:'yes',text:'The second plant opened a month early, so its cars count for most of this quarter [s0].'},{toward:'yes',text:'Deliveries already rose in the third quarter, by 9% [s1].'},{toward:'yes',text:'The small car costs less since this week, which helps sales [s3].'},{toward:'no',text:'Shipping delays hold cars in two ports; cars that arrive in January count for the next quarter [s8].'},{toward:'no',text:'The company recalls 4,000 cars, which takes places in its workshops [s5].'}],wouldChange:'The production numbers that the company publishes next week. A number below that of the third quarter would lower the chance most.',figures:{checked:3,missing:[{figure:'9%',sourceIds:['s1']}]}},
    citations:['s0','s1','s3','s5','s8'],band:'medium',ensemble:{method:'mean-of-framed-samples-v2',requested:3,used:3,excluded:0,lead:0,samples:[.58,.62,.66].map((yes,index)=>({outcome:'yes',frame:['outside','evidence','red'][index],probabilities:{yes,no:Math.round((1-yes)*100)/100}}))},control:{method:'same question, no evidence',probabilities:{yes:.52,no:.48}},promptCoverage:{members:14,excerpted:2,memberTextChars:2000},cutoff:item.createdAt,model:'fixture-model',subjectId:'maker',subjectLabel:'Example Motors',critic:[]}};}
  return route.fulfill({json}).catch(()=>undefined);});
 await page.setViewportSize({width:1440,height:1000});
 await page.goto('/dashboard/predictions');
 if(look==='dark')await page.evaluate(()=>document.documentElement.classList.add('theme-dark'));
 return kit;
}
const finish=(kit:Kit,jobId:string)=>{const job=kit.jobs.get(jobId),id=`made-${jobId.slice(4)}`,at=new Date().toISOString();
 kit.made.unshift({predictionId:id,recordIds:[`record-${id}`],question:job.question.text,horizon:job.question.horizon,answers,subjectId:'maker',subjectLabel:'Example Motors',about:['Example Motors'],status:'committed',outcome:'yes',outcomeLabel:'Yes',probability:.62,band:'medium',createdAt:at,model:'fixture-model'});
 Object.assign(job,{status:'finished',step:'done',finishedAt:at,steps:[...job.steps,{step:'commit',at},{step:'done',at}],result:{status:'committed',packId:'pack',predictionId:id,modelCalls:4,comparables:[]}});};
const question=(page:Page)=>page.getByRole('textbox',{name:'Question'}),predict=(page:Page)=>page.getByRole('button',{name:'Predict',exact:true}),reading=(page:Page)=>page.getByRole('region',{name:'What it will read'});
const TEXT=`Will Example Motors deliver more cars this quarter than last quarter by ${said}?`;

for(const look of ['blue','dark'] as const)test(`Predict waits for the reports, and a person adds what else it reads (${look})`,async({page})=>{
 const kit=await fixture(page,look);kit.news.hold=true;
 await question(page).fill(TEXT);
 await expect(reading(page)).toContainText('Looking for this week’s reports');
 await expect(predict(page),'nothing to press before the reports are known').toBeDisabled();
 await expect(page.getByRole('button',{name:'Check evidence'})).toBeDisabled();
 await question(page).press('Enter');expect(kit.runs).toEqual([]);
 await page.screenshot({path:test.info().outputPath(`reading-waits-${look}.png`)});
 await expect.poll(()=>kit.news.held.length).toBeGreaterThan(0);kit.news.hold=false;kit.news.held.forEach(go=>go());
 await expect(predict(page)).toBeEnabled();
 // Twelve are chosen, all can be, and Memory says how much it holds.
 await expect(reading(page)).toContainText('12 of 14 reports chosen');
 await expect(reading(page)).toContainText('Your Memory about Example Motors');await expect(reading(page)).toContainText('412 records');
 await page.screenshot({path:test.info().outputPath(`reading-list-${look}.png`),fullPage:true});
 await reading(page).getByRole('button',{name:'Choose all'}).click();await expect(reading(page)).toContainText('14 of 14');
 await reading(page).getByRole('button',{name:'Everything'}).click();await expect(reading(page)).toContainText('The 240 that fit the question best are read');
 const add=page.getByRole('combobox',{name:'Add reports or data'});await add.fill('deliveries by model');
 const found=page.getByRole('region',{name:'What you can add'});await expect(found.getByRole('button',{name:`Add ${table.label}`})).toBeVisible();
 await page.screenshot({path:test.info().outputPath(`reading-add-${look}.png`)});
 await found.getByRole('button',{name:`Add ${table.label}`}).click();await expect(found.getByRole('button',{name:`${table.label}, in the list`})).toBeDisabled();
 await found.getByRole('button',{name:`Add ${note.label}`}).click();
 await page.keyboard.press('Escape');await expect(found).toHaveCount(0);
 await reading(page).getByRole('button',{name:`Take out ${note.label}`}).click();
 // The answers are fields that a person can see and change.
 const first=page.getByRole('list',{name:'Outcomes'}).getByRole('listitem').first();
 await expect(first).toContainText('Answer');await expect(first).toContainText('Settled by');
 await page.getByLabel('Outcome 1 name').fill('Yes, more');
 await page.screenshot({path:test.info().outputPath(`reading-ready-${look}.png`),fullPage:true});
 await predict(page).click();
 await expect(page.getByRole('heading',{name:'Predicting…'})).toBeVisible();
 const asked=kit.runs[0].question;
 expect(asked.memoryReach).toBe('all');expect(asked.outcomes[0].label).toBe('Yes, more');
 expect(asked.evidenceRecordIds[0]).toBe('table-1');expect(asked.evidenceRecordIds).not.toContain('note-1');expect(asked.evidenceRecordIds.length).toBe(15);
});

test('Another question can be asked while one runs, and a finished one shows its answer',async({page})=>{
 const kit=await fixture(page);
 await question(page).fill(TEXT);await expect(predict(page)).toBeEnabled();await predict(page).click();
 await expect(page.getByRole('heading',{name:'Predicting…'})).toBeVisible();
 await page.screenshot({path:test.info().outputPath('run-going.png')});
 await page.getByRole('button',{name:'Ask another question'}).click();
 // The field is empty and free, and the run stands above it.
 const runs=page.getByRole('region',{name:'Your runs'});
 await expect(question(page)).toHaveValue('');await expect(runs).toContainText('deliver more cars');
 await question(page).fill(`Will Example Motors open a third plant by ${said}?`);await expect(predict(page)).toBeEnabled();await page.screenshot({path:test.info().outputPath('run-another.png')});
 await predict(page).click();await expect(page.locator('.predictions-progress-question')).toContainText('third plant');expect(kit.runs.length).toBe(2);
 // The first ends while the second is shown: it says its answer and stays until it is opened.
 finish(kit,'job-1');
 await expect(runs).toContainText('The answer: Yes, 62%');
 await page.getByRole('button',{name:/^Your predictions/}).click();await expect(runs).toContainText('third plant');await expect(runs).toContainText('The answer: Yes, 62%');
 await page.screenshot({path:test.info().outputPath('run-ended.png')});
 await runs.getByRole('button',{name:'See the answer'}).click();
 await expect(page.getByRole('heading',{name:/deliver more cars/})).toBeVisible();
 const why=page.getByRole('region',{name:'Why'});await expect(why).toContainText('Before the evidence: 55% for Yes');await expect(why).toContainText('What speaks for No');await expect(why).toContainText('One figure is not in the source that is named: 9% (source 2)');
 await page.setViewportSize({width:1440,height:1500});await page.screenshot({path:test.info().outputPath('answer.png')});await page.setViewportSize({width:1440,height:1000});
 // The second ends while its page is shown: the answer opens by itself.
 await page.getByRole('button',{name:'Ask',exact:true}).click();await expect(page.locator('.predictions-progress-question')).toContainText('third plant');
 finish(kit,'job-2');
 await expect(page.getByRole('heading',{name:/third plant/})).toBeVisible();
 await page.getByRole('button',{name:'Ask',exact:true}).click();await expect(question(page)).toHaveValue('');await expect(runs).toHaveCount(0);
});

test('A run that made nothing gives the question back',async({page})=>{
 const kit=await fixture(page);
 await question(page).fill(TEXT);await expect(predict(page)).toBeEnabled();await page.getByLabel('Outcome 1 name').fill('Yes, more');await predict(page).click();
 await expect(page.getByRole('heading',{name:'Predicting…'})).toBeVisible();
 Object.assign(kit.jobs.get('job-1'),{status:'failed',error:'The model gave no answer.',finishedAt:new Date().toISOString()});
 await expect(page.getByRole('alert')).toContainText('The model gave no answer.');
 await page.getByRole('button',{name:'Change the question'}).click();
 await expect(question(page)).toHaveValue(TEXT);await expect(page.getByLabel('Outcome 1 name')).toHaveValue('Yes, more');
});
