import {test,expect} from '@playwright/test';
import {mapPicker} from './mapPicker';
import { mapTool, openBuild } from './helpers/neuralMapBar';

const catalog={scope:{},engines:[{id:'codex',installed:true,authenticated:true,health:'healthy',displayOnly:false,models:[{id:'fixture-model',name:'Fixture model',efforts:['low','medium','high','xhigh','max','ultra'],defaultEffort:'medium'}]}]};
test.beforeEach(async({page})=>{
 await page.route('**/api/connectors/research/engines**',route=>route.fulfill({json:catalog}));
});

for(const width of [1440,480])test(`construct library reopens after selection and preserves a draft at ${width}px`,async({page})=>{
 test.setTimeout(75000);await page.setViewportSize({width,height:940});let calls=0;
 await page.route('**/api/connectors/research/node-scene',route=>{calls++;return route.abort();});
 await page.goto('/dashboard/neural-map');const build=page.getByRole('region',{name:'Build',exact:true});
 const prompt=build.getByLabel('What should the nodes build?');await expect(prompt).toBeVisible({timeout:30000});await openBuild(page);
 await prompt.fill('Keep this unsent question while I inspect the examples.');
 const library=()=>build.getByRole('button',{name:/Examples & saved constructs/});
 await library().click();await expect(build.getByRole('region',{name:'Construct library'})).toBeVisible();
 await build.getByRole('button',{name:/^mRNA/}).click();await expect(prompt).toBeVisible();await openBuild(page);await expect(prompt).toHaveValue('Keep this unsent question while I inspect the examples.');
 await library().click();await expect(build.getByRole('button',{name:/^mRNA/})).toBeVisible();
 // Other tests in the run may have saved constructs, so the Saved panel need not be empty.
 await build.getByRole('tab',{name:/^Saved/}).click();await expect(build.getByRole('tab',{name:/^Saved/})).toHaveAttribute('aria-selected','true');await expect(build.getByRole('tabpanel')).toBeVisible();
 await build.getByRole('tab',{name:'Examples',exact:true}).click();await build.getByRole('button',{name:/^Rubber duck/}).click();
 await expect(prompt).toBeVisible({timeout:20000});await openBuild(page);await library().click();await expect(build.getByRole('button',{name:/^mRNA/})).toBeVisible();
 await build.getByRole('button',{name:'Back to Build'}).click();await expect(prompt).toBeFocused();expect(calls).toBe(0);
 const bounds=await build.boundingBox();expect(bounds!.x).toBeGreaterThanOrEqual(0);expect(bounds!.y).toBeGreaterThanOrEqual(0);expect(bounds!.x+bounds!.width).toBeLessThanOrEqual(width);
 await build.getByRole('button',{name:'Model and reasoning picker'}).click();const picker=page.getByRole('dialog',{name:'Build model and reasoning'}); // drawn in a layer above the map, not inside the island
 const slider=picker.getByRole('slider',{name:'Reasoning effort'});await expect(slider).toHaveAttribute('aria-valuetext','medium');await slider.focus();await page.keyboard.press('End');await expect(slider).toHaveAttribute('aria-valuetext','ultra');
 await picker.getByRole('button',{name:'Use model default reasoning'}).click();await expect(slider).toHaveAttribute('aria-valuetext','medium');expect(calls).toBe(0);
 await picker.getByRole('button',{name:'Close picker'}).click();
});

test('workspace deletion uses an immediate named confirmation and survives reload',async({page})=>{
 await page.goto('/dashboard/neural-map');const workspaces=mapPicker(page);await expect(workspaces.button).toBeVisible({timeout:30000});
 await page.getByTitle('Create a separate analytical map').click();await page.getByLabel('Neural Map workspace name').press('Escape');const created=await workspaces.id();
 await mapTool(page,/^Delete this map/);const dialog=page.getByRole('dialog',{name:/Delete/});await expect(dialog).toBeVisible();await expect(dialog).toContainText('saved constructs in Unified Memory stay available');
 await dialog.getByRole('button',{name:'Keep workspace'}).click();await workspaces.is(created);
 await mapTool(page,/^Delete this map/);await dialog.getByRole('button',{name:'Delete workspace',exact:true}).click();await expect(dialog).toHaveCount(0);await expect(workspaces.button).not.toHaveAttribute('data-map',created);
 await page.reload();await expect(workspaces.button).toBeVisible();await workspaces.hasNot(created);
});

