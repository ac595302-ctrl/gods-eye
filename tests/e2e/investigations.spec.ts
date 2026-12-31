import {test,expect,type Page} from '@playwright/test';
// Collecting into a named investigation from the panel, the record menu and Unified Files (owner, 30 Nov 2026). Real server,
// synthetic records on the fixture's own data folder.
async function record(page:Page,label:string,kind='entity',subtype='person'){
 const response=await page.request.post('/api/world-memory/objects',{data:{kind,subtype,displayLabel:label,metadata:{objectType:subtype}}});expect(response.ok()).toBe(true);return (await response.json()).object as {id:string};
}
test('an investigation is named, collects, is organized in Unified Files and archived',async({page},info)=>{
 test.setTimeout(120000);await page.setViewportSize({width:1440,height:920});
 const stamp=Date.now().toString(36),name='Harbor review '+stamp,person=await record(page,'Synthetic Pilot '+stamp);
 await page.goto('/dashboard/notepad');await page.getByTestId('sidebar-investigations').click();
 const panel=page.getByRole('region',{name:'Investigation workspace'});await expect(panel).toBeVisible();
 await panel.getByLabel('Name a new investigation').fill(name);await page.keyboard.press('Enter');
 await expect(panel.getByLabel('Investigation name')).toHaveValue(name);await expect(panel.getByText('Nothing collected yet')).toBeVisible();
 await panel.getByLabel('What this investigation asks').fill('Why did the port close?');await panel.getByLabel('Investigation name').click();
 const made=(await (await page.request.get('/api/investigations')).json()).investigations.find((item:any)=>item.name===name);expect(made).toBeTruthy();
 await page.request.post(`/api/investigations/${made.id}/items`,{data:{items:[
  {kind:'record',title:'Synthetic Pilot '+stamp,objectId:person.id,recordType:'person',from:'files'},
  {kind:'story',title:'Synthetic port closes',url:'https://example.org/'+stamp,from:'global-feed',subtitle:'Fixture Wire · Nov 30'},
  {kind:'chat',title:'What closed the port?',conversationId:'11111111-1111-4111-8111-111111111111',from:'intel-search'}]}});
 await panel.getByRole('button',{name:'All investigations'}).click();await panel.getByRole('button',{name:new RegExp(name)}).click();
 for(const group of ['Stories','Intel searches','People & organizations'])await expect(panel.getByRole('region',{name:group})).toBeVisible();
 await panel.getByRole('region',{name:'Stories'}).getByText('Synthetic port closes').hover();
 await panel.getByRole('button',{name:'Note for Synthetic port closes'}).click();await panel.getByLabel('Why Synthetic port closes is here').fill('First report');await page.keyboard.press('Enter');await expect(panel.getByText('First report')).toBeVisible();
 await expect(panel.getByRole('button',{name:'Show across apps'})).toBeVisible();
 await page.screenshot({path:info.outputPath('investigation-panel.png')});
 // Organized in Unified Files.
 await panel.getByRole('button',{name:/Organize in Unified Files/}).click();
 const files=page.getByTestId('investigation-files');await expect(files).toBeVisible({timeout:20000});await expect(files.getByLabel('Investigation name')).toHaveValue(name);
 await expect(files.getByRole('button',{name:'Open Synthetic Pilot '+stamp})).toBeVisible();
 await page.screenshot({path:info.outputPath('investigation-files.png')});
 await files.getByRole('button',{name:'List',exact:true}).click();await files.getByRole('button',{name:'Remove Synthetic port closes'}).click();await expect(files.getByText('Synthetic port closes')).toHaveCount(0);
 await files.getByLabel('Investigation name').fill(name+' closed');await page.keyboard.press('Enter');
 await expect.poll(async()=>(await (await page.request.get('/api/investigations/'+made.id)).json()).name).toBe(name+' closed');
 await files.getByRole('button',{name:'Archive',exact:true}).click();await files.getByRole('button',{name:'Archive this investigation'}).click();
 await expect.poll(async()=>(await (await page.request.get('/api/investigations/'+made.id)).status())).toBe(404);
 expect((await (await page.request.get('/api/world-memory/objects/by-ids?ids='+person.id)).json()).objects).toHaveLength(1);
});
test('a record is added from Unified Files, and the menu knows it is already there',async({page})=>{
 test.setTimeout(90000);await page.setViewportSize({width:1440,height:920});
 const stamp=Date.now().toString(36),name='Coast watch '+stamp,label='Synthetic Coast Agency '+stamp;await record(page,label,'entity','organization');
 await page.goto('/dashboard/files');await page.getByRole('navigation',{name:'Library collection'}).getByRole('button',{name:'All records'}).click();
 await page.getByLabel('Search your library').fill(label);await page.getByRole('button',{name:new RegExp(label)}).first().click();
 await page.getByRole('complementary',{name:'Selected library record'}).getByRole('button',{name:/Handoff|Send|Use/}).first().click();
 const menu=page.getByRole('dialog',{name:'Universal record handoff'});await menu.getByRole('button',{name:'Add to investigation'}).click();
 await menu.getByLabel('New investigation name').fill(name);await menu.getByRole('button',{name:'Create'}).click();await expect(menu.getByRole('button',{name:'Added to '+name})).toBeVisible();
 await menu.getByRole('button',{name:'Added to '+name}).click();await expect(menu.getByRole('button',{name:'Already in '+name})).toBeDisabled();
 const made=(await (await page.request.get('/api/investigations')).json()).investigations.find((item:any)=>item.name===name);expect(made.count).toBe(1);expect(made.kinds).toEqual({record:1});
 // It survives a reload: the panel lists it with its record, and the record's menu still knows the record is there.
 await page.reload();await page.getByTestId('sidebar-investigations').click();
 const panel=page.getByRole('region',{name:'Investigation workspace'}),all=panel.getByRole('button',{name:'All investigations'}),entry=panel.getByRole('button',{name:new RegExp(name)});
 await expect(entry.or(all).first()).toBeVisible();if(await all.isVisible())await all.click();await entry.click();
 await expect(panel.getByRole('region',{name:'People & organizations'})).toContainText(label);
 await page.getByRole('navigation',{name:'Library collection'}).getByRole('button',{name:'All records'}).click();
 await page.getByLabel('Search your library').fill(label);await page.getByRole('button',{name:new RegExp(label)}).first().click();
 await page.getByRole('complementary',{name:'Selected library record'}).getByRole('button',{name:/Handoff|Send|Use/}).first().click();
 const again=page.getByRole('dialog',{name:'Universal record handoff'});await again.getByRole('button',{name:'Add to investigation'}).click();
 await expect(again.getByRole('button',{name:'Already in '+name})).toBeDisabled();
 await page.request.delete('/api/investigations/'+made.id);
});
