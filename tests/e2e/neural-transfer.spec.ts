import {expect,test,type Page} from '@playwright/test';
import {mkdirSync} from 'node:fs';
import {loadMap,mapTool} from './helpers/neuralMapBar';
import {mapProviders} from './helpers/mapProviders';
import {standInMaps} from './helpers/standInMaps';
import type {GraphHandoffRequest,ResolvedGraphHandoff} from '../../src/shared/graphHandoff';

const capture=async(page:Page,tag:string)=>{
  const dir=process.env.GE_SHOTS;
  if(!dir)return;
  mkdirSync(dir,{recursive:true});
  await page.screenshot({path:dir+'/graph-'+tag+'.png',animations:'disabled'});
};
const nodes=['Havana Bay','Trade & port activity','Mariel Harbor','Gulf shipping routes'].map((label,i)=>{
  const id='wmobj_'+String(i+1).repeat(24);
  return {id,nodeKey:'object:'+id,label,kind:'entity',weight:.8,
    metadata:{canonicalObjectId:id,objectType:i%2?'concept':'location',sourceCount:1,graphRevision:i+1}};
});
const edges=[[0,1],[2,1],[1,3]].map(([a,b],i)=>{
  const id='wmrel_'+String(i+4).repeat(24);
  return {id,sourceNodeKey:nodes[a].nodeKey,targetNodeKey:nodes[b].nodeKey,relation:'part_of',weight:.8,
    metadata:{canonicalRelationId:id,direction:'directed',status:'verified',relationRevision:i+1,
      epistemicStatus:'recorded',hierarchyScheme:'operator_branch',factual:true}};
});
function graph(req:GraphHandoffRequest):ResolvedGraphHandoff{
  const refs={sourceIds:[{sourceId:'wm_app_data_global-feed_tests',version:'a'.repeat(64)}],originals:[]};
  return {version:2,origin:req.origin,destination:req.destination,consumer:req.consumer,purpose:'display',
    scope:req.scope,stage:req.stage,proofDigest:'9'.repeat(64),policyFingerprint:'test',graphRevision:45,
    resolvedAt:new Date().toISOString(),expiresAt:null,items:req.records.map(r=>{
      const n=nodes.find(n=>n.id===r.objectId)!;
      return {...refs,objectId:n.id,title:n.label,kind:'entity',subtype:n.metadata.objectType,revision:n.metadata.graphRevision,
        reviewStatus:'verified',epistemicClass:'evidence',
        location:n.metadata.objectType==='location'?{lat:n===nodes[0]?23.13:22.99,lng:n===nodes[0]?-82.35:-82.75,basis:'recorded'}:null};
    }),relations:req.relations.map(r=>({...refs,relationId:r.relationId,sourceObjectId:r.sourceObjectId,
      targetObjectId:r.targetObjectId,direction:r.direction,relationType:r.relationType,status:r.status,
      label:'Part of',epistemicStatus:'recorded',validationStatus:'verified',scheme:'operator_branch',
      validFrom:null,validTo:null,basis:'source',revision:r.expectedRevision}))};
}

