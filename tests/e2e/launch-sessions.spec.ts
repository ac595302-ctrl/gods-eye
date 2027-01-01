import {test, expect} from '@playwright/test';
import {mapPicker} from './mapPicker';
import { openFeatureWindow } from './helpers/sidebarWindow';
import { openBuild } from './helpers/neuralMapBar';
import { intelName } from './helpers/intelBar';
const maps = {activeId:'map-one', workspaces:[{id:'map-one',name:'Primary Map',updatedAt:1794268800000},{id:'map-two',name:'Harbor evidence',updatedAt:1794355200000,isIsolated:true}]};
const catalog={scope:{},engines:[{id:'codex',installed:true,authenticated:true,health:'healthy',displayOnly:false,models:[{id:'fixture-model',name:'Fixture model',efforts:['low','medium'],defaultEffort:'medium'}]}]};
test.beforeEach(async({page})=>{
 await page.route('**/api/connectors/research/engines**',route=>route.fulfill({json:catalog}));
 await page.addInitScript(value=>{if(!localStorage.getItem('neural-map-workspaces-v1'))localStorage.setItem('neural-map-workspaces-v1',JSON.stringify(value));},maps);
});
for(const width of [1440,480]) test(`sessions choose the existing workspace and preserve it after reload at ${width}px`,async({page})=>{
 test.setTimeout(60000);await page.setViewportSize({width,height:940});let modelCalls=0;await page.route('**/api/connectors/research/node-scene',route=>{modelCalls++;return route.abort();});
 await page.goto('/');const open=page.getByRole('button',{name:/SESSIONS/});await open.click();const dialog=page.getByRole('dialog',{name:'Sessions'});await expect(dialog).toBeVisible();
 await dialog.getByRole('button',{name:/^Harbor evidence/}).click();await expect(page).toHaveURL(/dashboard\/neural-map/);await mapPicker(page).is('map-two',{timeout:30000});
 // The choice made on the start screen is spent once the map has opened it (a moment later on a slow computer).
 await expect.poll(()=>page.evaluate(()=>Boolean(history.state?.usr?.sessionLaunch))).toBe(false);
 await mapPicker(page).choose('map-one');await page.reload();await mapPicker(page).is('map-one');await mapPicker(page).choose('map-two');
 await page.goto('/');await expect(page.getByRole('button',{name:'RESUME'})).toHaveAttribute('title',/Harbor evidence/);await open.click();await expect(dialog).toBeVisible();await page.keyboard.press('Escape');await expect(dialog).toHaveCount(0);await expect(open).toBeFocused();
 await open.click();await dialog.getByLabel('Find a saved session').fill('nobody matches');await expect(dialog.getByRole('heading',{name:'No sessions match'})).toBeVisible();await dialog.getByRole('button',{name:'Back',exact:true}).click();
 const persisted=await page.evaluate(()=>JSON.parse(localStorage.getItem('neural-map-workspaces-v1')!));expect(persisted.workspaces).toHaveLength(2);expect(persisted.activeId).toBe('map-two');expect(modelCalls).toBe(0);
});
test('saved Memory constructs reopen through Sessions and revalidate their source',async({page})=>{
 test.setTimeout(80000);let calls=0;await page.route('**/api/connectors/research/node-scene',route=>{calls++;return route.abort();});
 await page.goto('/dashboard/neural-map');const build=page.getByRole('region',{name:'Build',exact:true});await expect(build.getByLabel('What should the nodes build?')).toBeVisible({timeout:30000});await openBuild(page);await build.getByRole('button',{name:/Examples & saved constructs/}).click();await build.getByRole('button',{name:/Rubber duck/}).click();await build.getByRole('button',{name:'Save to Unified Memory',exact:true}).click();await expect(build).toContainText('Saved to Unified Memory',{timeout:25000});
 await page.goto('/');await page.getByRole('button',{name:/SESSIONS/}).click();const dialog=page.getByRole('dialog',{name:'Sessions'});await dialog.getByRole('button',{name:/^Constructs/}).click();await dialog.getByRole('button',{name:/^rubber duck/i}).first().click();
 await expect(page.getByRole('region',{name:'Build',exact:true})).toContainText(/Rubber duck/i,{timeout:30000});await expect(page.getByRole('button',{name:'Save to Unified Memory',exact:true})).toBeDisabled();expect(calls).toBe(0);
});
test('Sessions and Resume open the named saved Intel chat without a model run',async({page,request})=>{
 const project=await (await request.post('/api/connectors/research/conversations/projects',{data:{name:'Session qualification',workspace:'Intel Search'}})).json();
 const chat=await (await request.post('/api/connectors/research/conversations',{data:{projectId:project.id,title:'Harbor source review'}})).json();
 await page.addInitScript(id=>{localStorage.setItem('gods-eye:last-workspace-route','/dashboard/intel-search');localStorage.setItem('intel-research-last-chat:intel-search',id);},chat.id);
 let runs=0;await page.route('**/api/connectors/research/conversations/*/feed/run',route=>{runs++;return route.abort();});
 // A chat title is too long for the card's one quiet line: the card names the place, the tooltip the chat (the open
 // chat's title is the name in Intel Search's bar).
 await page.goto('/');await expect(page.getByRole('button',{name:'RESUME'})).toHaveAttribute('title',/Harbor source review/);await expect(page.getByRole('button',{name:'RESUME'})).toContainText('Intel Search chat');await page.getByRole('button',{name:/SESSIONS/}).click();const dialog=page.getByRole('dialog',{name:'Sessions'});await dialog.getByRole('button',{name:/^Research/}).click();await dialog.getByRole('button',{name:/^Harbor source review/}).click();await expect(page).toHaveURL(/dashboard\/intel-search/);await expect(intelName(page)).toHaveText('Harbor source review',{timeout:30000});expect(runs).toBe(0);
});
test('Sessions reuse a floating Neural Map without leaving a sticky navigation command',async({page})=>{
 test.setTimeout(60000);await page.goto('/dashboard/neural-map');await expect(mapPicker(page).button).toBeVisible({timeout:30000});
 await openFeatureWindow(page,'neural-map');await page.getByRole('button',{name:/Minimize Neural Map/i}).click();
 await page.getByRole('link',{name:/God.s Eye Logo/}).click();await page.getByRole('button',{name:/SESSIONS/}).click();await page.getByRole('dialog',{name:'Sessions'}).getByRole('button',{name:/^Harbor evidence/}).click();
 await mapPicker(page).is('map-two',{timeout:30000});await mapPicker(page).choose('map-one');
 await page.getByRole('button',{name:'Close Neural Map',exact:true}).click();await mapPicker(page).is('map-one');await page.reload();await mapPicker(page).is('map-one');
});
test('unavailable saved lists offer retry without hiding local workspaces',async({page})=>{
 let unavailable=true;
 await page.route('**/api/connectors/research/conversations',route=>unavailable?route.fulfill({status:503,json:{error:'Offline fixture'}}):route.continue());
 await page.goto('/');await page.getByRole('button',{name:/SESSIONS/}).click();const dialog=page.getByRole('dialog',{name:'Sessions'});await expect(dialog.getByRole('button',{name:/^Harbor evidence/})).toBeVisible();await expect(dialog.getByRole('alert')).toContainText('Intel chats could not be read');
 unavailable=false;await dialog.getByRole('button',{name:'Retry',exact:true}).click();await expect(dialog.getByRole('alert')).toHaveCount(0);await expect(dialog.getByRole('status')).toHaveCount(0);await dialog.getByRole('button',{name:'Back',exact:true}).click();await expect(page.getByRole('button',{name:/SESSIONS/})).toBeFocused();
});

