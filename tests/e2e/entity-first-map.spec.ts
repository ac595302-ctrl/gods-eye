import { expect,test } from '@playwright/test';
import { showWorkspaceView } from './helpers/neuralMapBar';

test('cold search enters catalog before graph loading and creates an exact-ID neighbour map',async({page},info)=>{
  const calls:any[]=[],researchCalls:any[]=[],errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
  const object={id:'selected-entity',kind:'entity',subtype:'person',displayLabel:'Trump fixture',description:'Synthetic canonical entity, not live personal data.',reviewStatus:'unreviewed',sensitivity:'internal',epistemicClass:'raw_observation',metadata:{},aliases:[],createdAt:'2026-10-08T12:00:00Z',updatedAt:'2026-10-08T12:00:00Z'};
  const node=(id:string,label:string)=>({id,nodeKey:'object:'+id,sourceId:'s',label,kind:'entity',weight:1,metadata:{canonicalObjectId:id,objectType:'person'}});
  await page.route('**/api/**',async route=>{
    const url=new URL(route.request().url());
    if(url.pathname==='/api/world-memory/revision')return route.fulfill({json:{graphRevision:1}});
    if(url.pathname==='/api/world-memory/status')return route.fulfill({json:{status:{objectCount:2,sourceCount:1,relationCount:0}}});
    if(url.pathname==='/api/world-memory/objects')return route.fulfill({json:{objects:[object,{...object,id:'namesake',displayLabel:'Trump namesake fixture'}],relations:[],total:2,hasMore:false,graphRevision:1,policyProfile:'investigative',policyFingerprint:'fixture'}});
    if(url.pathname.startsWith('/api/world-memory/records/'))return route.fulfill({json:{schema:'gods-eye.memory-record/v1',object,sources:[],relations:[],neighbours:[],chunks:[],payloads:[],sourceFiles:[],hierarchy:null,graphRevision:1,analysis:null}});
    if(url.pathname==='/api/world-memory/relations')return route.fulfill({json:{relations:[],total:0,hasMore:false,graphRevision:1}});
    if(url.pathname==='/api/world-memory/graph-v2'){
      const body=route.request().method()==='POST'?route.request().postDataJSON():Object.fromEntries(url.searchParams);
      calls.push(body);const onlyRoot=Number(body.limit)===1;
      return route.fulfill({json:{graph:{graphRevision:1,queryFingerprint:'root',policyFingerprint:'fixture',seedNodes:[node('selected-entity','Trump fixture')],contextNodes:onlyRoot?[]:[node('related','Related fixture')],edges:[],counts:{returnedSeeds:1,returnedContext:onlyRoot?0:1,returnedNodes:onlyRoot?1:2,returnedEdges:0,totalMatchingSeeds:1,hasMore:false,supportingSources:1,seedClassificationExact:true},diagnostics:{integrity:'sparse'},quality:{connectivity:'sparse'}}}});
    }
    if(url.pathname==='/api/world-memory/graph-edges')return route.fulfill({json:{edges:[],graphRevision:1}});
    if(url.pathname.endsWith('/engines'))return route.fulfill({json:{
      engines:[{id:'codex',installed:true,authenticated:true,models:[{id:'fixture',name:'Fixture',efforts:['low']}]}],
      scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}},
    }});
    if(url.pathname.endsWith('/goal'))return route.fulfill({json:{goal:null}});
    if(url.pathname.endsWith('/feed/run')){researchCalls.push(route.request().postDataJSON());return route.fulfill({contentType:'application/x-ndjson',body:JSON.stringify({type:'completed',runId:'root-map-research',state:'completed',answer:'This fictional qualification is bounded to the current entity map.'})+'\n'});}
    return route.fulfill({json:{settings:{},entries:[],entities:[],connections:[],sources:[],projects:[],artifacts:[],runs:[]}});
  });
  await page.goto('/tests/e2e/fixtures/neural-audit.html');
  await expect(page.getByText('Perspectives & tools',{exact:true})).toHaveCount(0);
  for(const label of ['View','Browse library','Map tools','Story','Analysis'])await expect(page.getByRole('button',{name:label,exact:true}).first()).toBeInViewport();
  await page.getByRole('combobox',{name:'Search Neural Map entities, relationships, and evidence'}).fill('Trump');
  expect(calls.length,'Cold typing alone must not fetch an app-wide graph').toBe(0);
  // The catalog view is the shared Library (24 Oct 2026): choosing a record shows it in the record inspector, and
  // "Open this map" (inside Neural Map) opens a map around its exact ID with its recorded neighbours.
  await showWorkspaceView(page,'catalog');
  await page.getByRole('region',{name:'Library results'}).getByRole('button',{name:/^.*Trump fixture/}).first().click();
  const inspector=page.getByRole('complementary',{name:'Selected library record'});
  await expect(inspector.getByRole('heading',{name:'Trump fixture'})).toBeVisible();
  const show=inspector.getByRole('button',{name:'Open this map',exact:true});await expect(show).toBeInViewport();
  await page.screenshot({path:info.outputPath('entity-first-cold-catalog.png')});
  await show.click();
  await expect.poll(()=>calls.length).toBe(1);
  expect(calls[0].objectIds).toBe('selected-entity');expect(calls[0].query||'').toBe('');
  await expect(page.locator('.neural-header-stats').getByText('Nodes',{exact:true}).locator('..')).toHaveText('Nodes2');
  // A map of the record alone (no neighbours) opens from its link and is kept as its own workspace.
  const persisted=await page.evaluate(()=>JSON.parse(localStorage.getItem('neural-map-workspaces-v1')!));
  await page.goto('/tests/e2e/fixtures/neural-audit.html?initial=selected-entity&neighbors=0');
  await expect(page.locator('.neural-header-stats').getByText('Node',{exact:true}).locator('..')).toHaveText('Node1');
  const restored=await page.evaluate(()=>JSON.parse(localStorage.getItem('neural-map-workspaces-v1')!));
  const rootMap=restored.workspaces.find((item:any)=>item.id===restored.activeId);expect(rootMap.rootObjectIds).toEqual(['selected-entity']);expect(rootMap.includeNeighbours).toBe(false);
  expect(restored.workspaces.length).toBeLessThanOrEqual(persisted.workspaces.length+1);
  expect(Number(calls.at(-1).limit)).toBe(1);expect(calls.at(-1).objectIds).toBe('selected-entity');
  await page.getByRole('button',{name:'Analysis',exact:true}).click();await page.getByRole('textbox',{name:'Research question'}).fill('Read the current fictional entity-map record');await page.getByRole('button',{name:'Run research',exact:true}).click();
  await expect.poll(()=>researchCalls.length).toBe(1);expect(researchCalls[0].neuralScope.objectIds).toEqual(['selected-entity']);expect(researchCalls[0].neuralScope.sourceIds).toBeUndefined();
  expect(errors).toEqual([]);await page.screenshot({path:info.outputPath('entity-first-root-only.png')});
});
