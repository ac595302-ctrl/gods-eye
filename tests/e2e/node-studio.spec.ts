import {expect,test} from '@playwright/test';
import {mapPicker} from './mapPicker';
import { clearMap, loadMap, mapTool, openBuild, toggleView } from './helpers/neuralMapBar';
test.use({actionTimeout:12000});
test('Build builds mRNA, tactics, a match and an object for free, and a model only when asked',async({page},testInfo)=>{
 test.setTimeout(150000);
 // Saves left by an earlier run on the same store; this run must add exactly one construct record.
 const fixtureCatalogBefore=((await (await page.request.get('/api/world-memory/objects?collection=sources&policyProfile=operator-catalog&query=Fixture%20bridge&limit=20')).json()).objects||[]).filter((object:any)=>object.metadata?.sourceApp==='node-scenes').length;
 await page.setViewportSize({width:1600,height:950});
 let modelCalls=0;const shaderErrors:string[]=[];page.on('console',message=>{if(message.type()==='error'&&/WebGL|Shader Error|VALIDATE_STATUS/.test(message.text()))shaderErrors.push(message.text());});
 const passes=Array.from({length:400},(_,index)=>({id:`e${index}`,type:{name:'Pass'},team:{name:index%2?'Croatia':'France'},player:{name:`Player ${index%22}`},minute:index%94,location:[(index*7)%120,(index*11)%80],pass:{length:9+index%30,recipient:{name:'Other'},...(index%6===0?{outcome:{name:'Incomplete'}}:{})}}));
 // Synthetic model evidence is deliberately not admitted to the real fixture store.
 await page.route('**/api/world-memory/handoff',route=>{
  const records=route.request().postDataJSON().records as Array<{objectId:string}>;
  return records.every(item=>['wmobj_a','wmobj_b'].includes(item.objectId))
   ?route.fulfill({json:{items:records}})
   :route.fallback();
 });
 await page.route('**/api/node-engine/open-match/**',route=>route.fulfill({json:passes}));
 await page.route('**/api/connectors/research/node-scene',route=>{modelCalls+=1;const body=route.request().postDataJSON();if(body.previousScene){expect(body.previousScene.title).toBe('Fixture bridge');expect(body.maxNodes).toBe(1000);expect(body.effort).toBe('high');}return route.fulfill({json:{spec:{version:1,title:'Fixture bridge',summary:'A bridge.',space:'object',basis:{kind:'data',note:'Claimed as data with no evidence.'},groups:[{id:'g',label:'Deck'}],parts:[{id:'deck',label:'Deck',group:'g',shape:'box',size:[10,.2,1],at:[0,0,0],count:900,details:[]}],points:[],links:[],arrangements:[{id:'a',label:'Built',description:'As built.',axes:[{label:'Span'}],layout:'as-built'}]},execution:{route:'codex:fixture',effort:'low',runs:1,createdAt:'2026-11-01T00:00:00Z'}}});});
 await page.route('**/api/connectors/research/engines**',route=>route.fulfill({json:{scope:{},engines:[{id:'codex',name:'Codex',label:'Codex',installed:true,authenticated:true,health:'healthy',displayOnly:false,disabled:false,models:[{id:'fixture-model',name:'Fixture model',label:'Fixture model',efforts:['low','medium','high','xhigh'],defaultEffort:'low'}]}]}}));
 await page.goto('/dashboard/neural-map');
 await expect(page.getByRole('region',{name:'Build',exact:true}).getByLabel('What should the nodes build?')).toBeVisible({timeout:40000});await openBuild(page);
 const studio=page.getByRole('region',{name:'Build',exact:true});
 {const trigger=studio.getByRole('button',{name:/Examples & saved constructs/});await expect(trigger.or(studio.getByRole('tab',{name:/^Saved/}))).toBeVisible({timeout:20000});if(await trigger.isVisible())await trigger.click();}
 await expect(studio.getByRole('button',{name:/mRNA/})).toBeVisible({timeout:20000});
 const shot=async(name:string)=>{await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));await page.screenshot({path:testInfo.outputPath(name+'.png')});};
 const engine=page.getByTestId('node-engine');
 await studio.getByRole('button',{name:'Back to Build'}).click();
 const editing=studio.getByLabel('What should the nodes build?'),longPrompt=Array.from({length:22},(_,i)=>`Step ${i+1}: preserve the source evidence and explain the corresponding structure.`).join('\n');
 await editing.fill(longPrompt);const normalHeight=await editing.evaluate(node=>node.clientHeight);expect(normalHeight).toBeGreaterThan(140);
 await studio.getByRole('button',{name:'Expand prompt editor',exact:true}).click();expect(await editing.evaluate(node=>node.clientHeight)).toBeGreaterThan(normalHeight);await expect(editing).toBeFocused();
 await page.setViewportSize({width:430,height:740});
 await expect.poll(async()=>editing.evaluate(node=>node.getBoundingClientRect().height)).toBeGreaterThan(56);
 const withinViewport=async(locator:typeof editing)=>{
  const box=await locator.boundingBox();
  return Boolean(box&&box.y>=0&&box.y+box.height<=740&&box.x>=0&&box.x+box.width<=430);
 };
 for(const control of [editing,studio.getByRole('button',{name:'Collapse Build'}),studio.getByRole('button',{name:'Model and reasoning picker'}),studio.getByRole('button',{name:'Build',exact:true})]){
  await expect.poll(()=>withinViewport(control)).toBe(true);
 }
 const header=page.locator('.neural-bar');
 const [workspace,search,actions]=await Promise.all([header.locator('.neural-workspace-control').boundingBox(),header.locator('.neural-search-box').boundingBox(),header.locator('.neural-bar-actions').boundingBox()]);
 expect(workspace!.y+workspace!.height).toBeLessThan(actions!.y);
 expect(actions!.y+actions!.height).toBeLessThan(search!.y);
 // Every control of the row stays inside the window: the row wraps, nothing is cut at the edge.
 for(const control of await header.locator('.neural-bar-actions > *:visible').all()){const box=await control.boundingBox();expect(box!.x+box!.width).toBeLessThanOrEqual(430);}
 await page.screenshot({path:testInfo.outputPath('ns-narrow-composer.png')});
 await page.setViewportSize({width:1600,height:950});await studio.getByRole('button',{name:'Collapse Build'}).click();await studio.getByRole('button',{name:/^Build/}).click();await expect(editing).toHaveValue(longPrompt);await studio.getByRole('button',{name:'Reduce prompt editor',exact:true}).click();await editing.fill('');expect(modelCalls).toBe(0);if(await studio.getByRole('button',{name:/Examples & saved constructs/}).isVisible())await studio.getByRole('button',{name:/Examples & saved constructs/}).click();
 const back=async()=>{await clearMap(page);if(await studio.getByRole('button',{name:/Examples & saved constructs/}).isVisible())await studio.getByRole('button',{name:/Examples & saved constructs/}).click();await expect(studio.getByRole('button',{name:/mRNA/})).toBeVisible();};

 await studio.getByRole('button',{name:/mRNA/}).click();
 await expect(page.locator('[data-neural-stage] canvas')).toBeVisible({timeout:15000});
 await expect(engine).toHaveAttribute('data-formation','fold');
 await expect(engine).toContainText('Calculated');await expect(engine).toContainText('never clinical');
 await shot('ns-rna-fold');
 await engine.getByRole('button',{name:'Reading it'}).click();await expect(engine).toHaveAttribute('data-formation','codons');await shot('ns-rna-codons');
 await engine.getByRole('button',{name:'The strand'}).click();await shot('ns-rna-strand');
 await back();

 await studio.getByRole('button',{name:/Soccer tactics/}).click();
 await expect(page.getByText('Graph cleared',{exact:true})).toHaveCount(0);
 await expect(engine).toContainText('Template, not data');await shot('ns-tactics');
 await engine.getByRole('button',{name:'Pushed up'}).click();await shot('ns-tactics-up');
 await back();

 await studio.getByRole('button',{name:/Soccer, every pass/}).click();
 await expect(engine).toContainText('From source data');await shot('ns-match');
 await back();

 await studio.getByRole('button',{name:/how they really played/}).click();
 await expect(engine).toContainText('Calculated');await shot('ns-network');
 await back();

 await studio.getByRole('button',{name:/3D object/}).click();
 await expect(engine).toContainText('Illustration, not data');await shot('ns-turbofan');
 await engine.getByRole('button',{name:'Pulled apart'}).click();await shot('ns-turbofan-apart');
 await back();
 await studio.getByRole('button',{name:/Rubber duck/}).click();
 await expect(engine.getByTestId('node-count')).toContainText(/^\s*1,0|^\s*9\d\d/);await shot('ns-duck');
 await back();
 await studio.getByRole('button',{name:/F-22 outline/}).click();
 await expect(engine.getByTestId('node-count')).toContainText('97,',{timeout:30000});await page.waitForTimeout(1500);await shot('ns-f22');
 await back();
 await studio.getByRole('button',{name:/3D structure/}).click();
 await expect(engine).toContainText('Illustration, not data');await shot('ns-bridge');await studio.getByRole('button',{name:'Collapse Build'}).click();await expect(page.locator('[data-neural-stage] canvas')).toBeVisible();await studio.getByRole('button',{name:/Build/}).click();
 await engine.getByRole('button',{name:'Play',exact:true}).click();await expect(engine).toHaveAttribute('data-formation','apart',{timeout:6000});await engine.getByRole('button',{name:'Pause',exact:true}).click();
 await back();
 await studio.getByRole('button',{name:/3D simulation/}).click();
 await expect(engine).toContainText('Calculated',{timeout:15000});
 const slider=engine.getByRole('slider',{name:'Step'});
 await expect(engine).toContainText('0.00 s · 0 of 3,136 points');
 await expect(page.locator('[data-neural-stage] canvas')).toHaveCount(1);
 await page.getByRole('button',{name:'Lock Neural Map navigation',exact:true}).click();
 await expect(page.getByRole('button',{name:'Fit map',exact:true})).toBeDisabled();
 await engine.getByRole('button',{name:'Play',exact:true}).click();
 await expect(engine).not.toHaveAttribute('data-formation','step-0');
 await engine.getByRole('button',{name:'Pause',exact:true}).click();
 await expect(engine.getByRole('button',{name:'Play',exact:true})).toBeVisible();
 await expect(slider).not.toHaveValue('29');
 await engine.getByRole('button',{name:'Play',exact:true}).click();
 await expect(engine).toHaveAttribute('data-formation','step-29',{timeout:9000});
 await expect(engine).toContainText('1.45 s');
 await expect(engine.getByRole('button',{name:'Play',exact:true})).toBeVisible();
 await page.screenshot({path:testInfo.outputPath('ns-cloth-end.png')});
 await slider.fill('0');await expect(engine).toHaveAttribute('data-formation','step-0');
 await page.getByRole('button',{name:'Unlock Neural Map navigation',exact:true}).click();
 await expect(page.getByRole('button',{name:'Fit map',exact:true})).toBeEnabled();
 await back();
 expect(modelCalls).toBe(0);

 // The library is a separate island surface. Return to the prompt for typed builds.
 await studio.getByRole('button',{name:'Back to Build'}).click();
 const box=studio.getByLabel('What should the nodes build?');
 await box.fill('3-5-2 against 4-2-3-1');await box.press('Enter');
 await expect(engine).toContainText('3-5-2 against 4-2-3-1',{timeout:15000});
 await expect(studio.getByRole('group',{name:'Build with a model'})).toHaveCount(0);
 await box.fill('a suspension bridge');await box.press('Enter');
 const confirm=studio.getByRole('group',{name:'Build with a model'});
 await expect(confirm).toContainText('an illustration, not data');
 expect(modelCalls).toBe(0);
 await confirm.getByRole('button',{name:'Not now'}).click();
 expect(modelCalls).toBe(0);
 // A table builds exactly, for free.
 await studio.getByLabel('Attach a file').first().setInputFiles({name:'firms.csv',mimeType:'text/csv',buffer:Buffer.from('name,sector,revenue,staff\nAcme,Energy,10,100\nBolt,Energy,20,300\nCrux,Banks,30,200\nDyne,Banks,15,120\n')});
 await expect(engine).toContainText('From source data',{timeout:15000});await expect(engine.getByRole('button',{name:'By sector'})).toBeVisible();
 expect(modelCalls).toBe(0);
 // F-145: the data-backed scene exports as a table, one row per firm with its evidence id and positions, and no model call.
 const exportMenu=studio.getByRole('combobox',{name:'Export data nodes'});await expect(exportMenu).toBeVisible();
 await expect(exportMenu.locator('option')).toHaveText(['Export…','CSV · data nodes with evidence IDs','Timelapse · MP4 or GIF…']);
 const [csvDownload]=await Promise.all([page.waitForEvent('download'),exportMenu.selectOption('csv')]);
 expect(csvDownload.suggestedFilename()).toMatch(/\.csv$/);
 const csvText=(await import('node:fs')).readFileSync((await csvDownload.path())!,'utf8'),csvRows=csvText.trim().split(/\r?\n/);
 expect(csvRows[0]).toMatch(/^node_id,label,group,kind,evidence_id,tone,/);expect(csvRows).toHaveLength(5);
 expect(csvRows.find(row=>row.includes(',Acme,'))).toMatch(/,Energy,observation,firms\.csv/);
 await expect(studio).toContainText('Exported 4 data nodes as CSV, 4 with an evidence id');
 expect(modelCalls).toBe(0);
 // The model path, with a fake reply: it only runs on the explicit button, and an unsupported data claim is corrected on screen.
 await box.fill('a suspension bridge');await box.press('Enter');
 await expect(confirm).toBeVisible();expect(modelCalls).toBe(0);
 await confirm.getByRole('button',{name:'Build scene'}).click({timeout:15000});
 await expect(engine).toContainText('Illustration, not data',{timeout:15000});await expect(engine).toContainText('Claimed to be data');await expect(engine).toContainText('Written by fixture-model');
 expect(modelCalls).toBe(1);
 // A built object stays in Refining for follow-ups; its chip leaves that mode so the next request starts a new scene.
 const refiningChip=studio.getByRole('button',{name:'Cancel refine or new construct'});
 await expect(refiningChip).toHaveText('Refining');await expect(box).toHaveValue('');await refiningChip.click();await expect(refiningChip).toHaveCount(0);

 // Memory opt-in travels to the server. The fixture returns server-resolved evidence; browser display access cannot supply it.
 await page.unroute('**/api/connectors/research/node-scene');
 let sent:any=null;
 // The server-resolved records below must also read as live Memory records: a construct whose records cannot be read is
 // held back (constructReadAccess). The real reply is kept for every other id.
 await page.route('**/api/world-memory/objects/by-ids**',async route=>{const ids=(new URL(route.request().url()).searchParams.get('ids')||'').split(',');
  if(!ids.some(id=>id.startsWith('wmobj_')))return route.continue();
  const real=await route.fetch(),value=real.ok()?await real.json():{objects:[]};
  return route.fulfill({json:{...value,objects:[...(value.objects||[]).filter((row:{id:string})=>!row.id.startsWith('wmobj_')),...ids.filter(id=>id.startsWith('wmobj_')).map(id=>({id,sourceCount:1}))]}});});
 await page.route('**/api/connectors/research/node-scene',route=>{sent=route.request().postDataJSON();const ids=[{id:'wmobj_a',title:'Fixture Ada'},{id:'wmobj_b',title:'Fixture Bo'},...sent.evidence];return route.fulfill({json:{evidence:ids,spec:{version:1,title:'Fixture people',summary:'Records.',space:'abstract',basis:{kind:'data',note:'From the supplied records.'},groups:[{id:'g',label:'Records'}],parts:[],points:ids.map((row,index)=>({id:`p${index}`,label:row.title,group:'g',at:[index,0,0],details:[],evidenceId:row.id})),links:[],arrangements:[{id:'a',label:'In a row',description:'One per record.',axes:[{label:'Record'}],layout:'as-built'}]},execution:{route:'codex:fixture',effort:'low',runs:1,createdAt:'2026-11-01T00:00:00Z'}}});});
 await studio.getByLabel('Use Unified Memory').check();
 await box.fill('how these people connect');await box.press('Enter');
 await expect(confirm).toContainText('Unified Memory records');
 await confirm.getByRole('button',{name:'Build scene'}).click();
 await expect(engine).toContainText('From source data',{timeout:15000});
 expect(sent.useMemory).toBe(true);expect(sent.evidence.map((row:{id:string})=>row.id)).toEqual(['firms.csv']);
 await expect(studio.getByText('3 model-eligible source records supplied. Missing evidence stays missing.')).toBeVisible();
 await studio.getByLabel('Use Unified Memory').uncheck();
 await page.unroute('**/api/connectors/research/node-scene');
 await page.route('**/api/connectors/research/node-scene',route=>{modelCalls+=1;const body=route.request().postDataJSON();if(body.previousScene){expect(body.previousScene.title).toBe('Fixture bridge');expect(body.maxNodes).toBe(1000);expect(body.effort).toBe('high');}return route.fulfill({json:{spec:{version:1,title:'Fixture bridge',summary:'A bridge.',space:'object',basis:{kind:'data',note:'Claimed as data with no evidence.'},groups:[{id:'g',label:'Deck'}],parts:[{id:'deck',label:'Deck',group:'g',shape:'box',size:[10,.2,1],at:[0,0,0],count:900,details:[]}],points:[],links:[],arrangements:[{id:'a',label:'Built',description:'As built.',axes:[{label:'Span'}],layout:'as-built'}]},execution:{route:'codex:fixture',effort:'low',runs:1,createdAt:'2026-11-01T00:00:00Z'}}});});
 await box.fill('a suspension bridge');await box.press('Enter');
 await confirm.getByRole('button',{name:'Build scene'}).click();
 await expect(engine).toContainText('Claimed to be data',{timeout:15000});
 await studio.getByRole('button',{name:'Save to Unified Memory',exact:true}).click();
 await expect(studio.getByText(/on its way to Unified Memory|Saved to Unified Memory/)).toBeVisible({timeout:15000});
 await expect(studio.getByText('Saved to Unified Memory. Available in saved constructs.')).toBeVisible();
 // It reads back from Memory as the same scene.
 await page.reload();
 await expect(page.getByRole('region',{name:'Build',exact:true}).getByLabel('What should the nodes build?')).toBeVisible({timeout:40000});await openBuild(page);
 {const trigger=studio.getByRole('button',{name:/Examples & saved constructs/});await expect(trigger.or(studio.getByRole('tab',{name:/^Saved/}))).toBeVisible({timeout:20000});if(await trigger.isVisible())await trigger.click();}
 await studio.getByRole('tab',{name:/^Saved/}).click();
 // Earlier runs on the same store may hold saves with this title; the check is that reopening adds none.
 await expect(studio.getByRole('button',{name:/Node scene, Fixture bridge/}).first()).toBeVisible({timeout:20000});
 const fixtureSaves=await studio.getByRole('button',{name:/Node scene, Fixture bridge/}).count();
 await studio.getByRole('button',{name:/Node scene, Fixture bridge/}).first().click();
 await expect(engine).toContainText('Illustration, not data',{timeout:15000});await expect(engine).toContainText('Written by fixture-model');
 await expect(studio.getByRole('button',{name:'Save to Unified Memory',exact:true})).toBeDisabled(); // Reading an unchanged save is not another write.

 await page.reload();await expect(page.getByRole('region',{name:'Build',exact:true}).getByLabel('What should the nodes build?')).toBeVisible({timeout:30000});await openBuild(page);
 {const trigger=studio.getByRole('button',{name:/Examples & saved constructs/});await expect(trigger.or(studio.getByRole('tab',{name:/^Saved/}))).toBeVisible({timeout:20000});if(await trigger.isVisible())await trigger.click();}
 await studio.getByRole('tab',{name:/^Saved/}).click();
 await expect(studio.getByRole('button',{name:/Node scene, Fixture bridge/})).toHaveCount(fixtureSaves);
 await studio.getByRole('button',{name:/Node scene, Fixture bridge/}).first().click();await expect(engine).toContainText('Written by fixture-model');
 await studio.getByRole('button',{name:'Model and reasoning picker'}).click();
 const modelPanel=page.getByRole('dialog',{name:'Build model and reasoning'});await expect(modelPanel.getByRole('slider',{name:'Reasoning effort'})).toBeVisible();await modelPanel.getByRole('slider',{name:'Reasoning effort'}).fill('2');await modelPanel.getByRole('button',{name:'Close picker'}).click();
 await studio.getByLabel('Node limit').fill('1000');await studio.getByRole('button',{name:'Refine',exact:true}).click();await box.fill('make the bridge deck slimmer');await box.press('Enter');
 await expect(confirm).toBeVisible();await confirm.getByRole('button',{name:'Build scene'}).click();
 await expect(page.locator('[data-neural-stage] canvas')).toBeVisible();await expect(engine.getByTestId('node-count')).toContainText('900 nodes');
 await studio.getByRole('button',{name:'Save to Unified Memory',exact:true}).click();
 await expect(studio.getByText('Saved to Unified Memory. Available in saved constructs.')).toBeVisible({timeout:30000});
 const catalog=await page.request.get('/api/world-memory/objects?collection=sources&policyProfile=operator-catalog&query=Fixture%20bridge&limit=20');expect((await catalog.json()).objects.filter((object:any)=>object.metadata?.sourceApp==='node-scenes')).toHaveLength(fixtureCatalogBefore+1);
 await studio.getByRole('button',{name:'Collapse Build'}).click();await expect(page.locator('[data-neural-stage] canvas')).toBeVisible();await shot('ns-build-collapsed');await studio.getByRole('button',{name:/^Build/}).click();await expect(studio.getByRole('button',{name:'Model and reasoning picker'})).toContainText('high');await studio.getByRole('button',{name:'Model and reasoning picker'}).click();await shot('ns-build-controls');await modelPanel.getByRole('button',{name:'Close picker'}).click();
 await page.setViewportSize({width:980,height:820});await expect(studio).toBeVisible();const bounds=await studio.boundingBox();expect(bounds!.x).toBeGreaterThanOrEqual(0);expect(bounds!.x+bounds!.width).toBeLessThanOrEqual(980);await shot('ns-build-narrow');await page.setViewportSize({width:1600,height:950});
 await clearMap(page);await studio.getByLabel('Node limit').fill('250000');
 // A 3D file, built without a model.
 const nativeChooser=page.waitForEvent('filechooser');await studio.getByLabel('Attach a file').click();await (await nativeChooser).setFiles({name:'tetra.obj',mimeType:'text/plain',buffer:Buffer.from('o Tetra\nv 0 0 0\nv 1 0 0\nv 0 1 0\nv 0 0 1\nf 1 2 3\nf 1 2 4\nf 1 3 4\nf 2 3 4\n')});
 await expect(engine).toContainText('From source data',{timeout:15000});
 // Collapsing the composer preserves the built scene.
 await studio.getByRole('button',{name:'Collapse Build'}).click();
 await expect(studio.getByRole('button',{name:/^Build/})).toBeVisible();expect(shaderErrors).toEqual([]);
});