test('a named session starts in its card, is resumed by name, and can be renamed; the three cards keep one height',async({page})=>{
 test.setTimeout(80000);
 const boxes=async()=>page.locator('.launch-cards>*').evaluateAll(cards=>cards.map(card=>{const box=card.getBoundingClientRect();return [Math.round(box.top),Math.round(box.height)];}));
 // A hovered card lifts on purpose, so measure with the pointer away; the cards settle over a few frames.
 const aligned=async()=>{await expect(page.locator('.launch-cards>*')).toHaveCount(3);await page.mouse.move(2,2);await expect(async()=>{const rows=await boxes();expect(rows).toHaveLength(3);expect(new Set(rows.map(row=>row.join()) ).size).toBe(1);}).toPass({timeout:10000});};
 await page.goto('/');await aligned();
 await page.getByRole('button',{name:/INITIATE/}).click();const name=page.getByLabel('Session name');await expect(name).toBeFocused();await aligned();
 await page.keyboard.press('Escape');await expect(name).toHaveCount(0);await expect(page.getByRole('button',{name:/INITIATE/})).toBeFocused();
 await page.getByRole('button',{name:/INITIATE/}).click();await name.fill('A very long session name about the harbor evidence and its sources today');await page.keyboard.press('Enter');
 await expect(page).toHaveURL(/dashboard$/);await page.goto('/dashboard/neural-map');await expect(mapPicker(page).button).toBeVisible({timeout:30000});
 await page.goto('/');await aligned();await expect(page.getByRole('button',{name:/RESUME/})).toContainText('A very long session name');
 await page.getByRole('button',{name:/SESSIONS/}).click();const dialog=page.getByRole('dialog',{name:'Sessions'});
 await dialog.getByRole('button',{name:/^Rename A very long/}).click();const rename=dialog.getByLabel(/^New name for A very long/);await expect(rename).toBeFocused();await rename.fill('Harbor review');await page.keyboard.press('Enter');
 await expect(dialog.getByRole('button',{name:/^Harbor review/})).toBeVisible();
 await dialog.getByRole('button',{name:'Rename Primary Map'}).click();await dialog.getByLabel('New name for Primary Map').fill('Main map');await page.keyboard.press('Enter');await expect(dialog.getByRole('button',{name:/^Main map/})).toBeVisible();
 await dialog.getByRole('button',{name:'Back'}).click();await expect(page.getByRole('button',{name:/RESUME/})).toContainText('Harbor review');await aligned();
 await page.getByRole('button',{name:/RESUME/}).click();await expect(page).toHaveURL(/dashboard\/neural-map/);await mapPicker(page).is('map-one',{timeout:30000});
});

