import {test,expect,type Page} from '@playwright/test';

// One tracked status per identity decision, end to end (SYNTHETIC records, isolated fixture server): a pair is merged
// from Possible duplicates, undone, and merged again through the real routes, and the record view shows the chain.
const post=async(page:Page,url:string,data:unknown)=>{const response=await page.request.post(url,{data});expect(response.ok(),await response.text()).toBeTruthy();return response.json();};
test('the record view shows suggested, merged, undone and merged again as one status',async({page},info)=>{
 test.setTimeout(120_000);await page.setViewportSize({width:1400,height:950});
 await page.goto('/dashboard/files');
 const stamp=Date.now().toString(36),label=`Harbour strike ${stamp}`;
 const head=(await post(page,'/api/world-memory/objects',{kind:'event',subtype:'reader_reported_event',displayLabel:label,metadata:{reportedTime:'2026-11-20'},sensitivity:'internal'})).object;
 const copy=(await post(page,'/api/world-memory/objects',{kind:'event',subtype:'reader_reported_event',displayLabel:`${label} (copy)`,metadata:{reportedTime:'2026-11-20'},sensitivity:'internal'})).object;
 await post(page,`/api/world-memory/objects/${head.id}/merge`,{secondaryObjectId:copy.id,reason:'identity_review_queue'});
 const corrections=await (await page.request.get('/api/world-memory/identity/merge-corrections')).json();
 const merge=corrections.merges.find((row:{primaryObjectId:string})=>row.primaryObjectId===head.id);
 await post(page,`/api/world-memory/merges/${merge.id}/reverse`,{reason:'Two different strikes'});
 await post(page,`/api/world-memory/objects/${head.id}/merge`,{secondaryObjectId:copy.id,reason:'reapplied_after_undo'});
 const dossier=await (await page.request.get(`/api/world-memory/records/${head.id}/dossier`)).json();
 expect(dossier.identity[0].steps.map((step:{stage:string})=>step.stage)).toEqual(['suggested','merged','undone','merged-again']);
 await page.getByRole('button',{name:'Events',exact:true}).click();
 const search=page.getByRole('combobox',{name:'Search your library'}).or(page.getByRole('textbox',{name:'Search your library'}));
 await search.first().fill(label);await search.first().press('Enter');
 await page.getByRole('button',{name:new RegExp(`^.*${label}`)}).first().click();
 const section=page.getByRole('region',{name:'Identity decisions'});
 await expect(section).toContainText('Merged again');
 await expect(section).toContainText(`${label} (copy) was merged into this record again, after an undo`);
 await expect(section.getByRole('list',{name:'Steps'})).toContainText('Suggested (in Possible duplicates)');
 await expect(section.getByRole('list',{name:'Steps'})).toContainText('Undone');
 await section.scrollIntoViewIfNeeded();
 await page.screenshot({path:info.outputPath('identity-lifecycle.png')});
});