async function loaded(page:Page,width=1440,height=930,links=edges){
  test.setTimeout(70_000);
  await page.setViewportSize({width,height});
  await standInMaps(page);
  await mapProviders(page);
  const requests:GraphHandoffRequest[]=[];
  const desk={withdraw:false};
  const seals:GraphHandoffRequest[]=[];
  let binding:{kind:string;documentId:string;elementId:string}|undefined;
  const sealed='syntheticSealedGraph'.repeat(4);
  await page.route('**/api/world-memory/graph-reference',r=>{
    const body=r.request().postDataJSON();
    if(desk.withdraw)return r.fulfill({status:409,json:{error:'Retired'}});
    if(body.action==='seal'&&body.confirm){
      binding=body.binding;
      seals.push(body.selection);
      return r.fulfill({json:{...binding,version:1,sealed}});
    }
    if(!binding||body.action!=='open'||body.reference.sealed!==sealed||
      body.binding.documentId!==binding.documentId||body.binding.elementId!==binding.elementId||body.binding.kind!==binding.kind)
      return r.fulfill({status:403,json:{}});
    return r.fulfill({json:graph(seals.at(-1)!)});
  });
  await page.route('**/api/connectors/research/node-scene/jobs?workspace=*',route=>route.fulfill({json:{jobs:[]}}));
  await page.route('**/api/world-memory/revision**',r=>r.fulfill({json:{graphRevision:45}}));
  await page.route('**/api/world-memory/graph-v2**',r=>r.fulfill({json:{graph:{
    graphRevision:45,seedNodes:nodes,contextNodes:[],edges:links,
    counts:{returnedSeeds:4,returnedContext:0,returnedNodes:4,returnedEdges:links.length,totalMatchingSeeds:4,hasMore:false,
      supportingSources:1,seedClassificationExact:true},diagnostics:{integrity:'sparse'},quality:{connectivity:'sparse'}}}}));
  await page.route('**/api/world-memory/graph-edges**',r=>r.fulfill({json:{edges:links,graphRevision:45}}));
  await page.route('**/api/world-memory/handoff',r=>{
    const req=r.request().postDataJSON();requests.push(req);
    return desk.withdraw?r.fulfill({status:409,json:{error:'Retired'}}):r.fulfill({json:graph(req)});
  });
  await page.goto('/dashboard/neural-map');
  const load=loadMap(page);
  await expect(load).toBeVisible({timeout:30_000});
  if(await load.getAttribute('aria-label')==='Load map')await load.click();
  await expect(page.locator('.neural-focus-labels button')).toHaveCount(4);
  return {requests,desk,seals};
}
const panel=(page:Page)=>page.getByTestId('graph-transfer-panel');
async function prepare(page:Page,kind:string){
  await mapTool(page,/^Send graph/);
  const dialog=panel(page);
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Open in').selectOption(kind);
  await expect(dialog.getByText(/4 records · 3 links/)).toBeVisible();
  await dialog.getByRole('button',{name:'Check & preview'}).click();
  await expect(dialog.getByRole('region',{name:'Verified transfer preview'})).toBeVisible();
}
test('hiding a record also removes its link from inspection and transfer',async({page})=>{
  const {requests}=await loaded(page);
  const labels=page.locator('.neural-focus-labels');
  const inspector=page.getByTestId('neural-map-selected-node-panel');
  await labels.getByRole('button',{name:'Inspect Havana Bay'}).press('Enter');
  await inspector.getByRole('button',{name:'Hide from this map'}).click();
  await expect(labels.locator('button')).toHaveCount(3);
  const toolbar=page.locator('.neural-map-header');
  const reload=toolbar.getByRole('button',{name:'Reload map'});
  for(const width of [1024,1280,1390,1440]){
    await page.setViewportSize({width,height:930});
    await expect(reload).toBeVisible();
    const count=toolbar.getByText('1 hidden',{exact:true});
    await expect(count).toBeVisible();
    expect((await count.boundingBox())!.width).toBeGreaterThan(20);
    await expect.poll(async()=>{
      const [bar,button]=await Promise.all([toolbar.boundingBox(),reload.boundingBox()]);
      return button!.x+button!.width-(bar!.x+bar!.width);
    },{message:'Reload stays inside the toolbar at '+width+'px'}).toBeLessThanOrEqual(0);
  }
  await labels.getByRole('button',{name:'Inspect Trade & port activity'}).press('Enter');
  await expect(inspector).toContainText('Mariel Harbor');
  await capture(page,'hidden-neighbour');
  await expect(inspector.locator('.neural-detail-count')).toHaveText('2 links on this map');
  await expect(inspector.locator('.neural-detail-connections')).not.toContainText('Havana Bay');
  await mapTool(page,/^Send graph/);
  const dialog=panel(page);
  await dialog.getByRole('radio',{name:/Filtered map/}).check();
  await expect(dialog.getByText('3 records · 2 links')).toBeVisible();
  await dialog.getByRole('button',{name:'Check & preview'}).click();
  await expect(dialog.getByRole('region',{name:'Verified transfer preview'})).toBeVisible();
  expect(requests[0].records.map(item=>item.objectId)).not.toContain(nodes[0].id);
  expect(requests[0].relations.map(item=>item.relationId)).not.toContain(edges[0].id);
});

