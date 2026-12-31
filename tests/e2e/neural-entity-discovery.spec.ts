import {test,expect} from '@playwright/test';
import { loadMap, mapTool, openBuild } from './helpers/neuralMapBar';
test('an alias on the visible map reloads the same canonical entity neighborhood and preserves provenance',async({page})=>{
 const requests:any[]=[];
 await page.addInitScript(()=>localStorage.setItem('neural-map-workspaces-v1',JSON.stringify({activeId:'fixture-map',workspaces:[{id:'fixture-map',name:'Fixture scoped map',isIsolated:false,sourceIds:[],provenance:{app:'global-feed',topic:'politics'}}]})));
 await page.route('**/api/**',route=>{
  const url=new URL(route.request().url());
  if(url.pathname==='/api/world-memory/discovery')return route.fulfill({json:{topics:[],records:[{id:'person-a',label:'Donald Trump',kind:'entity',basis:'entity name or alias',description:'Synthetic alias fixture'}],hasMore:false}});
  if(url.pathname==='/api/world-memory/revision')return route.fulfill({json:{graphRevision:1}});
  if(url.pathname==='/api/world-memory/status')return route.fulfill({json:{status:{objectCount:3,sourceCount:1,relationCount:2}}});
  if(url.pathname==='/api/world-memory/graph-edges')return route.fulfill({json:{edges:[],graphRevision:1}});
  if(url.pathname==='/api/world-memory/graph-v2'){
   const body=route.request().method()==='POST'?route.request().postDataJSON():Object.fromEntries(url.searchParams);
   if(typeof body.objectIds==='string')body.objectIds=body.objectIds.split(',');
   if(typeof body.provenance==='string')body.provenance=JSON.parse(body.provenance);
   requests.push(body);
   const nodes=[{id:'person-a',nodeKey:'object:person-a',kind:'entity',label:'Donald Trump',weight:.7,metadata:{canonicalObjectId:'person-a',objectType:'person',sourceCount:1}}];
   return route.fulfill({json:{graph:{graphRevision:1,seedNodes:nodes,contextNodes:[],edges:[],counts:{returnedSeeds:1,returnedContext:0,returnedNodes:1,returnedEdges:0,totalMatchingSeeds:1,hasMore:false,supportingSources:1,seedClassificationExact:true},diagnostics:{integrity:'sparse'},quality:{connectivity:'sparse'}}}});
  }
  return route.fulfill({json:{settings:{},entries:[],entities:[],connections:[],sources:[],projects:[],artifacts:[],runs:[]}});
 });
 await page.goto('/tests/e2e/fixtures/neural-audit.html');
 await loadMap(page).click();
 await expect.poll(()=>requests.length).toBe(1);
 const search=page.getByRole('combobox',{name:'Search Neural Map'});
 for(const [index,alias] of ['Donald Trump','Trump'].entries()){
  await search.fill(alias);
  await page.getByRole('option').filter({hasText:'Matched name or alias'}).first().click();
  await expect.poll(()=>requests.filter(request=>request.objectIds?.[0]==='person-a').length).toBe(index+1);
  const current=requests.at(-1);expect(current.objectIds).toEqual(['person-a']);expect(current.provenance).toEqual({app:'global-feed',topic:'politics'});expect(current.query).toBeUndefined();
 }
});

