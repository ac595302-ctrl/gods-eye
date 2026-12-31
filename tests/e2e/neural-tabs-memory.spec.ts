import {test,expect} from '@playwright/test';
import {mapPicker} from './mapPicker';
import { mapTool } from './helpers/neuralMapBar';
// Neural Map tabs in Unified Memory (owner, 18 Dec 2026: the tabs stayed on the Mac only). Each tab is one record written
// through the shared adapter once the tabs have been quiet for 8 s. A device that lost its list gets the tab back when
// Neural Map opens, and deleting the tab withdraws its record. Synthetic fixture store; no model is asked.
const DEVICE_KEYS=['neural-map-workspaces-v1','neural-map-tabs-memory-v1','neural-map-tabs-removed-v1'];
test('a map tab is kept in Unified Memory, comes back on a device that lost its list, and is withdrawn when deleted',async({page})=>{
 test.setTimeout(150_000);
 await page.goto('/dashboard/neural-map');
 const maps=mapPicker(page);await expect(maps.button).toBeVisible({timeout:30_000});
 const name='Kept map '+Date.now().toString(36);
 await page.getByTitle('Create a separate analytical map').click();
 await page.getByLabel('Neural Map workspace name').fill(name);await page.getByTitle('Save workspace name').click();
 await maps.named(name);
 const id=await maps.id(),sourceId=`wm_app_data_neural-map-tabs_${id}`;
 const read=()=>page.evaluate(async sourceId=>{const response=await fetch('/api/world-memory/sources/'+encodeURIComponent(sourceId)+'/intelligence',{credentials:'same-origin'});return {status:response.status,text:await response.text()};},sourceId);
 const state=async()=>{const answer=await read();return answer.status===404||/"deletedAt":"/.test(answer.text)?'absent':answer.status===200?'kept':'status '+answer.status;};
 expect(await state()).toBe('absent');
 // The record arrives after the quiet time, from the bridge's journal, with no action by the operator.
 await expect.poll(state,{timeout:60_000}).toBe('kept');

 // A device that lost its list: the tab comes back from Memory with its name, and the screen says where it came from.
 const lose=async()=>{const listed=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/world-memory/objects'&&decodeURIComponent(response.url()).includes('neural-map-tabs'),{timeout:45_000});await page.evaluate(keys=>keys.forEach(key=>localStorage.removeItem(key)),DEVICE_KEYS);await page.reload();await expect(maps.button).toBeVisible({timeout:30_000});await listed;};
 await lose();
 await expect(async()=>maps.has(id,name,2_000)).toPass({timeout:30_000});
 await expect(page.locator('[data-neural-tabs-notice]')).toContainText('added from Unified Memory');
 expect(await page.evaluate(id=>(JSON.parse(localStorage.getItem('neural-map-workspaces-v1')||'{}').workspaces||[]).some((workspace:{id:string})=>workspace.id===id),id)).toBe(true);
 await page.locator('[data-neural-tabs-notice]').getByRole('button',{name:'Dismiss'}).click();await expect(page.locator('[data-neural-tabs-notice]')).toHaveCount(0);
 expect(await state(),'losing the device list withdrew nothing').toBe('kept');

 // Deleting the tab says so and withdraws its record.
 await maps.choose(id);await maps.is(id);
 await mapTool(page,/^Delete this map/);
 const dialog=page.getByRole('dialog',{name:/Delete/});await expect(dialog).toContainText('here and from Unified Memory');
 await dialog.getByRole('button',{name:'Delete workspace',exact:true}).click();await expect(dialog).toHaveCount(0);
 await expect.poll(state,{timeout:45_000}).toBe('absent');
 // A device that lost its list after that does not get the deleted tab.
 await lose();
 await maps.hasNot(id);
});

// The record is not a dead end in the Library: Open in Neural Map selects the map, and adds it first on a device that
// lacks it. Nothing is copied; the map holds only what it shows.
test('a map tab record in the Library opens its map in Neural Map',async({page})=>{
 test.setTimeout(170_000);
 await page.goto('/dashboard/neural-map');
 const maps=mapPicker(page);await expect(maps.button).toBeVisible({timeout:30_000});
 const name='Opened map '+Date.now().toString(36);
 await page.getByTitle('Create a separate analytical map').click();
 await page.getByLabel('Neural Map workspace name').fill(name);await page.getByTitle('Save workspace name').click();
 await maps.named(name);
 const id=await maps.id();
 await expect.poll(()=>page.evaluate(async sourceId=>(await fetch('/api/world-memory/sources/'+encodeURIComponent(sourceId)+'/intelligence',{credentials:'same-origin'})).status,`wm_app_data_neural-map-tabs_${id}`),{timeout:60_000}).toBe(200);
 await page.goto('/dashboard/files');
 await page.evaluate(keys=>keys.forEach(key=>localStorage.removeItem(key)),DEVICE_KEYS);
 await page.getByRole('button',{name:'All records',exact:true}).click();
 await page.getByLabel('Search your library').fill(name);
 const library=page.getByTestId('canonical-library');
 await library.getByRole('button',{name:new RegExp(name)}).first().click({timeout:30_000});
 await library.getByRole('button',{name:'Open in Neural Map',exact:true}).click();
 const opened=mapPicker(page);
 await opened.named(name,{timeout:45_000});
 expect(await opened.id()).toBe(id);
 expect(await page.evaluate(id=>JSON.parse(localStorage.getItem('neural-map-workspaces-v1')||'{}').activeId===id,id)).toBe(true);
});