test('keyboard inspection reaches the last of 83 assertions without mounting every row',async({page})=>{
  const links=Array.from({length:83},(_,i)=>{
    const edge=edges[i%edges.length],id='wmrel_'+String(i+1).padStart(24,'0');
    return {...edge,id,metadata:{...edge.metadata,canonicalRelationId:id}};
  });
  await loaded(page,1024,752,links);
  // Wait for the interactive map. The first frame can still be handing
  // focus from the newly opened workspace to its controls.
  await expect(page.getByTestId('neural-renderer-status')).toContainText('ready',{timeout:15000});
  const inspector=page.getByTestId('neural-map-selected-node-panel');
  await page.getByRole('button',{name:'Inspect Trade & port activity'}).press('Enter');
  await expect(inspector.locator('.neural-detail-count')).toHaveText('83 links on this map');
  await capture(page,'busy-reader');
  const paging=inspector.getByRole('navigation',{name:'Record connections'});
  await paging.getByRole('button',{name:'Last page'}).press('Enter',{timeout:5000});
  await expect(paging).toContainText('81–83 of 83');
  await expect(paging.getByRole('button',{name:'Last page'})).toBeFocused();
  await expect(inspector.locator('.neural-detail-related')).toHaveCount(3);
  await paging.getByRole('button',{name:'Previous page'}).press('Enter');
  await expect(paging).toContainText('61–80 of 83');
  await expect(inspector.locator('.neural-detail-related')).toHaveCount(20);
  await paging.getByRole('button',{name:'First page'}).press('Enter');
  await expect(paging).toContainText('1–20 of 83');
  await expect(paging.getByRole('button',{name:'First page'})).toBeFocused();
  await paging.getByRole('button',{name:'Last page'}).press('Enter');
  await paging.getByRole('button',{name:'Previous page'}).press('Enter');
  await paging.getByRole('button',{name:'Next page'}).press('Enter');
  await expect(paging.getByRole('button',{name:'Next page'})).toBeFocused();
  await capture(page,'busy-reader-last');
  await inspector.locator('.neural-detail-related').last().press('Enter');
  await expect(inspector.getByRole('heading',{name:'Mariel Harbor'})).toBeVisible();
  await expect(paging).toContainText('1–20 of 28');
});

