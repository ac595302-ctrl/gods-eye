import {test,expect} from '@playwright/test';
test('source inspection does not load the graph; a separate explicit click creates a bounded exact-ID neighborhood',async({page},info)=>{
  const graphCalls:any[]=[],errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
  const node=(id:string)=>({id,nodeKey:'object:'+id,sourceId:'fixture-source',label:id==='found-record'?'Discovered research record':'Recorded neighbor',kind:'entity',weight:1,metadata:{canonicalObjectId:id,objectType:'organization'}});
  await page.route('**/api/**',route=>{
    const url=new URL(route.request().url());
    if(url.pathname.endsWith('scene-frame.html'))return route.continue();
    if(url.pathname==='/api/world-memory/revision')return route.fulfill({json:{graphRevision:22}});
    if(url.pathname==='/api/world-memory/status')return route.fulfill({json:{status:{objectCount:2,sourceCount:1,relationCount:1}}});
    if(url.pathname.endsWith('/feed/run'))return route.fulfill({contentType:'application/x-ndjson',body:[{type:'citation',citation:{id:'C1',provider:'memory',remoteId:'found-record',title:'Discovered research record'}},{type:'view',view:{version:1,surface:'neural',revision:22,capturedAt:Date.now(),truncated:false,note:'Fictional bounded qualification',nodes:[{id:'found-record',citationId:'C1',label:'Discovered research record',detail:'A fictional eligible result',status:'unreviewed',kind:'entity'}],edges:[],points:[]}},{type:'completed',runId:'fixture',state:'completed',answer:'The eligible fictional record is available [C1].'}].map(event=>JSON.stringify(event)).join('\n')+'\n'});
    if(url.pathname.endsWith('/neural/read'))return route.fulfill({json:{object:{id:'found-record',description:'Inspected fictional canonical record',reviewStatus:'unreviewed',epistemicClass:'asserted_claim'},peers:[{id:'found-record'}],graphRevision:22}});
    if(url.pathname==='/api/world-memory/graph-v2'){
      const payload=route.request().method()==='POST'?route.request().postDataJSON():Object.fromEntries(url.searchParams);graphCalls.push(payload);
      return route.fulfill({json:{graph:{graphRevision:22,queryFingerprint:'exact-id',policyFingerprint:'investigative',seedNodes:[node('found-record')],contextNodes:[node('recorded-neighbor')],edges:[],counts:{returnedSeeds:1,returnedContext:1,returnedNodes:2,returnedEdges:0,totalMatchingSeeds:1,hasMore:false,supportingSources:1},diagnostics:{integrity:'sparse'},quality:{connectivity:'sparse'}}}});
    }
    if(url.pathname==='/api/world-memory/graph-edges')return route.fulfill({json:{edges:[],graphRevision:22}});
    if(url.pathname.endsWith('/goal'))return route.fulfill({json:{goal:null}});
    return route.fulfill({json:{engines:[{id:'codex',installed:true,authenticated:true,models:[{id:'fixture',name:'Fixture',efforts:['low']}]}],scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}},projects:[],conversations:[],settings:{},entries:[],entities:[],connections:[],sources:[],artifacts:[],runs:[],text:'',enabled:false}});
  });
  await page.setViewportSize({width:1550,height:1050});await page.goto('/tests/e2e/fixtures/neural-audit.html');
  await page.getByRole('button',{name:'Analysis',exact:true}).click();await page.getByRole('button',{name:'Expand research chat',exact:true}).click();
  await page.getByRole('textbox',{name:'Research question'}).fill('Find the fictional eligible research record');await page.getByRole('button',{name:'Run research',exact:true}).click();
  await page.getByRole('button',{name:/^Open source \d+: Discovered research record$/}).click();
  const dialog=page.getByRole('dialog',{name:'Memory citation'});await expect(dialog).toContainText('Inspected fictional canonical record');expect(graphCalls).toHaveLength(0);
  await dialog.getByRole('button',{name:'Open recorded neighborhood in a map',exact:true}).click();
  await expect.poll(()=>graphCalls.length).toBe(1);expect(graphCalls[0].objectIds).toBe('found-record');expect(Number(graphCalls[0].limit)).toBe(100);expect(graphCalls[0].query).toBeUndefined();
  await expect(page.locator('.neural-header-stats').getByText('Nodes',{exact:true}).locator('..')).toHaveText('Nodes2');
  const stored=await page.evaluate(()=>JSON.parse(localStorage.getItem('neural-map-workspaces-v1')!));expect(stored.workspaces.find((item:any)=>item.id===stored.activeId).rootObjectIds).toEqual(['found-record']);
  expect(errors).toEqual([]);await page.screenshot({path:info.outputPath('explicit-citation-neighborhood-map.png')});
});