test('the start screen comes to rest by itself, however fast it loaded',async({page})=>{
 await page.goto('/');await expect(page.locator('.launch-cards>*')).toHaveCount(3);
 await expect(page.locator('.launch-fall')).toHaveAttribute('data-resting','true',{timeout:14000});
 expect(await page.evaluate(()=>document.getAnimations().filter(item=>item.playState==='running').length)).toBe(0);
});

// Tester run (7 Dec 2026): an old or mistyped address ("This page does not exist") was kept as the place to resume, so a
// returning user's first click opened a dead page. A dead address is no longer kept, and one kept by an older build is
// ignored: Resume opens the Command Center instead.
test('Resume never opens an address that does not exist',async({page})=>{
 test.setTimeout(60000);
 await page.goto('/');await page.evaluate(()=>localStorage.setItem('gods-eye:last-workspace-route','/dashboard/investigations'));await page.reload();
 const resume=page.getByRole('button',{name:/RESUME/});
 await expect(resume).not.toContainText('Investigations');
 // With nothing else kept, Resume has nothing to open; with other work kept, it opens the Command Center.
 // The kept work is read after the page shows: wait for Resume to settle before choosing a branch.
 await expect(resume).toContainText(/Nothing to resume yet|Command Center/);
 if(await resume.isEnabled()){await resume.click();await expect(page).toHaveURL(/\/dashboard$/);}else{await expect(resume).toContainText('Nothing to resume yet');await page.goto('/dashboard');}
 await expect(page.getByTestId('sidebar-settings')).toBeVisible();
 await expect.poll(()=>page.evaluate(()=>localStorage.getItem('gods-eye:last-workspace-route'))).toBe('/dashboard');
 await page.goto('/no-such-page');await expect(page).toHaveURL(/\/dashboard$/);
 await page.goto('/dashboard/no-such-page');await expect(page.getByText('This page does not exist')).toBeVisible();
 expect(await page.evaluate(()=>localStorage.getItem('gods-eye:last-workspace-route'))).toBe('/dashboard');
});

test('Global Feed uses one switch, remembers the session choice and restores the default', async ({page}) => {
  await page.goto('/');
  const open = async () => {
    await page.getByRole('button',{name:/SESSIONS/}).click();
    await page.getByRole('button',{name:'Settings for Primary Map'}).click();
  };
  await open();
  const control = page.getByRole('switch',{name:'Stream Global Feed into Memory'});
  await expect(control).toBeChecked();
  for (const width of [1050,390]) {
    await page.setViewportSize({width,height:820});
    await expect(control).toHaveCSS('width','40px');
    await expect(control).toHaveCSS('height','23px');
    await expect(control).toHaveCSS('background-image','none');
    await control.click();
    await expect(control).not.toBeChecked();
    await page.reload();
    await open();
    await expect(control).not.toBeChecked();
    await control.press('Space');
    await expect(control).toBeChecked();
    await control.click();
    await page.getByRole('button',{name:'Use default settings'}).click();
    await expect(control).toBeChecked();
  }
});