test('a policy change retires the approved preview before its time limit',async({page})=>{
  await loaded(page);
  await prepare(page,'report');
  const dialog=panel(page);
  await dialog.evaluate(element=>element.ownerDocument.defaultView!.dispatchEvent(new CustomEvent('world-memory:invalidated',{
    detail:{type:'invalidated',version:1,scope:'sources',sourceIds:['wm_app_data_notepad_unrelated'],at:Date.now()},
  })));
  await expect(dialog.getByRole('region',{name:'Verified transfer preview'})).toBeVisible();
  await dialog.evaluate(element=>element.ownerDocument.defaultView!.dispatchEvent(new CustomEvent('world-memory:invalidated',{
    detail:{type:'invalidated',version:1,scope:'sources',kind:'policy',sourceIds:['fixture'],at:Date.now()},
  })));
  await expect(dialog.getByRole('region',{name:'Verified transfer preview'})).toHaveCount(0);
  await expect(dialog.getByRole('button',{name:'Open in Report Studio'})).toHaveCount(0);
  await expect(dialog.getByRole('button',{name:'Check & preview'})).toBeEnabled();
  await expect(dialog.locator('.graph-transfer-status').first()).toContainText('Prepare a fresh preview');
});
for(const [kind,selector] of [
  ['world-map','.world-graph-panel'],['intel-search','.intel-graph-context'],['report','.graph-arrival'],['sheet','.graph-arrival'],
] as const)test('send the checked map to '+kind+' and wait for the receiving surface',async({page})=>{
  if(kind==='world-map')await page.addInitScript(()=>{
    const host = window as any;
    host.captureRequests=0;
    host.desktopCapture={capture:()=>{host.captureRequests++;throw Error('Unexpected capture');}};
  });
  const {requests}=await loaded(page);
  await prepare(page,kind);
  if(kind==='world-map'){
    const plot=panel(page).locator('svg[aria-label="Exact record and relationship figure"]');
    const clear=await plot.evaluate(root=>{
      const nodes=Array.from(root.querySelectorAll('circle')),edges=Array.from(root.querySelectorAll('path.graph-evidence-edge'));
      return nodes.length===4&&edges.length===3&&edges.every(path=>nodes.every(node=>{
        const edge=path as SVGPathElement;
        for(let i=0;i<=100;i++){
          const p=edge.getPointAtLength(edge.getTotalLength()*i/100);
          if(Math.hypot(p.x-node.cx.baseVal.value,p.y-node.cy.baseVal.value)<node.r.baseVal.value)return false;
        }
        return true;
      }));
    });
    expect(clear).toBeTruthy();
    await capture(page,'preview');
  }
  expect(requests.map(r=>r.stage)).toEqual(['prepare']);
  await panel(page).getByRole('button',{name:/Open in /}).click();
  await expect(page.locator(selector)).toBeVisible({timeout:15_000});
  await expect(panel(page).locator('.graph-transfer-status').filter({hasText:/Opened for review/})).toBeAttached({timeout:12_000});
  expect(requests.find(r=>r.stage==='verify')?.records).toHaveLength(4);
  expect(requests.find(r=>r.stage==='verify')?.relations).toHaveLength(3);
  if(kind==='report'||kind==='sheet'){
    const visible=await page.locator(selector).locator('.graph-evidence-figure').evaluate(root=>{
      const fill=(s:string)=>getComputedStyle(root.querySelector(s)!).fill;
      return fill('.graph-evidence-label')!==fill('.graph-evidence-node')&&fill('.graph-evidence-node')!=='none';
    });
    expect(visible).toBeTruthy();
    await expect(page.locator(selector+' .graph-evidence-key')).toContainText('Havana Bay');
    const key=await page.locator(selector+' .graph-evidence-key').boundingBox();
    const footer=await page.locator(selector+' footer').boundingBox();
    expect(key!.y+key!.height).toBeLessThan(footer!.y);
  }
  if(kind==='world-map'){
    const mapped=page.locator(selector);
    await expect(mapped.getByText(/2 of 4 records located/)).toBeVisible();
    await expect(mapped.getByText('3 connections have missing coordinates.')).toBeVisible({timeout:12_000});
  }
  if(kind==='intel-search')await page.locator(selector).getByRole('button',{name:/Inspect/}).click();
  await capture(page,kind);
  if(kind==='world-map'){
    const mapped=page.locator(selector);
    const snap=page.getByRole('toolbar',{name:'Map tools'}).getByRole('button',{name:'Capture',exact:true});
    const map=page.locator('gmp-map-3d').first();
    const pose=()=>map.evaluate(node=>{
      const {center,range,tilt}=node as any;
      return {lng:center.lng,lat:center.lat,range,tilt};
    });
    const folded=mapped.getByRole('button',{name:/Neural Map · Temporary/});
    expect((await pose()).range).toBeGreaterThan(5_000_000);
    await mapped.getByRole('button',{name:'Fit places'}).click();
    await expect.poll(async()=>(await pose()).range).toBeLessThan(500_000);
    const both=await pose();
    expect(both.tilt).toBeGreaterThan(40);
    expect(Math.abs(both.lng+82.55)).toBeLessThan(.4);
    expect(Math.abs(both.lat-23.06)).toBeLessThan(.4);
    await folded.click();
    await mapped.getByRole('button',{name:'Center here'}).first().click();
    await expect.poll(async()=>(await pose()).range).toBeLessThan(both.range);
    expect(Math.abs((await pose()).lng+82.35)).toBeLessThan(.3);
    await folded.click();
    if(process.env.GE_SHOTS)await mapped.screenshot({path:process.env.GE_SHOTS+'/graph-map-panel.png'});
    await mapped.getByRole('button',{name:/Connections · 3/}).click();
    await expect(mapped.getByRole('article')).toHaveCount(3);
    await page.setViewportSize({width:762,height:556});
    await expect(mapped).toBeInViewport();
    expect(await mapped.evaluate(n=>n.scrollWidth-n.clientWidth)).toBeLessThanOrEqual(1);
    const last=mapped.getByRole('article').last();
    await expect.poll(()=>mapped.evaluate(n=>{
      const bar=n.closest('main')!.querySelector('.world-map-bar')!;
      return n.getBoundingClientRect().top-bar.getBoundingClientRect().bottom;
    })).toBeGreaterThanOrEqual(8);
    await last.getByText(/Evidence · revision/).click();
    await last.getByText(/1 source · 0 originals/).click();
    const version=last.getByText(/version/).last();
    await version.scrollIntoViewIfNeeded();
    await expect(version).toBeInViewport();
    await expect(folded).toBeInViewport();
    if(process.env.GE_SHOTS)await mapped.screenshot({path:process.env.GE_SHOTS+'/graph-map-evidence-compact.png'});
    await page.setViewportSize({width:1380,height:890});
    await folded.click();
    await expect(mapped).toHaveAttribute('data-folded','true');
    await snap.click();
    await expect(page.getByText(/Remove the temporary Neural Map selection/)).toBeVisible();
    await expect(page.getByRole('dialog',{name:'Picture options'})).toHaveCount(0);
    const warning=page.getByRole('region',{name:'Map picture',exact:true});
    await expect(warning.getByRole('button',{name:'Remove selection'})).toBeInViewport();
    await mapped.getByRole('button',{name:'Remove temporary selection'}).click({timeout:3000});
    await expect(mapped).toHaveCount(0);
    await expect(warning).toHaveCount(0);
    await snap.click();
    await expect(page.getByRole('dialog',{name:'Picture options'})).toBeVisible();
    expect(await page.evaluate(()=>(window as any).captureRequests)).toBe(0);
  }
});
test('a temporary graph arriving and leaving during capture invalidates the pending picture',async({page})=>{
  await page.addInitScript(()=>{
    const host=window as any;
    host.desktopCapture={capture:async(rect:{width:number;height:number})=>{
      const frame=document.createElement('canvas');
      frame.width=Math.round(rect.width);
      frame.height=Math.round(rect.height);
      const png=Uint8Array.from(atob(frame.toDataURL().split(',')[1]),c=>c.charCodeAt(0));
      await new Promise<void>(resolve=>{host.finishMapCapture=resolve;});
      return {png};
    }};
  });
  const {requests}=await loaded(page);
  await prepare(page,'world-map');
  await panel(page).getByRole('button',{name:/Open in /}).click();
  const mapped=page.locator('.world-graph-panel');
  await expect(mapped.getByText(/2 of 4 records located/)).toBeVisible({timeout:15_000});
  await page.getByRole('toolbar',{name:'Map tools'}).getByRole('button',{name:'Capture',exact:true}).click();
  await page.getByRole('region',{name:'Map picture',exact:true}).getByRole('button',{name:'Remove selection'}).click();
  await expect(mapped).toHaveCount(0);
  const snap=page.getByRole('toolbar',{name:'Map tools'}).getByRole('button',{name:'Capture',exact:true});
  await snap.click();
  await page.getByRole('dialog',{name:'Picture options'}).getByRole('button',{name:'Capture',exact:true}).click();
  await page.waitForFunction(()=>typeof (window as any).finishMapCapture==='function',undefined,{timeout:5000});
  // Deliver another selection from the same app while the isolated desktop
  // bridge is outstanding. Use the normal ticket issuer and receiver.
  await page.evaluate(async preview=>{
    const graphModule='/src/features/unified-memory/runtime/graphArrival.ts', storeModule='/src/store/useAppStore.ts';
    const {issueDisplayGraph}=await import(graphModule);
    const {useAppStore}=await import(storeModule);
    const graphTicket=issueDisplayGraph(preview,{stillCurrent:()=>true});
    const store=useAppStore.getState();
    const target=store.windows.find((w:{type:string})=>w.type==='world-map');
    store.updateWindow(target.id,{data:{...target.data,graphTicket}});
  },graph(requests.find(r=>r.stage==='prepare')!));
  await expect(mapped).toBeAttached();
  await mapped.getByRole('button',{name:'Remove temporary selection',includeHidden:true}).evaluate((button:HTMLButtonElement)=>button.click());
  await expect(mapped).toHaveCount(0);
  await page.evaluate(()=>(window as any).finishMapCapture());
  await expect(page.getByRole('region',{name:'Map picture',exact:true})).toContainText('map changed during capture');
  await expect(page.getByText('Review map picture')).toHaveCount(0);
  await expect(page.locator('main[data-snapping]')).toHaveCount(0);
});
test('a compact map lets the operator select endpoints and refuses a withdrawn preview',async({page})=>{
  const {requests,desk}=await loaded(page,920,710);
  await mapTool(page,/^Send graph/);
  const dialog=panel(page);
  await dialog.getByRole('radio',{name:/Selection/}).check();
  await dialog.getByText('Choose records',{exact:false}).first().click();
  await dialog.getByRole('checkbox',{name:'Havana Bay'}).check();
  await dialog.getByRole('checkbox',{name:'Trade & port activity'}).check();
  await expect(dialog.getByText('2 records · 1 link')).toBeVisible();
  expect(requests).toHaveLength(0);
  await dialog.getByRole('button',{name:'Check & preview'}).click({trial:true,timeout:4500});
  await capture(page,'compact');
  await dialog.getByRole('button',{name:'Check & preview'}).click();
  const release=dialog.getByRole('button',{name:/Open in World Map/});
  await expect(release).toBeVisible();desk.withdraw=true;
  await release.click();
  await expect.poll(()=>requests.some(r=>r.stage==='verify')).toBe(true);
  expect(requests[0].records).toHaveLength(2);expect(requests[0].relations).toHaveLength(1);
  await expect(page.locator('.world-graph-panel')).not.toContainText('Havana Bay');
  await expect(dialog.getByText(/Opened for review/)).toHaveCount(0);
});

