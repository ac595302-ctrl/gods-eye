import {isTradingDay} from '../../src/features/stock-desk/shared/marketCalendar';
import {expect,test,type Page} from '@playwright/test';

// Predictions asks with one field (owner, 20 Dec 2026: the old form was not easy to use). A written question is enough:
// the day, the kind of answer and the subject are read from it, and each stays open to change. SYNTHETIC fixture: every
// route is mocked and no model runs.
const day=new Date(Date.now()+40*86_400_000),iso=day.toISOString().slice(0,10);
const said=new Date(iso+'T12:00:00Z').toLocaleDateString('en-US',{month:'long',day:'numeric',year:'numeric',timeZone:'UTC'});
const results=new Date(Date.now()+12*86_400_000).toISOString().slice(0,10);
const council={id:'council',label:'Harbour Council',kind:'entity',subtype:'organization',description:'Council of the harbour district'};
async function fixture(page:Page){
 const runs:any[]=[],paid:string[]=[];
 await page.addInitScript(()=>localStorage.setItem('predictions-current-reports','off'));
 await page.route('**/api/**',route=>{const url=new URL(route.request().url()),path=url.pathname;if(!path.startsWith('/api/'))return route.fallback();
  let json:unknown={items:[],articles:[],sources:[],engines:[],providers:[],keys:[],conversations:[]};
  if(path==='/api/connectors/research/engines')json={engines:[{id:'codex',installed:true,authenticated:true,models:[{id:'fixture-model',name:'Fixture model',efforts:['low']}]}],scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}}};
  if(path==='/api/calendar/earnings')json=[{symbol:'EXMP',name:'Example Corp',isoDate:results,date:results,source:'Nasdaq earnings calendar',retrievedAt:new Date().toISOString(),epsEst:'$1.28127',marketCap:'$900,000,000,000',time:'time-after-hours'}];
  if(path==='/api/predictions')json={predictions:[]};
  if(path==='/api/predictions/runs/active')json={job:null,jobs:[]};
  if(path==='/api/predictions/attention')json={checkedAt:'2026-12-20T08:00:00Z',watched:0,items:[]};
  if(path==='/api/predictions/subjects')json={subjects:/harbour council/i.test(url.searchParams.get('q')||'')?[council]:[]};
  if(path==='/api/predictions/light-outlook')paid.push(path);
  if(path==='/api/predictions/run'){const body=route.request().postDataJSON();runs.push(body);
   json=body.dryRun?{status:'dry_run',packId:'pack',modelCalls:0,comparables:[],plan:['Evidence pack: 2 members known now, 0 excluded']}:{jobId:'job',status:'running',step:'predict',steps:[{step:'bind',at:new Date().toISOString()}],startedAt:new Date().toISOString(),model:'fixture-model',question:{text:body.question.text,horizon:body.question.horizon}};}
  if(path==='/api/predictions/runs/job')json={jobId:'job',status:'running',step:'predict',steps:[{step:'bind',at:new Date().toISOString()}],startedAt:new Date().toISOString(),model:'fixture-model',question:{text:runs.at(-1)?.question.text,horizon:runs.at(-1)?.question.horizon}};
  return route.fulfill({json});});
 await page.setViewportSize({width:1440,height:900});
 await page.goto('/dashboard/predictions');
 return {runs,paid,question:page.getByRole('textbox',{name:'Question'})};
}

