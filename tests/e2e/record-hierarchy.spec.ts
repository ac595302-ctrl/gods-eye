import path from 'node:path';
import {test,expect} from '@playwright/test';

// Shared record view (Unified Files, map inspectors): a record's parents and children, per relation in the shared
// wording (27 Nov 2026). Browser fixture with synthetic records; every API answer below is routed, nothing is stored.
const capture=(name:string)=>process.env.GE_CAPTURE_DIR?{path:path.join(process.env.GE_CAPTURE_DIR,name)}:{};
test('a sub-entity shows what it is part of, what it is grouped in and what it contains, and each opens',async({page})=>{
 const base={updatedAt:'2026-11-27T12:00:00Z',aliases:[],identifiers:{},metadata:{},epistemicClass:'registry_record',reviewStatus:'unreviewed',sensitivity:'public'};
 const record=(id:string,label:string,subtype:string)=>({...base,id,kind:'location',subtype,displayLabel:label});
 const texas=record('fixture-texas','Texas','region'),us=record('fixture-us','United States','country');
 const link=(childId:string,childLabel:string,parentId:string,parentLabel:string,scheme:string,extra={})=>({relationId:`rel-${childId}-${parentId}`,childId,childLabel,parentId,parentLabel,scheme,
  relationType:scheme==='grouping'?'member_of':'part_of',family:scheme==='grouping'?'grouping':'place',validFrom:null,validTo:null,validityPrecision:{from:null,to:null},level:null,status:'accepted',epistemicStatus:'registry',disputed:false,...extra});
 const hierarchy:Record<string,unknown>={
  'fixture-texas':{parents:{links:[link('fixture-texas','Texas','fixture-us','United States','admin'),link('fixture-texas','Texas','fixture-gulf','Gulf Coast states (grouping)','grouping',{disputed:true})],hasMore:false},
   children:{links:[link('fixture-harris','Harris County','fixture-texas','Texas','admin'),link('fixture-travis','Travis County','fixture-texas','Texas','admin')],hasMore:true}},
  'fixture-us':{parents:{links:[],hasMore:false},children:{links:[link('fixture-texas','Texas','fixture-us','United States','admin')],hasMore:false}},
 };
 const opened:string[]=[];
 await page.route('**/api/**',route=>{
  const u=new URL(route.request().url()),p=u.pathname;
  if(p==='/api/world-memory/library/reconcile')return route.fulfill({json:{objects:[],hasMore:false}});
  if(p==='/api/world-memory/objects/by-ids'){const ids=(u.searchParams.get('ids')||'').split(',');return route.fulfill({json:{objects:[texas,us].filter(r=>ids.includes(r.id)),graphRevision:1}});}
  if(p==='/api/world-memory/objects')return route.fulfill({json:{objects:u.searchParams.get('collection')==='sources'?[texas]:[],hasMore:false}});
  if(p.endsWith('/dossier'))return route.fulfill({status:404,json:{error:'Not modelled by this fixture.'}});
  if(p.startsWith('/api/world-memory/records/')){
   const id=decodeURIComponent(p.split('/')[4]),object=[texas,us].find(r=>r.id===id);
   if(!object)return route.fulfill({status:404,json:{error:'Not in this fixture.'}});
   opened.push(id);
   return route.fulfill({json:{object,sources:[],chunks:[],relations:[],payloads:[],neighbours:[],selectedSource:null,hierarchy:hierarchy[id]}});
  }
  return route.fulfill({json:{objects:[]}});
 });
 await page.setViewportSize({width:1400,height:950});
 await page.goto('/tests/e2e/fixtures/unified-library.html');
 const detail=page.getByRole('complementary',{name:'Selected library record'});
 await expect(detail.getByRole('heading',{name:'Texas'})).toBeVisible({timeout:30000});
 const section=detail.getByRole('region',{name:'Hierarchy'});
 // Containment first, then groupings, then children; a disputed link says so.
 await expect(section.locator('article > small')).toHaveText(['Part of','Member of','Contains']);
 await expect(section.locator('article').nth(0).getByRole('button')).toHaveText(['United States']);
 await expect(section.locator('article').nth(1).getByRole('button')).toHaveText(['Gulf Coast states (grouping)Disputed']);
 await expect(section.locator('article').nth(2).getByRole('button')).toHaveText(['Harris County','Travis County']);
 await expect(section).toContainText('More are recorded than shown here.');
 await section.scrollIntoViewIfNeeded();
 await section.screenshot(capture('browser-fixture-record-hierarchy-texas.png'));
 // A parent opens as its own record, which lists the child it came from.
 await section.getByRole('button',{name:'United States'}).click();
 await expect(detail.getByRole('heading',{name:'United States'})).toBeVisible();
 const usSection=detail.getByRole('region',{name:'Hierarchy'});
 await expect(usSection.locator('article > small')).toHaveText(['Contains']);
 await expect(usSection.getByRole('button',{name:'Texas'})).toBeVisible();
 expect(opened).toEqual(expect.arrayContaining(['fixture-texas','fixture-us']));
});