test('saved construct is readable in Unified Files and Refine reopens its canonical identity',async({page})=>{
 test.setTimeout(90000);await page.setViewportSize({width:1600,height:1000});let calls=0;
 await page.route('**/api/connectors/research/engines**',route=>route.fulfill({json:{scope:{},engines:[{id:'codex',name:'Codex',label:'Codex',installed:true,authenticated:true,health:'healthy',displayOnly:false,disabled:false,models:[{id:'fixture-model',name:'Fixture model',label:'Fixture model',efforts:['low','high'],defaultEffort:'low'}]}]}}));
 await page.route('**/api/connectors/research/node-scene',route=>{calls++;return route.fulfill({json:{spec:{version:1,title:'Library bridge',summary:'A compact saved bridge illustration.',space:'object',basis:{kind:'illustration',note:'Not an engineering calculation.'},groups:[{id:'g',label:'Deck'}],parts:[{id:'deck',label:'Bridge deck',group:'g',shape:'box',size:[10,.2,1],at:[0,0,0],count:900,details:[['Material','Illustrative steel']]}],points:[],links:[],arrangements:[{id:'built',label:'Built',description:'Spatial illustration.',axes:[{label:'Span'}],layout:'as-built'}]},execution:{route:'codex:fixture',effort:'low',runs:1,createdAt:'2026-11-02T00:00:00Z'}}});});
 await page.goto('/dashboard/neural-map');const build=page.getByRole('region',{name:'Build',exact:true});await expect(build.getByLabel('What should the nodes build?')).toBeVisible({timeout:30000});await openBuild(page);await build.getByLabel('What should the nodes build?').fill('Build a library bridge');await build.getByLabel('What should the nodes build?').press('Enter');await build.getByRole('button',{name:'Build scene'}).click();await expect(page.getByTestId('node-engine')).toContainText('900 nodes');
 const delivered=page.waitForResponse(response=>response.url().endsWith('/api/world-memory/ingest-v2')&&response.request().method()==='POST'&&response.request().postDataJSON()?.packet?.sourceApp==='node-scenes');await build.getByRole('button',{name:'Save to Unified Memory',exact:true}).click();expect((await delivered).ok()).toBe(true);
 await page.goto('/dashboard/files');await page.getByLabel('Search your library').fill('Library bridge');const library=page.getByTestId('canonical-library');await library.getByRole('button',{name:/Node construct.*Library bridge/}).click({timeout:20000});const detail=library.getByRole('region',{name:'Saved construct'});await expect(detail).toContainText('900');await expect(detail).toContainText('1 part');await expect(detail).toContainText('Not an engineering calculation.');await detail.getByText('Build instructions',{exact:true}).click();await expect(detail).toContainText('Build a library bridge');await detail.getByText('Parts and individual nodes',{exact:true}).click();await expect(detail).toContainText('Bridge deck');expect(calls).toBe(1);
 await page.screenshot({path:'/private/tmp/ge-build-qual-20261102/library-construct-browser.png'});
 await detail.getByRole('button',{name:'Refine construct',exact:true}).click();const reopened=page.getByRole('region',{name:'Build',exact:true});await expect(reopened.getByLabel('What should the nodes build?')).toBeFocused({timeout:25000});await expect(reopened.getByLabel('What should the nodes build?')).toHaveAttribute('placeholder','Describe what to improve in this construct…');await expect(page.getByTestId('node-engine')).toContainText('900 nodes');expect(calls,'reading/refine focus does not spend a model call').toBe(1);
 await expect(reopened.getByRole('button',{name:'Save to Unified Memory',exact:true})).toBeDisabled();const records=await page.request.get('/api/world-memory/objects?collection=sources&policyProfile=operator-catalog&query=Library%20bridge&limit=20');const rows=(await records.json()).objects.filter((row:any)=>row.metadata?.sourceApp==='node-scenes');expect(rows).toHaveLength(1);const retained=await page.request.get(`/api/world-memory/records/${rows[0].id}/source-data?${new URLSearchParams({sourceId:rows[0].metadata.originSourceId,namespace:rows[0].metadata.payloadNamespace})}`);expect((await retained.json()).content.request,'an unrun refinement draft cannot overwrite the completed build instructions').toBe('Build a library bridge');
 // Use the retained canonical object as an evidence-backed point, then follow its
 // exact locator into the existing current-policy Library inspector.
 const objectId=rows[0].id;await page.unroute('**/api/connectors/research/node-scene');
 await page.route('**/api/connectors/research/node-scene',route=>{calls++;return route.fulfill({json:{evidence:[{id:objectId,title:'Library bridge'}],memoryRecordIds:[objectId],spec:{version:1,title:'One retained construct',summary:'One retained record, no invented relationship.',space:'abstract',basis:{kind:'data',note:'An explicitly retained source.'},groups:[{id:'sources',label:'Sources',color:'#4ba5b1'}],parts:[],points:[{id:'retained',label:'Library bridge',group:'sources',at:[0,0,0],evidenceId:objectId,details:[]}],links:[],arrangements:[{id:'record',label:'Record',description:'One source record in view.',layout:'as-built',axes:[{label:'Presentation position, not a measurement'}]}]}}});});
 await reopened.getByRole('button',{name:'Refine',exact:true}).click();await reopened.getByLabel('What should the nodes build?').fill('Show the retained construct as one evidence record');await reopened.getByLabel('What should the nodes build?').press('Enter');await reopened.getByRole('button',{name:'Build scene'}).click();
 const evidenceEngine=page.getByTestId('node-engine');await expect(evidenceEngine.getByTestId('node-count')).toContainText('1 nodes');await reopened.getByRole('button',{name:'Collapse Build'}).click();
 const surface=page.locator('[data-neural-stage] canvas');
 await page.getByRole('button',{name:'Fit map',exact:true}).click();
 const point=await surface.evaluate(canvas=>{
  const rect=canvas.getBoundingClientRect(),stage=canvas.closest('[data-neural-workspace]')!;
  const controls=stage.querySelector('.neural-build-arrangements')!.getBoundingClientRect();
  const pill=stage.querySelector('.node-studio')!.getBoundingClientRect();
  return {x:rect.width/2,y:(controls.bottom+10+pill.top-12)/2-rect.top};
 });
 const inspect=evidenceEngine.getByRole('button',{name:'Open full record ↗',exact:true});
 await expect.poll(async()=>{await surface.click({position:point});return inspect.isVisible();}).toBe(true);
 await inspect.click();
 await expect(page.getByTestId('canonical-library').last().getByRole('region',{name:'Saved construct'})).toContainText('Not an engineering calculation.');expect(calls).toBe(2);

});