test('each map in the map menu can be renamed and deleted there, and the last one stays',async({page},info)=>{
 await page.goto('/dashboard/neural-map');const maps=mapPicker(page);await expect(maps.button).toBeVisible({timeout:30000});const first=await maps.id();
 for(let round=0;round<2;round++){await page.getByTitle('Create a separate analytical map').click();await page.getByLabel('Neural Map workspace name').press('Escape');}
 const third=await maps.id();await maps.button.click();const names=maps.list.locator('.neural-map-row-name');
 // Maps that other tests of this run keep in Memory can stand here too.
 const at=await names.count();expect(at).toBeGreaterThanOrEqual(3);const second=(await maps.list.locator('[data-map]').nth(at-2).getAttribute('data-map'))!,row=(id:string)=>maps.list.locator(`[data-map="${id}"]`);
 await row(second).getByRole('button',{name:/^Rename /}).click();await row(second).getByRole('textbox').fill('Port strikes');
 await page.keyboard.press('ArrowDown');await expect(row(second).getByRole('textbox')).toBeFocused();
 await row(second).getByRole('textbox').press('Enter');
 await expect(row(second).locator('.neural-map-row-name')).toHaveText('Port strikes');await page.screenshot({path:info.outputPath('map-menu.png')});
 // A map that is not on the screen goes, and the open one stays where it is.
 await row(second).getByRole('button',{name:'Delete Port strikes'}).click();await page.screenshot({path:info.outputPath('map-menu-ask.png')});await row(second).getByRole('button',{name:'Delete',exact:true}).click();
 await expect(names).toHaveCount(at-1);await maps.is(third);
 // The open map goes, and the menu stays on the one that is left; that one cannot go.
 await row(third).getByRole('button',{name:/^Delete /}).click();await row(third).getByRole('button',{name:'Delete',exact:true}).click();
 await maps.is(first);
 for(let left=at-2;left>1;left--){const last=maps.list.locator('[data-map]').nth(left-1);await last.getByRole('button',{name:/^Delete /}).click();await last.getByRole('button',{name:'Delete',exact:true}).click();await expect(names).toHaveCount(left-1);}
 await expect(names).toHaveCount(1);await expect(maps.list.getByRole('button',{name:/^Delete /})).toHaveCount(0);
 await page.keyboard.press('Escape');await page.reload();await expect(maps.button).toBeVisible({timeout:30000});await maps.is(first);await maps.hasNot(second);
});

test('weather and the map\'s time stand aligned with Ask Map, and the timeline keeps its time behavior',async({page})=>{
 await page.goto('/tests/e2e/fixtures/map-activity.html?empty');const activity=page.getByRole('group',{name:'Map activity'});
 const weather=activity.getByRole('button',{name:'Expand conditions'}),ask=page.getByRole('button',{name:'Ask Map',exact:true}),live=activity.getByRole('button',{name:'Open the map timeline'});
 await expect(live).toBeVisible();const boxes=await Promise.all([weather,ask,live].map(button=>button.boundingBox()));const middle=boxes.map(box=>box!.y+box!.height/2);expect(Math.abs(middle[0]-middle[2])).toBeLessThan(2);expect(Math.abs(middle[1]-middle[2])).toBeLessThan(2);expect(Math.abs(boxes[0]!.height-boxes[2]!.height)).toBeLessThan(2);
 await live.click();const timeline=page.getByRole('region',{name:'Map timeline'});await expect(timeline).toBeVisible();await timeline.getByRole('slider',{name:'Map time'}).focus();await page.keyboard.press('Home');await expect(live).toContainText('ago');
 await timeline.getByRole('button',{name:'Play',exact:true}).click();await expect(timeline.getByRole('button',{name:'Pause',exact:true})).toBeVisible();await timeline.getByRole('button',{name:'Live',exact:true}).click();await expect(live).toContainText('Live');
 await weather.click();await expect(timeline).toHaveCount(0);await expect(activity.getByRole('button',{name:'Minimize conditions'})).toHaveAttribute('aria-expanded','true');
});