function fixtureGraph(ids:string[]){return {graph:{graphRevision:1,seedNodes:ids.map(id=>({id,nodeKey:'object:'+id,kind:'entity',label:id==='trump'?'Donald Trump':id==='musk'?'Elon Musk':'Other evidence',weight:.5,metadata:{canonicalObjectId:id,objectType:'person'}})),contextNodes:[],edges:[],counts:{returnedSeeds:ids.length,returnedContext:0,returnedNodes:ids.length,returnedEdges:0,totalMatchingSeeds:ids.length,hasMore:false,supportingSources:1,seedClassificationExact:true}}};}
async function routeSearchFixture(page:any,reads:any[]){await page.route('**/api/**',(route:any)=>{
 const url=new URL(route.request().url());
 if(url.pathname==='/api/world-memory/discovery')return route.fulfill({json:{topics:[],records:[{id:'article',label:'Elon Musk backs a proposal',kind:'evidence',basis:'record text',description:''},{id:'musk',label:'Elon Musk',kind:'entity',subtype:'person',basis:'entity name or alias',description:''}],hasMore:false}});
 if(url.pathname==='/api/world-memory/graph-v2'){const input=route.request().postDataJSON()||Object.fromEntries(url.searchParams);if(typeof input.objectIds==='string')input.objectIds=input.objectIds.split(',');for(const key of ['selections','provenance'])if(typeof input[key]==='string')input[key]=JSON.parse(input[key]);reads.push(input);return route.fulfill({json:fixtureGraph(input.provenance?.apps?.length===0?[]:input.objectIds||input.selections?.map((s:any)=>s.objectId).filter(Boolean)||['trump','musk','other'])});}
 // Build rechecks read access for the records it shows (2ea57b3a). Only this fixture's own records are granted, so the
 // exact access check stays exercised; any other id is refused.
 if(url.pathname==='/api/world-memory/handoff'){const records=(route.request().postDataJSON()?.records||[]) as Array<{objectId:string}>;
  return records.every(item=>['trump','musk','other','article'].includes(item.objectId))?route.fulfill({json:{items:records}}):route.fulfill({status:404,json:{error:'unknown record'}});}
 if(url.pathname==='/api/world-memory/graph-edges')return route.fulfill({json:{edges:[],graphRevision:1}});
 if(url.pathname==='/api/world-memory/revision')return route.fulfill({json:{graphRevision:1}});
 if(url.pathname==='/api/world-memory/flow-summary')return route.fulfill({json:{flows:[{app:'global-feed',sources:3,kind:'news'},{app:'analytics',sources:2,kind:'file'}]}});
 if(url.pathname==='/api/world-memory/library/origins')return route.fulfill({json:{origins:['global-feed','analytics'],counts:{'global-feed':3,analytics:2},next:null}});
 if(url.pathname==='/api/world-view/sources')return route.fulfill({json:{records:[],next:null}});
 return route.fulfill({json:{settings:{},status:{graphRevision:1},records:[],entries:[],entities:[],connections:[],sources:[],projects:[],artifacts:[],runs:[]}});
});}

test('Enter keeps typed words; only deliberate keyboard navigation opens a record',async({page})=>{
 const reads:any[]=[];await routeSearchFixture(page,reads);await page.goto('/tests/e2e/fixtures/neural-audit.html');
 const search=page.getByRole('combobox',{name:'Search Neural Map entities, relationships, and evidence'});
 await loadMap(page).click();await expect(page.locator('.neural-header-stats')).toContainText('Nodes3');
 await search.fill('Elon Musk');await expect(page.getByRole('option').filter({hasText:'Elon Musk backs a proposal'})).toBeVisible();
 expect(reads).toHaveLength(1);await expect(page.locator('.neural-header-stats')).toContainText('Nodes3');
 await search.press('Enter');await expect.poll(()=>reads.at(-1)?.query).toBe('text:Elon Musk');expect(reads.at(-1).objectIds).toBeUndefined();await expect(search).toHaveValue('Elon Musk');
 await search.fill('Elon');await expect(page.getByRole('option').filter({hasText:'Elon Musk backs a proposal'})).toBeVisible();await search.press('ArrowDown');await search.press('Enter');await expect.poll(()=>reads.at(-1)?.objectIds?.[0]).toBe('article');
});

test('Compare has an explicit draft; clearing and replacing a saved entity focus removes hidden roots',async({page},info)=>{
 const reads:any[]=[];await page.addInitScript(()=>{if(!localStorage.getItem('neural-map-workspaces-v1'))localStorage.setItem('neural-map-workspaces-v1',JSON.stringify({activeId:'person-map',workspaces:[{id:'primary',name:'Primary Map',sourceIds:[]},{id:'person-map',name:'Donald Trump map',rootObjectIds:['trump'],isIsolated:true,sourceIds:[]}]}));});
 await routeSearchFixture(page,reads);await page.setViewportSize({width:1100,height:950});await page.goto('/tests/e2e/fixtures/neural-audit.html');
 const chip=page.getByLabel('Map comparison selection');await expect(chip).toContainText('Donald Trump');
 await page.getByRole('button',{name:'Select multiple records and topics'}).click();const panel=page.getByRole('dialog',{name:'Compare map scopes'});await expect(panel.getByLabel('Comparison draft',{exact:true})).toContainText('Donald Trump');
 await panel.getByRole('button',{name:'Clear selection',exact:true}).click();await panel.getByRole('textbox',{name:'Find comparison scope'}).fill('Elon');
 await expect(panel.getByRole('button').filter({hasText:'Elon Musk backs a proposal'})).toHaveCount(0);await panel.getByRole('button').filter({hasText:'Elon Musk'}).click();await expect(panel.getByLabel('Comparison draft',{exact:true})).toContainText('Elon Musk');
 expect(reads).toHaveLength(1);await page.screenshot({path:info.outputPath('synthetic-compare-person-draft.png')});
 await panel.getByRole('button',{name:'Show connections'}).click();await expect(panel).toHaveCount(0);expect(reads.at(-1).objectIds).toBeUndefined();expect(reads.at(-1).selections).toEqual([{objectId:'musk'}]);await expect(chip).not.toContainText('Donald Trump');
 await page.getByRole('button',{name:'Clear Neural Map search',exact:true}).click();await expect.poll(()=>reads.at(-1)?.selections).toBeUndefined();expect(reads.at(-1).objectIds).toBeUndefined();await expect(chip).toHaveCount(0);
 const workspace=await page.evaluate(()=>JSON.parse(localStorage.getItem('neural-map-workspaces-v1')!).workspaces.find((w:any)=>w.id==='person-map'));expect(workspace.rootObjectIds).toBeUndefined();expect(workspace.name).toBe('Comparison map');
 await page.reload();await expect(chip).toHaveCount(0);expect(reads.at(-1).objectIds).toBeUndefined();
});

