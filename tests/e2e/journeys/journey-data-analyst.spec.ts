import {expect,test} from '@playwright/test';

// Scenario 3, whole journey on the real app: import two files that share an exact
// identifier -> review the existing-target suggestion -> preview counts -> admit once ->
// find the identity in Unified Files -> withdraw only the second file's contribution ->
// the identity and the first source remain. Synthetic files; no model or network call.
test('journey: data analyst imports, attaches by exact identifier, admits once and withdraws only the second source',async({page,request})=>{
 const external:string[]=[];page.on('request',r=>{const host=new URL(r.url()).hostname;if(host!=='127.0.0.1')external.push(host);});
 await page.setViewportSize({width:1600,height:1000});
 await page.goto('/dashboard/analytics');
 async function prepare(name:string,content:string){
  await page.locator('input[type=file]').first().setInputFiles({name,mimeType:'text/csv',buffer:Buffer.from(content)});
  await expect(page.locator('.analytics-workbench')).toContainText('Ready to prepare',{timeout:30_000});
  await page.getByRole('button',{name:'Prepare',exact:true}).click();
  await page.getByRole('combobox',{name:'Identifier namespace'}).selectOption('domain');
  await page.getByRole('combobox',{name:'Identifier field',exact:true}).selectOption('1');
  await page.getByRole('button',{name:'Preview proposed identities'}).click();
  await expect(page.getByRole('heading',{name:'Review source evidence'})).toBeVisible();
 }
 // First file creates the identity.
 await prepare('journey-first.csv','Company,Domain,Context\nNorthstar Logistics,northstar.example,Retained source A');
 await page.getByRole('button',{name:'Accept as a new identity',exact:false}).click();
 await page.getByRole('button',{name:'Review Memory impact',exact:true}).click();
 await page.getByRole('button',{name:'Add accepted records to Memory'}).click();
 await expect(page.getByRole('heading',{name:'1 record added',exact:true})).toBeVisible();
 const sources=async()=>(await(await request.get('/api/analytics/sources')).json()).sources as any[];
 const first=(await sources()).find(item=>item.name==='journey-first.csv');
 expect(first.admission.objectIds.length).toBe(1);

 // Second file: the exact domain suggests the existing identity; the preview shows no new record.
 await prepare('journey-second.csv','Company,Domain,Context\nNorthstar,northstar.example,Retained source B');
 const match=page.getByRole('button',{name:'Northstar Logistics Exact domain · 1 retained source'});
 await expect(match).toBeVisible();await match.click();
 await page.getByRole('button',{name:'Review Memory impact',exact:true}).click();
 await expect(page.locator('.analytics-admission-preview')).toContainText('0 new records');
 await expect(page.locator('.analytics-admission-preview')).toContainText('attaches this source to 1 existing identity,');
 await page.getByRole('button',{name:'Add accepted records to Memory'}).click();
 await expect(page.getByRole('heading',{name:'1 record added',exact:true})).toBeVisible();
 const second=(await sources()).find(item=>item.name==='journey-second.csv');
 expect(second.admission.objectIds).toEqual(first.admission.objectIds);
 const identityId=first.admission.objectIds[0];

 // The admitted identity is in the shared library other features read.
 const record=async()=>request.get('/api/world-memory/records/'+encodeURIComponent(identityId));
 const before=await(await record()).json();
 expect(before.object.id).toBe(identityId);
 const liveSources=(detail:any)=>detail.sources.map((row:any)=>row.source.id).sort();
 expect(liveSources(before).length).toBeGreaterThanOrEqual(2);
 await page.goto('/dashboard/files');
 await page.getByRole('button',{name:'All records'}).click();
 const search=page.getByLabel('Search your library');
 await search.fill('Northstar Logistics');await search.press('Enter');
 await expect(page.getByText('Northstar Logistics').first()).toBeVisible({timeout:20_000});

 // Withdraw only the second file's contribution.
 await page.goto('/dashboard/analytics');
 await page.getByText('journey-second.csv').first().click();
 await page.getByLabel('Manage source').click();
 await page.getByRole('button',{name:'Withdraw from Memory',exact:true}).click();
 await page.getByRole('button',{name:'Withdraw source',exact:true}).click();
 await expect(page.getByRole('heading',{name:/Withdrawn/})).toBeVisible();
 const after=await(await record()).json();
 expect(after.object.id,'the identity survives').toBe(identityId);
 expect(liveSources(after).length,'one contribution removed').toBe(liveSources(before).length-1);
 expect((await(await request.get('/api/analytics/sources/'+first.id)).json()).source.admission.withdrawnAt,'the first source stays').toBeUndefined();
 expect(external,'no network call').toEqual([]);
});