test('constructs belong to their map tab, clear keeps saved work, and camera controls remain usable',async({page})=>{
 test.setTimeout(90000);await page.setViewportSize({width:1550,height:980});await page.goto('/dashboard/neural-map');
 const build=page.getByRole('region',{name:'Build',exact:true}),engine=page.getByTestId('node-engine');await expect(build.getByLabel('What should the nodes build?')).toBeVisible({timeout:30000});await openBuild(page);
 await build.getByRole('button',{name:/Examples & saved constructs/}).click();
 await build.getByRole('button',{name:/Rubber duck/}).click();await expect(engine.getByTestId('node-count')).toContainText('nodes');
 const original=await engine.getByTestId('node-count').innerText();
 await mapTool(page,/^Rename this map/);await page.getByLabel('Neural Map workspace name').fill('Construct workspace');await page.getByRole('button',{name:'Save workspace name'}).click();
 await page.getByRole('button',{name:'Create a separate analytical map'}).click();await expect(engine).toHaveCount(0);await page.getByRole('button',{name:'Save workspace name'}).click();await mapPicker(page).chooseNamed('Construct workspace');await expect(engine).toBeVisible({timeout:15000});await expect(engine.getByTestId('node-count')).toContainText(original.split(' nodes')[0]);
 await build.getByRole('button',{name:'Save to Unified Memory',exact:true}).click();
 await expect(build.getByText('Saved to Unified Memory. Available in saved constructs.')).toBeVisible();
 await expect(build.getByRole('button',{name:/Examples & saved constructs.*saved/})).toBeVisible();
 const surface=page.locator('[data-neural-stage]');await expect(surface.locator('canvas')).toHaveCount(1);await surface.getByTitle('Zoom In',{exact:true}).click();await surface.getByTitle('Zoom Out',{exact:true}).click();await page.getByRole('button',{name:'Fit map',exact:true}).click();await surface.getByRole('button',{name:'Lock Neural Map navigation',exact:true}).click();await expect(surface.getByRole('button',{name:'Unlock Neural Map navigation',exact:true})).toHaveAttribute('aria-pressed','true');await surface.getByRole('button',{name:'Unlock Neural Map navigation',exact:true}).click();
 await page.reload();await expect(engine).toBeVisible({timeout:30000});await expect(engine.getByTestId('node-count')).toContainText(original.split(' nodes')[0]);
 await build.getByRole('button',{name:'Collapse Build'}).click();await build.getByRole('button',{name:/^Build/}).click();await page.waitForTimeout(1700);await page.screenshot({path:'/private/tmp/ge-build-qual-20261102/workspace-controls-browser.png'});
 await clearMap(page);await expect(engine).toHaveCount(0);await expect(build.getByText('Cleared from this map. Saved constructs remain in Unified Memory.')).toBeVisible();await page.reload();await expect(engine).toHaveCount(0);const saved=await page.request.get('/api/world-memory/objects?collection=sources&policyProfile=operator-catalog&query=Rubber%20duck&limit=20');expect((await saved.json()).objects.some((object:any)=>object.metadata?.sourceApp==='node-scenes')).toBe(true);
});