// Owner, 4 Dec 2026: every story about a company's people falls under the company. An organisation with a member
// lists stories linked to it or its people, each naming who it came through; a place's children read no stories.
test('an organisation lists stories about its people, each naming the member, and each opens',async({page})=>{
 const base={updatedAt:'2026-11-27T12:00:00Z',aliases:[],identifiers:{},metadata:{},epistemicClass:'registry_record',reviewStatus:'unreviewed',sensitivity:'public'};
 const org={...base,id:'fixture-chips',kind:'entity',subtype:'organization',displayLabel:'Synthetic Chips Corp'};
 const person={...base,id:'fixture-chief',kind:'entity',subtype:'person',displayLabel:'Synthetic Chief A'};
 const story={...base,id:'fixture-story',kind:'evidence',subtype:'document',displayLabel:'Synthetic Chief A outlines a new plant'};
 const member={relationId:'rel-chief-chips',childId:'fixture-chief',childLabel:'Synthetic Chief A',parentId:'fixture-chips',parentLabel:'Synthetic Chips Corp',scheme:'affiliation',
  relationType:'member_of',family:'affiliation',validFrom:null,validTo:null,validityPrecision:{from:null,to:null},level:'executive',status:'accepted',epistemicStatus:'asserted',disputed:false};
 const hierarchy:Record<string,unknown>={'fixture-chips':{parents:{links:[],hasMore:false},children:{links:[member],hasMore:false}},'fixture-chief':{parents:{links:[member],hasMore:false},children:{links:[],hasMore:false}}};
 const scopeReads:unknown[]=[];
 await page.route('**/api/**',route=>{
  const u=new URL(route.request().url()),p=u.pathname,all=[org,person,story];
  if(p==='/api/world-memory/library/reconcile')return route.fulfill({json:{objects:[],hasMore:false}});
  if(p==='/api/world-memory/objects/by-ids'){const ids=(u.searchParams.get('ids')||'').split(',');return route.fulfill({json:{objects:all.filter(r=>ids.includes(r.id)),graphRevision:1}});}
  if(p==='/api/world-memory/objects')return route.fulfill({json:{objects:u.searchParams.get('collection')==='sources'?[org]:[],hasMore:false}});
  if(p.endsWith('/dossier'))return route.fulfill({status:404,json:{error:'Not modelled by this fixture.'}});
  if(p==='/api/world-memory/hierarchy/scope/records'){scopeReads.push(route.request().postDataJSON());
   return route.fulfill({json:{records:[{objectId:'fixture-story',label:story.displayLabel,kind:'evidence',subtype:'document',links:[{memberId:'fixture-chief',relationType:'mentions',relationId:'rel-story'}]}],total:1,hasMore:false}});}
  if(p.startsWith('/api/world-memory/records/')){
   const id=decodeURIComponent(p.split('/')[4]),object=all.find(r=>r.id===id);
   if(!object)return route.fulfill({status:404,json:{error:'Not in this fixture.'}});
   return route.fulfill({json:{object,sources:[],chunks:[],relations:[],payloads:[],neighbours:[],selectedSource:null,hierarchy:hierarchy[id]}});
  }
  return route.fulfill({json:{objects:[]}});
 });
 await page.setViewportSize({width:1400,height:950});
 await page.goto('/tests/e2e/fixtures/unified-library.html');
 const detail=page.getByRole('complementary',{name:'Selected library record'});
 await expect(detail.getByRole('heading',{name:'Synthetic Chips Corp'})).toBeVisible({timeout:30000});
 const stories=detail.getByRole('article',{name:'Stories about it and its people'});
 await expect(stories.getByRole('button')).toHaveText(['Synthetic Chief A outlines a new plantThrough Synthetic Chief A']);
 expect(scopeReads).toEqual([{objectId:'fixture-chips',includeDescendants:true,kinds:['evidence','event'],limit:8}]);
 await detail.getByRole('region',{name:'Hierarchy'}).screenshot(capture('browser-fixture-record-member-stories.png'));
 await stories.getByRole('button',{name:/outlines a new plant/}).click();
 await expect(detail.getByRole('heading',{name:'Synthetic Chief A outlines a new plant'})).toBeVisible();
});
