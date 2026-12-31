import {test,expect} from '@playwright/test';
test('failed Neural visual keeps qualified retrieved records usable without certifying the unfinished answer',async({page},info)=>{
  await page.route('**/api/**',route=>{
    const path=new URL(route.request().url()).pathname;
    if(!path.startsWith('/api/'))return route.continue();
    if(path.endsWith('/goal'))return route.fulfill({json:{goal:null}});
    if(path.endsWith('/feed/run'))return route.fulfill({contentType:'application/x-ndjson',body:[{type:'started',runId:'fixture'},{type:'citation',citation:{id:'C1',provider:'memory',remoteId:'record-a',title:'Inspected fictional record'}},{type:'view',view:{version:1,surface:'neural',revision:1,capturedAt:Date.now(),truncated:false,note:'Synthetic inspected record; no completed model synthesis.',nodes:[{id:'record-a',citationId:'C1',label:'Inspected fictional record',detail:'This bounded fixture was retrieved before a synthetic visual timeout.',kind:'document',status:'unreviewed'}],edges:[],points:[]}},{type:'completed',runId:'fixture',state:'failed',answer:'',error:'Synthetic visual generation deadline reached; source receipts retained.'}].map(event=>JSON.stringify(event)).join('\n')+'\n'});
    if(path.endsWith('/neural/read'))return route.fulfill({json:{object:{id:'record-a',description:'Full fictional record',reviewStatus:'unreviewed',epistemicClass:'asserted_claim'},peers:[{id:'record-a'}],graphRevision:1}});
    return route.fulfill({json:{engines:[{id:'codex',installed:true,authenticated:true,models:[{id:'fixture',name:'Fixture',efforts:['low']}]}],scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}},projects:[],conversations:[],enabled:false,text:''}});
  });
  await page.setViewportSize({width:1550,height:1050});await page.goto('/tests/e2e/fixtures/feed-research.html?neural&clean');await page.getByRole('button',{name:'Expand research chat',exact:true}).click();
  const question=page.getByRole('textbox',{name:'Research question'});await question.fill('Inspect the fictional source');await page.getByRole('button',{name:'Run research',exact:true}).click();
  const recovery=page.getByRole('region',{name:'Retrieved evidence after an incomplete answer'});await expect(recovery).toBeVisible();await expect(page.getByRole('alert')).toContainText('Synthetic visual generation deadline');
  await recovery.getByRole('button',{name:'Select record: Inspected fictional record',exact:true}).click();
  await question.fill('Keep my recovery follow-up');await recovery.getByRole('button',{name:'Inspect source',exact:true}).click();await expect(page.getByRole('dialog',{name:'Memory citation',exact:true})).toContainText('Full fictional record');
  await page.getByRole('dialog',{name:'Memory citation',exact:true}).getByRole('button',{name:'Close',exact:true}).click();await expect(question).toHaveValue('Keep my recovery follow-up');await page.screenshot({path:info.outputPath('retrieved-record-survives-visual-timeout.png')});
});