test('the record-map construct keeps canonical type colours and loaded evidence links',async({page})=>{
 test.setTimeout(60000);await page.setViewportSize({width:1600,height:1000});
 const rows=[['person','entity','person'],['organization','entity','organization'],['topic','entity','topic'],['place','location','article-place'],['event','event','article-event'],['note','evidence','memo'],['instrument','entity','market_instrument']];
 const seedNodes=rows.map(([id,kind,type],index)=>({id,nodeKey:'object:'+id,sourceId:'fixture-source',kind,label:'Qualification '+id,weight:.5,metadata:{canonicalObjectId:id,objectType:type,publishedAt:new Date(Date.UTC(2026,3,2,index)).toISOString()}}));
 await page.route('**/api/world-memory/revision',route=>route.fulfill({json:{graphRevision:1}}));
 await page.route('**/api/world-memory/graph-edges',route=>route.fulfill({json:{edges:[],graphRevision:1}}));
 await page.route('**/api/world-memory/handoff',r=>r.fulfill({json:{items:r.request().postDataJSON().records,policyFloor:{sensitivity:'internal',exportPolicy:'allowed'}}}));
 await page.route('**/api/world-memory/graph-v2**',route=>route.fulfill({json:{graph:{graphRevision:1,queryFingerprint:'record-construct',policyFingerprint:'investigative',seedNodes,contextNodes:[],edges:[{id:'relay',sourceNodeKey:'object:person',targetNodeKey:'object:topic',relation:'mentioned_with',weight:.5},{id:'edge',sourceNodeKey:'object:person',targetNodeKey:'object:organization',relation:'mentioned_with',weight:.5}],counts:{returnedSeeds:seedNodes.length,returnedContext:0,returnedNodes:seedNodes.length,returnedEdges:2,totalMatchingSeeds:seedNodes.length,hasMore:false,supportingSources:1,seedClassificationExact:true},diagnostics:{integrity:'sparse'},quality:{connectivity:'sparse'}}}}));
 let paid=0;await page.route('**/api/connectors/research/node-scene',route=>{paid++;return route.abort();});
 await page.goto('/dashboard/neural-map');await loadMap(page).click({timeout:30000});
 await expect(page.locator('.neural-header-stats').getByText('Nodes',{exact:true}).locator('..')).toHaveText('Nodes7');
 const studio=page.getByRole('region',{name:'Build',exact:true});await expect(studio.getByLabel('What should the nodes build?')).toBeVisible();await openBuild(page);
 {const trigger=studio.getByRole('button',{name:/Examples & saved constructs/});await expect(trigger.or(studio.getByRole('tab',{name:/^Saved/}))).toBeVisible({timeout:20000});if(await trigger.isVisible())await trigger.click();}
 await expect(page.getByRole('group',{name:'Arrange nodes'})).toBeVisible();
 const engine=page.getByTestId('node-engine');await expect(engine).toContainText('From source data');await expect(engine.getByTestId('node-count')).toContainText('7 nodes');
 const groups=page.getByLabel('Node type colors');
 const colours={'Person':'rgb(78, 168, 255)','Organization':'rgb(167, 139, 250)','Topic / hashtag':'rgb(230, 122, 184)','Place':'rgb(92, 199, 125)','Event':'rgb(242, 181, 74)','Note / memo':'rgb(169, 188, 205)','Market instrument':'rgb(181, 211, 90)'};
 // Each legend entry is the token's own sign (30 Nov 2026): its ring carries the type colour.
 for(const [label,colour] of Object.entries(colours))await expect(groups.getByText(label.split(' / ')[0],{exact:true}).locator('svg circle')).toHaveCSS('stroke',colour);
 await expect(page.getByRole('button',{name:'Filter records',exact:true})).toBeVisible(); // Canonical filters remain the one filter surface.
 await engine.getByRole('button',{name:'By connections',exact:true}).click();await expect(engine).toHaveAttribute('data-formation','reach');expect(paid).toBe(0);
 await page.screenshot({path:'/private/tmp/ge-build-record-vocabulary-browser.png'});
 for(const [label,key] of [['Link rings','steps'],['Publication pulse','publication']]){
  await engine.getByRole('button',{name:label,exact:true}).click();
  await expect(engine).toHaveAttribute('data-formation',key);
  await expect(engine.getByTestId('node-count')).toContainText('7 nodes');
  if(process.env.GE_SHOTS){
   await page.waitForTimeout(1350); // capture only after the camera and the node placement have settled
   await page.screenshot({path:process.env.GE_SHOTS+'/neural-'+key+'.png'});
  }
 }
 expect(paid).toBe(0);
 await clearMap(page);await expect(engine).toHaveCount(0);
});