for(const kind of ['report','sheet'] as const)test('accept, reopen and remove a checked '+kind+' reference',async({page})=>{
  const {desk,seals}=await loaded(page);
  await prepare(page,kind);
  await panel(page).getByRole('button',{name:/Open in /}).click();
  const arrival=page.locator('.graph-arrival');
  await expect(arrival.locator('.graph-evidence-figure')).toBeVisible();
  expect(seals).toHaveLength(0);
  await arrival.getByRole('button',{name:/^Accept/}).click();
  await expect(arrival).toHaveCount(0,{timeout:12_000});
  expect(seals).toHaveLength(1);
  expect(seals[0]).toMatchObject({consumer:kind,stage:'verify',destination:'report-studio'});
  const held=page.getByRole('region',{name:'Retained graph figure'});
  await expect(held).toBeAttached();
  await expect(page.getByRole('button',{name:/^Tabs: .*\. 1 open$/})).toBeVisible();
  await held.scrollIntoViewIfNeeded();
  await expect(held.locator('.graph-evidence-key')).toContainText('Havana Bay');
  if(kind==='report')await expect(page.getByText('1 graph · sources shown with each graph')).toBeVisible();
  await held.locator('.graph-evidence-figure').evaluate(e=>e.scrollIntoView({block:'center'}));
  await capture(page,kind+'-held');
  await held.getByRole('button',{name:'Remove graph'}).click();
  await expect(held).toHaveCount(0);
  if(kind==='report'){
    await page.getByRole('button',{name:'Undo graph removal'}).click();
  }else{
    await page.locator('.ge-sheet-editor').getByRole('button',{name:/^Undo( |$)/}).first().click({timeout:5000});
  }
  await expect(held).toBeAttached();
  await held.scrollIntoViewIfNeeded();
  await expect(held.locator('.graph-evidence-key')).toContainText('Havana Bay');
  desk.withdraw=true;
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('world-memory:invalidated',
    {detail:{type:'invalidated',version:1,scope:'all',kind:'change',at:Date.now()}})));
  await expect(held.locator('.graph-evidence-key')).toHaveCount(0);
  await expect(held.getByRole('button',{name:'Check sources'})).toBeVisible();
  await held.getByRole('button',{name:'Check sources'}).click();
  await expect(held).toContainText(/unavailable|permission/);
});

