import { expect, test } from '@playwright/test';
const project={id:'053d9a60-b20b-4ef5-92da-12aaf9ac09bb',name:'Synthetic inquiry',workspace:'Intel Search'};
test('retained analysis and related Memory can be selected, persisted, inspected and disabled in investigation state',async({page},info)=>{
  await page.setViewportSize({width:1600,height:1000});
  await page.addInitScript(()=>localStorage.setItem('intel-evidence-panel-open','true'));
  let chat:any={id:'46b272bc-0341-4933-88c9-c4c89b717e6c',projectId:project.id,title:'Harbor inquiry fixture',summary:'',turns:[],updatedAt:'2026-10-21T12:00:00Z'};
  let runs=0,searches=0,conflict=false;
  const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/api/**',async route=>{
    const path=new URL(route.request().url()).pathname;
    if(path.endsWith('/feed/run')){
      runs++;const request=route.request().postDataJSON();
      const trace={id:'retained',tool:'unified_memory',state:'completed',summary:'Saved unreviewed analysis',memoryObjectId:'analysis-1',itemCount:1};
      chat={...chat,turns:[...chat.turns,{id:request.requestKey,engine:'codex',model:'fixture',question:request.question,answer:'Synthetic Harbor finding.',state:'completed',citations:[],traces:[trace]}]};
      return route.fulfill({contentType:'application/x-ndjson',body:[{type:'trace',trace},{type:'completed',runId:'fixture',state:'completed',answer:'Synthetic Harbor finding.'}].map(event=>JSON.stringify(event)).join('\n')+'\n'});
    }
    if(path.endsWith('/investigation')){
      if(conflict)return route.fulfill({status:409,json:{error:'Changed investigation'}});
      const state=route.request().postDataJSON();expect(state.revision).toBe(chat.investigation?.revision||0);
      chat={...chat,investigation:{...state,revision:state.revision+1}};return route.fulfill({json:chat});
    }
    if(path.endsWith('/context-search')){searches++;return route.fulfill({json:{sources:[{id:'source-2',remoteId:'source-2',provider:'memory',title:'Harbor authority observation',excerpt:'Synthetic source observation from another app.'}],nextOffset:null,nextCursor:null,graphRevision:9}});}
    if(path.endsWith('/memory/read')){const {id}=route.request().postDataJSON();return route.fulfill({json:{object:{id,displayLabel:id==='analysis-1'?'Harbor inspection question':'Harbor authority observation',description:'Synthetic retained context; no independent corroboration.',reviewStatus:'unreviewed',epistemicClass:id==='analysis-1'?'model_inference':'observed_evidence'},peers:[],graphRevision:9,textPage:{offset:0,end:'Synthetic retained context; no independent corroboration.'.length,total:'Synthetic retained context; no independent corroboration.'.length,nextOffset:null,revision:'a'.repeat(64)}}});}
    if(path.endsWith('/conversations'))return route.fulfill({json:route.request().method()==='GET'?{projects:[project],conversations:[chat]}:chat});
    if(path.includes('/conversations/'))return route.fulfill({json:chat});
    return route.fulfill({json:{engines:[{id:'codex',installed:true,authenticated:true,models:[{id:'fixture',name:'Fixture',efforts:['low'],defaultEffort:'low'}]}],scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}},text:'',enabled:false,items:[],servers:[],tools:[],automations:[]}});
  });
  await page.goto('/tests/e2e/fixtures/intel-search.html');
  const composer=page.getByLabel('Research question',{exact:true});await composer.fill('Harbor inspection question');await page.getByRole('button',{name:'Run research',exact:true}).click();
  const rail=page.getByRole('complementary',{name:'Investigation state'});await rail.getByRole('tab',{name:'Source evidence · 1',exact:true}).click();
  const memory=rail.getByRole('region',{name:'Shared investigation Memory'});
  await expect(memory).toContainText('Retained analysis · unreviewed model output');expect(searches).toBe(0);
  await memory.getByRole('button',{name:'Use in this investigation',exact:true}).click();
  const analysis=memory.getByRole('checkbox',{name:'Use Harbor inspection question in research',exact:true});await expect(analysis).toBeChecked();
  await composer.fill('Unsent investigation follow-up');
  await memory.getByRole('button',{name:'Find shared Memory',exact:true}).click();await memory.getByLabel('Search shared investigation Memory').fill('Harbor authority');await memory.getByRole('button',{name:'Search Memory',exact:true}).click();
  await memory.getByRole('button',{name:'Use in this investigation',exact:true}).click();
  const source=memory.getByRole('checkbox',{name:'Use Harbor authority observation in research',exact:true});await expect(source).toBeChecked();
  await analysis.click();await expect(analysis).not.toBeChecked();await expect(memory).toContainText('1/8 selected for research');
  expect(chat.investigation.annotations).toHaveLength(2);expect(chat.investigation.annotations[0].useForResearch).toBe(false);expect(chat.investigation.annotations[1].context.textRevision).toBe('a'.repeat(64));
  await memory.getByRole('button',{name:'Harbor authority observation',exact:true}).first().click();
  const viewer=page.getByRole('dialog',{name:'Memory citation'});await expect(viewer).toContainText('observed_evidence');await viewer.getByRole('button',{name:'Add to investigation',exact:true}).click();const addMenu=page.getByRole('dialog',{name:'Add to investigation'});await expect(addMenu.getByRole('button',{name:'Pin to a research chat…',exact:true})).toBeVisible();await page.keyboard.press('Escape');await expect(addMenu).toHaveCount(0);await viewer.getByRole('button',{name:'Close memory citation',exact:true}).click();
  await expect(composer).toHaveValue('Unsent investigation follow-up');expect(runs).toBe(1);expect(searches).toBe(1);
  conflict=true;await source.click();await expect(rail.getByRole('alert')).toContainText('Refresh the investigation, then try again.');await expect(source).toBeChecked();conflict=false;
  await rail.getByRole('button',{name:'Refresh investigation',exact:true}).click();
  await expect(rail.getByRole('alert')).toHaveCount(0);
  await memory.getByRole('button',{name:'Find shared Memory',exact:true}).click();
  await memory.scrollIntoViewIfNeeded();
  await page.screenshot({path:info.outputPath('synthetic-investigation-shared-memory.png')});
  await page.reload();await rail.getByRole('tab',{name:'Source evidence · 2',exact:true}).click();await expect(source).toBeChecked();await expect(analysis).not.toBeChecked();expect(runs).toBe(1);expect(searches).toBe(1);
  await page.setViewportSize({width:1100,height:900});
  // The evidence stays beside the chat as long as the window has room for both; the button would close it.
  const evidence=page.getByRole('button',{name:'Evidence',exact:true});if(await evidence.getAttribute('aria-expanded')!=='true')await evidence.click();
  await expect(rail).toBeVisible();await expect(source).toBeVisible();
  await page.screenshot({path:info.outputPath('synthetic-investigation-shared-memory-narrow.png')});
  expect(errors).toEqual([]);
});