test('floating Build reserves the drawing and keeps the draft when collapsed or hidden',async({page},info)=>{
 await page.route('**/api/connectors/research/engines**',route=>route.fulfill({json:{scope:{},engines:[{id:'codex',installed:true,authenticated:true,health:'healthy',models:[{id:'fixture-model',name:'Fixture model',efforts:['low'],defaultEffort:'low'}]}]}}));
 await page.setViewportSize({width:1300,height:900});await page.goto('/dashboard/neural-map');
 await page.getByRole('textbox',{name:'What should the nodes build?'}).fill('Preserve this unsent research prompt');
 await page.getByRole('button',{name:'Map tools',exact:true}).click();await page.getByRole('menuitem',{name:/^Open map in its own window/}).click();const floating=page.locator('[data-window-app=neural-map]');
 // The retained workspace restores the same unsent prompt in its floating host.
 const build=floating.getByRole('region',{name:'Build',exact:true});await expect(build.getByRole('textbox',{name:'What should the nodes build?'})).toHaveValue('Preserve this unsent research prompt');
 for(const size of [{width:1300,height:900},{width:1000,height:760}]){
  await page.setViewportSize(size);await expect.poll(async()=>{const a=await floating.locator('.neural-map-drawing').boundingBox(),b=await build.boundingBox();return !!a&&!!b&&a.y+a.height<=b.y-5&&a.height>=100;}).toBe(true);
  await expect(build.getByRole('button',{name:'Collapse Build'})).toBeInViewport();await page.screenshot({path:info.outputPath('floating-build-'+size.width+'-synthetic.png')});
 }
 await build.getByRole('button',{name:'Collapse Build'}).click();await build.getByRole('button',{name:/Build/}).click();await expect(build.getByRole('textbox',{name:'What should the nodes build?'})).toHaveValue('Preserve this unsent research prompt');
 await toggleView(floating,'Build bar');await expect(build).toBeHidden();await toggleView(floating,'Build bar');await expect(build.getByRole('textbox',{name:'What should the nodes build?'})).toHaveValue('Preserve this unsent research prompt');
});