test('A written question alone is enough to predict',async({page})=>{
 const {runs,paid,question}=await fixture(page);
 const predict=page.getByRole('button',{name:'Predict',exact:true});
 await expect(predict).toBeDisabled();
 await question.fill(`Will the Harbour Council agree on the tunnel plan by ${said}?`);
 await expect(page.getByRole('button',{name:'About Harbour Council'})).toBeVisible();
 await expect(page.getByRole('button',{name:'The answer is: Yes or No'})).toBeVisible();
 await expect(page.getByRole('button',{name:/^Settles by/})).toContainText(String(Number(iso.slice(8))));
 // Both answers say what settles them before anything runs, and the question outlives a look at another section.
 await expect(page.getByRole('list',{name:'Outcomes'}).getByRole('listitem')).toHaveCount(2);
 await page.getByRole('button',{name:/^Your predictions/}).click();await page.getByRole('button',{name:'Ask',exact:true}).click();
 await expect(question).toHaveValue(/tunnel plan/);
 expect(runs,'nothing ran before the press').toEqual([]);
 await predict.click();
 await expect(page.getByRole('heading',{name:'Predicting…'})).toBeVisible();
 await expect(page.locator('.predictions-progress-question')).toContainText('tunnel plan');
 const asked=runs.at(-1);
 expect(asked.dryRun).toBe(false);expect(asked.model).toBe('fixture-model');
 expect(asked.question.subjectId).toBe('council');expect(asked.question.horizon.slice(0,10)).toBe(iso);
 expect(asked.question.outcomes.map((item:any)=>[item.id,item.label,item.criterion.length>20])).toEqual([['yes','Yes',true],['no','No',true]]);
 expect(paid).toEqual([]);
});

test('Names in the question become its answers, and an unknown subject is asked for',async({page})=>{
 const {runs,question}=await fixture(page);
 await question.fill(`Who will win the final on ${said}, Northside or Eastgate?`);
 const answers=page.getByRole('list',{name:'Outcomes'});
 await expect(answers.getByLabel('Outcome 1 name')).toHaveValue('Northside');
 await expect(answers.getByLabel('Outcome 2 name')).toHaveValue('Eastgate');
 await expect(answers.getByLabel('Outcome 3 name')).toHaveValue('None of these');
 await page.getByRole('button',{name:'Check evidence'}).click();
 await expect(page.getByRole('alert')).toContainText('Choose what the question is about.');
 await expect(page.getByRole('textbox',{name:'Find the subject'})).toBeVisible();
 expect(runs).toEqual([]);
});

test('A coming result starts a complete question with its limit and its day',async({page})=>{
 const {question}=await fixture(page);
 await page.getByRole('region',{name:'Ask about coming results'}).getByRole('button',{name:/Example/}).click();
 await expect(question).toHaveValue(/Example \(EXMP\) report more than \$1\.28127 a share/);
 await expect(page.getByLabel('Outcome 1 is settled when')).toHaveValue(/above \$1\.28127 a share/);
 await expect(page.getByLabel('Outcome 2 is settled when')).toHaveValue(/\$1\.28127 or lower/);
 await page.getByRole('button',{name:'Start again'}).click();
 await expect(question).toHaveValue('');
});