test('stacked evidence filters persist and are carried into graph loads and exports',async({page},info)=>{
 const reads:any[]=[];await routeSearchFixture(page,reads);await page.goto('/tests/e2e/fixtures/neural-audit.html');
 await page.getByRole('button',{name:'Filter records',exact:true}).click();
 const panel=page.getByRole('dialog',{name:'Filter Neural Map'});await panel.getByRole('button',{name:'Keywords & dates',exact:true}).click();await panel.getByLabel('Must contain every phrase').fill('Elon Musk, Tesla');await panel.getByLabel('Exclude any phrase').fill('crypto');await panel.getByLabel('Publishers',{exact:true}).fill('Reuters, BBC News');await panel.getByLabel('Any topic',{exact:true}).fill('finance, technology');await panel.getByLabel('Published from').fill('2026-10-01');await panel.getByLabel('Published through').fill('2026-10-23');
 await panel.getByLabel('Must contain every phrase').fill('A,B,C,D,E,F,G,H,I');await expect(panel.getByRole('button',{name:'Apply filters'})).toBeDisabled();await expect(panel.getByRole('alert')).toContainText('up to 8');await panel.getByLabel('Must contain every phrase').fill('Elon Musk, Tesla');
 await page.setViewportSize({width:740,height:950});await panel.getByLabel('Must contain every phrase').click();await page.screenshot({path:info.outputPath('synthetic-stacked-evidence-filters.png')});await panel.getByRole('button',{name:'Apply filters'}).click();
 const filter={containsAll:['Elon Musk','Tesla'],excludes:['crypto'],publishers:['Reuters','BBC News'],topics:['finance','technology'],publishedFrom:'2026-10-01',publishedTo:'2026-10-23'};
 await expect.poll(()=>reads.at(-1)?.provenance).toEqual(filter);await expect(page.getByLabel('Active evidence filters')).toContainText('Publisher: Reuters');
 await page.reload();await expect(page.getByLabel('Active evidence filters')).toContainText('Elon Musk');expect(reads.at(-1).provenance).toEqual(filter);
 const [download]=await Promise.all([page.waitForEvent('download'),mapTool(page,/^Export this map/)]);const fs=await import('node:fs/promises');const exported=JSON.parse(await fs.readFile((await download.path())!,'utf8'));expect(exported.workspace.provenance).toEqual(filter);
 await page.getByRole('button',{name:'Remove containsAll filter Tesla'}).click();await expect.poll(()=>reads.at(-1)?.provenance.containsAll).toEqual(['Elon Musk']);await page.getByRole('button',{name:'Clear filters',exact:true}).click();await expect(page.getByLabel('Active evidence filters')).toHaveCount(0);
});


