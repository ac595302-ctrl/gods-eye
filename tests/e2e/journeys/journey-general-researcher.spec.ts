import {expect,test,type Page} from '@playwright/test';

// Scenario 5, whole journey on the real app: a note is saved to Unified Memory, found in
// Unified Files, sent to Intel Search as scoped context without a run, and becomes the
// cited source of a Report Studio report that survives a reload. Only the engine status
// and the report's model run are simulated; no network or paid call is made.
const project={id:'b245b85a-a170-46ca-ae4c-b4e2bb490891',name:'Reports',workspace:'Report Studio'};
const chatId='a0aa7ddc-0ea2-4372-a4e3-3e781becf4d7';
async function isolateResearch(page:Page,state:{runs:number;answer?:string;citation?:any}){
 await page.route('**/*',route=>{const url=new URL(route.request().url());return ['127.0.0.1','localhost'].includes(url.hostname)?route.fallback():route.abort();});
 await page.route('**/api/connectors/research/engines',route=>route.fulfill({json:{engines:[{id:'codex',installed:true,authenticated:true,models:[{id:'fixture',name:'Fixture',efforts:['low']}]}],scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}}}}));
 const chat={id:chatId,projectId:project.id,title:'Journey report',summary:'',turns:[] as any[],updatedAt:new Date().toISOString()};
 await page.route('**/api/connectors/research/conversations',route=>route.fulfill({json:route.request().method()==='GET'?{projects:[],conversations:[]}:chat}));
 await page.route('**/api/connectors/research/conversations/**',route=>route.fulfill({json:chat}));
 await page.route('**/api/connectors/research/conversations/projects',route=>route.fulfill({json:project}));
 for(const path of ['**/api/connectors/research/run','**/api/connectors/research/feed/run'])await page.route(path,route=>{
  state.runs++;
  if(!state.answer)return route.fulfill({status:503,json:{error:'No run expected at this step'}});
  const input=route.request().postDataJSON();
  chat.turns.push({id:input.requestKey,engine:'codex',model:'fixture',question:input.question,answer:state.answer,state:'completed',traces:[],citations:[state.citation]});
  return route.fulfill({contentType:'application/x-ndjson',body:JSON.stringify({type:'citation',citation:state.citation})+'\n'+JSON.stringify({type:'completed',runId:'journey',state:'completed',answer:state.answer})+'\n'});
 });
}

test('journey: general researcher turns a saved note into scoped research and a cited report that survives reload',async({page,request})=>{
 const state:{runs:number;answer?:string;citation?:any}={runs:0};
 await isolateResearch(page,state);
 await page.setViewportSize({width:1500,height:950});
 const title='Journey harbor crane note';

 // 1. Note -> Unified Memory (real server).
 await page.goto('/dashboard/notepad');
 await page.getByRole('button',{name:'Note',exact:true}).first().click();
 await page.getByPlaceholder('Note title').fill(title);
 await page.getByPlaceholder(/Write here, or paste/).fill('Crane seven was reported idle during the synthetic inspection on 3 November.');
 const accepted=page.waitForResponse(r=>r.url().includes('/api/world-memory/ingest-v2')&&(r.request().postData()||'').includes(title),{timeout:30_000});
 await page.getByRole('button',{name:'Save to Memory',exact:true}).click();
 expect((await accepted).ok()).toBe(true);

 // 2. Found in Unified Files, by the exact canonical record.
 await page.goto('/dashboard/files');
 const search=page.getByLabel('Search your library');
 await search.fill(title);await search.press('Enter');
 await expect(page.getByText(title).first()).toBeVisible({timeout:20_000});
 const found=await(await request.get('/api/world-memory/objects?'+new URLSearchParams({query:title,limit:'5',includeTotal:'0'}))).json();
 const note=found.objects.find((object:any)=>object.displayLabel===title);
 expect(note,'the note is one canonical record').toBeTruthy();

 // 3. The note feeds a scoped Intel Search question; nothing runs.
 await page.goto('/dashboard/notepad');
 await page.getByText(title).first().click();
 await page.getByRole('button',{name:'Intel Search',exact:true}).last().click();
 await expect(page).toHaveURL(/\/dashboard\/intel-search$/);
 await expect(page.locator('.intel-search-foundation').getByRole('textbox',{name:'Research question'})).toHaveValue(/Notepad packet/,{timeout:20_000});
 expect(state.runs,'sending context starts no run').toBe(0);

 // 4. A report cites that exact record and survives a reload.
 state.answer=`# Harbor crane status\n\nCrane seven was idle during the inspection [C1]. The cause is not recorded in the note; that is an open question, not a finding.`;
 state.citation={id:'C1',provider:'memory',remoteId:note.id,title,url:'',author:'Notepad',date:'2026-11-03'};
 await page.goto('/dashboard/report-studio');
 await page.getByRole('textbox',{name:'Research question'}).fill('Brief the harbor crane status from my saved note');
 await page.getByRole('button',{name:'Run research'}).click();
 await expect(page.locator('.studio-ready-report')).toBeVisible({timeout:30_000});
 await page.locator('.studio-ready-report').click();
 await expect(page.locator('.studio-document h1')).toHaveText('Harbor crane status');
 expect(state.runs).toBe(1);
 const saved=async()=>page.evaluate(()=>JSON.parse(localStorage.getItem('gods-eye:report-studio:v1')||'{"state":{"reports":[]}}').state.reports);
 await expect.poll(async()=>(await saved()).length).toBeGreaterThan(0);
 await page.reload();
 const report=(await saved()).find((item:any)=>item.title==='Harbor crane status');
 expect(report,'the report persists across reload').toBeTruthy();
 expect(report.citations.map((citation:any)=>citation.remoteId),'it cites the exact canonical note').toContain(note.id);
 expect(report.answer).toContain('open question, not a finding');
 expect(state.runs,'reopening starts no run').toBe(1);
});