test('A story of today that Memory does not hold yet gives its own reports to the prediction',async({page})=>{
 await fixture(page);
 const report=(id:string,source:string,title:string)=>({id,title,source,link:`https://example.test/${id}`,url:`https://example.test/${id}`,image:'/fixture.png',contentSnippet:title,pubDate:new Date().toISOString(),category:'world',tags:[]});
 const reports=[report('a','Harbour Wire','Harbour council opens the final round of the tunnel talks'),report('b','Coast Daily','Tunnel talks enter their last week')];
 await page.route('**/api/news/feed?**',route=>route.fulfill({json:{articles:[report('c','City Post','A quiet day at the market'),...reports],analysis:{clusters:[{articleIds:['c'],sourceCount:1},{articleIds:['a','b'],sourceCount:2}]}}}));
 await page.route('**/api/predictions/story-context',route=>route.fulfill({json:{storyTitle:reports[0].title,articles:[],subjects:[],unsaved:reports.map(item=>item.link)}}));
 await page.route('**/fixture.png',route=>route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#345"/></svg>'}));
 await page.reload();
 const stories=page.getByRole('region',{name:'Ask about a story of today'}).getByRole('button');
 await expect(stories.first(),'the story with the most reports is first').toContainText('2 reports');
 await stories.first().click();
 const list=page.getByRole('region',{name:'What it will read'});
 await expect(list).toContainText('2 of 2');
 for(const item of reports)await expect(list.getByRole('checkbox',{name:`Use ${item.title}`})).toBeChecked();
 await expect(page.getByRole('region',{name:'From the story'})).not.toContainText('0 articles');
});

test('A prediction goes to the Recycle Bin from its card and from its page, and Undo brings it back',async({page})=>{
 await fixture(page);
 const horizon=new Date(Date.now()+20*86_400_000).toISOString(),yes={id:'yes',label:'Yes',criterion:'',resolvingSourceKind:'report'},no={...yes,id:'no',label:'No'};
 const kept=['Will the harbour open again before spring?','Will the council pass the budget this month?'].map((question,index)=>({predictionId:`p${index}`,recordIds:[`record-${index}`,...(index?['record-1-before']:[])],question,horizon,answers:[{id:'yes',label:'Yes',value:.7},{id:'no',label:'No',value:.3}],subjectId:'council',subjectLabel:'Harbour Council',about:['Harbour Council'],status:'committed',outcome:'yes',outcomeLabel:'Yes',band:'moderate',probability:.7,createdAt:new Date().toISOString(),resolved:null,available:true,supersededBy:null}));
 const trash=new Set<string>(),moves:string[][]=[];
 await page.route('**/api/predictions',route=>route.fulfill({json:{predictions:kept.filter(item=>!trash.has(item.recordIds[0]))}}));
 await page.route('**/api/predictions/p1',route=>route.fulfill({json:{status:'available',predictionId:'p1',recordId:'record-1',recordIds:kept[1].recordIds,about:['Harbour Council'],history:[],supersededBy:null,resolved:null,newEvidence:{count:0,items:[]},pack:null,recommendations:[],
  prediction:{status:'committed',question:{text:kept[1].question,horizon,outcomes:[yes,no]},outcome:'yes',probabilities:{yes:.7,no:.3},argument:'The council agreed on the main points. The vote is on the agenda.',citations:[],band:'moderate',cutoff:new Date().toISOString(),model:'fixture-model',subjectId:'council',subjectLabel:'Harbour Council',critic:[]}}}));
 await page.route('**/api/world-memory/saved-records/trash',route=>{const body=route.request().postDataJSON();expect(body.confirm).toBe(true);moves.push(body.objectIds);body.objectIds.forEach((id:string)=>trash.add(id));return route.fulfill({json:{moved:body.objectIds.map((id:string)=>({sourceId:`source:${id}`,title:id})),files:0,kept:[]}});});
 await page.route('**/api/world-memory/restorable-records/restore',route=>{const ids=(route.request().postDataJSON().ids as string[]).map(id=>id.replace('source:',''));ids.forEach(id=>trash.delete(id));return route.fulfill({json:{restored:ids.length,refused:[],more:false}});});
 await page.reload();
 await page.getByRole('navigation',{name:'Predictions sections'}).getByRole('button',{name:/^Your predictions/}).click();
 const card=page.getByRole('button',{name:`Delete “${kept[0].question}”`}),said=page.locator('.predictions-removed');
 await expect(card).toBeVisible();await page.screenshot({path:test.info().outputPath('predictions-list-delete.png')});
 await card.click();await expect(said).toContainText('is in the Recycle Bin');await expect(card).toHaveCount(0);await page.screenshot({path:test.info().outputPath('predictions-list-undo.png')});
 await said.getByRole('button',{name:'Undo'}).click();await expect(card).toBeVisible();await expect(said).toHaveCount(0);
 // From its page: the earlier version goes along, and the list shows what is left.
 await page.locator('.predictions-list-item').filter({hasText:kept[1].question}).click();
 await expect(page.getByRole('heading',{name:kept[1].question})).toBeVisible();await page.screenshot({path:test.info().outputPath('prediction-page-delete.png')});
 await page.getByRole('button',{name:'Delete this prediction'}).click();
 await expect(said).toContainText(kept[1].question);await expect(card).toBeVisible();await expect(page.locator('.predictions-list-item')).toHaveCount(1);
 expect(moves).toEqual([['record-0'],['record-1','record-1-before']]);
});

test('The pricing panel reviews one edition through resize, expiry, retry and detachment',async({page})=>{
 const {runs,paid}=await fixture(page);
 await page.goto('/dashboard');
 const start=new Date('2026-12-18T21:50:00Z');
 await page.setViewportSize({width:1680,height:1200});
 await page.clock.install({time:start});
 const times:number[]=[];
 for(let at=Date.parse('2025-12-19T15:00:00Z');at<start.getTime();at+=86400000){
  if(isTradingDay(new Date(at).toISOString().slice(0,10)))times.push(at/1000);
 }
 let seed=63,value=22;
 const prices=times.map(()=>{seed=(seed*16807)%2147483647;value+=(seed/2147483647-.475)*.42;return +value.toFixed(3);});
 const closes=prices.map(item=>+(item+23.212-prices.at(-1)!).toFixed(3));
 let reads=0,commits=0;
 await page.route('**/api/predictions/price-history**',route=>{
  if(new URL(route.request().url()).pathname.endsWith('preview')){
    reads++;
    const stamp=start.getTime()+(reads-1)*300010;
    return route.fulfill({json:{times,closes,symbol:'TEST',calendar:'us-equity',
     edition:String(reads).repeat(64),currency:'USD',source:'Synthetic daily series',retrievedAt:new Date(stamp).toISOString(),expiresAt:stamp+300000,
     zone:'America/New_York',exchange:'NMS',mic:'XNAS',from:times[0]-5000,to:Math.floor(stamp/1000)}});
  }
  commits++;return route.fulfill({status:409,json:{error:'Not committed in a preview'}});
 });
 await page.evaluate(async()=>{
   const path='/src/store/useAppStore.ts';
   const {useAppStore}=await import(/* @vite-ignore */ path);
   useAppStore.getState().openWindow('predictions','Predictions',{
     draftQuestion:'Will Example (TEST) close above $23.427 on the settle date?',draftHorizon:'2026-12-25',
     price:{symbol:'TEST',currency:'USD',level:23.427,thresholdVersion:1},
     draftOutcomes:[
       {id:'yes',label:'Yes',criterion:'The closing price of TEST on the settle date (or the last trading day before it) is above $23.427.',resolvingSourceKind:'reported closing price'},
       {id:'no',label:'No',criterion:'That closing price is $23.427 or lower.',resolvingSourceKind:'reported closing price'}
     ]
   },{width:1340,height:1090});
 });
 const panel=page.getByRole('region',{name:'Price history'});
 await expect(panel).toContainText('Synthetic daily series');
 await expect(panel).toContainText('2026-12-24 close');
 await expect(panel).toContainText('4 trading days');
 const share=panel.locator('.predictions-price-share strong');
 await expect.poll(()=>share.evaluate(element=>element.clientHeight<35&&element.scrollWidth<=element.clientWidth+1)).toBeTruthy();
 await panel.evaluate(element=>element.scrollIntoView({block:'end'}));
 if(process.env.GE_SHOTS)await page.screenshot({path:process.env.GE_SHOTS+'/prediction-prices.png'});
 await page.setViewportSize({width:940,height:720});
 await expect.poll(()=>panel.evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);
 const line=panel.getByRole('group',{name:/TEST daily closes/});
 await line.focus();await page.keyboard.press('ArrowRight');
 await expect(line.getByRole('status')).toContainText('Close on');
 await page.keyboard.press('Escape');
 await expect(line.getByRole('status')).toHaveCount(0);
 await page.clock.fastForward(300010);
 await expect(panel).toContainText('expired');
 await expect(panel).not.toContainText('Synthetic daily series');
 expect(reads).toBe(1);
 await panel.getByRole('button',{name:'Refresh daily closes'}).click();
 await expect(panel).toContainText('Synthetic daily series');
 await page.getByRole('textbox',{name:'Question',exact:true}).fill('Will the company announce a deal?');
 await expect(page.getByText(/previous price calculation is detached/)).toBeVisible();
 await expect(panel).toHaveCount(0);
 expect(reads).toBe(2);
 expect(commits).toBe(0);expect(runs).toHaveLength(0);expect(paid).toHaveLength(0);
});