test('one filter preserves drafts, explicit none, origin selection and the exact Build evidence boundary',async({page},info)=>{
 const reads:any[]=[];await routeSearchFixture(page,reads);
 await page.route('**/api/connectors/research/engines**',route=>route.fulfill({json:{scope:{},engines:[{id:'codex',name:'Codex',label:'Codex',installed:true,authenticated:true,health:'healthy',displayOnly:false,disabled:false,models:[{id:'fixture-model',name:'Fixture model',label:'Fixture model',efforts:['low'],defaultEffort:'low'}]}]}}));
 let buildInput:any=null;
 await page.route('**/api/connectors/research/node-scene',route=>{buildInput=route.request().postDataJSON();return route.fulfill({json:{evidence:[],spec:{version:1,title:'Filtered fixture',summary:'Synthetic boundary qualification',space:'abstract',basis:{kind:'illustration',note:'Synthetic render, not evidence.'},groups:[{id:'g',label:'Fixture'}],parts:[],points:[{id:'p',label:'Fixture',group:'g',at:[0,0,0],details:[]}],links:[],arrangements:[{id:'a',label:'Built',description:'Fixture',axes:[{label:'Position'}],layout:'as-built'}]},execution:{route:'codex:fixture',effort:'low',runs:1}}});});
 await page.setViewportSize({width:1100,height:850});await page.goto('/tests/e2e/fixtures/neural-audit.html');
 const nodes=page.locator('.neural-header-stats');await loadMap(page).click();await expect(nodes).toContainText('Nodes3');
 const open=async()=>{await page.getByRole('button',{name:'Filter records',exact:true}).click();return page.getByRole('dialog',{name:'Filter Neural Map'});};
 let panel=await open();await expect(panel.getByText('3 retained sources',{exact:true})).toBeVisible();await panel.getByLabel('Find an app',{exact:true}).fill('Feed');await expect(panel.getByLabel('Include Analytics',{exact:true})).toHaveCount(0);await expect(panel.getByLabel('Include Global Feed & Reader',{exact:true})).toBeChecked();await panel.getByLabel('Find an app',{exact:true}).fill('');await expect(page.getByLabel('Neural workspace view').locator('option[value=sources]')).toHaveCount(0);
 await panel.getByRole('button',{name:'Select none',exact:true}).click();await expect(panel).toContainText('No apps selected');await panel.getByRole('button',{name:'Cancel',exact:true}).click();expect(reads).toHaveLength(1);await expect(nodes).toContainText('Nodes3');
 panel=await open();await panel.getByRole('button',{name:'Select none',exact:true}).click();await panel.getByRole('button',{name:'Apply filters',exact:true}).click();await expect.poll(()=>reads.at(-1)?.provenance).toEqual({apps:[]});await expect(nodes).toContainText('Nodes0');await expect(page.getByLabel('Active evidence filters')).toContainText('No apps selected');
 await page.reload();await expect(page.getByLabel('Active evidence filters')).toContainText('No apps selected');
 panel=await open();await panel.getByRole('button',{name:'Select all',exact:true}).click();await panel.getByLabel('Include Analytics', {exact:true}).uncheck();await panel.getByRole('button',{name:'Apply filters',exact:true}).click();await expect.poll(()=>reads.at(-1)?.provenance).toEqual({apps:['global-feed']});await expect(nodes).toContainText('Nodes3');
 panel=await open();await panel.getByRole('button',{name:'Keywords & dates',exact:true}).click();await panel.getByLabel('Must contain every phrase').fill('bridge');await panel.getByRole('button',{name:'Loaded records',exact:true}).click();await panel.getByLabel('Show Donald Trump',{exact:true}).uncheck();await page.setViewportSize({width:430,height:740});
 for(const label of ['Cancel','Apply filters']){const box=await panel.getByRole('button',{name:label,exact:true}).boundingBox();expect(box!.y).toBeGreaterThanOrEqual(0);expect(box!.y+box!.height).toBeLessThanOrEqual(740);}
 await page.screenshot({path:info.outputPath('synthetic-unified-filter-narrow.png')});await panel.getByRole('button',{name:'Apply filters',exact:true}).click();await expect(nodes).toContainText('Nodes2');
 await page.setViewportSize({width:1500,height:950});const studio=page.getByRole('region',{name:'Build',exact:true});if(!(await studio.getByLabel('What should the nodes build?').isVisible()))await studio.getByRole('button',{name:/^Build/}).click();await openBuild(page);await studio.getByLabel('Use Unified Memory').check();await studio.getByLabel('What should the nodes build?').fill('Build a sourced view of the retained bridge');await studio.getByRole('button',{name:'Build',exact:true}).click();await studio.getByRole('button',{name:'Build scene',exact:true}).click();
 await expect.poll(()=>buildInput?.memoryScope).toEqual({provenance:{apps:['global-feed'],containsAll:['bridge']},objectIds:['musk','other']});expect(buildInput.useMemory).toBe(true);
});