test('compact desktop export shows the entire preview from its top and retires cancelled receipts',async({page})=>{
  // Exercise renderer activation and retirement. The filesystem is covered
  // independently in desktopGraphWriter with real encoders and temporary files.
  const calls:string[]=[];
  await page.exposeFunction('graphCall',(value:string)=>{calls.push(value);});
  await page.addInitScript(()=>{
    localStorage.setItem('ge-app-look','dark');
    const report=(msg:string)=>(window as unknown as {graphCall:(s:string)=>Promise<void>}).graphCall(msg);
    window.desktopGraphExport={
      prepare:async(request,selection,target)=>{
        await report('check '+target.format+' '+request);
        return {state:'ready',preview:{target,origin:selection.origin,scope:selection.scope,
          receipt:'test-'+request,expiresAt:Date.now()+45_000,sourceMemberships:7,originalDigests:0,
          sensitivity:'internal',figure:'included',
          records:selection.records.map((r,i)=>({id:r.objectId,title:'Test record '+(i+1),kind:'entity',
            revision:r.expectedRevision,reviewStatus:'verified',epistemicClass:'evidence',operator:false,subtype:'location'})),
          relationships:selection.relations.map(r=>({id:r.relationId,sourceId:r.sourceObjectId,targetId:r.targetObjectId,
            revision:r.expectedRevision,label:'Part of',relationType:r.relationType,direction:r.direction,status:r.status,
            scheme:null,validationStatus:'verified',epistemicStatus:'observed',basis:'source',validFrom:'2023-02-01',
            validFromPrecision:'month',validTo:'2030-01-01',validToPrecision:'year'}))}};
      },
      save:async(request,receipt)=>{
        await report('save '+request+' '+receipt);
        return {state:'cancelled'};
      },
      cancel:request=>{void report('drop '+request);}
    };
  });
  const {requests}=await loaded(page,842,610);
  await mapTool(page,/^Export graph/);
  const dialog=panel(page);
  const format=dialog.getByRole('combobox',{name:'Format',exact:true});
  await expect(format.locator('option')).toHaveCount(8);
  const body=dialog.locator('.graph-transfer-body');
  const preview=async(choice:string)=>{
    await format.selectOption(choice);
    await body.evaluate(el=>{el.scrollTop=el.scrollHeight;});
    await dialog.getByRole('button',{name:'Check & preview'}).click();
    await expect(dialog.getByRole('region',{name:'Verified transfer preview'})).toBeVisible();
    await expect.poll(()=>body.evaluate(el=>el.scrollTop)).toBe(0);
    await expect(dialog.getByText('From 2023-02 · Before 2030')).toHaveCount(3);
    expect(await body.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
    await dialog.getByRole('button',{name:'Save file'}).click({trial:true,timeout:5000});
    return calls.at(-1)!.split(' ').at(-1)!;
  };
  const abandoned=await preview('svg');
  await capture(page,'compact-export-dark');
  await dialog.getByRole('button',{name:'Edit options'}).click();
  await expect.poll(()=>calls).toContain('drop '+abandoned);
  const current=await preview('pdf');
  expect(current).not.toBe(abandoned);
  await dialog.getByRole('button',{name:'Save file'}).click();
  await expect(dialog.locator('.graph-transfer-status')).toHaveText(/Operation cancelled/);
  expect(calls.filter(s=>s.startsWith('save '))).toEqual(['save '+current+' test-'+current]);
  await expect.poll(()=>calls).toContain('drop '+current);
  expect(requests).toHaveLength(0);
  for(const [width,height] of [[602,452],[770,580],[1120,788],[1440,900]]){
    await page.setViewportSize({width,height});
    await expect.poll(()=>dialog.evaluate(el=>{
      const bounds=el.getBoundingClientRect();
      const body=el.querySelector('.graph-transfer-body')!;
      const foot=el.querySelector('.graph-transfer-footer')!.getBoundingClientRect();
      return bounds.top>=0&&bounds.bottom<=innerHeight+1&&bounds.left>=0&&bounds.right<=innerWidth+1&&
        body.scrollWidth<=body.clientWidth+1&&body.clientHeight>64&&foot.bottom<=bounds.bottom+1;
    })).toBe(true);
    await dialog.getByRole('button',{name:'Check & preview'}).click({trial:true,timeout:4000});
  }
  await dialog.getByRole('button',{name:'Close graph transfer'}).click();
  await expect(page.locator('.neural-map-stage')).toBeVisible();
  await expect(page.locator('.neural-map-stage')).not.toHaveAttribute('inert','');
});
