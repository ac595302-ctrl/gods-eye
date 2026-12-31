import {expect,test} from '@playwright/test';
import {readFileSync} from 'node:fs';

// F-145 source-to-response journey on the real app (isolated server, synthetic table, no model or network call):
// a table is admitted in Analytics -> Inspect in Neural Map -> the map's records become a Build construct, one node per
// record -> the construct exports as a table whose evidence ids are the canonical record ids -> the records stay in
// the shared Memory after a reload and the shared search that Intel Search uses returns them.
test('journey: a table admitted in Analytics becomes a record construct, exports with its record ids and stays retrievable',async({page,request},info)=>{
 test.setTimeout(180_000);
 const external:string[]=[];page.on('request',r=>{const host=new URL(r.url()).hostname;if(host!=='127.0.0.1')external.push(host);});
 // A construct with one arrangement shows its description; the row has tabs from two arrangements on.
 const ranked=page.getByRole('group',{name:'Arrange nodes'}).getByText('Synthetic rank layout for draft continuity.');
 const openBuild=async()=>{const open=page.getByRole('button',{name:'Open Build',exact:true}).first(),exports=page.getByRole('combobox',{name:/Export/}).first();await expect(open.or(exports).first()).toBeVisible({timeout:30_000});if(!await exports.isVisible())await open.click();await expect(exports).toBeVisible();return exports;};
 let releaseBuild:()=>void=()=>{};let modelStarted:()=>void=()=>{};const started=new Promise<void>(resolve=>modelStarted=resolve);const released=new Promise<void>(resolve=>releaseBuild=resolve);
 let modelCalls=0;await page.route('**/api/connectors/research/node-scene',async route=>{
  modelStarted();await released;modelCalls++;const previous=route.request().postDataJSON().previousScene;
  expect(previous.parts).toEqual([]);expect(previous.points.length).toBeGreaterThanOrEqual(3);
  return route.fulfill({json:{spec:{...previous,title:'Carriers ranked by fleet',arrangements:[{id:'ranked',label:'Ranked carriers',description:'Synthetic rank layout for draft continuity.',layout:'as-built',axes:[{label:'Display order, not a measurement'}]}],points:previous.points.map((point:any,index:number)=>({...point,at:[index*35,0,0]}))},memoryRecordIds:previous.points.map((point:any)=>point.evidenceId)}});
 });
 await page.setViewportSize({width:1600,height:1000});
 await page.goto('/dashboard/analytics');
 await page.locator('input[type=file]').first().setInputFiles({name:'journey-carriers.csv',mimeType:'text/csv',buffer:Buffer.from('Company,Domain,Fleet\nAcme Freight,acme-freight.example,120\nBolt Rail,bolt-rail.example,80\nCrux Ports,crux-ports.example,45\n')});
 await expect(page.locator('.analytics-workbench')).toContainText('Ready to prepare',{timeout:30_000});
 await page.getByRole('button',{name:'Prepare',exact:true}).click();
 await page.getByRole('combobox',{name:'Identifier namespace'}).selectOption('domain');
 await page.getByRole('combobox',{name:'Identifier field',exact:true}).selectOption('1');
 await page.getByRole('button',{name:'Preview proposed identities'}).click();
 await expect(page.getByRole('heading',{name:'Review source evidence'})).toBeVisible();
 await page.screenshot({path:info.outputPath('01-review.png')});
 // Accept every proposed row as a new identity.
 for(let record=0;record<3;record++){
  await expect(page.getByText(`Record ${record+1} of 3`)).toBeVisible();
  await page.getByRole('button',{name:'Accept as a new identity',exact:false}).first().click();
  await expect(page.getByText(`${record+1} accepted`)).toBeVisible();
  if(record<2)await page.getByRole('button',{name:'Next proposed record'}).click();
 }
 await page.getByRole('button',{name:'Review Memory impact',exact:true}).click();
 await page.getByRole('button',{name:'Add accepted records to Memory'}).click();
 await expect(page.getByRole('heading',{name:/records? added/})).toBeVisible({timeout:30_000});
 await page.screenshot({path:info.outputPath('02-admitted.png')});
 const source=((await(await request.get('/api/analytics/sources')).json()).sources as any[]).find(item=>item.name==='journey-carriers.csv');
 const ids:string[]=source.admission.objectIds;
 console.log('JOURNEY admitted',ids.length,'records');
 expect(ids.length).toBeGreaterThan(0);

 // Inspect in Neural Map: the admitted records load, and Build presents them as a construct of record nodes.
 await page.getByRole('button',{name:'Inspect in Neural Map'}).click();
 const engine=page.getByTestId('node-engine');
 await expect(engine).toContainText('From source data',{timeout:60_000});
 await page.screenshot({path:info.outputPath('03-map.png')});
 // Export stands with the open Build panel.
 const exportMenu=await openBuild();
 const [download]=await Promise.all([page.waitForEvent('download'),exportMenu.selectOption('csv')]);
 const rows=readFileSync((await download.path())!,'utf8').trim().split(/\r?\n/);
 console.log('JOURNEY csv rows',rows.length-1,rows.slice(0,3).join(' | ').slice(0,400));
 const evidence=rows.slice(1).map(row=>row.split(',')[4]);
 // Every admitted record is one row with its canonical id as the evidence id; the only other row is the imported file's
 // own record (its provenance neighbour), never a copy or an invented node.
 for(const id of ids)expect(evidence,`record ${id} is a row of the exported table`).toContain(id);
 const others=rows.slice(1).filter(row=>!ids.includes(row.split(',')[4]));
 expect(others.length).toBeLessThanOrEqual(1);for(const row of others)expect(row).toContain(',journey-carriers.csv,Source / saved work,record,');

 // F-248: a source-linked model result survives real route navigation without an implicit save.
 await page.getByRole('link',{name:'Neural Map',exact:true}).click();
 const build=page.getByRole('region',{name:'Build',exact:true});
 await expect(build.getByLabel('What should the nodes build?')).toBeVisible({timeout:30_000});
 await build.getByLabel('What should the nodes build?').fill('Arrange these carriers by fleet');
 await build.getByLabel('What should the nodes build?').press('Enter');
 await build.getByRole('button',{name:'Build scene',exact:true}).click();
 await started;await page.getByRole('link',{name:'Notepad',exact:true}).click();
 // Opening another feature never stops the work (7 Dec 2026): the answer arrives while Notepad is open.
 await expect(page).toHaveURL(/dashboard\/notepad/);
 releaseBuild();await page.getByRole('link',{name:'Neural Map',exact:true}).click();
 await expect(ranked).toBeVisible({timeout:30_000});
 const count=await engine.getByTestId('node-count').innerText();
 await page.getByRole('link',{name:'Notepad',exact:true}).click();
 await page.getByRole('link',{name:'Neural Map',exact:true}).click();
 await expect(ranked).toBeVisible({timeout:30_000});
 await expect(engine.getByTestId('node-count')).toHaveText(count);
 await expect(build.getByLabel('What should the nodes build?')).toHaveValue('Arrange these carriers by fleet');
 expect(modelCalls,'restoring a draft makes no new model request').toBe(1);
 await page.screenshot({path:info.outputPath('04-draft-return.png')});
 // A failed current-source check hides the stale construct and keeps it retryable.
 await page.getByRole('link',{name:'Notepad',exact:true}).click();
 // Each record is reread under the read policy (23 Nov 2026), not through the handoff.
 await page.route('**/api/world-memory/objects/by-ids*',r=>r.fulfill({status:403,json:{error:'Synthetic source withdrawal'}}));
 await page.getByRole('link',{name:'Neural Map',exact:true}).click();
 await expect(build.locator('p[role=status]')).toContainText('hidden',{timeout:20_000});
 await expect(page.getByRole('group',{name:'Arrange nodes'})).toHaveCount(0);
 await page.unroute('**/api/world-memory/objects/by-ids*');
 await build.getByRole('button',{name:'Retry source access'}).click();
 await expect(ranked).toBeVisible({timeout:30_000});
 // Reset only this unsaved arrangement. The canonical records remain for the original reopen checks.
 await build.getByRole('button',{name:'Clear construct'}).click();
 await page.getByRole('link',{name:'Analytics',exact:true}).click();

 // After a reload the records are still in the shared Memory, and the shared canonical search returns them.
 await page.reload();
 for(const id of ids){const detail=await(await request.get('/api/world-memory/records/'+encodeURIComponent(id))).json();expect(detail.object.id).toBe(id);}
 // Reopen from the retained source: the same three records come back as the construct (nothing re-imported).
 await page.getByRole('button',{name:'Inspect in Neural Map'}).click();
 await expect(page.getByTestId('node-engine')).toContainText('From source data',{timeout:60_000});
 const exportAgain=await openBuild();const [again]=await Promise.all([page.waitForEvent('download'),exportAgain.selectOption('csv')]);
 const reopened=readFileSync((await again.path())!,'utf8').trim().split(/\r?\n/).slice(1).map(row=>row.split(',')[4]).sort();
 expect(reopened,'the reopened construct holds the same records as before').toEqual([...evidence].sort());
 await page.screenshot({path:info.outputPath('04-reopened.png')});
 const search=await(await request.post('/api/world-memory/search',{data:{query:'Bolt Rail'}})).json();
 const labels=new Map<string,string>();for(const id of ids){const detail=await(await request.get('/api/world-memory/records/'+encodeURIComponent(id))).json();labels.set(detail.object.displayLabel??detail.object.display_label,id);}
 const bolt=labels.get('Bolt Rail');expect(bolt,'Bolt Rail was admitted as its own record').toBeTruthy();
 expect(search.hits[0]?.object?.id,'the shared search Intel Search uses returns Bolt Rail first').toBe(bolt);
 expect(modelCalls,'one fixture model reply; no real model call').toBe(1);
 expect(external,'no network call').toEqual([]);
});
